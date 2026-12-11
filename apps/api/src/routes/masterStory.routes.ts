import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db";
import {
  checkAIEngineHealth,
  generateMasterStory,
  AIEngineError,
  callStoryEngine,
} from "../services/aiEngine.service";
const router = Router();
const config = z.object({
  topic: z.string().trim().min(3).max(3000),
  audience: z.enum(["1-4", "5-9", "10-13", "general"]),
  genre: z.string().max(100),
  language: z.string().max(100),
  visual_style: z.string().max(200),
  duration_seconds: z.number().int().min(8).max(900),
  scene_duration: z.number().int().min(4).max(15),
  narration_enabled: z.boolean(),
  story_type: z.enum(["fiction", "historical", "educational"]),
});
const character = z.object({
  id: z.string().min(1),
  name: z.string(),
  age: z.string(),
  role: z.string(),
  personality: z.string(),
  appearance: z.string(),
  skin_tone: z.string(),
  clothing: z.string(),
  voice: z.string(),
  reference_prompt: z.string(),
});
const scene = z.object({
  scene_number: z.number().int().positive(),
  title: z.string(),
  duration_seconds: z.number().int().positive(),
  location: z.string(),
  characters: z.array(z.string()),
  action: z.string(),
  camera: z.string(),
  lighting: z.string(),
  emotion: z.string(),
  dialogues: z.array(
    z.object({
      character_id: z.string(),
      text: z.string(),
      emotion: z.string(),
    }),
  ),
  narration: z.string(),
  background_music: z.string(),
  sound_effects: z.array(z.string()),
  visual_prompt: z.string(),
  transition: z.string(),
});
const storySchema = z.object({
  title: z.string().min(1),
  synopsis: z.string(),
  opening_hook: z.string(),
  moral: z.string(),
  full_story: z.string(),
  audience: z.string(),
  language: z.string(),
  characters: z.array(character),
  scenes: z.array(scene),
  publishing: z.object({
    youtube_title: z.string(),
    description: z.string(),
    hashtags: z.array(z.string()),
    thumbnail_prompt: z.string(),
    shorts_hooks: z.array(z.string()),
  }),
  factual_review_required: z.boolean(),
});
const idSchema = z.string().uuid();
let busy = false;
router.use((_q, s, n) => {
  s.set("Cache-Control", "private, no-store");
  if (s.locals.user.role !== "owner") {
    s.status(403).json({ error: "Owner access required" });
    return;
  }
  n();
});
router.get("/health", async (_q, s) => {
  try {
    s.json(await checkAIEngineHealth());
  } catch {
    s.status(503).json({ error: "Local AI engine unavailable" });
  }
});
router.get("/", async (_q, s) => {
  const r = await db.query(
    "SELECT id, story->>'title' AS title, updated_at FROM master_stories WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 100",
    [s.locals.user.id],
  );
  s.json(r.rows);
});
type Job = {
  owner: string;
  status: "running" | "completed" | "failed";
  result?: unknown;
  error?: string;
};
const jobs = new Map<string, Job>();
function launch(owner: string, task: () => Promise<unknown>) {
  const id = randomUUID();
  const job: Job = { owner, status: "running" };
  jobs.set(id, job);
  busy = true;
  void (async () => {
    try {
      job.result = await task();
      job.status = "completed";
    } catch (e) {
      job.error =
        e instanceof AIEngineError
          ? e.message
          : "Generation failed; inspect API logs";
      job.status = "failed";
      console.error(e);
    } finally {
      busy = false;
      setTimeout(() => jobs.delete(id), 3600000).unref();
    }
  })();
  return id;
}
router.get("/jobs/:id", (q, s) => {
  const job = jobs.get(q.params.id);
  if (!job || job.owner !== s.locals.user.id) {
    s.status(404).json({ error: "Job not found" });
    return;
  }
  s.json({ status: job.status, result: job.result, error: job.error });
});
router.post("/generate", (q, s) => {
  if (
    process.env.LOCAL_AI_ENABLED !== "true" ||
    process.env.NODE_ENV === "production"
  ) {
    s.status(503).json({ error: "Local generation is disabled" });
    return;
  }
  const v = config.safeParse(q.body);
  if (!v.success || v.data.duration_seconds > 180) {
    s.status(400).json({ error: "Invalid settings; maximum 180 seconds" });
    return;
  }
  if (busy) {
    s.status(409).json({ error: "Another generation is running" });
    return;
  }
  const owner = s.locals.user.id;
  const jobId = launch(owner, async () => {
    const story = storySchema.parse(await generateMasterStory(v.data));
    const r = await db.query(
      "INSERT INTO master_stories(user_id,config,story) VALUES($1,$2,$3) RETURNING *",
      [owner, JSON.stringify(v.data), JSON.stringify(story)],
    );
    return r.rows[0];
  });
  s.status(202).json({ jobId });
});
router.post("/:id/regenerate", async (q, s) => {
  if (
    process.env.LOCAL_AI_ENABLED !== "true" ||
    process.env.NODE_ENV === "production"
  ) {
    s.status(503).json({ error: "Local generation is disabled" });
    return;
  }
  const v = z
    .object({
      kind: z.enum(["scene", "character"]),
      index: z.number().int().nonnegative(),
      instruction: z.string().max(1000),
      revision: z.number().int().nonnegative(),
    })
    .safeParse(q.body);
  if (!v.success || !idSchema.safeParse(q.params.id).success) {
    s.status(400).json({ error: "Invalid request" });
    return;
  }
  const owner = s.locals.user.id;
  const r = await db.query(
    "SELECT * FROM master_stories WHERE id=$1 AND user_id=$2 AND revision=$3",
    [q.params.id, owner, v.data.revision],
  );
  if (!r.rowCount) {
    s.status(409).json({ error: "Reload saved story first" });
    return;
  }
  const row = r.rows[0];
  const list =
    v.data.kind === "scene" ? row.story.scenes : row.story.characters;
  if (v.data.index >= list.length) {
    s.status(400).json({ error: "Invalid item" });
    return;
  }
  if (busy) {
    s.status(409).json({ error: "Another generation is running" });
    return;
  }
  const jobId = launch(owner, async () => {
    const raw = await callStoryEngine("regenerate", {
      config: row.config,
      story: row.story,
      ...v.data,
    });
    return v.data.kind === "scene" ? scene.parse(raw) : character.parse(raw);
  });
  s.status(202).json({ jobId });
});
router.get("/:id", async (q, s) => {
  const id = idSchema.safeParse(q.params.id);
  if (!id.success) {
    s.status(400).json({ error: "Invalid ID" });
    return;
  }
  const r = await db.query(
    "SELECT * FROM master_stories WHERE id=$1 AND user_id=$2",
    [id.data, s.locals.user.id],
  );
  if (!r.rowCount) {
    s.status(404).json({ error: "Story not found" });
    return;
  }
  s.json(r.rows[0]);
});
router.put("/:id", async (q, s) => {
  const id = idSchema.safeParse(q.params.id);
  const v = z
    .object({ story: storySchema, revision: z.number().int().nonnegative() })
    .safeParse(q.body);
  if (!id.success || !v.success) {
    s.status(400).json({ error: "Invalid story data" });
    return;
  }
  const r = await db.query(
    "UPDATE master_stories SET story=$3,revision=revision+1,updated_at=now() WHERE id=$1 AND user_id=$2 AND revision=$4 RETURNING *",
    [id.data, s.locals.user.id, JSON.stringify(v.data.story), v.data.revision],
  );
  if (!r.rowCount) {
    s.status(409).json({
      error: "Story unavailable or changed; reload before saving",
    });
    return;
  }
  s.json(r.rows[0]);
});
export default router;

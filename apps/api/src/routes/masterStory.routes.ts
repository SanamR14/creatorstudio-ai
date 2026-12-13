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
  story_mode: z.enum(["faithful", "framed", "creative"]).default("creative"),
  source_text: z.string().max(4000).default(""),
  source_reference: z.string().max(300).default(""),
  framing: z.string().max(500).default(""),
  topic: z.string().trim().min(3).max(3000),
  audience: z.enum(["1-4", "5-9", "10-13", "general"]),
  genre: z.string().max(100),
  language: z.string().max(100),
  visual_style: z.string().max(200),
  duration_seconds: z.number().int().min(8).max(900),
  scene_duration: z.number().int().min(4).max(15),
  narration_enabled: z.boolean(),
  story_type: z.enum(["fiction", "historical", "educational", "bible"]),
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
  original_story: z.string().optional(),
  source_text: z.string().optional(),
  source_reference: z.string().optional(),
  story_mode: z.string().optional(),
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
const enabled = () =>
  process.env.LOCAL_AI_ENABLED === "true" &&
  process.env.NODE_ENV !== "production";
let ticking = false;
async function tick() {
  if (ticking || !enabled()) return;
  ticking = true;
  let client: import("pg").PoolClient | undefined;
  let locked = false;
  try {
    client = await db.connect();
    locked = (await client.query("SELECT pg_try_advisory_lock(73120519) AS ok"))
      .rows[0].ok;
    if (!locked) return;
    await client.query(
      "UPDATE master_story_jobs SET status='cancelled',updated_at=now() WHERE status IN ('queued','running') AND cancel_requested",
    );
    const j = (
      await client.query(
        "SELECT * FROM master_story_jobs WHERE status IN ('queued','running') ORDER BY created_at LIMIT 1",
      )
    ).rows[0];
    if (!j) return;
    await client.query(
      "UPDATE master_story_jobs SET status='running',updated_at=now() WHERE id=$1",
      [j.id],
    );
    try {
      let result: unknown;
      let checkpoint = j.checkpoint,
        completed = j.completed,
        total = j.total;
      if (j.kind === "generate") {
        const step = await callStoryEngine("step", {
          config: j.payload,
          checkpoint,
        });
        checkpoint = step.checkpoint;
        completed = step.completed;
        total = step.total;
        if (step.result) result = storySchema.parse(step.result);
      } else {
        const raw = await callStoryEngine("regenerate", j.payload);
        result =
          j.payload.kind === "scene" ? scene.parse(raw) : character.parse(raw);
        completed = 1;
        total = 1;
      }
      await client.query("BEGIN");
      try {
        const current = (
          await client.query(
            "SELECT cancel_requested FROM master_story_jobs WHERE id=$1 FOR UPDATE",
            [j.id],
          )
        ).rows[0];
        if (current.cancel_requested) {
          await client.query(
            "UPDATE master_story_jobs SET status='cancelled',updated_at=now() WHERE id=$1",
            [j.id],
          );
        } else {
          if (result && j.kind === "generate")
            result = (
              await client.query(
                "INSERT INTO master_stories(user_id,config,story) VALUES($1,$2,$3) RETURNING *",
                [j.owner, JSON.stringify(j.payload), JSON.stringify(result)],
              )
            ).rows[0];
          await client.query(
            "UPDATE master_story_jobs SET checkpoint=$2,completed=$3,total=$4,result=$5,status=$6,updated_at=now() WHERE id=$1",
            [
              j.id,
              JSON.stringify(checkpoint),
              completed,
              total,
              result ? JSON.stringify(result) : null,
              result ? "completed" : "running",
            ],
          );
        }
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      }
    } catch (e) {
      console.error(e);
      await client.query(
        "UPDATE master_story_jobs SET status=CASE WHEN cancel_requested THEN 'cancelled' ELSE 'failed' END,error=$2,updated_at=now() WHERE id=$1",
        [
          j.id,
          e instanceof AIEngineError
            ? e.message
            : "Generation failed; inspect API logs",
        ],
      );
    }
  } catch (e) {
    console.error("Story job worker:", e);
  } finally {
    if (client) {
      try {
        if (locked) await client.query("SELECT pg_advisory_unlock(73120519)");
        client.release();
      } catch {
        client.release(true);
      }
    }
    ticking = false;
  }
}
setInterval(() => void tick(), 2000).unref();
async function enqueue(
  owner: string,
  kind: string,
  payload: unknown,
  total: number,
) {
  const r = await db.query(
    "INSERT INTO master_story_jobs(owner,kind,payload,total) VALUES($1,$2,$3,$4) RETURNING id",
    [owner, kind, JSON.stringify(payload), total],
  );
  return r.rows[0].id;
}
router.get("/jobs", async (_q, s) => {
  const r = await db.query(
    "SELECT id,kind,status,completed,total,error,cancel_requested,created_at,updated_at FROM master_story_jobs WHERE owner=$1 ORDER BY created_at DESC LIMIT 50",
    [s.locals.user.id],
  );
  s.json(r.rows);
});
router.get("/jobs/:id", async (q, s) => {
  if (!idSchema.safeParse(q.params.id).success) {
    s.status(400).json({ error: "Invalid job ID" });
    return;
  }
  const r = await db.query(
    "SELECT id,kind,status,completed,total,result,error,cancel_requested FROM master_story_jobs WHERE id=$1 AND owner=$2",
    [q.params.id, s.locals.user.id],
  );
  if (!r.rowCount) {
    s.status(404).json({ error: "Job not found" });
    return;
  }
  s.json(r.rows[0]);
});
router.post("/jobs/:id/cancel", async (q, s) => {
  if (!idSchema.safeParse(q.params.id).success) {
    s.status(400).json({ error: "Invalid job ID" });
    return;
  }
  const r = await db.query(
    "UPDATE master_story_jobs SET cancel_requested=true,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated_at=now() WHERE id=$1 AND owner=$2 AND status IN ('queued','running') RETURNING id",
    [q.params.id, s.locals.user.id],
  );
  s.status(r.rowCount ? 200 : 409).json(
    r.rowCount
      ? { ok: true }
      : { error: "Job unavailable or already finished" },
  );
});
router.post("/jobs/:id/retry", async (q, s) => {
  if (!enabled() || !idSchema.safeParse(q.params.id).success) {
    s.status(400).json({ error: "Invalid retry" });
    return;
  }
  const r = await db.query(
    "UPDATE master_story_jobs SET status='queued',cancel_requested=false,error=NULL,updated_at=now() WHERE id=$1 AND owner=$2 AND status IN ('failed','cancelled') RETURNING id",
    [q.params.id, s.locals.user.id],
  );
  s.status(r.rowCount ? 200 : 409).json(
    r.rowCount ? { ok: true } : { error: "Job unavailable or not retryable" },
  );
});
router.post("/generate", async (q, s) => {
  if (!enabled()) {
    s.status(503).json({ error: "Local generation is disabled" });
    return;
  }
  const v = config.safeParse(q.body);
  if (!v.success || v.data.duration_seconds > 180) {
    s.status(400).json({ error: "Invalid settings; maximum 180 seconds" });
    return;
  }
  const jobId = await enqueue(
    s.locals.user.id,
    "generate",
    v.data,
    Math.ceil(v.data.duration_seconds / v.data.scene_duration),
  );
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
  const jobId = await enqueue(
    owner,
    "regenerate",
    { config: row.config, story: row.story, ...v.data },
    1,
  );
  s.status(202).json({ jobId });
});
router.get("/:id/versions", async (q, s) => {
  try {
    if (!idSchema.safeParse(q.params.id).success) {
      s.status(400).json({ error: "Invalid ID" });
      return;
    }
    const r = await db.query(
      "SELECT v.revision,v.saved_at,v.story FROM master_story_versions v JOIN master_stories m ON m.id=v.story_id WHERE m.id=$1 AND m.user_id=$2 ORDER BY v.revision DESC LIMIT 100",
      [q.params.id, s.locals.user.id],
    );
    s.json(r.rows);
  } catch (e) {
    console.error(e);
    s.status(500).json({ error: "Unable to load versions" });
  }
});
router.post("/:id/restore", async (q, s) => {
  try {
    const v = z
      .object({
        revision: z.number().int().nonnegative(),
        targetRevision: z.number().int().nonnegative(),
      })
      .safeParse(q.body);
    if (!v.success || !idSchema.safeParse(q.params.id).success) {
      s.status(400).json({ error: "Invalid restore request" });
      return;
    }
    const r = await db.query(
      "UPDATE master_stories m SET story=v.story,revision=m.revision+1,updated_at=now() FROM master_story_versions v WHERE m.id=$1 AND m.user_id=$2 AND m.revision=$3 AND v.story_id=m.id AND v.revision=$4 RETURNING m.*",
      [q.params.id, s.locals.user.id, v.data.revision, v.data.targetRevision],
    );
    if (!r.rowCount) {
      s.status(409).json({ error: "Version unavailable or story changed" });
      return;
    }
    s.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    s.status(500).json({ error: "Restore failed" });
  }
});
router.post("/:id/duplicate", async (q, s) => {
  try {
    if (!idSchema.safeParse(q.params.id).success) {
      s.status(400).json({ error: "Invalid ID" });
      return;
    }
    const r = await db.query(
      "INSERT INTO master_stories(user_id,config,story) SELECT user_id,config,jsonb_set(story,'{title}',to_jsonb((story->>'title') || ' (copy)')) FROM master_stories WHERE id=$1 AND user_id=$2 RETURNING *",
      [q.params.id, s.locals.user.id],
    );
    if (!r.rowCount) {
      s.status(404).json({ error: "Story not found" });
      return;
    }
    s.status(201).json(r.rows[0]);
  } catch (e) {
    console.error(e);
    s.status(500).json({ error: "Duplicate failed" });
  }
});
router.get("/:id/validate", async (q, s) => {
  try {
    if (!idSchema.safeParse(q.params.id).success) {
      s.status(400).json({ error: "Invalid ID" });
      return;
    }
    const r = await db.query(
      "SELECT story,config,revision FROM master_stories WHERE id=$1 AND user_id=$2",
      [q.params.id, s.locals.user.id],
    );
    if (!r.rowCount) {
      s.status(404).json({ error: "Story not found" });
      return;
    }
    const row = r.rows[0],
      parsed = storySchema.safeParse(row.story),
      cfg = config.safeParse(row.config);
    const errors: string[] = [],
      warnings: string[] = [];
    if (!parsed.success || !cfg.success) {
      errors.push("Invalid story or configuration schema");
    } else {
      const st = parsed.data,
        c = cfg.data,
        ids = new Set(st.characters.map((x) => x.id));
      if (ids.size !== st.characters.length)
        errors.push("Duplicate character IDs");
      if (!st.scenes.length) errors.push("No scenes");
      if (
        st.scenes.reduce((a, x) => a + x.duration_seconds, 0) !==
        c.duration_seconds
      )
        errors.push("Total duration mismatch");
      st.scenes.forEach((x, i) => {
        if (x.scene_number !== i + 1)
          errors.push(`Scene ${i + 1}: numbering mismatch`);
        if (
          [...x.characters, ...x.dialogues.map((d) => d.character_id)].some(
            (id) => !ids.has(id),
          )
        )
          errors.push(`Scene ${i + 1}: unknown character`);
        if (!c.narration_enabled && x.narration.trim())
          errors.push(`Scene ${i + 1}: narration disabled`);
        if (
          [x.narration, ...x.dialogues.map((d) => d.text)]
            .join(" ")
            .trim()
            .split(/\s+/)
            .filter(Boolean).length >
          x.duration_seconds * 2.5
        )
          warnings.push(`Scene ${i + 1}: speech may be too long`);
        if (!x.visual_prompt.trim())
          warnings.push(`Scene ${i + 1}: missing visual prompt`);
      });
      if (st.factual_review_required || c.story_type === "historical")
        warnings.push("Human historical review required");
    }
    s.json({
      revision: row.revision,
      valid: errors.length === 0,
      errors,
      warnings,
    });
  } catch (e) {
    console.error(e);
    s.status(500).json({ error: "Validation failed" });
  }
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

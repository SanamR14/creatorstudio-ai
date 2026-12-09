import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { db } from "../db";
import {
  owned,
  enqueue,
  task,
  freeScriptModel,
} from "../services/story-pipeline";
import { getPreviewUrl } from "../services/storage.service";
export function storyPipelineRouter(auth: RequestHandler) {
  const r = Router();
  r.use(auth);
  r.use((_q, s, n) => {
    s.set("Cache-Control", "private, no-store");
    n();
  });
  r.get("/:id", async (q, s) => {
    const id = z.string().uuid().parse(q.params.id);
    await owned(s.locals.user.id, id);
    const jobs = await db.query(
      "SELECT id,revision,kind,target,status,mock,cost,result,error,created_at FROM story_pipeline_jobs WHERE story_id=$1 ORDER BY created_at DESC LIMIT 300",
      [id],
    );
    const b = await db.query(
      "SELECT committed FROM story_testing_budget WHERE id=1",
    );
    const has = (...keys: string[]) => keys.every((k) => !!process.env[k]);
    const cost = (k: string) =>
      Number.isFinite(Number(process.env["STORY_COST_" + k])) &&
      Number(process.env["STORY_COST_" + k]) > 0;
    const voice =
      has("ELEVENLABS_API_KEY", "ELEVENLABS_MODEL", "ELEVENLABS_VOICE_ID") &&
      cost("VOICE");
    const image = has("FAL_KEY", "STORY_IMAGE_MODEL");
    s.json({
      liveEnabled: process.env.ENABLE_STORY_AI === "true",
      ready: {
        script:
          has("OPENROUTER_API_KEY") &&
          (() => {
            try {
              freeScriptModel();
              return true;
            } catch {
              return false;
            }
          })(),
        preview: voice,
        voice,
        character: image && cost("CHARACTER"),
        image: image && cost("IMAGE"),
        video: has("FAL_KEY") && cost("VIDEO"),
        lip: has("FAL_KEY", "STORY_LIP_MODEL") && cost("LIP"),
        music: has("FAL_KEY", "STORY_MUSIC_MODEL") && cost("MUSIC"),
      },
      committed: b.rows[0]?.committed,
      jobs: await Promise.all(
        jobs.rows.map(async (j) => ({
          ...j,
          url: j.result?.key ? await getPreviewUrl(j.result.key) : null,
          vttUrl: j.result?.vttKey
            ? await getPreviewUrl(j.result.vttKey)
            : null,
          subtitleUrl: j.result?.subtitleKey
            ? await getPreviewUrl(j.result.subtitleKey)
            : null,
        })),
      ),
    });
  });
  r.post("/:id", async (q, s) => {
    s.status(202).json(
      await enqueue(
        s.locals.user.id,
        z.string().uuid().parse(q.params.id),
        task.parse(q.body),
      ),
    );
  });
  r.post("/:id/reconcile/:job", async (q, s) => {
    const id = z.string().uuid().parse(q.params.id);
    await owned(s.locals.user.id, id);
    z.object({ acknowledge: z.literal(true) }).parse(q.body);
    const a = await db.query(
      "UPDATE story_pipeline_jobs SET status='failed',error='Owner acknowledged ambiguous provider outcome; budget retained',updated_at=now() WHERE id=$1 AND story_id=$2 AND status='unknown' RETURNING id",
      [z.string().uuid().parse(q.params.job), id],
    );
    if (!a.rowCount) {
      s.status(409).json({ error: "Job is not awaiting reconciliation" });
      return;
    }
    s.json({ ok: true });
  });
  return r;
}

import { Router } from "express";
import { z } from "zod";
import { db } from "../db";
const router = Router();
const enabled = () =>
  process.env.LOCAL_AI_ENABLED === "true" &&
  process.env.NODE_ENV !== "production";
const uuid = z.string().uuid();
const unit = z.object({
  title: z.string().min(1).max(200),
  text: z.string().min(1).max(6000),
  illustration_prompt: z.string().min(1).max(2000),
});
const plan = z.object({
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(1000),
  beats: z.array(z.string().min(1)),
});
let busy = false;
async function tick() {
  if (busy || !enabled()) return;
  busy = true;
  let c: import("pg").PoolClient | undefined,
    locked = false;
  try {
    c = await db.connect();
    locked = (await c.query("SELECT pg_try_advisory_lock(73120519) AS ok"))
      .rows[0].ok;
    if (!locked) return;
    await c.query(
      "UPDATE storybooks SET status='cancelled',updated_at=now() WHERE cancel_requested AND status IN ('queued','running')",
    );
    // Give the existing Master Story queue priority.
    if (
      (
        await c.query(
          "SELECT 1 FROM master_story_jobs WHERE status IN ('queued','running') LIMIT 1",
        )
      ).rowCount
    )
      return;
    const j = (
      await c.query(
        "SELECT * FROM storybooks WHERE status IN ('queued','running') ORDER BY created_at LIMIT 1",
      )
    ).rows[0];
    if (!j) return;
    await c.query(
      "UPDATE storybooks SET status='running',updated_at=now() WHERE id=$1",
      [j.id],
    );
    try {
      const r = await fetch(
        `${process.env.AI_ENGINE_URL || "http://127.0.0.1:8000"}/api/storybooks/step`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: j.source,
            audience: j.audience,
            total: j.total,
            plan: j.plan,
            units: j.units,
          }),
          signal: AbortSignal.timeout(
            Number(process.env.AI_ENGINE_TIMEOUT || 3600000),
          ),
        },
      );
      if (!r.ok) throw Error("AI step failed");
      const data = await r.json();
      const p = j.plan || plan.parse(data.plan);
      if (p.beats.length !== j.total) throw Error("Invalid plan");
      const units = j.plan ? [...j.units, unit.parse(data.unit)] : j.units;
      await c.query(
        "UPDATE storybooks SET plan=CASE WHEN cancel_requested THEN plan ELSE $2::jsonb END,units=CASE WHEN cancel_requested THEN units ELSE $3::jsonb END,status=CASE WHEN cancel_requested THEN 'cancelled' ELSE $4 END,updated_at=now() WHERE id=$1",
        [
          j.id,
          JSON.stringify(p),
          JSON.stringify(units),
          units.length === j.total ? "completed" : "running",
        ],
      );
    } catch (e) {
      console.error(e);
      await c.query(
        "UPDATE storybooks SET status=CASE WHEN cancel_requested THEN 'cancelled' ELSE 'failed' END,error='AI step failed; check logs and retry',updated_at=now() WHERE id=$1",
        [j.id],
      );
    }
  } catch (e) {
    console.error("Storybook worker", e);
  } finally {
    if (c) {
      try {
        if (locked) await c.query("SELECT pg_advisory_unlock(73120519)");
        c.release();
      } catch {
        c.release(true);
      }
    }
    busy = false;
  }
}
setInterval(() => void tick(), 3000).unref();
router.use((_q, s, n) => {
  s.set("Cache-Control", "private, no-store");
  if (s.locals.user.role !== "owner") {
    s.status(403).json({ error: "Owner access required" });
    return;
  }
  n();
});
router.get("/", async (_q, s) => {
  try {
    const r = await db.query(
      "SELECT id,source_id,source_revision,audience,total,status,plan->>'title' AS title,jsonb_array_length(units) AS completed,error,cancel_requested FROM storybooks WHERE owner=$1 ORDER BY created_at DESC LIMIT 100",
      [s.locals.user.id],
    );
    s.json(r.rows);
  } catch {
    s.status(500).json({ error: "Unable to load books" });
  }
});
router.post("/", async (q, s) => {
  try {
    if (!enabled()) {
      s.status(503).json({ error: "Local AI disabled" });
      return;
    }
    const v = z
      .object({
        source_id: uuid.optional(),
        source_text: z.string().max(4000).default(""),
        source_reference: z.string().max(300).default(""),
        story_mode: z
          .enum(["faithful", "framed", "creative"])
          .default("faithful"),
        framing: z.string().max(500).default(""),
        audience: z.enum(["1-4", "5-9", "10-13"]),
        total: z.number().int().min(4).max(24),
      })
      .safeParse(q.body);
    if (!v.success) {
      s.status(400).json({ error: "Invalid settings" });
      return;
    }
    const d = v.data;
    if (!d.source_id && !d.source_text.trim()) {
      s.status(400).json({ error: "Select a story or enter your own source" });
      return;
    }
    const extra = {
      story_mode: d.story_mode,
      framing: d.framing,
      ...(d.source_text
        ? { source_text: d.source_text, original_story: d.source_text }
        : {}),
      ...(d.source_reference ? { source_reference: d.source_reference } : {}),
    };
    const r = d.source_id
      ? await db.query(
          "INSERT INTO storybooks(owner,source_id,source_revision,source,audience,total) SELECT user_id,id,revision,story || $5::jsonb,$3,$4 FROM master_stories WHERE id=$1 AND user_id=$2 RETURNING id",
          [
            d.source_id,
            s.locals.user.id,
            d.audience,
            d.total,
            JSON.stringify(extra),
          ],
        )
      : await db.query(
          "INSERT INTO storybooks(owner,source_revision,source,audience,total) VALUES($1,0,$2,$3,$4) RETURNING id",
          [
            s.locals.user.id,
            JSON.stringify({
              title: "Own story",
              synopsis: "",
              full_story: d.source_text,
              original_story: d.source_text,
              source_text: d.source_text,
              source_reference: d.source_reference,
              story_mode: d.story_mode,
              framing: d.framing,
              moral: "",
              language: "English",
              characters: [],
              factual_review_required: d.story_mode !== "creative",
            }),
            d.audience,
            d.total,
          ],
        );
    s.status(r.rowCount ? 202 : 404).json(
      r.rows[0] || { error: "Source not found" },
    );
  } catch {
    s.status(500).json({ error: "Unable to queue book" });
  }
});
router.get("/:id", async (q, s) => {
  try {
    if (!uuid.safeParse(q.params.id).success) {
      s.status(400).json({ error: "Invalid ID" });
      return;
    }
    const r = await db.query(
      "SELECT id,source_id,source_revision,audience,total,status,plan,units,revision,error,source FROM storybooks WHERE id=$1 AND owner=$2",
      [q.params.id, s.locals.user.id],
    );
    s.status(r.rowCount ? 200 : 404).json(
      r.rows[0] || { error: "Book not found" },
    );
  } catch {
    s.status(500).json({ error: "Unable to load book" });
  }
});
router.post("/:id/:operation", async (q, s) => {
  try {
    if (
      !uuid.safeParse(q.params.id).success ||
      !["cancel", "retry"].includes(q.params.operation)
    ) {
      s.status(400).json({ error: "Invalid operation" });
      return;
    }
    const sql =
      q.params.operation === "cancel"
        ? "UPDATE storybooks SET cancel_requested=true,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END WHERE id=$1 AND owner=$2 AND status IN ('queued','running')"
        : "UPDATE storybooks SET cancel_requested=false,status='queued',error=NULL WHERE id=$1 AND owner=$2 AND status IN ('failed','cancelled')";
    const r = await db.query(sql, [q.params.id, s.locals.user.id]);
    s.status(r.rowCount ? 200 : 409).json(
      r.rowCount ? { ok: true } : { error: "Operation unavailable" },
    );
  } catch {
    s.status(500).json({ error: "Operation failed" });
  }
});
router.put("/:id", async (q, s) => {
  try {
    const v = z
      .object({
        revision: z.number().int().nonnegative(),
        plan,
        units: z.array(unit).min(4).max(24),
      })
      .safeParse(q.body);
    if (
      !v.success ||
      !uuid.safeParse(q.params.id).success ||
      v.data.plan.beats.length !== v.data.units.length
    ) {
      s.status(400).json({ error: "Invalid book" });
      return;
    }
    const r = await db.query(
      "UPDATE storybooks SET plan=$3,units=$4,revision=revision+1,updated_at=now() WHERE id=$1 AND owner=$2 AND revision=$5 AND status='completed' AND total=$6 RETURNING revision",
      [
        q.params.id,
        s.locals.user.id,
        JSON.stringify(v.data.plan),
        JSON.stringify(v.data.units),
        v.data.revision,
        v.data.units.length,
      ],
    );
    s.status(r.rowCount ? 200 : 409).json(
      r.rows[0] || { error: "Book changed; reopen before saving" },
    );
  } catch {
    s.status(500).json({ error: "Save failed" });
  }
});
export default router;

import { db } from "../db";
import { CreditError } from "./credit.service";
import { getPreviewUrl, uploadFile } from "./storage.service";
import { fal } from "@fal-ai/client";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegStatic from "ffmpeg-static";
import { z } from "zod";
const run = promisify(execFile);
const kinds = [
  "script",
  "character",
  "image",
  "voice",
  "video",
  "lip",
  "music",
  "export",
  "preview",
] as const;
export const task = z.object({
  kind: z.enum(kinds),
  target: z.string().max(100),
  revision: z.number().int().nonnegative(),
  mock: z.boolean().default(true),
  provider: z.literal("elevenlabs").default("elevenlabs"),
  voice: z.string().max(100).default(""),
  confirm: z.boolean().default(false),
  assistantQuery: z.string().max(10000).optional(),
  visual: z.enum(["direct", "reference", "economy"]).default("direct"),
});
type Task = z.infer<typeof task>;
const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new CreditError("Missing server configuration: " + k, 503);
  return v;
};
const price = (k: string) => {
  const v = Number(env("STORY_COST_" + k.toUpperCase()));
  if (!Number.isFinite(v) || v <= 0)
    throw new CreditError("Invalid configured price for " + k, 503);
  return v;
};
export function freeScriptModel() {
  const model = process.env.OPENROUTER_MODEL || "openrouter/free";
  if (
    model !== "openrouter/free" &&
    !/^[a-z0-9_.-]+\/[a-z0-9_.-]+:free$/i.test(model)
  )
    throw new CreditError(
      "Only free OpenRouter models are allowed for scripts",
      503,
    );
  return model;
}
export async function owned(user: string, id: string) {
  const r = await db.query(
    "SELECT s.*,p.title,p.prompt FROM story_projects s JOIN projects p ON p.id=s.id JOIN users u ON u.id=p.user_id WHERE s.id=$1 AND p.user_id=$2 AND u.role='owner' AND u.verified",
    [id, user],
  );
  if (!r.rowCount)
    throw new CreditError("Story not found or owner access required", 404);
  return r.rows[0];
}
export async function enqueue(user: string, id: string, t: Task) {
  if (t.kind === "script")
    throw new CreditError(
      "Script generation is disabled. Enter video prompts in Create.",
      400,
    );
  const s = await owned(user, id);
  if (s.revision !== t.revision)
    throw new CreditError("Save and reload story first", 409);
  if (!t.mock && process.env.ENABLE_STORY_AI !== "true" && t.kind !== "export")
    throw new CreditError("Live story AI disabled", 403);
  const scene = s.scenes.find((x: any) => x.id === t.target),
    character = s.characters.find((x: any) => x.id === t.target);
  if (
    (["image", "voice", "video", "lip"].includes(t.kind) && !scene) ||
    (t.kind === "character" && !character)
  )
    throw new CreditError("Invalid target", 400);
  const lines =
    scene && !t.mock && ["voice", "lip"].includes(t.kind)
      ? speechLines(s, scene, t.voice)
      : [];
  if (t.kind === "lip" && !t.mock && (lines.length !== 1 || !lines[0].speaker))
    throw new CreditError(
      "Lip sync requires one speaking character and no narration",
      400,
    );
  if (t.kind === "voice" && !t.mock && !lines.length)
    throw new CreditError("No speech configured", 400);
  if (!t.mock && t.kind !== "export") {
    if (
      t.kind === "image" &&
      t.visual === "reference" &&
      scene.characterIds.length
    )
      env("STORY_REFERENCE_MODEL");
    if (["voice", "preview"].includes(t.kind)) {
      env("ELEVENLABS_API_KEY");
      env("ELEVENLABS_MODEL");
      env("ELEVENLABS_VOICE_ID");
    }
    if (["character", "image", "video", "lip", "music"].includes(t.kind))
      env("FAL_KEY");
    if (t.kind === "lip") env("STORY_LIP_MODEL");
    if (t.kind === "music") env("STORY_MUSIC_MODEL");
    if (["character", "image"].includes(t.kind)) env("STORY_IMAGE_MODEL");
  }
  const cost =
    t.mock ||
    t.kind === "export" ||
    (t.kind === "video" &&
      (t.visual === "economy" ||
        s.config.quality === "economy" ||
        (s.config.quality === "hybrid" && !scene.animated)))
      ? 0
      : price(t.kind === "preview" ? "voice" : t.kind) *
        (t.kind === "video" || t.kind === "lip"
          ? scene.duration
          : t.kind === "voice"
            ? Math.max(1, lines.length)
            : 1);
  if (!t.mock && cost > 0 && !t.confirm)
    throw new CreditError("Paid generation requires confirmation", 400);
  const lookup = { story_id: id, revision: t.revision, mock: t.mock };
  if (t.kind === "export") {
    if (!s.scenes.length) throw new CreditError("No scenes", 400);
    for (const sc of s.scenes) {
      if (!(await asset(lookup, "video", sc.id)))
        throw new CreditError("Missing clip: " + sc.title, 400);
    }
  }
  if (
    !t.mock &&
    t.kind === "video" &&
    (t.visual !== "direct" ||
      s.config.quality === "economy" ||
      (s.config.quality === "hybrid" && !scene.animated)) &&
    !(await asset(lookup, "image", scene.id))
  )
    throw new CreditError("Generate scene image first", 400);
  if (!t.mock && t.kind === "image" && t.visual === "reference")
    for (const cid of scene.characterIds)
      if (!(await asset(lookup, "character", cid)))
        throw new CreditError("Generate character references first", 400);
  if (
    !t.mock &&
    t.kind === "lip" &&
    (!(await asset(lookup, "video", scene.id)) ||
      !(await asset(lookup, "voice", scene.id)))
  )
    throw new CreditError("Generate video and voice first", 400);
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT id FROM story_testing_budget WHERE id=1 FOR UPDATE");
    const existing = await c.query(
      "SELECT id FROM story_pipeline_jobs WHERE story_id=$1 AND status IN ('queued','running','unknown')",
      [id],
    );
    if (existing.rowCount)
      throw new CreditError("A story task is already active", 409);
    const cap = Math.min(2, Number(process.env.STORY_TOTAL_BUDGET_USD || 2));
    if (!Number.isFinite(cap) || cap < 0) throw new Error("Invalid budget");
    const b = await c.query(
      "UPDATE story_testing_budget SET committed=committed+$1 WHERE id=1 AND committed+$1<=$2 RETURNING committed",
      [cost, cap],
    );
    if (!b.rowCount)
      throw new CreditError("Cumulative story testing budget exhausted", 429);
    const j = await c.query(
      "INSERT INTO story_pipeline_jobs(story_id,user_id,revision,kind,target,payload,mock,cost) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
      [
        id,
        user,
        t.revision,
        t.kind,
        t.target,
        JSON.stringify({ story: s, task: t }),
        t.mock,
        cost,
      ],
    );
    await c.query("COMMIT");
    return j.rows[0];
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
async function bytes(url: string, provider = false) {
  const u = new URL(url);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    (provider &&
      !(u.hostname === "fal.media" || u.hostname.endsWith(".fal.media")))
  )
    throw new Error("Invalid asset URL");
  const r = await fetch(u, {
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
  if (!r.ok || !r.body) throw new Error("Asset download failed");
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const chunk of r.body as any) {
    n += chunk.length;
    if (n > 100 * 1024 * 1024) throw new Error("Asset too large");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
async function json(
  url: string,
  headers: Record<string, string>,
  body: unknown,
) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(
      url.includes("openrouter.ai") ? 240000 : 120000,
    ),
  }).catch((e) => {
    if (e instanceof Error && ["TimeoutError", "AbortError"].includes(e.name))
      throw new Error(
        "AI provider timed out. Try a shorter request or another free model.",
      );
    throw e;
  });
  if (r.status === 429)
    throw new Error("Provider rate limit reached. Try again later.");
  if (!r.ok) {
    const detail = await r.json().catch(() => null);
    const message =
      typeof detail?.error?.message === "string"
        ? detail.error.message.slice(0, 500)
        : "Provider request failed";
    throw new Error("Provider HTTP " + r.status + ": " + message);
  }
  return r.json();
}
async function ff(args: string[]) {
  await run(
    process.env.FFMPEG_PATH || ffmpegStatic || "ffmpeg",
    ["-nostdin", "-y", "-threads", "2", ...args],
    { timeout: 600000, maxBuffer: 1024 * 1024 },
  );
}
async function asset(j: any, kind: string, target: string) {
  const r = await db.query(
    "SELECT result FROM story_pipeline_jobs WHERE story_id=$1 AND revision=$2 AND kind=$3 AND target=$4 AND mock=$5 AND status='completed' ORDER BY created_at DESC LIMIT 1",
    [j.story_id, j.revision, kind, target, j.mock],
  );
  return r.rows[0]?.result?.key as string | undefined;
}
async function store(j: any, b: Buffer, ext: string, type: string) {
  return uploadFile(
    `users/${j.user_id}/stories/${j.story_id}/${j.id}.${ext}`,
    b,
    type,
  );
}
async function falOutput(
  endpoint: string,
  input: Record<string, unknown>,
  field: string,
) {
  fal.config({ credentials: env("FAL_KEY") });
  const r = await fal.subscribe(endpoint, { input });
  const d = r.data as any;
  if (d.has_nsfw_concepts?.some(Boolean)) throw new Error("Unsafe result");
  const value = d[field];
  const url = Array.isArray(value) ? value[0]?.url : value?.url;
  if (!url) throw new Error("Provider output missing");
  return bytes(url, true);
}
// Dialogue convention: one Name: speech line per speaker. Unlabelled dialogue uses the sole assigned character.
function speechLines(
  s: any,
  sc: any,
  override: string,
): { text: string; voice: string; speaker: string }[] {
  const lines: { text: string; voice: string; speaker: string }[] = [];
  if (s.config.narration && sc.narration.trim())
    lines.push({ text: sc.narration, voice: override, speaker: "" });
  if (s.config.dialogue)
    for (const line of sc.dialogue
      .split(/\n/)
      .map((x: string) => x.trim())
      .filter(Boolean)) {
      const i = line.indexOf(":");
      const chars = s.characters.filter((c: any) =>
        sc.characterIds.includes(c.id),
      );
      const c =
        i >= 0
          ? chars.find(
              (c: any) =>
                c.name.toLowerCase() === line.slice(0, i).trim().toLowerCase(),
            )
          : chars.length === 1
            ? chars[0]
            : undefined;
      if (!c)
        throw new CreditError(
          "Dialogue must identify an assigned character: Name: speech",
          400,
        );
      const text = i >= 0 ? line.slice(i + 1).trim() : line;
      if (text) lines.push({ text, voice: c.voice || override, speaker: c.id });
    }
  return lines;
}
async function speak(text: string, voice: string, language: string) {
  const model =
    language === "Tamil"
      ? process.env.ELEVENLABS_TAMIL_MODEL || "eleven_v3"
      : env("ELEVENLABS_MODEL");
  const r = await fetch(
    "https://api.elevenlabs.io/v1/text-to-speech/" +
      encodeURIComponent(voice || env("ELEVENLABS_VOICE_ID")) +
      "?output_format=mp3_44100_128",
    {
      method: "POST",
      headers: {
        "xi-api-key": env("ELEVENLABS_API_KEY"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text, model_id: model }),
      signal: AbortSignal.timeout(120000),
    },
  );
  if (!r.ok) throw new Error("ElevenLabs HTTP " + r.status);
  return Buffer.from(await r.arrayBuffer());
}
async function execute(j: any) {
  const { story: s, task: t } = j.payload;
  if (t.provider === "azure")
    throw new Error("Azure tasks are no longer supported");
  const sc = s.scenes.find((x: any) => x.id === j.target),
    ch = s.characters.find((x: any) => x.id === j.target);
  const dir = await mkdtemp(join(tmpdir(), "story-"));
  const f = (name: string) => join(dir, name);
  const [w, h] =
    s.config.aspectRatio === "9:16"
      ? [480, 854]
      : s.config.aspectRatio === "1:1"
        ? [480, 480]
        : [854, 480];
  try {
    if (j.kind === "script") {
      if (j.mock) {
        const characters = [
          {
            id: randomUUID(),
            name: "Main character",
            description: "Storybook protagonist",
            voice: "",
          },
        ];
        const scenes = Array.from(
          { length: Math.floor(s.config.duration / s.config.sceneDuration) },
          (_, i) => ({
            id: randomUUID(),
            title: `Scene ${i + 1}`,
            duration: s.config.sceneDuration,
            imagePrompt: t.assistantQuery || s.prompt || s.title,
            videoPrompt: "Slow camera movement",
            narration: s.config.narration ? `Scene ${i + 1}` : "",
            dialogue: "",
            characterIds: [characters[0].id],
            animated: s.config.quality === "full",
          }),
        );
        return {
          script: t.assistantQuery || s.prompt || s.title,
          characters,
          scenes,
        };
      }
      const assistant = j.payload.task.assistantQuery;
      const r = await json(
        "https://openrouter.ai/api/v1/chat/completions",
        { Authorization: "Bearer " + env("OPENROUTER_API_KEY") },
        {
          model: freeScriptModel(),
          provider: { require_parameters: true },
          max_tokens: Math.min(
            16000,
            Math.max(
              4096,
              Math.ceil(s.config.duration / s.config.sceneDuration) * 900 +
                3000,
            ),
          ),
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "Return JSON with script string, characters array (id UUID,name,description,voice), scenes array (id UUID,title,duration 5 or 10,imagePrompt,videoPrompt,narration,dialogue,characterIds UUID array,animated boolean). Respect total duration and language. If a script is supplied, preserve its meaning and wording where possible; otherwise create a scene plan from the idea. If narration is false leave narration empty. If dialogue is false leave dialogue empty. If both are false produce visual-only scenes. Label invented historical dialogue. Keep speech short enough for each scene. Dialogue must use one Name: speech line per assigned character. For lip sync use a single speaker and no narration. Leave voice IDs empty.",
            },
            {
              role: "user",
              content: JSON.stringify({
                title: s.title,
                topic: assistant || s.prompt,
                script: assistant ? "" : s.script,
                config: s.config,
              }),
            },
          ],
        },
      );
      const choice = r?.choices?.[0];
      const content = choice?.message?.content;
      if (choice?.finish_reason === "length")
        throw new Error(
          "Free AI model reached its output token limit. Try a shorter story or another free model.",
        );
      if (typeof content !== "string" || !content.trim())
        throw new Error(
          "Free AI model returned no answer. Try another free model or retry later.",
        );
      let result: unknown;
      try {
        result = JSON.parse(content);
      } catch {
        throw new Error(
          "AI model returned invalid JSON. Try another free model.",
        );
      }
      if (!result || typeof result !== "object" || Array.isArray(result))
        throw new Error(
          "AI model did not return a story object. Try another free model.",
        );
      const validated = z
        .object({
          script: z.string().max(30000),
          characters: z
            .array(
              z.object({
                id: z.string().uuid(),
                name: z.string().min(1).max(100),
                description: z.string().max(2000),
                voice: z.string().max(200),
              }),
            )
            .max(20),
          scenes: z
            .array(
              z.object({
                id: z.string().uuid(),
                title: z.string().min(1).max(200),
                duration: z.union([z.literal(5), z.literal(10)]),
                imagePrompt: z.string().max(2000),
                videoPrompt: z.string().max(2000),
                narration: z.string().max(2000),
                dialogue: z.string().max(2000),
                characterIds: z.array(z.string().uuid()),
                animated: z.boolean(),
              }),
            )
            .max(60),
        })
        .parse(result);
      if (
        validated.scenes.reduce((n, x) => n + x.duration, 0) > s.config.duration
      )
        throw new Error("Generated script exceeds duration");
      const ids = new Set(validated.characters.map((c) => c.id));
      if (
        ids.size !== validated.characters.length ||
        new Set(validated.scenes.map((c) => c.id)).size !==
          validated.scenes.length ||
        validated.scenes.some((c) => c.characterIds.some((id) => !ids.has(id)))
      )
        throw new Error("Invalid generated character references");
      return validated;
    }
    if (j.kind === "character" || j.kind === "image") {
      let b: Buffer;
      if (j.mock) {
        await ff([
          "-f",
          "lavfi",
          "-i",
          `color=c=0x586a88:s=${w}x${h}`,
          "-frames:v",
          "1",
          "-update",
          "1",
          f("image.png"),
        ]);
        b = await readFile(f("image.png"));
      } else {
        const refs: string[] = [];
        if (sc && t.visual === "reference")
          for (const id of sc.characterIds) {
            const key = await asset(j, "character", id);
            if (!key)
              throw new Error("Generate all character references first");
            refs.push(await getPreviewUrl(key));
          }
        const prompt = [
          s.config.style,
          ch?.description || sc?.imagePrompt,
          ...(sc
            ? s.characters
                .filter((c: any) => sc.characterIds.includes(c.id))
                .map((c: any) => c.description)
            : []),
        ].join(". ");
        b = await falOutput(
          env(refs.length ? "STORY_REFERENCE_MODEL" : "STORY_IMAGE_MODEL"),
          {
            prompt,
            ...(refs.length
              ? { image_urls: refs }
              : { image_size: { width: w, height: h } }),
            enable_safety_checker: true,
          },
          "images",
        );
      }
      return store(j, b, "png", "image/png");
    }
    if (j.kind === "preview") {
      if (j.mock) {
        await ff([
          "-f",
          "lavfi",
          "-i",
          "anullsrc=r=44100:cl=stereo",
          "-t",
          "2",
          f("preview.mp3"),
        ]);
        return store(j, await readFile(f("preview.mp3")), "mp3", "audio/mpeg");
      }
      return store(
        j,
        await speak(
          s.config.language === "Tamil"
            ? "வணக்கம். இது ஒரு கதை."
            : "Hello. Let me tell you a story.",
          t.voice,
          s.config.language,
        ),
        "mp3",
        "audio/mpeg",
      );
    }
    if (j.kind === "voice" || j.kind === "music") {
      let b: Buffer;
      const text = [
        s.config.narration ? sc?.narration : "",
        s.config.dialogue ? sc?.dialogue : "",
      ]
        .filter(Boolean)
        .join(" ");
      if (j.mock) {
        await ff([
          "-f",
          "lavfi",
          "-i",
          "anullsrc=r=44100:cl=stereo",
          "-t",
          String(sc?.duration || s.config.duration),
          f("audio.mp3"),
        ]);
        b = await readFile(f("audio.mp3"));
      } else if (j.kind === "music") {
        b = await falOutput(
          env("STORY_MUSIC_MODEL"),
          {
            prompt: `Instrumental background music, no vocals, ${s.title}`,
            duration: s.config.duration,
          },
          "audio",
        );
      } else {
        const lines = speechLines(s, sc, t.voice);
        for (const [i, line] of lines.entries()) {
          await writeFile(
            f(`speech${i}.mp3`),
            await speak(line.text, line.voice, s.config.language),
          );
          await ff([
            "-i",
            f(`speech${i}.mp3`),
            "-ar",
            "44100",
            "-ac",
            "2",
            f(`speech${i}.wav`),
          ]);
        }
        await writeFile(
          f("speech.txt"),
          lines.map((_, i) => `file 'speech${i}.wav'`).join("\n"),
        );
        await ff([
          "-f",
          "concat",
          "-safe",
          "1",
          "-i",
          f("speech.txt"),
          f("audio.mp3"),
        ]);
        b = await readFile(f("audio.mp3"));
      }
      return store(j, b, "mp3", "audio/mpeg");
    }
    if (j.kind === "video" || j.kind === "lip") {
      const still =
        t.visual === "economy" ||
        s.config.quality === "economy" ||
        (s.config.quality === "hybrid" && !sc.animated);
      const prompt = [
        s.config.style,
        sc.videoPrompt || sc.imagePrompt,
        ...s.characters
          .filter((c: any) => sc.characterIds.includes(c.id))
          .map((c: any) => `${c.name}: ${c.description}`),
      ].join(". ");
      let b: Buffer;
      if (j.kind === "lip" && !j.mock) {
        const video = await asset(j, "video", sc.id),
          audio = await asset(j, "voice", sc.id);
        if (!video || !audio) throw new Error("Generate video and voice first");
        b = await falOutput(
          env("STORY_LIP_MODEL"),
          {
            video_url: await getPreviewUrl(video),
            audio_url: await getPreviewUrl(audio),
          },
          "video",
        );
      } else if (j.mock || still) {
        const image = await asset(j, "image", sc.id);
        if (image) {
          await writeFile(f("image"), await bytes(await getPreviewUrl(image)));
        } else if (j.mock) {
          await ff([
            "-f",
            "lavfi",
            "-i",
            `color=c=0x586a88:s=${w}x${h}`,
            "-frames:v",
            "1",
            "-update",
            "1",
            f("image.png"),
          ]);
        } else throw new Error("Generate scene image first for economy mode");
        await ff([
          "-loop",
          "1",
          "-i",
          f(image ? "image" : "image.png"),
          "-vf",
          `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
          "-t",
          String(sc.duration),
          "-r",
          "24",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          f("clip.mp4"),
        ]);
        b = await readFile(f("clip.mp4"));
      } else {
        const common = {
          prompt,
          duration: String(sc.duration),
          resolution: "480p",
          enable_prompt_expansion: false,
          enable_safety_checker: true,
        };
        if (t.visual === "reference") {
          const image = await asset(j, "image", sc.id);
          if (!image) throw new Error("Generate reference scene image first");
          b = await falOutput(
            "fal-ai/wan-25-preview/image-to-video",
            { ...common, image_url: await getPreviewUrl(image) },
            "video",
          );
        } else
          b = await falOutput(
            "fal-ai/wan-25-preview/text-to-video",
            { ...common, aspect_ratio: s.config.aspectRatio },
            "video",
          );
      }
      return store(j, b, "mp4", "video/mp4");
    }
    if (j.kind === "export") {
      if (!s.scenes.length) throw new Error("No scenes");
      let offset = 0;
      const subtitles: string[] = [];
      const stamp = (n: number) =>
        new Date(n * 1000).toISOString().slice(11, 23).replace(".", ",");
      for (const [i, scene] of s.scenes.entries()) {
        const key =
          (s.config.lipSync ? await asset(j, "lip", scene.id) : undefined) ||
          (await asset(j, "video", scene.id));
        if (!key) throw new Error("Missing clip: " + scene.title);
        await writeFile(f(`v${i}`), await bytes(await getPreviewUrl(key)));
        const voice = await asset(j, "voice", scene.id);
        if (voice)
          await writeFile(f(`a${i}`), await bytes(await getPreviewUrl(voice)));
        await ff([
          "-i",
          f(`v${i}`),
          ...(voice
            ? ["-i", f(`a${i}`)]
            : ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo"]),
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-vf",
          `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,tpad=stop_mode=clone:stop_duration=10${s.config.fade ? ",fade=t=in:st=0:d=0.25,fade=t=out:st=" + (scene.duration - 0.25) + ":d=0.25" : ""}`,
          "-af",
          "apad",
          "-t",
          String(scene.duration),
          "-r",
          "24",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-ar",
          "44100",
          "-ac",
          "2",
          f(`clip${i}.mp4`),
        ]);
        subtitles.push(
          `${i + 1}\n${stamp(offset)} --> ${stamp(offset + scene.duration)}\n${[s.config.narration ? scene.narration : "", s.config.dialogue ? scene.dialogue : ""].filter(Boolean).join(" ")}\n`,
        );
        offset += scene.duration;
      }
      await writeFile(
        f("list.txt"),
        s.scenes.map((_: any, i: number) => `file 'clip${i}.mp4'`).join("\n"),
      );
      await ff([
        "-f",
        "concat",
        "-safe",
        "1",
        "-i",
        f("list.txt"),
        "-c",
        "copy",
        f("joined.mp4"),
      ]);
      const music = s.config.music
        ? await asset(j, "music", "project")
        : undefined;
      if (music) {
        await writeFile(f("music"), await bytes(await getPreviewUrl(music)));
        await ff([
          "-i",
          f("joined.mp4"),
          "-stream_loop",
          "-1",
          "-i",
          f("music"),
          "-filter_complex",
          `[1:a]volume=${s.config.musicVolume ?? 0.12}[m];[0:a][m]amix=inputs=2:duration=first:normalize=0[a]`,
          "-map",
          "0:v",
          "-map",
          "[a]",
          "-c:v",
          "copy",
          "-c:a",
          "aac",
          f("final.mp4"),
        ]);
      } else await writeFile(f("final.mp4"), await readFile(f("joined.mp4")));
      const result = await store(
        j,
        await readFile(f("final.mp4")),
        "mp4",
        "video/mp4",
      );
      const vtt = s.config.subtitles
        ? await store(
            j,
            Buffer.from(
              "WEBVTT\n\n" +
                subtitles
                  .join("\n")
                  .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2"),
            ),
            "vtt",
            "text/vtt",
          )
        : undefined;
      const srt = s.config.subtitles
        ? await store(
            j,
            Buffer.from(subtitles.join("\n")),
            "srt",
            "application/x-subrip",
          )
        : undefined;
      return { ...result, subtitleKey: srt?.key, vttKey: vtt?.key };
    }
    throw new Error("Unknown task");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
let active = false;
const workerId = randomUUID();
export function startStoryWorker() {
  setInterval(async () => {
    if (active) return;
    active = true;
    let j: any;
    try {
      await db.query(
        "UPDATE story_pipeline_jobs SET status=CASE WHEN mock OR kind='export' THEN 'queued' ELSE 'unknown' END,error=CASE WHEN mock OR kind='export' THEN NULL ELSE 'Interrupted provider request; reconcile before retrying' END,worker_token=NULL,updated_at=now() WHERE status='running' AND updated_at<now()-interval '30 minutes'",
      );
      const r = await db.query(
        "UPDATE story_pipeline_jobs SET status='running',worker_token=$1,updated_at=now() WHERE id=(SELECT id FROM story_pipeline_jobs WHERE status='queued' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *",
        [workerId],
      );
      j = r.rows[0];
      if (!j) return;
      const heartbeat = setInterval(() => {
        void db
          .query(
            "UPDATE story_pipeline_jobs SET updated_at=now() WHERE id=$1 AND worker_token=$2 AND status='running'",
            [j.id, workerId],
          )
          .catch(() => {});
      }, 30000);
      let result;
      try {
        result = await execute(j);
      } finally {
        clearInterval(heartbeat);
      }
      await db.query(
        "UPDATE story_pipeline_jobs SET status='completed',result=$2,updated_at=now() WHERE id=$1 AND worker_token=$3 AND status='running'",
        [j.id, JSON.stringify(result), workerId],
      );
    } catch (e) {
      if (j)
        await db
          .query(
            "UPDATE story_pipeline_jobs SET status=CASE WHEN mock OR kind IN ('export','script') THEN 'failed' ELSE 'unknown' END,error=$2,updated_at=now() WHERE id=$1 AND worker_token=$3 AND status='running'",
            [
              j.id,
              e instanceof Error ? e.message.slice(0, 300) : "Task failed",
              workerId,
            ],
          )
          .catch(() => {});
    } finally {
      active = false;
    }
  }, 3000).unref();
}

"use client";
import { useEffect, useState } from "react";
import StudioShell from "../components/studio-shell";
import { request, field, action, panel, message } from "../lib/studio";
type Character = {
  id: string;
  name: string;
  age: string;
  role: string;
  personality: string;
  appearance: string;
  skin_tone: string;
  clothing: string;
  voice: string;
  reference_prompt: string;
};
type Dialogue = { character_id: string; text: string; emotion: string };
type Scene = {
  scene_number: number;
  title: string;
  duration_seconds: number;
  location: string;
  characters: string[];
  action: string;
  camera: string;
  lighting: string;
  emotion: string;
  dialogues: Dialogue[];
  narration: string;
  background_music: string;
  sound_effects: string[];
  visual_prompt: string;
  transition: string;
};
type Story = {
  original_story?: string;
  source_text?: string;
  source_reference?: string;
  story_mode?: string;
  title: string;
  synopsis: string;
  opening_hook: string;
  moral: string;
  full_story: string;
  audience: string;
  language: string;
  characters: Character[];
  scenes: Scene[];
  publishing: {
    youtube_title: string;
    description: string;
    hashtags: string[];
    thumbnail_prompt: string;
    shorts_hooks: string[];
  };
  factual_review_required: boolean;
};
type Saved = {
  id: string;
  revision: number;
  story: Story;
  config?: { duration_seconds: number; narration_enabled: boolean };
};
type Summary = { id: string; title: string; updated_at: string };
function Edit({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-sm text-slate-300">{label}</span>
      <textarea
        rows={value.length > 120 ? 5 : 2}
        className={field}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
async function waitJob<T>(path: string, body: unknown): Promise<T> {
  const { jobId } = await request<{ jobId: string }>(path, "POST", body);
  for (let i = 0; i < 1800; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const job = await request<{ status: string; result?: T; error?: string }>(
      "/master-stories/jobs/" + jobId,
    );
    if (job.status === "completed") return job.result as T;
    if (job.status === "cancelled") throw new Error("Generation cancelled");
    if (job.status === "failed")
      throw new Error(job.error || "Generation failed");
  }
  throw new Error("Polling timed out; check saved stories before retrying.");
}
const tabs = [
  "Overview",
  "Original Story",
  "Script",
  "Characters",
  "Scenes",
  "Publishing",
] as const;
export default function MasterStories() {
  const [mode, setMode] = useState("faithful"),
    [sourceText, setSourceText] = useState(""),
    [reference, setReference] = useState(""),
    [framing, setFraming] = useState("");

  const [topic, setTopic] = useState(""),
    [audience, setAudience] = useState("5-9"),
    [duration, setDuration] = useState(24),
    [kind, setKind] = useState("fiction"),
    [genre, setGenre] = useState("Adventure"),
    [style, setStyle] = useState("Cinematic 3D animation"),
    [narration, setNarration] = useState(true),
    [items, setItems] = useState<Summary[]>([]),
    [saved, setSaved] = useState<Saved | null>(null),
    [draft, setDraft] = useState<Story | null>(null),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState(""),
    [tab, setTab] = useState<(typeof tabs)[number]>("Overview");
  async function refresh() {
    setItems(await request<Summary[]>("/master-stories"));
  }
  useEffect(() => {
    refresh().catch((e) => setStatus(message(e)));
  }, []);
  const [jobs, setJobs] = useState<
    {
      id: string;
      kind: string;
      status: string;
      completed: number;
      total: number;
      error?: string;
      cancel_requested: boolean;
    }[]
  >([]);
  useEffect(() => {
    let active = true;
    async function poll() {
      try {
        const rows = await request<typeof jobs>("/master-stories/jobs");
        if (active) setJobs(rows);
      } catch (e) {
        if (active) setStatus(message(e));
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  const [versions, setVersions] = useState<
      { revision: number; saved_at: string; story: Story }[]
    >([]),
    [preview, setPreview] = useState<number | null>(null),
    [report, setReport] = useState<{
      revision: number;
      valid: boolean;
      errors: string[];
      warnings: string[];
    } | null>(null);
  const dirty =
    !!saved && JSON.stringify(saved.story) !== JSON.stringify(draft);
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  function show(v: Saved) {
    setSaved(v);
    setDraft(v.story);
    setVersions([]);
    setPreview(null);
    setReport(null);
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setStatus("");
    try {
      await fn();
    } catch (e) {
      setStatus(message(e));
    } finally {
      setBusy(false);
    }
  }
  function change(p: Partial<Story>) {
    setDraft((s) => (s ? { ...s, ...p } : s));
  }
  function character(i: number, p: Partial<Character>) {
    setDraft((s) =>
      s
        ? {
            ...s,
            characters: s.characters.map((c, j) =>
              i === j ? { ...c, ...p } : c,
            ),
          }
        : s,
    );
  }
  function scene(i: number, p: Partial<Scene>) {
    setDraft((s) =>
      s
        ? {
            ...s,
            scenes: s.scenes.map((c, j) => (i === j ? { ...c, ...p } : c)),
          }
        : s,
    );
  }
  async function regenerateItem(kind: "scene" | "character", i: number) {
    if (!saved || dirty) {
      setStatus("Save your changes before regenerating.");
      return;
    }
    const instruction = window.prompt(
      "How should AI improve this item?",
      "Improve clarity and consistency",
    );
    if (instruction === null) return;
    await run(async () => {
      setStatus("Generating replacement locally…");
      const body = { kind, index: i, instruction, revision: saved.revision };
      const path = "/master-stories/" + saved.id + "/regenerate";
      if (kind === "scene") scene(i, await waitJob<Scene>(path, body));
      else character(i, await waitJob<Character>(path, body));
      setStatus("Replacement ready. Review and save changes.");
    });
  }
  function allowSwitch() {
    return !dirty || window.confirm("Discard unsaved edits?");
  }
  const total = draft?.scenes.reduce((a, s) => a + s.duration_seconds, 0) ?? 0;
  const warnings: string[] = [];
  if (draft) {
    const ids = new Set(draft.characters.map((c) => c.id));
    if (ids.size !== draft.characters.length)
      warnings.push("Duplicate character IDs.");
    if (saved?.config && total !== saved.config.duration_seconds)
      warnings.push("Scene duration differs from project target.");
    if (!draft.scenes.length) warnings.push("No scenes.");
    draft.scenes.forEach((s, i) => {
      if (s.scene_number !== i + 1)
        warnings.push(`Scene ${i + 1}: numbering mismatch.`);
      if (!Number.isInteger(s.duration_seconds) || s.duration_seconds < 1)
        warnings.push(`Scene ${i + 1}: invalid duration.`);
      if (
        [...s.characters, ...s.dialogues.map((d) => d.character_id)].some(
          (id) => !ids.has(id),
        )
      )
        warnings.push(`Scene ${i + 1}: unknown character reference.`);
      if (saved?.config?.narration_enabled === false && s.narration.trim())
        warnings.push(`Scene ${i + 1}: narration disabled in settings.`);
      const words = [s.narration, ...s.dialogues.map((d) => d.text)]
        .join(" ")
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;
      if (words > s.duration_seconds * 2.5)
        warnings.push(`Scene ${i + 1}: speech may be too long.`);
    });
    if (draft.factual_review_required)
      warnings.push("Historical facts require human review.");
  }
  function download(text: string, ext: string, mime: string) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "master-story." + ext;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <StudioShell title="Master Story">
      <div className="space-y-5">
        <h1 className="text-3xl font-bold">Master Story Studio</h1>
        <p className="text-slate-400">
          Create, review and edit your production blueprint.
        </p>
        <form
          className={panel + " space-y-3"}
          onSubmit={(e) => {
            e.preventDefault();
            if (!allowSwitch()) return;
            void run(async () => {
              show(
                await waitJob<Saved>("/master-stories/generate", {
                  topic,
                  audience,
                  genre,
                  language: "English",
                  visual_style: style,
                  duration_seconds: duration,
                  scene_duration: 8,
                  narration_enabled: narration,
                  story_type: kind,
                  story_mode: mode,
                  source_text: sourceText,
                  source_reference: reference,
                  framing,
                }),
              );
              setTab("Overview");
              await refresh();
              setStatus("Story saved.");
            });
          }}
        >
          <fieldset disabled={busy} className="space-y-3">
            <label>
              Story idea
              <textarea
                required
                minLength={3}
                maxLength={3000}
                className={field}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
              />
            </label>
            <label className="block">
              Story fidelity
              <select
                className={field}
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                <option value="faithful">Original / faithful</option>
                <option value="framed">Faithful with fictional framing</option>
                <option value="creative">Creative fiction</option>
              </select>
            </label>
            <label className="block">
              Own story / gist / trusted source
              <textarea
                className={field}
                rows={7}
                maxLength={4000}
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
              />
            </label>
            <label className="block">
              Source reference
              <input
                className={field}
                maxLength={300}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </label>
            {mode === "framed" && (
              <label className="block">
                Fictional framing instructions
                <textarea
                  className={field}
                  maxLength={500}
                  value={framing}
                  onChange={(e) => setFraming(e.target.value)}
                />
              </label>
            )}
            <p className="text-sm text-amber-300">
              AI retellings require factual review. Supplied source is preserved
              separately.
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <label>
                Audience
                <select
                  className={field}
                  value={audience}
                  onChange={(e) => setAudience(e.target.value)}
                >
                  {["1-4", "5-9", "10-13", "general"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                Story type
                <select
                  className={field}
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                >
                  {["fiction", "historical", "educational", "bible"].map(
                    (x) => (
                      <option key={x}>{x}</option>
                    ),
                  )}
                </select>
              </label>
              <label>
                Genre
                <input
                  className={field}
                  maxLength={100}
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                />
              </label>
              <label>
                Visual style
                <input
                  className={field}
                  maxLength={200}
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                />
              </label>
              <label>
                Duration (seconds)
                <select
                  className={field}
                  value={duration}
                  onChange={(e) => setDuration(Number(e.target.value))}
                >
                  {[8, 16, 24, 32, 60, 120, 180].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block">
              <input
                type="checkbox"
                checked={narration}
                onChange={(e) => setNarration(e.target.checked)}
              />{" "}
              Include narration
            </label>
            <button className={action}>
              {busy ? "Working…" : "Generate and save"}
            </button>
          </fieldset>
        </form>
        <section className={panel + " space-y-3"}>
          <h2 className="font-bold">Persistent AI jobs</h2>
          {jobs.map((j) => (
            <div
              key={j.id}
              className="border border-white/10 rounded-lg p-3 space-y-2"
            >
              <p>
                {j.kind} · {j.status}
                {j.cancel_requested && j.status === "running"
                  ? " · cancellation requested"
                  : ""}
              </p>
              <progress
                className="w-full"
                max={Math.max(1, j.total)}
                value={j.completed}
              />
              <p className="text-sm">
                {j.completed} / {j.total}{" "}
                {j.kind === "generate" ? "scenes" : "items"}
                {j.error ? " · " + j.error : ""}
              </p>
              {["queued", "running"].includes(j.status) && (
                <button
                  className={action}
                  disabled={j.cancel_requested}
                  onClick={() =>
                    void request(
                      "/master-stories/jobs/" + j.id + "/cancel",
                      "POST",
                      {},
                    ).catch((e) => setStatus(message(e)))
                  }
                >
                  Cancel
                </button>
              )}
              {["failed", "cancelled"].includes(j.status) && (
                <button
                  className={action}
                  onClick={() =>
                    void request(
                      "/master-stories/jobs/" + j.id + "/retry",
                      "POST",
                      {},
                    ).catch((e) => setStatus(message(e)))
                  }
                >
                  Retry from checkpoint
                </button>
              )}
              {j.status === "completed" && j.kind === "generate" && (
                <button
                  className={action}
                  disabled={busy}
                  onClick={() => {
                    if (allowSwitch())
                      void run(async () => {
                        const job = await request<{ result: Saved }>(
                          "/master-stories/jobs/" + j.id,
                        );
                        show(
                          await request<Saved>(
                            "/master-stories/" + job.result.id,
                          ),
                        );
                        await refresh();
                      });
                  }}
                >
                  Open result
                </button>
              )}
            </div>
          ))}
        </section>
        <p role="status">{status}</p>
        <section className={panel}>
          <h2 className="font-bold">Saved stories</h2>
          {items.map((x) => (
            <button
              key={x.id}
              disabled={busy}
              className="block py-2 text-violet-300"
              onClick={() => {
                if (allowSwitch())
                  void run(async () => {
                    show(await request<Saved>("/master-stories/" + x.id));
                    setTab("Overview");
                  });
              }}
            >
              {x.title}
            </button>
          ))}
        </section>
        {saved && draft && (
          <section className={panel + " space-y-4"}>
            <h2 className="text-2xl font-bold">{draft.title}</h2>
            <p className="text-sm text-slate-400">
              Revision {saved.revision} · {draft.scenes.length} scenes · {total}
              s · {dirty ? "Unsaved edits" : "Saved"}
            </p>
            <div className="flex flex-wrap gap-2">
              {tabs.map((t) => (
                <button
                  key={t}
                  className={
                    tab === t
                      ? action
                      : "rounded-lg bg-white/10 px-4 py-2 text-sm"
                  }
                  onClick={() => setTab(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <fieldset disabled={busy} className="space-y-4">
              {tab === "Overview" &&
                (
                  [
                    "title",
                    "synopsis",
                    "opening_hook",
                    "moral",
                    "audience",
                    "language",
                  ] as const
                ).map((k) => (
                  <Edit
                    key={k}
                    label={k.replaceAll("_", " ")}
                    value={draft[k]}
                    onChange={(v) => change({ [k]: v })}
                  />
                ))}
              {tab === "Original Story" && (
                <div className="space-y-3">
                  <p>
                    Source reference: {draft.source_reference || "Not supplied"}
                  </p>
                  <p>
                    {draft.source_text
                      ? "User supplied source (not independently verified)"
                      : "Unverified AI draft or legacy story"}
                  </p>
                  <pre className="whitespace-pre-wrap">
                    {draft.original_story || draft.full_story}
                  </pre>
                  <button
                    className={action}
                    onClick={() =>
                      download(
                        draft.original_story || draft.full_story,
                        "txt",
                        "text/plain",
                      )
                    }
                  >
                    Export original story
                  </button>
                </div>
              )}
              {tab === "Script" && (
                <Edit
                  label="Full story"
                  value={draft.full_story}
                  onChange={(v) => change({ full_story: v })}
                />
              )}
              {tab === "Characters" &&
                draft.characters.map((c, i) => (
                  <div
                    key={i}
                    className="rounded-xl border border-white/10 p-4 space-y-3"
                  >
                    <h3 className="font-bold">
                      {c.name} · {c.id}
                    </h3>
                    <button
                      className={action}
                      disabled={dirty}
                      onClick={() => void regenerateItem("character", i)}
                    >
                      Regenerate character
                    </button>
                    {(
                      [
                        "name",
                        "age",
                        "role",
                        "personality",
                        "appearance",
                        "skin_tone",
                        "clothing",
                        "voice",
                        "reference_prompt",
                      ] as const
                    ).map((k) => (
                      <Edit
                        key={k}
                        label={k.replaceAll("_", " ")}
                        value={c[k]}
                        onChange={(v) => character(i, { [k]: v })}
                      />
                    ))}
                  </div>
                ))}
              {tab === "Scenes" &&
                draft.scenes.map((s, i) => (
                  <div
                    key={i}
                    className="rounded-xl border border-white/10 p-4 space-y-3"
                  >
                    <h3 className="font-bold">
                      Scene {s.scene_number} ·{" "}
                      {draft.scenes
                        .slice(0, i)
                        .reduce((a, b) => a + b.duration_seconds, 0)}
                      s –{" "}
                      {draft.scenes
                        .slice(0, i + 1)
                        .reduce((a, b) => a + b.duration_seconds, 0)}
                      s
                    </h3>
                    <button
                      className={action}
                      disabled={dirty}
                      onClick={() => void regenerateItem("scene", i)}
                    >
                      Regenerate scene
                    </button>
                    <label>
                      Duration (seconds)
                      <input
                        className={field}
                        type="number"
                        min={1}
                        max={900}
                        value={s.duration_seconds}
                        onChange={(e) =>
                          scene(i, { duration_seconds: Number(e.target.value) })
                        }
                      />
                    </label>
                    {(
                      [
                        "title",
                        "location",
                        "action",
                        "camera",
                        "lighting",
                        "emotion",
                        "narration",
                        "background_music",
                        "visual_prompt",
                        "transition",
                      ] as const
                    ).map((k) => (
                      <Edit
                        key={k}
                        label={k.replaceAll("_", " ")}
                        value={s[k]}
                        onChange={(v) => scene(i, { [k]: v })}
                      />
                    ))}
                    <Edit
                      label="Sound effects (one per line)"
                      value={s.sound_effects.join("\n")}
                      onChange={(v) =>
                        scene(i, { sound_effects: v.split("\n") })
                      }
                    />
                    <p>Characters in scene</p>
                    {draft.characters.map((c) => (
                      <label key={c.id} className="block">
                        <input
                          type="checkbox"
                          checked={s.characters.includes(c.id)}
                          onChange={(e) =>
                            scene(i, {
                              characters: e.target.checked
                                ? [...s.characters, c.id]
                                : s.characters.filter((x) => x !== c.id),
                            })
                          }
                        />{" "}
                        {c.name}
                      </label>
                    ))}
                    <h4 className="font-semibold">Dialogue</h4>
                    {s.dialogues.map((d, j) => (
                      <div
                        key={j}
                        className="space-y-2 border-t border-white/10 pt-2"
                      >
                        <select
                          aria-label="Speaker"
                          className={field}
                          value={d.character_id}
                          onChange={(e) =>
                            scene(i, {
                              dialogues: s.dialogues.map((x, k) =>
                                k === j
                                  ? { ...x, character_id: e.target.value }
                                  : x,
                              ),
                            })
                          }
                        >
                          {!draft.characters.some(
                            (c) => c.id === d.character_id,
                          ) && (
                            <option value={d.character_id}>
                              {d.character_id} (unknown)
                            </option>
                          )}
                          {draft.characters.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                        {(["text", "emotion"] as const).map((k) => (
                          <Edit
                            key={k}
                            label={k}
                            value={d[k]}
                            onChange={(v) =>
                              scene(i, {
                                dialogues: s.dialogues.map((x, n) =>
                                  n === j ? { ...x, [k]: v } : x,
                                ),
                              })
                            }
                          />
                        ))}
                        <button
                          className="text-red-300"
                          onClick={() =>
                            scene(i, {
                              dialogues: s.dialogues.filter((_, n) => n !== j),
                            })
                          }
                        >
                          Remove dialogue
                        </button>
                      </div>
                    ))}
                    <button
                      className={action}
                      disabled={!draft.characters.length}
                      onClick={() =>
                        scene(i, {
                          dialogues: [
                            ...s.dialogues,
                            {
                              character_id: draft.characters[0].id,
                              text: "",
                              emotion: "",
                            },
                          ],
                        })
                      }
                    >
                      Add dialogue
                    </button>
                  </div>
                ))}
              {tab === "Publishing" && (
                <>
                  {(
                    [
                      "youtube_title",
                      "description",
                      "thumbnail_prompt",
                    ] as const
                  ).map((k) => (
                    <Edit
                      key={k}
                      label={k.replaceAll("_", " ")}
                      value={draft.publishing[k]}
                      onChange={(v) =>
                        change({ publishing: { ...draft.publishing, [k]: v } })
                      }
                    />
                  ))}
                  {(["hashtags", "shorts_hooks"] as const).map((k) => (
                    <Edit
                      key={k}
                      label={k.replaceAll("_", " ") + " (one per line)"}
                      value={draft.publishing[k].join("\n")}
                      onChange={(v) =>
                        change({
                          publishing: {
                            ...draft.publishing,
                            [k]: v.split("\n"),
                          },
                        })
                      }
                    />
                  ))}
                </>
              )}
              <div className="rounded-lg bg-white/5 p-3">
                <h3 className="font-semibold">Production review</h3>
                {warnings.length ? (
                  <ul className="list-disc pl-5 text-amber-200">
                    {warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                ) : (
                  <p>No basic consistency warnings.</p>
                )}
                <p className="text-xs text-slate-400">
                  Advisory checks only; review accuracy and actual speech timing
                  manually.
                </p>
              </div>
              <div className="space-y-3 border border-white/10 rounded-lg p-3">
                <h3 className="font-semibold">
                  Saved version history and readiness
                </h3>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={action}
                    onClick={() =>
                      void run(async () => {
                        setVersions(
                          await request<typeof versions>(
                            "/master-stories/" + saved.id + "/versions",
                          ),
                        );
                        setPreview(null);
                      })
                    }
                  >
                    Load versions
                  </button>
                  <button
                    className={action}
                    disabled={dirty}
                    onClick={() =>
                      void run(async () => {
                        show(
                          await request<Saved>(
                            "/master-stories/" + saved.id + "/duplicate",
                            "POST",
                            {},
                          ),
                        );
                        await refresh();
                      })
                    }
                  >
                    Duplicate saved story
                  </button>
                  <button
                    className={action}
                    disabled={dirty}
                    onClick={() =>
                      void run(async () => {
                        setReport(
                          await request<NonNullable<typeof report>>(
                            "/master-stories/" + saved.id + "/validate",
                          ),
                        );
                      })
                    }
                  >
                    Validate saved story
                  </button>
                </div>
                {versions.map((v) => (
                  <div key={v.revision} className="space-y-2">
                    <button
                      className="text-violet-300"
                      onClick={() =>
                        setPreview(preview === v.revision ? null : v.revision)
                      }
                    >
                      Revision {v.revision} ·{" "}
                      {new Date(v.saved_at).toLocaleString()} · {v.story.title}
                    </button>
                    {preview === v.revision && (
                      <>
                        <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs">
                          {JSON.stringify(v.story, null, 2)}
                        </pre>
                        <button
                          className={action}
                          disabled={dirty || v.revision === saved.revision}
                          onClick={() => {
                            if (
                              window.confirm(
                                "Restore this version as a new revision?",
                              )
                            )
                              void run(async () => {
                                show(
                                  await request<Saved>(
                                    "/master-stories/" + saved.id + "/restore",
                                    "POST",
                                    {
                                      revision: saved.revision,
                                      targetRevision: v.revision,
                                    },
                                  ),
                                );
                                await refresh();
                                setStatus("Version restored.");
                              });
                          }}
                        >
                          Restore version
                        </button>
                      </>
                    )}
                  </div>
                ))}
                {report && !dirty && (
                  <div>
                    <p>
                      Revision {report.revision}:{" "}
                      {report.valid
                        ? "Structural checks passed"
                        : "Structural errors found"}
                    </p>
                    {[...report.errors, ...report.warnings].map((x, i) => (
                      <p key={i}>{x}</p>
                    ))}
                    <p className="text-xs">
                      Not a guarantee of factual accuracy or render readiness.
                    </p>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  className={action}
                  disabled={!dirty || busy}
                  onClick={() =>
                    void run(async () => {
                      show(
                        await request<Saved>(
                          "/master-stories/" + saved.id,
                          "PUT",
                          { story: draft, revision: saved.revision },
                        ),
                      );
                      await refresh();
                      setStatus("Changes saved.");
                    })
                  }
                >
                  Save changes
                </button>
                <button
                  className={action}
                  onClick={() =>
                    download(
                      JSON.stringify(draft, null, 2),
                      "json",
                      "application/json",
                    )
                  }
                >
                  Export JSON
                </button>
                <button
                  className={action}
                  onClick={() =>
                    download(
                      [
                        draft.title,
                        draft.opening_hook,
                        draft.full_story,
                        ...draft.scenes.map(
                          (s) =>
                            `Scene ${s.scene_number}: ${s.title} (${s.duration_seconds}s)\nLocation: ${s.location}\nAction: ${s.action}\nCamera: ${s.camera}\nNarration: ${s.narration}\n${s.dialogues.map((d) => `${draft.characters.find((c) => c.id === d.character_id)?.name ?? d.character_id}: ${d.text} (${d.emotion})`).join("\n")}\nMusic: ${s.background_music}\nVisual: ${s.visual_prompt}`,
                        ),
                      ].join("\n\n"),
                      "txt",
                      "text/plain",
                    )
                  }
                >
                  Export screenplay
                </button>
              </div>
            </fieldset>
          </section>
        )}
      </div>
    </StudioShell>
  );
}

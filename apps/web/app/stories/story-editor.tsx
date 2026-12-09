"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Pipeline from "./pipeline";
import "./story.css";
import StudioShell from "../components/studio-shell";
import { request, field, panel, action, message } from "../lib/studio";
type Character = {
  id: string;
  name: string;
  description: string;
  voice: string;
};
type Scene = {
  id: string;
  title: string;
  duration: number;
  imagePrompt: string;
  videoPrompt: string;
  narration: string;
  dialogue: string;
  characterIds: string[];
  animated: boolean;
};
const defaults = {
  mode: "manual",
  duration: 10,
  sceneDuration: 5,
  style: "storybook",
  language: "English",
  aspectRatio: "16:9",
  quality: "full",
  narration: false,
  dialogue: false,
  lipSync: false,
  music: false,
  subtitles: true,
  fade: false,
  musicVolume: 0.12,
};
export type Story = {
  id: string;
  title: string;
  prompt: string;
  config: typeof defaults;
  script: string;
  characters: Character[];
  scenes: Scene[];
  revision: number;
  updated_at: string;
};
const blank = (): Story => ({
  id: "",
  title: "",
  prompt: "",
  config: { ...defaults },
  script: "",
  characters: [],
  scenes: [],
  revision: 0,
  updated_at: "",
});
export default function StoryEditor({ id }: { id?: string }) {
  const router = useRouter();
  const [v, setV] = useState<Story>(blank),
    [tab, setTab] = useState("Create Story"),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(!!id),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [autosave, setAutosave] = useState(false);
  useEffect(() => {
    if (id)
      request<Story>("/stories/" + id)
        .then(setV)
        .catch((e) => setError(message(e)))
        .finally(() => setLoading(false));
  }, [id]);
  function patch(p: Partial<Story>) {
    setV((x) => ({ ...x, ...p }));
    setNotice("Unsaved changes");
  }
  function cfg<K extends keyof typeof defaults>(
    k: K,
    value: (typeof defaults)[K],
  ) {
    patch({ config: { ...v.config, [k]: value } });
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const result = await request<Story>(
        "/stories" + (id ? "/" + id : ""),
        id ? "PUT" : "POST",
        v,
      );
      setV(result);
      setNotice("Saved");
      if (!id) router.replace("/stories/" + result.id);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (
      !autosave ||
      !id ||
      busy ||
      notice !== "Unsaved changes" ||
      !v.title.trim() ||
      v.scenes.reduce((n, s) => n + s.duration, 0) > v.config.duration
    )
      return;
    const timer = setTimeout(() => void save(), 1500);
    return () => clearTimeout(timer);
  }, [autosave, id, busy, notice, v]);
  function editCharacter(i: number, p: Partial<Character>) {
    patch({
      characters: v.characters.map((c, j) => (i === j ? { ...c, ...p } : c)),
    });
  }
  function editScene(i: number, p: Partial<Scene>) {
    patch({ scenes: v.scenes.map((s, j) => (i === j ? { ...s, ...p } : s)) });
  }
  function move(i: number, d: number) {
    const a = [...v.scenes];
    if (i + d < 0 || i + d >= a.length) return;
    [a[i], a[i + d]] = [a[i + d], a[i]];
    patch({ scenes: a });
  }
  const seconds = v.scenes.reduce((n, s) => n + s.duration, 0);
  return (
    <StudioShell title="Story workspace">
      <div className="story-workspace">
        <Link href="/stories">← All stories</Link>
        <h1>{id ? v.title || "Story workspace" : "New story"}</h1>
        <p className="story-muted">
          Plan your story, create media and export your video.
        </p>
        {error && (
          <p role="alert" className="text-red-300">
            {error}
          </p>
        )}
        {loading ? (
          <p>Loading…</p>
        ) : id && !v.id ? (
          <p>Unable to load story.</p>
        ) : (
          <>
            <div className="story-tabs">
              {["Create Story", "Production"].map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tab === t}
                  onClick={() => setTab(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <fieldset
              hidden={tab !== "Create Story"}
              disabled={busy}
              className="story-form"
            >
              <section className="story-section">
                <h2>1. Video settings</h2>
                <label>
                  Title
                  <input
                    className={field}
                    value={v.title}
                    maxLength={200}
                    onChange={(e) => patch({ title: e.target.value })}
                  />
                </label>
                <label>
                  Story notes (optional)
                  <textarea
                    className={field}
                    rows={4}
                    value={v.prompt}
                    maxLength={10000}
                    onChange={(e) => patch({ prompt: e.target.value })}
                  />
                </label>
                <div className="grid md:grid-cols-2 gap-3">
                  {(
                    [
                      ["style", ["storybook", "3d", "2d", "cinematic"]],
                      ["language", ["English", "Tamil"]],
                      ["aspectRatio", ["16:9", "9:16", "1:1"]],
                      ["quality", ["economy", "hybrid", "full"]],
                    ] as const
                  ).map(([k, options]) => (
                    <label key={k}>
                      {
                        (
                          {
                            mode: "Starting point",
                            style: "Visual style",
                            language: "Language",
                            aspectRatio: "Video format",
                            quality: "Animation quality",
                          } as const
                        )[k]
                      }
                      <select
                        value={v.config[k]}
                        onChange={(e) => cfg(k, e.target.value)}
                      >
                        {options.map((o) => (
                          <option key={o} value={o}>
                            {(
                              {
                                topic: "Start with an idea",
                                script: "Use my script",
                                manual: "Write my own scenes",
                                economy: "Economy – still images",
                                hybrid: "Hybrid – selected animation",
                                full: "Full animation",
                                storybook: "Illustrated storybook",
                                "3d": "3D animation",
                                "2d": "2D animation",
                                cinematic: "Cinematic",
                              } as Record<string, string>
                            )[o] || o}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <label>
                    Target duration (seconds)
                    <input
                      type="number"
                      min={5}
                      max={300}
                      step={5}
                      value={v.config.duration}
                      onChange={(e) => cfg("duration", Number(e.target.value))}
                    />
                  </label>
                  <label>
                    Default scene duration
                    <select
                      value={v.config.sceneDuration}
                      onChange={(e) =>
                        cfg("sceneDuration", Number(e.target.value))
                      }
                    >
                      <option>5</option>
                      <option>10</option>
                    </select>
                  </label>
                </div>
                <h3>Sound and captions</h3>
                <p className="story-muted">
                  Choose narration, character dialogue, both, or neither.
                </p>
                {(
                  [
                    "narration",
                    "dialogue",
                    "lipSync",
                    "music",
                    "subtitles",
                  ] as const
                ).map((k) => (
                  <label key={k} className="flex items-center gap-2">
                    <input
                      style={{ width: "auto", margin: 4 }}
                      type="checkbox"
                      checked={v.config[k]}
                      onChange={(e) => cfg(k, e.target.checked)}
                    />
                    {
                      (
                        {
                          narration: "Narrator voice",
                          dialogue: "Character voices",
                          lipSync: "Lip sync (single speaker, no narrator)",
                          music: "Background music",
                          subtitles: "Subtitle files",
                        } as const
                      )[k]
                    }
                  </label>
                ))}
              </section>
              <section className="story-section">
                <h2>2. Existing script (optional)</h2>
                <p>
                  Paste a script if you have one. Otherwise leave this blank and
                  enter your video prompts in the scenes below.
                </p>
                <textarea
                  aria-label="Script"
                  rows={18}
                  maxLength={30000}
                  value={v.script}
                  onChange={(e) => patch({ script: e.target.value })}
                />
              </section>
              <section className="story-section">
                <h2>3. Characters (optional)</h2>
                <button
                  disabled={v.characters.length >= 20}
                  onClick={() =>
                    patch({
                      characters: [
                        ...v.characters,
                        {
                          id: crypto.randomUUID(),
                          name: "New character",
                          description: "",
                          voice: "",
                        },
                      ],
                    })
                  }
                >
                  Add character
                </button>
                {v.characters.map((c, i) => (
                  <div className={panel + " mt-3"} key={c.id}>
                    <label>
                      Name
                      <input
                        value={c.name}
                        maxLength={100}
                        onChange={(e) =>
                          editCharacter(i, { name: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Appearance and clothing
                      <textarea
                        value={c.description}
                        maxLength={2000}
                        onChange={(e) =>
                          editCharacter(i, { description: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Character voice ID (optional)
                      <input
                        value={c.voice}
                        maxLength={200}
                        onChange={(e) =>
                          editCharacter(i, { voice: e.target.value })
                        }
                      />
                    </label>
                    <button
                      onClick={() =>
                        patch({
                          characters: v.characters.filter((x) => x.id !== c.id),
                          scenes: v.scenes.map((s) => ({
                            ...s,
                            characterIds: s.characterIds.filter(
                              (x) => x !== c.id,
                            ),
                          })),
                        })
                      }
                    >
                      Remove character
                    </button>
                  </div>
                ))}
              </section>
              <section className="story-section">
                <h2>4. Video prompts and scenes</h2>
                <p>
                  {seconds} / {v.config.duration} seconds planned
                </p>
                <button
                  disabled={
                    seconds + v.config.sceneDuration > v.config.duration ||
                    v.scenes.length >= 60
                  }
                  onClick={() =>
                    patch({
                      scenes: [
                        ...v.scenes,
                        {
                          id: crypto.randomUUID(),
                          title: "Scene " + (v.scenes.length + 1),
                          duration: v.config.sceneDuration,
                          imagePrompt: "",
                          videoPrompt: "",
                          narration: "",
                          dialogue: "",
                          characterIds: [],
                          animated: v.config.quality !== "economy",
                        },
                      ],
                    })
                  }
                >
                  Add scene
                </button>
                {v.scenes.map((s, i) => (
                  <div key={s.id} className={panel + " mt-3"}>
                    <h2>Scene {i + 1}</h2>
                    <label>
                      Title
                      <input
                        value={s.title}
                        maxLength={200}
                        onChange={(e) =>
                          editScene(i, { title: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Duration
                      <select
                        value={s.duration}
                        onChange={(e) =>
                          editScene(i, { duration: Number(e.target.value) })
                        }
                      >
                        <option>5</option>
                        <option>10</option>
                      </select>
                    </label>
                    {(
                      [
                        "videoPrompt",
                        "imagePrompt",
                        "narration",
                        "dialogue",
                      ] as const
                    )
                      .filter((k) =>
                        k === "narration"
                          ? v.config.narration
                          : k === "dialogue"
                            ? v.config.dialogue
                            : k === "imagePrompt"
                              ? v.config.quality !== "full"
                              : true,
                      )
                      .map((k) => (
                        <label key={k}>
                          {
                            (
                              {
                                imagePrompt: "Still image prompt (if needed)",
                                videoPrompt: "What happens in this scene?",
                                narration: "Narrator text",
                                dialogue: "Character dialogue (Name: speech)",
                              } as const
                            )[k]
                          }
                          <textarea
                            maxLength={2000}
                            value={s[k]}
                            onChange={(e) =>
                              editScene(i, { [k]: e.target.value })
                            }
                          />
                        </label>
                      ))}
                    {v.characters.map((c) => (
                      <label key={c.id} className="flex items-center gap-2">
                        <input
                          style={{ width: "auto", margin: 4 }}
                          type="checkbox"
                          checked={s.characterIds.includes(c.id)}
                          onChange={(e) =>
                            editScene(i, {
                              characterIds: e.target.checked
                                ? [...s.characterIds, c.id]
                                : s.characterIds.filter((x) => x !== c.id),
                            })
                          }
                        />
                        {c.name}
                      </label>
                    ))}
                    <label className="flex items-center gap-2">
                      <input
                        style={{ width: "auto", margin: 4 }}
                        type="checkbox"
                        checked={s.animated}
                        onChange={(e) =>
                          editScene(i, { animated: e.target.checked })
                        }
                      />
                      Fully animated scene
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button disabled={i === 0} onClick={() => move(i, -1)}>
                        Up
                      </button>
                      <button
                        disabled={i === v.scenes.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        Down
                      </button>
                      <button
                        disabled={
                          seconds + s.duration > v.config.duration ||
                          v.scenes.length >= 60
                        }
                        onClick={() =>
                          patch({
                            scenes: [
                              ...v.scenes.slice(0, i + 1),
                              { ...s, id: crypto.randomUUID() },
                              ...v.scenes.slice(i + 1),
                            ],
                          })
                        }
                      >
                        Duplicate
                      </button>
                      <button
                        onClick={() =>
                          patch({
                            scenes: v.scenes.filter((x) => x.id !== s.id),
                          })
                        }
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </section>
              <section className="story-section">
                <h2>5. Timeline and transitions</h2>
                <p>Planning timeline — {seconds} seconds</p>
                <div className="flex gap-1 overflow-auto">
                  {v.scenes.map((s, i) => (
                    <button
                      key={s.id}
                      draggable
                      onDragStart={(e) =>
                        e.dataTransfer.setData("text/plain", String(i))
                      }
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const from = Number(
                          e.dataTransfer.getData("text/plain"),
                        );
                        if (
                          Number.isInteger(from) &&
                          from >= 0 &&
                          from < v.scenes.length
                        ) {
                          const a = [...v.scenes];
                          a.splice(i, 0, a.splice(from, 1)[0]);
                          patch({ scenes: a });
                        }
                      }}
                      style={{ minWidth: s.duration * 12 }}
                    >
                      {s.title} ({s.duration}s)
                    </button>
                  ))}
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={v.config.fade ?? false}
                    onChange={(e) => cfg("fade", e.target.checked)}
                  />{" "}
                  Fade each scene in/out
                </label>
                {v.scenes.map((s, i) => (
                  <p key={s.id}>
                    {v.scenes.slice(0, i).reduce((n, x) => n + x.duration, 0)}s
                    — {s.title} ({s.duration}s)
                  </p>
                ))}
              </section>
              <section className="story-section">
                <h2>6. Music mix</h2>
                <label>
                  Music volume
                  <input
                    type="range"
                    min={0}
                    max={0.5}
                    step={0.01}
                    value={v.config.musicVolume ?? 0.12}
                    onChange={(e) => cfg("musicVolume", Number(e.target.value))}
                  />
                </label>
              </section>
            </fieldset>
            <div className="story-save" hidden={tab !== "Create Story"}>
              <button
                className={action}
                disabled={
                  busy || !v.title.trim() || seconds > v.config.duration
                }
                onClick={() => void save()}
              >
                {busy ? "Saving…" : "Save story"}
              </button>
              <span role="status">{notice}</span>
              <label>
                <input
                  type="checkbox"
                  checked={autosave}
                  onChange={(e) => setAutosave(e.target.checked)}
                />{" "}
                Autosave (new revision invalidates generated assets)
              </label>
            </div>
            {tab === "Production" && (!id || !v.id) && (
              <p>Save your story in Create Story first.</p>
            )}
            {id && v.id && (
              <div>
                <Pipeline
                  visible={true}
                  view={tab === "Production" ? "production" : "create"}
                  story={v}
                  apply={(p) => {
                    patch(p);
                    setTab("Create Story");
                  }}
                  dirty={notice === "Unsaved changes"}
                />
              </div>
            )}
          </>
        )}
      </div>
    </StudioShell>
  );
}

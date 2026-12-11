"use client";
import { useEffect, useState } from "react";
import { request, message, panel } from "../lib/studio";
import type { Story } from "./story-editor";
type Job = {
  id: string;
  kind: string;
  target: string;
  revision: number;
  mock: boolean;
  status: string;
  cost: string;
  error?: string;
  url?: string;
  subtitleUrl?: string;
  vttUrl?: string;
  result?: Partial<Story>;
};
export default function Pipeline({
  story,
  dirty,
  view,
  visible = true,
}: {
  visible?: boolean;
  view: "create" | "production";
  story: Story;
  apply: (p: Partial<Story>) => void;
  dirty: boolean;
}) {
  const [jobs, setJobs] = useState<Job[]>([]),
    [budget, setBudget] = useState("0"),
    [mock, setMock] = useState(true),
    [voice, setVoice] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [visual, setVisual] = useState<"direct" | "reference" | "economy">(
      "direct",
    ),
    [liveEnabled, setLiveEnabled] = useState(false),
    [ready, setReady] = useState<Record<string, boolean>>({});
  const path = "/story-pipeline/" + story.id;
  useEffect(() => {
    if (!visible || busy) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const r = await request<{
          jobs: Job[];
          committed: string;
          liveEnabled?: boolean;
          ready?: Record<string, boolean>;
        }>(path);
        if (!live) return;
        setJobs(r.jobs);
        setBudget(r.committed);
        setLiveEnabled(!!r.liveEnabled);
        setReady(r.ready || {});
        if (r.jobs.some((j) => j.status === "queued" || j.status === "running"))
          timer = setTimeout(refresh, 5000);
      } catch (e) {
        if (live) setError(message(e));
      }
    };
    void refresh();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [path, visible, busy, view]);
  async function start(kind: string, target = "project") {
    if (
      !mock &&
      kind !== "export" &&
      !window.confirm(
        "This may incur provider charges. Continue within configured cumulative budget?",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await request(path, "POST", {
        kind,
        target,
        revision: story.revision,
        mock,
        provider: "elevenlabs",
        voice,
        visual,
        confirm: !mock,
      });
      const r = await request<{
        jobs: Job[];
        committed: string;
        liveEnabled?: boolean;
        ready?: Record<string, boolean>;
      }>(path);
      setJobs(r.jobs);
      setBudget(r.committed);
      setLiveEnabled(!!r.liveEnabled);
      setReady(r.ready || {});
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const locked =
    dirty ||
    busy ||
    jobs.some((j) => ["queued", "running", "unknown"].includes(j.status));
  const has = (kind: string, target: string) =>
    jobs.some(
      (j) =>
        j.kind === kind &&
        j.target === target &&
        j.revision === story.revision &&
        j.mock === mock &&
        j.status === "completed",
    );
  const missing = story.scenes.filter((s) => !has("video", s.id));
  const still = (s: Story["scenes"][number]) =>
    visual === "economy" ||
    story.config.quality === "economy" ||
    (story.config.quality === "hybrid" && !s.animated);
  async function generateAll(only?: string) {
    if (locked || !story.scenes.length) return;
    if (
      !window.confirm(
        "Generate missing assets and export using the selected mode? Live requests reserve configured costs individually and stop if the cumulative budget is exhausted.",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      let current = jobs;
      const step = async (kind: string, target = "project") => {
        if (
          current.some(
            (j) =>
              j.kind === kind &&
              j.target === target &&
              j.revision === story.revision &&
              j.mock === mock &&
              j.status === "completed",
          )
        )
          return;
        const queued = await request<{ id: string }>(path, "POST", {
          kind,
          target,
          revision: story.revision,
          mock,
          visual,
          voice,
          provider: "elevenlabs",
          confirm: !mock,
        });
        for (let i = 0; i < 300; i++) {
          await new Promise((resolve) => setTimeout(resolve, 4000));
          const r = await request<{ jobs: Job[]; committed: string }>(path);
          current = r.jobs;
          setJobs(current);
          setBudget(r.committed);
          const j = current.find((x) => x.id === queued.id);
          if (j?.status === "completed") return;
          if (j && ["failed", "unknown"].includes(j.status))
            throw new Error(j.error || "Generation stopped");
        }
        throw new Error("Job still pending; check history before retrying");
      };
      if (visual === "reference")
        for (const c of story.characters) await step("character", c.id);
      for (const sc of story.scenes.filter((s) => !only || s.id === only)) {
        if (visual === "reference" || still(sc)) await step("image", sc.id);
        if (
          (story.config.narration && sc.narration.trim()) ||
          (story.config.dialogue && sc.dialogue.trim())
        )
          await step("voice", sc.id);
        await step("video", sc.id);
        if (story.config.lipSync && sc.dialogue.trim() && story.config.dialogue)
          await step("lip", sc.id);
      }
      if (!only) {
        if (story.config.music) await step("music");
        await step("export");
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const button = (kind: string, target = "project") => (
    <button
      disabled={
        locked ||
        (kind === "export" && (!story.scenes.length || missing.length > 0)) ||
        (!mock && kind !== "export" && (!liveEnabled || !ready[kind]))
      }
      onClick={() => void start(kind, target)}
    >
      {(
        {
          character: "Reference image",
          image: "Scene image",
          voice: "Scene speech",
          video: "Generate clip",
          lip: "Lip sync",
          music: "Background music",
          export: "Export MP4",
          preview: "Preview voice",
        } as Record<string, string>
      )[kind] || kind}
    </button>
  );
  return (
    <section className={panel + " story-production"}>
      <h2>{view === "create" ? "Create scene clips" : "Production"}</h2>
      <p className="story-muted">
        Preview your clips and combine them into one video.
      </p>
      <p>
        Owner only · cumulative committed estimate ${Number(budget).toFixed(2)}{" "}
        / $2
      </p>
      <div className="story-mode">
        <button aria-pressed={mock} onClick={() => setMock(true)}>
          Mock mode
        </button>
        <button
          aria-pressed={!mock}
          disabled={!liveEnabled}
          onClick={() => setMock(false)}
        >
          Live AI
        </button>
      </div>
      <p className="story-muted">
        {liveEnabled
          ? "Live mode available. Unconfigured stages are disabled."
          : "Live AI disabled in backend environment."}
      </p>
      <details hidden={view === "production"}>
        <summary>Advanced generation settings</summary>
        <label>
          Visual generation method
          <select
            value={visual}
            disabled={locked}
            onChange={(e) => setVisual(e.target.value as typeof visual)}
          >
            <option value="direct">
              Direct text-to-video (no reference images)
            </option>
            <option value="reference">Reference images + video</option>
            <option value="economy">Economy still images</option>
          </select>
        </label>
        <p className="story-muted">
          Economy quality uses still images; hybrid animates selected scenes.
          Full quality animates every scene. Direct video uses character
          descriptions automatically.
        </p>
      </details>
      <div className="story-progress">
        <strong>
          {story.scenes.length - missing.length} / {story.scenes.length} clips
          ready
        </strong>
        <progress
          max={Math.max(1, story.scenes.length)}
          value={story.scenes.length - missing.length}
        />
        {missing.length > 0 && (
          <p>Export waiting for: {missing.map((s) => s.title).join(", ")}</p>
        )}
      </div>
      <label hidden={view === "production"}>
        Narrator / preview voice ID (ElevenLabs)
        <input value={voice} onChange={(e) => setVoice(e.target.value)} />
      </label>
      <p>
        Set character voice IDs in Characters. Dialogue: one Name: speech line
        per assigned character. Lip sync: one speaker, no narration.
      </p>
      {view === "create" &&
        (story.config.narration || story.config.dialogue) &&
        button("preview")}
      {dirty && (
        <p>
          Save changes before generating. Assets are tied to saved revision.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="flex gap-2 flex-wrap">
        {view === "production" && story.config.music && button("music")}
        {view === "production" && button("export")}
        <button
          hidden={view === "production"}
          disabled={locked || !story.scenes.length || (!mock && !liveEnabled)}
          onClick={() => void generateAll()}
        >
          Create all missing clips & export
        </button>
      </div>
      {visual === "reference" &&
        story.characters.map((c) => (
          <div key={c.id}>
            {c.name} {button("character", c.id)}
          </div>
        ))}
      {story.scenes.map((s) => (
        <div key={s.id} className="border-t border-white/10 py-2">
          <strong>{s.title}</strong>{" "}
          <span className="story-muted">
            {has("video", s.id)
              ? "Clip ready"
              : still(s)
                ? "Still image needed"
                : "Animation pending"}
          </span>
          {jobs.find(
            (j) =>
              j.kind === "video" &&
              j.target === s.id &&
              j.revision === story.revision &&
              j.mock === mock &&
              j.status === "completed",
          )?.url && (
            <video
              controls
              preload="metadata"
              src={
                jobs.find(
                  (j) =>
                    j.kind === "video" &&
                    j.target === s.id &&
                    j.revision === story.revision &&
                    j.mock === mock &&
                    j.status === "completed",
                )?.url
              }
              style={{ maxWidth: "100%", maxHeight: 240 }}
            />
          )}
          <button
            hidden={view === "production"}
            disabled={locked || (!mock && !liveEnabled)}
            onClick={() => void generateAll(s.id)}
          >
            Create scene clip
          </button>
          <details hidden={view === "production"}>
            <summary>Individual assets</summary>
            <div className="flex flex-wrap gap-2">
              {[
                ...(visual === "reference" || still(s) ? ["image"] : []),
                ...((story.config.narration && s.narration.trim()) ||
                (story.config.dialogue && s.dialogue.trim())
                  ? ["voice"]
                  : []),
                "video",
                ...(story.config.lipSync ? ["lip"] : []),
              ].map((k) => (
                <span key={k}>{button(k, s.id)}</span>
              ))}
            </div>
          </details>
        </div>
      ))}
      <details>
        <summary>Technical job history</summary>
        <div>
          <div className="story-jobs">
            {jobs.map((j) => (
              <div key={j.id} className="border-t border-white/10 py-2">
                <p>
                  {j.kind} · {j.status} · {j.mock ? "mock" : "live"} · ${j.cost}{" "}
                  · revision {j.revision}
                </p>
                {j.error && <p>{j.error}</p>}
                {j.status === "unknown" && (
                  <button
                    onClick={async () => {
                      if (
                        !window.confirm(
                          "Check provider billing and request status first. Budget will remain reserved. Acknowledge?",
                        )
                      )
                        return;
                      try {
                        await request(path + "/reconcile/" + j.id, "POST", {
                          acknowledge: true,
                        });
                      } catch (e) {
                        setError(message(e));
                      }
                    }}
                  >
                    Acknowledge ambiguous job
                  </button>
                )}
                {j.vttUrl && (
                  <a href={j.vttUrl} target="_blank" rel="noreferrer">
                    {" "}
                    VTT subtitles
                  </a>
                )}
                {j.url && (
                  <a href={j.url} target="_blank" rel="noreferrer">
                    Preview / save asset
                  </a>
                )}
                {j.subtitleUrl && (
                  <a href={j.subtitleUrl} target="_blank" rel="noreferrer">
                    {" "}
                    SRT subtitles
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      </details>
    </section>
  );
}

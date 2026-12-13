"use client";
import { useEffect, useState } from "react";
import StudioShell from "../components/studio-shell";
import { request, panel, field, action, message } from "../lib/studio";
type Unit = { title: string; text: string; illustration_prompt: string };
type Plan = { title: string; description: string; beats: string[] };
type Summary = {
  id: string;
  title: string | null;
  audience: string;
  total: number;
  completed: number;
  status: string;
  error: string | null;
  cancel_requested: boolean;
};
type Book = {
  source?: {
    original_story?: string;
    source_text?: string;
    full_story?: string;
    source_reference?: string;
  };
  id: string;
  source_id: string;
  source_revision: number;
  audience: string;
  total: number;
  status: string;
  plan: Plan;
  units: Unit[];
  revision: number;
};
export default function Storybooks() {
  const [mode, setMode] = useState("faithful"),
    [sourceText, setSourceText] = useState(""),
    [reference, setReference] = useState(""),
    [framing, setFraming] = useState("");

  const [sources, setSources] = useState<{ id: string; title: string }[]>([]),
    [source, setSource] = useState(""),
    [audience, setAudience] = useState("1-4"),
    [total, setTotal] = useState(12),
    [jobs, setJobs] = useState<Summary[]>([]),
    [book, setBook] = useState<Book | null>(null),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    request<typeof sources>("/master-stories")
      .then((x) => {
        if (live) {
          setSources(x);
          setSource(x[0]?.id || "");
        }
      })
      .catch((e) => {
        if (live) setError(message(e));
      });
    async function poll() {
      try {
        const x = await request<Summary[]>("/storybooks");
        if (live) setJobs(x);
      } catch (e) {
        if (live) setError(message(e));
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      setJobs(await request<Summary[]>("/storybooks"));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  function open(id: string) {
    if (dirty && !confirm("Discard unsaved edits?")) return;
    void run(async () => {
      setBook(await request<Book>("/storybooks/" + id));
      setDirty(false);
    });
  }
  function editUnit(i: number, key: keyof Unit, value: string) {
    setBook((b) =>
      b
        ? {
            ...b,
            units: b.units.map((u, j) =>
              i === j ? { ...u, [key]: value } : u,
            ),
          }
        : b,
    );
    setDirty(true);
  }
  function exportBook(json: boolean) {
    if (!book) return;
    const content = json
      ? JSON.stringify(book, null, 2)
      : [
          book.plan.title,
          book.plan.description,
          ...book.units.map(
            (u, i) =>
              `${i + 1}. ${u.title}\n\n${u.text}\n\nIllustration: ${u.illustration_prompt}`,
          ),
        ].join("\n\n");
    const url = URL.createObjectURL(
      new Blob([content], { type: json ? "application/json" : "text/plain" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `storybook-${book.id}.${json ? "json" : "txt"}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <StudioShell title="Storybook Studio">
      <div className="space-y-5">
        <h1 className="text-2xl font-bold">Storybook Studio</h1>
        <p className="text-slate-400">
          Adapt your own story or a saved Master Story into an age-specific book
          manuscript.
        </p>
        {error && (
          <p role="alert" className="text-red-300">
            {error}
          </p>
        )}
        <section className={panel + " space-y-3"}>
          <label className="block">
            Source story
            <select
              className={field}
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="">Own story (no Master Story)</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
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
          <label className="block">
            Age group
            <select
              className={field}
              value={audience}
              onChange={(e) => {
                setAudience(e.target.value);
                setTotal(
                  e.target.value === "10-13"
                    ? 6
                    : e.target.value === "5-9"
                      ? 16
                      : 12,
                );
              }}
            >
              {["1-4", "5-9", "10-13"].map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
          <label className="block">
            {audience === "10-13" ? "Short chapters" : "Story pages"} (4–24)
            <input
              type="number"
              min={4}
              max={24}
              className={field}
              value={total}
              onChange={(e) => setTotal(Number(e.target.value))}
            />
          </label>
          <button
            className={action}
            disabled={
              busy ||
              (!source && !sourceText.trim()) ||
              !Number.isInteger(total) ||
              total < 4 ||
              total > 24
            }
            onClick={() =>
              void run(async () => {
                await request("/storybooks", "POST", {
                  source_id: source || undefined,
                  audience,
                  total,
                  source_text: sourceText,
                  source_reference: reference,
                  story_mode: mode,
                  framing,
                });
              })
            }
          >
            Generate storybook
          </button>
        </section>
        <section className={panel + " space-y-3"}>
          <h2 className="font-bold">Persistent storybook jobs</h2>
          {jobs.map((j) => (
            <div
              key={j.id}
              className="rounded-lg border border-white/10 p-3 space-y-2"
            >
              <p>
                {j.title || "Planning book"} · Ages {j.audience} · {j.status}
                {j.cancel_requested && j.status === "running"
                  ? " (cancelling)"
                  : ""}
              </p>
              <progress className="w-full" max={j.total} value={j.completed} />
              <p>
                {j.completed}/{j.total} units
              </p>
              {j.error && <p>{j.error}</p>}
              <div className="flex gap-2">
                {j.status === "completed" ? (
                  <button
                    disabled={busy}
                    className={action}
                    onClick={() => open(j.id)}
                  >
                    Open book
                  </button>
                ) : (
                  ["queued", "running", "failed", "cancelled"].includes(
                    j.status,
                  ) && (
                    <button
                      disabled={
                        busy || (j.status === "running" && j.cancel_requested)
                      }
                      className={action}
                      onClick={() =>
                        void run(async () => {
                          await request(
                            `/storybooks/${j.id}/${["failed", "cancelled"].includes(j.status) ? "retry" : "cancel"}`,
                            "POST",
                          );
                        })
                      }
                    >
                      {["failed", "cancelled"].includes(j.status)
                        ? "Retry"
                        : "Cancel"}
                    </button>
                  )
                )}
              </div>
            </div>
          ))}
        </section>
        {book && (
          <section className={panel + " space-y-4"}>
            <h2 className="font-bold">
              Manuscript editor · revision {book.revision}
              {dirty ? " · Unsaved" : ""}
            </h2>
            <p>
              Source revision {book.source_revision} · Ages {book.audience}
            </p>
            <details>
              <summary>Original source (review required)</summary>
              <p>{book.source?.source_reference}</p>
              <pre className="whitespace-pre-wrap">
                {book.source?.source_text ||
                  book.source?.original_story ||
                  book.source?.full_story}
              </pre>
            </details>
            <label className="block">
              Book title
              <input
                className={field}
                value={book.plan.title}
                onChange={(e) => {
                  setBook({
                    ...book,
                    plan: { ...book.plan, title: e.target.value },
                  });
                  setDirty(true);
                }}
              />
            </label>
            <label className="block">
              Description
              <textarea
                className={field}
                value={book.plan.description}
                onChange={(e) => {
                  setBook({
                    ...book,
                    plan: { ...book.plan, description: e.target.value },
                  });
                  setDirty(true);
                }}
              />
            </label>
            {book.units.map((u, i) => (
              <details
                key={i}
                className="border border-white/10 rounded-lg p-3"
              >
                <summary>
                  {i + 1}. {u.title} ·{" "}
                  {u.text.trim().split(/\s+/).filter(Boolean).length} words
                </summary>
                <p className="text-sm text-slate-400">
                  Planned beat: {book.plan.beats[i]}
                </p>
                {(["title", "text", "illustration_prompt"] as const).map(
                  (k) => (
                    <label key={k} className="block mt-2">
                      {k.replace("_", " ")}
                      <textarea
                        className={field}
                        rows={k === "text" ? 7 : 3}
                        value={u[k]}
                        onChange={(e) => editUnit(i, k, e.target.value)}
                      />
                    </label>
                  ),
                )}
              </details>
            ))}
            <div className="flex flex-wrap gap-2">
              <button
                className={action}
                disabled={busy || !dirty}
                onClick={() =>
                  void run(async () => {
                    const r = await request<{ revision: number }>(
                      `/storybooks/${book.id}`,
                      "PUT",
                      {
                        revision: book.revision,
                        plan: book.plan,
                        units: book.units,
                      },
                    );
                    setBook({ ...book, revision: r.revision });
                    setDirty(false);
                  })
                }
              >
                Save edits
              </button>
              <button className={action} onClick={() => exportBook(true)}>
                Export JSON
              </button>
              <button className={action} onClick={() => exportBook(false)}>
                Export TXT
              </button>
            </div>
            <p className="text-sm text-slate-400">
              Review age suitability, factual accuracy and illustration prompts
              before publishing. This is not a print-ready book.
            </p>
          </section>
        )}
      </div>
    </StudioShell>
  );
}

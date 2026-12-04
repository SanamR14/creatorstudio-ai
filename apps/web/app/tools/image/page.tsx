"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useRef, useCallback } from "react";

// ==========================================
// TYPES
// ==========================================

type Wallet = {
  balance: number | null;
  unlimited: boolean;
};

type ImageConfig = {
  enabled: boolean;
  model: string;
  credits: number;
  styles: string[];
  aspectRatios: Record<string, { width: number; height: number }>;
  dailyUserLimit: number;
};

type GeneratedImage = {
  id: string;
  jobId: string;
  projectId: string | null;
  prompt: string;
  style: string;
  aspectRatio: string;
  model: string;
  width: number;
  height: number;
  contentType: string;
  size: number;
  createdAt: string;
  previewUrl: string;
};

type GenerationJob = {
  id: string;
  status: "reserved" | "completed" | "failed";
  submissionState: string;
  quotedCredits: number;
  reservedCredits: number;
  chargedCredits: number;
  ownerBypass: boolean;
  prompt: string;
  style: string;
  aspectRatio: string;
  error: string | null;
  requiresReview: boolean;
  createdAt: string;
  completedAt: string | null;
};

type JobDetails = GenerationJob & {
  image: GeneratedImage | null;
  wallet: Wallet;
};

type GenerationPayload = {
  prompt: string;
  style: string;
  aspectRatio: string;
  idempotencyKey: string;
};

type GenerationResponse = {
  message: string;
  reused: boolean;
  job: GenerationJob;
  wallet: Wallet;
};

type Project = {
  id: string;
  title: string;
  kind: string;
};

// ==========================================
// CONSTANTS
// ==========================================

const STYLE_DETAILS: Record<string, { label: string; icon: string }> = {
  none: {
    label: "No style",
    icon: "✦",
  },
  photorealistic: {
    label: "Realistic",
    icon: "📷",
  },
  cinematic: {
    label: "Cinematic",
    icon: "🎬",
  },
  anime: {
    label: "Anime",
    icon: "🌸",
  },
  watercolor: {
    label: "Watercolor",
    icon: "🎨",
  },
  digital_art: {
    label: "Digital Art",
    icon: "🖌️",
  },
  render_3d: {
    label: "3D Render",
    icon: "🧊",
  },
  storybook: {
    label: "Storybook",
    icon: "📖",
  },
  minimalist: {
    label: "Minimalist",
    icon: "◈",
  },
  fantasy: {
    label: "Fantasy",
    icon: "✨",
  },
  product: {
    label: "Product",
    icon: "📦",
  },
};

const EXAMPLE_PROMPTS = [
  "A peaceful mountain landscape at sunrise, golden sunlight and a flowing river, cinematic composition",

  "A cozy coffee shop on a rainy evening, warm lighting, realistic reflections, beautiful interior",

  "A magical forest with glowing butterflies, soft watercolor textures, children's storybook illustration",

  "Luxury perfume bottle on a marble pedestal, soft studio lighting, professional product photography",

  "A futuristic city at night, neon lights, flying vehicles, detailed cinematic digital art",
];

const POLL_INTERVAL = 4000;

const PENDING_REQUEST_KEY = "creatorstudio-image-pending-request";

// ==========================================
// API HELPER
// ==========================================

class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",

    headers: body ? { "Content-Type": "application/json" } : undefined,

    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new ApiError(
      data?.error || data?.message || `Request failed (${response.status})`,
      response.status,
    );
  }

  return data as T;
}

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";
}

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  }

  return `${Math.round(bytes / 1024)} KB`;
}

function styleLabel(style: string) {
  return STYLE_DETAILS[style]?.label || style;
}

// ==========================================
// MAIN PAGE
// ==========================================

export default function ImageGeneratorPage() {
  const router = useRouter();

  const [config, setConfig] = useState<ImageConfig | null>(null);

  const [wallet, setWallet] = useState<Wallet | null>(null);

  const [gallery, setGallery] = useState<GeneratedImage[]>([]);

  const [projects, setProjects] = useState<Project[]>([]);

  const [prompt, setPrompt] = useState("");

  const [style, setStyle] = useState("cinematic");

  const [aspectRatio, setAspectRatio] = useState("16:9");

  const [activeJob, setActiveJob] = useState<GenerationJob | null>(null);

  const [selectedImage, setSelectedImage] = useState<GeneratedImage | null>(
    null,
  );

  const [loading, setLoading] = useState(true);

  const [submitting, setSubmitting] = useState(false);

  const [downloading, setDownloading] = useState(false);

  const [assigning, setAssigning] = useState(false);

  const [refreshing, setRefreshing] = useState(false);

  const [error, setError] = useState("");

  const [notice, setNotice] = useState("");

  const [pendingRequest, setPendingRequest] =
    useState<GenerationPayload | null>(null);

  const submittingRef = useRef(false);

  const isGenerating = submitting || activeJob?.status === "reserved";

  const isEditingDisabled = submitting;

  const insufficientCredits =
    wallet !== null &&
    !wallet.unlimited &&
    (wallet.balance ?? 0) < (config?.credits ?? 10);

  const canGenerate =
    Boolean(config?.enabled) &&
    Boolean(wallet) &&
    !loading &&
    !isGenerating &&
    !pendingRequest &&
    !insufficientCredits &&
    prompt.trim().length >= 3 &&
    prompt.trim().length <= 2000;

  // ========================================
  // ERROR HANDLING
  // ========================================

  const handleError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        router.replace("/login");
        return;
      }

      setError(errorMessage(err));
    },
    [router],
  );

  // ========================================
  // REFRESH GALLERY
  // ========================================

  const refreshGallery = useCallback(async () => {
    setRefreshing(true);

    try {
      const images = await request<GeneratedImage[]>("/images");

      setGallery(images);

      setSelectedImage((current) => {
        if (!current) {
          return images[0] ?? null;
        }

        return (
          images.find((image) => image.id === current.id) ?? images[0] ?? null
        );
      });
    } catch (err) {
      handleError(err);
    } finally {
      setRefreshing(false);
    }
  }, [handleError]);

  // ========================================
  // INITIAL PAGE LOAD
  // ========================================

  const initialize = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const [imageConfig, creditBalance, images, jobs, projectList] =
        await Promise.all([
          request<ImageConfig>("/images/config"),

          request<Wallet>("/credits/balance"),

          request<GeneratedImage[]>("/images"),

          request<GenerationJob[]>("/images/jobs"),

          request<Project[]>("/projects"),
        ]);

      setConfig(imageConfig);
      setWallet(creditBalance);
      setGallery(images);

      setProjects(projectList.filter((project) => project.kind === "image"));

      setSelectedImage(images[0] ?? null);

      setStyle(
        imageConfig.styles.includes("cinematic")
          ? "cinematic"
          : imageConfig.styles[0] || "none",
      );

      setAspectRatio(
        imageConfig.aspectRatios["16:9"]
          ? "16:9"
          : Object.keys(imageConfig.aspectRatios)[0] || "1:1",
      );

      // Recover a request whose HTTP response
      // may have been lost.

      try {
        const saved = sessionStorage.getItem(PENDING_REQUEST_KEY);

        if (saved) {
          const parsed = JSON.parse(saved) as GenerationPayload;

          if (
            typeof parsed.prompt === "string" &&
            typeof parsed.style === "string" &&
            typeof parsed.aspectRatio === "string" &&
            typeof parsed.idempotencyKey === "string"
          ) {
            setPendingRequest(parsed);
          }
        }
      } catch {
        // Storage may be unavailable.
      }

      // Recover an existing server-side job.

      const pendingJob = jobs.find((job) => job.status === "reserved");

      if (pendingJob) {
        setActiveJob(pendingJob);

        setPrompt(pendingJob.prompt || "");

        setStyle(pendingJob.style || "cinematic");

        setAspectRatio(pendingJob.aspectRatio || "16:9");

        setNotice("Your previous generation is being recovered.");
      }
    } catch (err) {
      handleError(err);
    } finally {
      setLoading(false);
    }
  }, [handleError]);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  // ========================================
  // AUTOMATIC JOB POLLING
  // ========================================

  const activeJobId = activeJob?.id;
  const activeJobStatus = activeJob?.status;

  useEffect(() => {
    if (!activeJobId || activeJobStatus !== "reserved") {
      return;
    }

    let cancelled = false;

    let timer: ReturnType<typeof setTimeout> | undefined;

    async function pollJob() {
      try {
        const result = await request<JobDetails>(`/images/jobs/${activeJobId}`);

        if (cancelled) return;

        setActiveJob(result);
        setWallet(result.wallet);
        setError("");

        if (result.status === "completed") {
          if (result.image) {
            const completedImage = result.image;

            setSelectedImage(completedImage);

            setGallery((previous) => [
              completedImage,
              ...previous.filter((image) => image.id !== completedImage.id),
            ]);

            setNotice("Your image is ready!");
          } else {
            setNotice(
              "Generation completed. The image is no longer available in your gallery.",
            );
          }

          return;
        }

        if (result.status === "failed") {
          setNotice("");

          setError(
            result.error ||
              "Image generation failed. Your wallet has been updated.",
          );

          return;
        }

        if (result.requiresReview) {
          setNotice(
            "This generation requires reconciliation. Please do not submit a replacement request.",
          );
        }
      } catch (err) {
        if (cancelled) return;

        handleError(err);

        if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
          return;
        }

        setNotice(
          "Connection interrupted. Checking your generation again shortly.",
        );
      }

      if (!cancelled) {
        timer = setTimeout(pollJob, POLL_INTERVAL);
      }
    }

    void pollJob();

    return () => {
      cancelled = true;

      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [activeJobId, activeJobStatus, handleError]);

  // ========================================
  // SAVE / CLEAR PENDING REQUEST
  // ========================================

  function savePending(payload: GenerationPayload) {
    setPendingRequest(payload);

    try {
      sessionStorage.setItem(PENDING_REQUEST_KEY, JSON.stringify(payload));
    } catch {
      // Keep the request in component state.
    }
  }

  function clearPending() {
    setPendingRequest(null);

    try {
      sessionStorage.removeItem(PENDING_REQUEST_KEY);
    } catch {
      // Storage may be unavailable.
    }
  }

  // ========================================
  // SUBMIT GENERATION
  // ========================================

  async function submitGeneration(payload: GenerationPayload) {
    if (submittingRef.current) return;

    submittingRef.current = true;

    setSubmitting(true);
    setError("");
    setNotice("");

    savePending(payload);

    try {
      const result = await request<GenerationResponse>(
        "/images/generate",
        "POST",
        payload,
      );

      setWallet(result.wallet);
      setActiveJob(result.job);

      clearPending();

      if (result.job.status === "reserved") {
        setNotice("Your image has been queued successfully.");
      } else {
        const details = await request<JobDetails>(
          `/images/jobs/${result.job.id}`,
        );

        setActiveJob(details);
        setWallet(details.wallet);

        if (details.image) {
          const completedImage = details.image;

          setSelectedImage(completedImage);

          setGallery((previous) => [
            completedImage,
            ...previous.filter((image) => image.id !== completedImage.id),
          ]);
        }

        if (details.status === "failed") {
          setError(details.error || "Image generation failed.");
        } else {
          setNotice("Existing generation recovered.");
        }
      }
    } catch (err) {
      handleError(err);

      // Definitive client-side rejections
      // do not need automatic resubmission.
      // For network/server failures, preserve
      // the original idempotency key.

      if (
        err instanceof ApiError &&
        [400, 402, 403, 409, 422, 429].includes(err.status)
      ) {
        clearPending();
      } else {
        setNotice(
          "The request could not be confirmed. Retry the same request to avoid duplicate generation.",
        );
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function generateImage() {
    if (!canGenerate) return;

    const payload: GenerationPayload = {
      prompt: prompt.trim(),
      style,
      aspectRatio,
      idempotencyKey: crypto.randomUUID(),
    };

    await submitGeneration(payload);
  }

  // ========================================
  // SELECT IMAGE / REFRESH PREVIEW
  // ========================================

  async function openImage(image: GeneratedImage) {
    setError("");
    setSelectedImage(image);

    try {
      const freshImage = await request<GeneratedImage>(`/images/${image.id}`);

      setSelectedImage((current) =>
        current?.id === image.id ? freshImage : current,
      );

      setGallery((previous) =>
        previous.map((item) => (item.id === freshImage.id ? freshImage : item)),
      );
    } catch (err) {
      handleError(err);
    }
  }

  // ========================================
  // DOWNLOAD IMAGE
  // ========================================

  async function downloadImage() {
    if (!selectedImage || downloading) {
      return;
    }

    setDownloading(true);
    setError("");

    try {
      const result = await request<{ url: string }>(
        `/images/${selectedImage.id}/download`,
      );

      const link = document.createElement("a");

      link.href = result.url;
      link.rel = "noopener noreferrer";

      document.body.appendChild(link);

      link.click();

      link.remove();
    } catch (err) {
      handleError(err);
    } finally {
      setDownloading(false);
    }
  }

  // ========================================
  // ASSIGN IMAGE TO PROJECT
  // ========================================

  async function assignProject(projectId: string) {
    if (!selectedImage || assigning) {
      return;
    }

    const imageId = selectedImage.id;

    setAssigning(true);
    setError("");

    try {
      const updated = await request<GeneratedImage>(
        `/images/${imageId}/project`,
        "PATCH",
        {
          projectId: projectId || null,
        },
      );

      setSelectedImage((current) =>
        current?.id === imageId ? updated : current,
      );

      setGallery((previous) =>
        previous.map((image) => (image.id === updated.id ? updated : image)),
      );

      setNotice(
        projectId
          ? "Image assigned to project."
          : "Image removed from project.",
      );
    } catch (err) {
      handleError(err);
    } finally {
      setAssigning(false);
    }
  }

  // ========================================
  // REUSE PROMPT
  // ========================================

  function reusePrompt() {
    if (!selectedImage || isGenerating) {
      return;
    }

    setPrompt(selectedImage.prompt);
    setStyle(selectedImage.style);
    setAspectRatio(selectedImage.aspectRatio);

    setNotice("Previous image settings loaded.");

    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  }

  // ========================================
  // LOADING SCREEN
  // ========================================

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0b0d15] text-white">
        <div className="text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-violet-500/20 border-t-violet-500" />

          <p className="mt-5 text-sm text-slate-400">
            Loading your creative workspace...
          </p>
        </div>
      </main>
    );
  }

  // ========================================
  // INITIALIZATION FAILURE
  // ========================================

  if (!config || !wallet) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0b0d15] p-6 text-white">
        <div className="max-w-md rounded-2xl border border-white/10 bg-[#151824] p-8 text-center">
          <h1 className="text-xl font-semibold">Unable to load workspace</h1>

          <p className="mt-3 text-sm text-red-300">
            {error || "Please try again."}
          </p>

          <button
            onClick={() => void initialize()}
            className="mt-6 rounded-xl bg-violet-600 px-6 py-3 text-sm font-semibold"
          >
            Retry
          </button>

          <Link href="/dashboard" className="mt-4 block text-sm text-slate-400">
            Back to dashboard
          </Link>
        </div>
      </main>
    );
  }

  // ========================================
  // MAIN WORKSPACE
  // ========================================

  return (
    <main className="min-h-screen bg-[#0b0d15] text-slate-100">
      {/* HEADER */}

      <header className="border-b border-white/10 bg-[#10131e]">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-5 py-5 lg:px-8">
          <div className="flex items-center gap-4">
            <Link
              href="/dashboard"
              className="rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-300 hover:bg-white/5"
            >
              ← Dashboard
            </Link>

            <div>
              <p className="text-lg font-bold">
                <span className="mr-2 text-violet-400">✦</span>
                CreatorStudio AI
              </p>

              <p className="text-xs text-slate-500">Creative workspace</p>
            </div>
          </div>

          <Link
            href="/credits"
            className="flex items-center gap-3 rounded-xl border border-violet-500/20 bg-violet-500/10 px-4 py-2.5"
          >
            <span className="text-xl text-violet-400">◈</span>

            <div>
              <p className="text-xs text-violet-300">Available credits</p>

              <p className="font-semibold">
                {wallet.unlimited ? "∞ Unlimited" : (wallet.balance ?? 0)}
              </p>
            </div>
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] px-5 py-8 lg:px-8">
        {/* PAGE TITLE */}

        <div className="mb-8">
          <div className="mb-3 inline-flex rounded-full border border-violet-500/20 bg-violet-500/10 px-3 py-1 text-xs font-medium text-violet-300">
            AI IMAGE GENERATOR
          </div>

          <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
            Turn imagination into images
          </h1>

          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-400">
            Describe your idea, choose a style and create unique AI-generated
            images in seconds.
          </p>
        </div>

        {/* ALERTS */}

        {!config.enabled && (
          <div className="mb-5 rounded-xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-200">
            New image generation is currently disabled. You can still view and
            download existing images.
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-5 flex items-start justify-between gap-4 rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-300"
          >
            <span>{error}</span>

            <button onClick={() => setError("")} aria-label="Dismiss error">
              ✕
            </button>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="mb-5 flex items-start justify-between gap-4 rounded-xl border border-violet-500/20 bg-violet-500/10 p-4 text-sm text-violet-200"
          >
            <span>{notice}</span>

            <button onClick={() => setNotice("")} aria-label="Dismiss message">
              ✕
            </button>
          </div>
        )}

        {pendingRequest && (
          <div className="mb-5 rounded-xl border border-amber-500/20 bg-amber-500/10 p-4">
            <p className="text-sm text-amber-200">
              An earlier generation request has not been confirmed. Retrying
              will reuse its original idempotency key.
            </p>

            <button
              disabled={submitting || !config.enabled}
              onClick={() => void submitGeneration(pendingRequest)}
              className="mt-3 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50"
            >
              Retry original request
            </button>
          </div>
        )}

        {/* MAIN GRID */}

        <div className="grid gap-6 xl:grid-cols-[390px_minmax(0,1fr)]">
          {/* LEFT PANEL */}

          <section className="h-fit rounded-2xl border border-white/10 bg-[#151824] p-5 lg:p-6">
            <h2 className="text-lg font-semibold">Create your image</h2>

            <p className="mt-1 text-xs text-slate-400">
              Customize your generation settings
            </p>

            {/* PROMPT */}

            <div className="mt-7">
              <div className="mb-3 flex items-center justify-between">
                <label htmlFor="image-prompt" className="text-sm font-medium">
                  Describe your image
                </label>

                <button
                  disabled={isEditingDisabled}
                  onClick={() => setPrompt("")}
                  className="text-xs text-slate-400 hover:text-white disabled:opacity-40"
                >
                  Clear
                </button>
              </div>

              <textarea
                id="image-prompt"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                maxLength={2000}
                disabled={isEditingDisabled}
                rows={6}
                placeholder="A beautiful mountain landscape with golden sunlight..."
                className="w-full resize-y rounded-xl border border-white/10 bg-[#0d101a] p-4 text-sm leading-relaxed text-white outline-none placeholder:text-slate-600 focus:border-violet-500 disabled:opacity-60"
              />

              <div className="mt-2 flex justify-between text-xs text-slate-500">
                <span>Be descriptive for better results</span>

                <span>{prompt.length}/2000</span>
              </div>

              <button
                disabled={isEditingDisabled}
                onClick={() => {
                  const random =
                    EXAMPLE_PROMPTS[
                      Math.floor(Math.random() * EXAMPLE_PROMPTS.length)
                    ];

                  setPrompt(random);
                }}
                className="mt-4 rounded-lg border border-violet-500/20 bg-violet-500/10 px-3 py-2 text-xs font-medium text-violet-300 hover:bg-violet-500/20 disabled:opacity-40"
              >
                ✨ Try an example prompt
              </button>
            </div>

            {/* IMAGE STYLE */}

            <div className="mt-7">
              <h3 className="mb-3 text-sm font-medium">Image style</h3>

              <div className="grid grid-cols-3 gap-2">
                {config.styles.map((item) => {
                  const details = STYLE_DETAILS[item];
                  const selected = style === item;

                  return (
                    <button
                      key={item}
                      type="button"
                      disabled={submitting}
                      aria-pressed={selected}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();

                        console.log("Selected style:", item);

                        setStyle(item);
                      }}
                      style={{
                        cursor: submitting ? "not-allowed" : "pointer",
                        pointerEvents: "auto",
                        borderColor: selected ? "#8b5cf6" : "#343746",
                        backgroundColor: selected ? "#39265f" : "#10131e",
                        color: selected ? "#ddd6fe" : "#94a3b8",
                      }}
                      className="relative flex min-h-[76px] flex-col items-center justify-center gap-2 rounded-xl border px-2 py-3 transition"
                    >
                      {selected && (
                        <span className="absolute right-2 top-1 text-xs text-violet-300">
                          ✓
                        </span>
                      )}

                      <span className="text-xl">{details?.icon || "✦"}</span>

                      <span className="text-center text-[11px]">
                        {details?.label || item}
                      </span>
                    </button>
                  );
                })}
              </div>

              <p className="mt-3 text-xs text-violet-300">
                Selected style: {styleLabel(style)}
              </p>
            </div>
            {/* ASPECT RATIO */}

            <div className="mt-7">
              <h3 className="mb-3 text-sm font-medium">Aspect ratio</h3>

              <div className="grid grid-cols-5 gap-2">
                {Object.entries(config.aspectRatios).map(
                  ([ratio, dimensions]) => {
                    const selected = aspectRatio === ratio;

                    const scale =
                      26 / Math.max(dimensions.width, dimensions.height);

                    return (
                      <button
                        key={ratio}
                        type="button"
                        disabled={submitting}
                        aria-pressed={selected}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();

                          console.log("Selected aspect ratio:", ratio);

                          setAspectRatio(ratio);
                        }}
                        style={{
                          cursor: submitting ? "not-allowed" : "pointer",
                          pointerEvents: "auto",
                          borderColor: selected ? "#8b5cf6" : "#343746",
                          backgroundColor: selected ? "#39265f" : "#10131e",
                          color: selected ? "#ddd6fe" : "#94a3b8",
                        }}
                        className="relative flex flex-col items-center justify-center gap-2 rounded-lg border py-3"
                      >
                        {selected && (
                          <span className="absolute right-1 top-0 text-[10px]">
                            ✓
                          </span>
                        )}

                        <span className="flex h-7 items-center justify-center">
                          <span
                            className="block rounded-sm border-2 border-current"
                            style={{
                              width: dimensions.width * scale,
                              height: dimensions.height * scale,
                            }}
                          />
                        </span>

                        <span className="text-xs">{ratio}</span>
                      </button>
                    );
                  },
                )}
              </div>

              <p className="mt-3 text-xs text-violet-300">
                Selected ratio: {aspectRatio}
              </p>

              {config.aspectRatios[aspectRatio] && (
                <p className="mt-1 text-xs text-slate-500">
                  Output: {config.aspectRatios[aspectRatio].width}
                  {" × "}
                  {config.aspectRatios[aspectRatio].height}
                  {" px"}
                </p>
              )}
            </div>

            {/* GENERATION COST */}

            <div className="mt-7 space-y-3 rounded-xl border border-white/10 bg-[#10131e] p-4 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-400">Generation cost</span>

                <span className="font-semibold text-violet-300">
                  {wallet.unlimited ? "0 credits" : `${config.credits} credits`}
                </span>
              </div>

              <div className="flex justify-between">
                <span className="text-slate-400">Your balance</span>

                <span>{wallet.unlimited ? "Unlimited" : wallet.balance}</span>
              </div>

              {!wallet.unlimited && (
                <div className="flex justify-between border-t border-white/10 pt-3">
                  <span className="text-slate-400">
                    Balance after generation
                  </span>

                  <span>
                    {Math.max(0, (wallet.balance ?? 0) - config.credits)}
                  </span>
                </div>
              )}
            </div>

            {insufficientCredits && (
              <p className="mt-3 text-xs text-red-300">
                You do not have enough credits to generate an image.
              </p>
            )}

            {/* GENERATE BUTTON */}

            <button
              disabled={!canGenerate}
              onClick={() => void generateImage()}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-4 text-sm font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isGenerating ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  Generating...
                </>
              ) : (
                <>
                  ✦ Generate image
                  {!wallet.unlimited && ` · ${config.credits} credits`}
                </>
              )}
            </button>

            <p className="mt-3 text-center text-[11px] text-slate-500">
              Powered by FLUX · fal.ai
            </p>
          </section>

          {/* RIGHT PANEL */}

          <div className="min-w-0 space-y-6">
            <section className="rounded-2xl border border-white/10 bg-[#151824] p-5 lg:p-6">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Generated image</h2>

                  <p className="mt-1 text-xs text-slate-400">
                    Your creative output
                  </p>
                </div>

                {activeJob && (
                  <span
                    className={`rounded-full px-3 py-1 text-xs ${
                      activeJob.status === "completed"
                        ? "bg-emerald-500/10 text-emerald-300"
                        : activeJob.status === "failed"
                          ? "bg-red-500/10 text-red-300"
                          : "bg-violet-500/10 text-violet-300"
                    }`}
                  >
                    {activeJob.requiresReview && activeJob.status === "reserved"
                      ? "Requires review"
                      : activeJob.status === "reserved"
                        ? "Processing"
                        : activeJob.status === "completed"
                          ? "Completed"
                          : "Failed"}
                  </span>
                )}
              </div>

              {/* GENERATION PROGRESS */}

              {isGenerating ? (
                <div className="flex min-h-[420px] flex-col items-center justify-center rounded-xl border border-violet-500/20 bg-[#0d101a] p-8 text-center">
                  <div className="relative flex h-24 w-24 items-center justify-center">
                    <div className="absolute inset-0 animate-spin rounded-full border-2 border-violet-500/20 border-t-violet-500" />

                    <span className="text-4xl text-violet-400">✦</span>
                  </div>

                  <h3 className="mt-6 text-xl font-semibold">
                    {activeJob?.requiresReview
                      ? "Generation needs review"
                      : "Creating your image"}
                  </h3>

                  <p className="mt-3 max-w-sm text-sm leading-relaxed text-slate-400">
                    {activeJob?.requiresReview
                      ? "Your request is saved. Do not generate a replacement while reconciliation is pending."
                      : "Our AI is bringing your imagination to life. You can safely refresh this page."}
                  </p>

                  <div className="mt-7 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-white/5">
                    <div className="h-full w-1/2 animate-pulse rounded-full bg-gradient-to-r from-violet-600 to-indigo-400" />
                  </div>

                  <p className="mt-4 text-xs text-slate-500">
                    {activeJob?.submissionState === "submitted"
                      ? "Processing provider request"
                      : "Preparing generation"}
                  </p>
                </div>
              ) : selectedImage ? (
                /* IMAGE PREVIEW */

                <>
                  <div className="flex min-h-[280px] items-center justify-center overflow-hidden rounded-xl bg-[#090b12]">
                    {/* Signed R2 URLs are loaded directly. */}

                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      key={selectedImage.previewUrl}
                      src={selectedImage.previewUrl}
                      alt={selectedImage.prompt}
                      className="max-h-[650px] w-full object-contain"
                    />
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 text-xs text-slate-400">
                    <span className="rounded-md bg-white/5 px-3 py-1.5">
                      {selectedImage.width} × {selectedImage.height}
                    </span>

                    <span className="rounded-md bg-white/5 px-3 py-1.5">
                      {selectedImage.aspectRatio}
                    </span>

                    <span className="rounded-md bg-white/5 px-3 py-1.5">
                      {styleLabel(selectedImage.style)}
                    </span>

                    <span className="rounded-md bg-white/5 px-3 py-1.5">
                      {formatSize(selectedImage.size)}
                    </span>
                  </div>

                  <div className="mt-5 flex flex-wrap gap-3">
                    <button
                      disabled={downloading}
                      onClick={() => void downloadImage()}
                      className="rounded-xl bg-violet-600 px-5 py-3 text-sm font-semibold hover:bg-violet-500 disabled:opacity-50"
                    >
                      {downloading ? "Preparing..." : "↓ Download image"}
                    </button>

                    <button
                      onClick={reusePrompt}
                      className="rounded-xl border border-white/10 px-4 py-3 text-sm hover:bg-white/5"
                    >
                      Reuse prompt
                    </button>

                    <button
                      onClick={() => void openImage(selectedImage)}
                      className="rounded-xl border border-white/10 px-4 py-3 text-sm hover:bg-white/5"
                    >
                      Refresh preview
                    </button>
                  </div>

                  {/* PROJECT ASSIGNMENT */}

                  <div className="mt-6 border-t border-white/10 pt-5">
                    <label
                      htmlFor="image-project"
                      className="mb-3 block text-sm font-medium"
                    >
                      Assign to project
                    </label>

                    <select
                      id="image-project"
                      disabled={assigning}
                      value={selectedImage.projectId || ""}
                      onChange={(event) =>
                        void assignProject(event.target.value)
                      }
                      className="w-full rounded-xl border border-white/10 bg-[#0d101a] px-4 py-3 text-sm text-slate-200 outline-none focus:border-violet-500"
                    >
                      <option value="">No project</option>

                      {projects.map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.title}
                        </option>
                      ))}
                    </select>

                    {projects.length === 0 && (
                      <p className="mt-2 text-xs text-slate-500">
                        Create an image project from your{" "}
                        <Link href="/dashboard" className="text-violet-400">
                          dashboard
                        </Link>
                        .
                      </p>
                    )}
                  </div>

                  {/* ORIGINAL PROMPT */}

                  <div className="mt-6 rounded-xl bg-[#10131e] p-4">
                    <p className="text-xs font-medium text-slate-500">
                      ORIGINAL PROMPT
                    </p>

                    <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-300">
                      {selectedImage.prompt}
                    </p>
                  </div>
                </>
              ) : (
                /* EMPTY STATE */

                <div className="flex min-h-[420px] flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-[#10131e] p-8 text-center">
                  <div className="flex h-20 w-20 items-center justify-center rounded-2xl border border-violet-500/20 bg-violet-500/10 text-4xl text-violet-400">
                    ✦
                  </div>

                  <h3 className="mt-6 text-lg font-semibold">
                    Your imagination starts here
                  </h3>

                  <p className="mt-3 max-w-xs text-sm leading-relaxed text-slate-400">
                    Enter a prompt and select your preferred style to generate
                    your first AI image.
                  </p>
                </div>
              )}
            </section>

            {/* RECENT GENERATIONS */}

            <section className="rounded-2xl border border-white/10 bg-[#151824] p-5 lg:p-6">
              <div className="mb-5 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Recent generations</h2>

                  <p className="mt-1 text-xs text-slate-400">
                    Your latest creative work
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={refreshing}
                    onClick={() => void refreshGallery()}
                    className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 hover:bg-white/5 disabled:opacity-50"
                  >
                    {refreshing ? "Refreshing..." : "↻ Refresh"}
                  </button>

                  <Link
                    href="/gallery"
                    className="rounded-lg bg-violet-600/15 px-3 py-2 text-xs font-medium text-violet-300 hover:bg-violet-600/25"
                  >
                    View gallery →
                  </Link>
                </div>
              </div>

              {gallery.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 py-12 text-center text-sm text-slate-500">
                  No generated images yet
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {gallery.slice(0, 8).map((image) => (
                    <button
                      key={image.id}
                      disabled={isGenerating}
                      onClick={() => void openImage(image)}
                      className={`group overflow-hidden rounded-xl border text-left transition disabled:opacity-50 ${
                        selectedImage?.id === image.id
                          ? "border-violet-500"
                          : "border-white/10 hover:border-white/30"
                      }`}
                    >
                      <div className="aspect-square overflow-hidden bg-[#0d101a]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={image.previewUrl}
                          alt={image.prompt}
                          loading="lazy"
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        />
                      </div>

                      <div className="p-3">
                        <p className="truncate text-xs font-medium">
                          {styleLabel(image.style)}
                        </p>

                        <p className="mt-1 text-[11px] text-slate-500">
                          {image.aspectRatio}
                          {" · "}
                          {new Date(image.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>

        <footer className="mt-10 border-t border-white/5 py-6 text-center text-xs text-slate-600">
          CreatorStudio AI · Create without limits
        </footer>
      </div>
    </main>
  );
}

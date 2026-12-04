
"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from "react";

// ==========================================
// TYPES
// ==========================================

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

type Project = {
  id: string;
  title: string;
  kind: string;
};

type Wallet = {
  balance: number | null;
  unlimited: boolean;
};

// ==========================================
// CONSTANTS
// ==========================================

const STYLE_LABELS: Record<string, string> = {
  none: "No style",
  photorealistic: "Realistic",
  cinematic: "Cinematic",
  anime: "Anime",
  watercolor: "Watercolor",
  digital_art: "Digital Art",
  render_3d: "3D Render",
  storybook: "Storybook",
  minimalist: "Minimalist",
  fantasy: "Fantasy",
  product: "Product",
};

const SELECT_CLASS =
  "w-full rounded-xl border border-white/10 bg-[#10131e] px-4 py-3 text-sm text-slate-200 outline-none focus:border-violet-500";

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
  body?: unknown
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",

    headers: body !== undefined
      ? { "Content-Type": "application/json" }
      : undefined,

    body: body !== undefined
      ? JSON.stringify(body)
      : undefined,
  });

  const data = await response
    .json()
    .catch(() => null);

  if (!response.ok) {
    throw new ApiError(
      data?.error ||
        data?.message ||
        `Request failed (${response.status})`,
      response.status
    );
  }

  return data as T;
}

// ==========================================
// UTILITY FUNCTIONS
// ==========================================

function styleLabel(style: string) {
  return STYLE_LABELS[style] || style;
}

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(
      bytes / 1024 / 1024 / 1024
    ).toFixed(2)} GB`;
  }

  if (bytes >= 1024 * 1024) {
    return `${(
      bytes / 1024 / 1024
    ).toFixed(2)} MB`;
  }

  if (bytes >= 1024) {
    return `${(
      bytes / 1024
    ).toFixed(1)} KB`;
  }

  return `${bytes} B`;
}

function formatDate(date: string) {
  return new Date(date).toLocaleString(
    undefined,
    {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }
  );
}

// ==========================================
// MAIN PAGE
// ==========================================

export default function GalleryPage() {
  const router = useRouter();

  const [images, setImages] =
    useState<GeneratedImage[]>([]);

  const [projects, setProjects] =
    useState<Project[]>([]);

  const [wallet, setWallet] =
    useState<Wallet | null>(null);

  const [loading, setLoading] =
    useState(true);

  const [refreshing, setRefreshing] =
    useState(false);

  const [loadFailed, setLoadFailed] =
    useState(false);

  const [error, setError] =
    useState("");

  const [notice, setNotice] =
    useState("");

  // Filters

  const [search, setSearch] =
    useState("");

  const [styleFilter, setStyleFilter] =
    useState("all");

  const [ratioFilter, setRatioFilter] =
    useState("all");

  const [projectFilter, setProjectFilter] =
    useState("all");

  const [sortOrder, setSortOrder] =
    useState("newest");

  // Preview

  const [selectedImage, setSelectedImage] =
    useState<GeneratedImage | null>(null);

  const [previewLoading, setPreviewLoading] =
    useState(false);

  const previewRequestRef = useRef(0);

  const previewDialogRef =
    useRef<HTMLDialogElement>(null);

  // Download

  const [downloadingId, setDownloadingId] =
    useState<string | null>(null);

  // Delete

  const [deleteTarget, setDeleteTarget] =
    useState<GeneratedImage | null>(null);

  const [deleting, setDeleting] =
    useState(false);

  const deleteDialogRef =
    useRef<HTMLDialogElement>(null);

  // Project assignment

  const [assigning, setAssigning] =
    useState(false);

  // ========================================
  // ERROR HANDLING
  // ========================================

  const handleError = useCallback(
    (err: unknown) => {
      if (
        err instanceof ApiError &&
        err.status === 401
      ) {
        router.replace("/login");
        return;
      }

      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong."
      );
    },
    [router]
  );

  // ========================================
  // LOAD GALLERY
  // ========================================

  const loadGallery = useCallback(
    async (initial = false) => {
      if (initial) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }

      setError("");

      try {
        const [
          imageList,
          projectList,
          creditBalance,
        ] = await Promise.all([
          request<GeneratedImage[]>("/images"),

          request<Project[]>("/projects"),

          request<Wallet>("/credits/balance"),
        ]);

        setImages(imageList);

        setProjects(
          projectList.filter(
            (project) =>
              project.kind === "image"
          )
        );

        setWallet(creditBalance);

        setLoadFailed(false);

        setSelectedImage((current) => {
          if (!current) return null;

          return (
            imageList.find(
              (image) =>
                image.id === current.id
            ) ?? null
          );
        });
      } catch (err) {
        if (initial) {
          setLoadFailed(true);
        }

        handleError(err);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [handleError]
  );

  useEffect(() => {
    void loadGallery(true);
  }, [loadGallery]);

  // ========================================
  // AUTOMATIC PREVIEW URL REFRESH
  // ========================================

  useEffect(() => {
    // Preview URLs are valid for 15 minutes.
    // Refresh every 10 minutes.

    const timer = setInterval(() => {
      if (
        document.visibilityState === "visible"
      ) {
        void loadGallery();
      }
    }, 10 * 60 * 1000);

    return () => clearInterval(timer);
  }, [loadGallery]);

  // ========================================
  // GALLERY STATISTICS
  // ========================================

  const totalStorage = useMemo(() => {
    return images.reduce(
      (total, image) =>
        total + Number(image.size || 0),
      0
    );
  }, [images]);

  const assignedProjectCount = useMemo(() => {
    return new Set(
      images
        .map((image) => image.projectId)
        .filter(Boolean)
    ).size;
  }, [images]);

  // ========================================
  // AVAILABLE FILTER OPTIONS
  // ========================================

  const availableStyles = useMemo(() => {
    return Array.from(
      new Set(
        images.map((image) => image.style)
      )
    ).sort();
  }, [images]);

  const availableRatios = useMemo(() => {
    return Array.from(
      new Set(
        images.map(
          (image) => image.aspectRatio
        )
      )
    ).sort();
  }, [images]);

  // ========================================
  // SEARCH / FILTER / SORT
  // ========================================

  const filteredImages = useMemo(() => {
    const query =
      search.trim().toLowerCase();

    const result = images.filter((image) => {
      const projectName =
        projects.find(
          (project) =>
            project.id === image.projectId
        )?.title || "";

      const matchesSearch =
        !query ||
        image.prompt.toLowerCase()
          .includes(query) ||
        styleLabel(image.style)
          .toLowerCase()
          .includes(query) ||
        projectName.toLowerCase()
          .includes(query);

      const matchesStyle =
        styleFilter === "all" ||
        image.style === styleFilter;

      const matchesRatio =
        ratioFilter === "all" ||
        image.aspectRatio === ratioFilter;

      const matchesProject =
        projectFilter === "all" ||
        (
          projectFilter === "unassigned"
            ? !image.projectId
            : image.projectId === projectFilter
        );

      return (
        matchesSearch &&
        matchesStyle &&
        matchesRatio &&
        matchesProject
      );
    });

    result.sort((a, b) => {
      const first =
        new Date(a.createdAt).getTime();

      const second =
        new Date(b.createdAt).getTime();

      return sortOrder === "oldest"
        ? first - second
        : second - first;
    });

    return result;
  }, [
    images,
    projects,
    search,
    styleFilter,
    ratioFilter,
    projectFilter,
    sortOrder,
  ]);

  function resetFilters() {
    setSearch("");
    setStyleFilter("all");
    setRatioFilter("all");
    setProjectFilter("all");
    setSortOrder("newest");
  }

  // ========================================
  // PREVIEW IMAGE
  // ========================================

  async function openPreview(
    image: GeneratedImage
  ) {
    const requestId =
      ++previewRequestRef.current;

    setSelectedImage(image);
    setPreviewLoading(true);
    setError("");

    try {
      const freshImage =
        await request<GeneratedImage>(
          `/images/${image.id}`
        );

      if (
        requestId !== previewRequestRef.current
      ) {
        return;
      }

      setSelectedImage(freshImage);

      setImages((previous) =>
        previous.map((item) =>
          item.id === freshImage.id
            ? freshImage
            : item
        )
      );
    } catch (err) {
      if (
        requestId === previewRequestRef.current
      ) {
        handleError(err);
      }
    } finally {
      if (
        requestId === previewRequestRef.current
      ) {
        setPreviewLoading(false);
      }
    }
  }

  function closePreview() {
    previewRequestRef.current += 1;

    setSelectedImage(null);
    setPreviewLoading(false);
  }

  const previewOpen =
    selectedImage !== null;

  useEffect(() => {
    const dialog = previewDialogRef.current;

    if (!dialog) return;

    if (previewOpen && !dialog.open) {
      dialog.showModal();
    } else if (!previewOpen && dialog.open) {
      dialog.close();
    }
  }, [previewOpen]);

  // ========================================
  // DOWNLOAD IMAGE
  // ========================================

  async function downloadImage(
    imageId: string
  ) {
    if (downloadingId) return;

    setDownloadingId(imageId);
    setError("");

    try {
      const result =
        await request<{ url: string }>(
          `/images/${imageId}/download`
        );

      const link =
        document.createElement("a");

      link.href = result.url;
      link.rel = "noopener noreferrer";

      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      handleError(err);
    } finally {
      setDownloadingId(null);
    }
  }

  // ========================================
  // DELETE IMAGE
  // ========================================

  function confirmDelete(
    image: GeneratedImage
  ) {
    setDeleteTarget(image);
    setError("");
  }

  const deleteOpen =
    deleteTarget !== null;

  useEffect(() => {
    const dialog = deleteDialogRef.current;

    if (!dialog) return;

    if (deleteOpen && !dialog.open) {
      dialog.showModal();
    } else if (!deleteOpen && dialog.open) {
      dialog.close();
    }
  }, [deleteOpen]);

  async function deleteImage() {
    if (!deleteTarget || deleting) {
      return;
    }

    const imageId = deleteTarget.id;

    setDeleting(true);
    setError("");

    try {
      await request<{ ok: boolean }>(
        `/images/${imageId}`,
        "DELETE"
      );

      setImages((previous) =>
        previous.filter(
          (image) => image.id !== imageId
        )
      );

      if (selectedImage?.id === imageId) {
        closePreview();
      }

      setDeleteTarget(null);

      setNotice(
        "Image removed from your gallery."
      );
    } catch (err) {
      handleError(err);
    } finally {
      setDeleting(false);
    }
  }

  // ========================================
  // ASSIGN IMAGE TO PROJECT
  // ========================================

  async function assignProject(
    imageId: string,
    projectId: string
  ) {
    if (assigning) return;

    setAssigning(true);
    setError("");

    try {
      const updated =
        await request<GeneratedImage>(
          `/images/${imageId}/project`,
          "PATCH",
          {
            projectId: projectId || null,
          }
        );

      setImages((previous) =>
        previous.map((image) =>
          image.id === updated.id
            ? updated
            : image
        )
      );

      setSelectedImage((current) =>
        current?.id === updated.id
          ? updated
          : current
      );

      setNotice(
        projectId
          ? "Image assigned to project."
          : "Image removed from project."
      );
    } catch (err) {
      handleError(err);
    } finally {
      setAssigning(false);
    }
  }

  // ========================================
  // COPY PROMPT
  // ========================================

  async function copyPrompt(prompt: string) {
    try {
      await navigator.clipboard.writeText(
        prompt
      );

      setNotice(
        "Prompt copied to clipboard."
      );
    } catch {
      setError(
        "Unable to copy the prompt."
      );
    }
  }

  // ========================================
  // LOADING SCREEN
  // ========================================

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0b0d15] text-white">
        <div className="text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-violet-500/20 border-t-violet-500" />

          <p className="mt-4 text-sm text-slate-400">
            Loading your gallery...
          </p>
        </div>
      </main>
    );
  }

  // ========================================
  // MAIN LAYOUT
  // ========================================

  return (
    <main className="min-h-screen bg-[#0b0d15] text-slate-100">

      {/* HEADER */}

      <header className="border-b border-white/10 bg-[#10131e]">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-5 py-5 lg:px-8">

          <div className="flex flex-wrap items-center gap-4">

            <Link
              href="/dashboard"
              className="rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-300 hover:bg-white/5"
            >
              ← Dashboard
            </Link>

            <div>
              <p className="text-lg font-bold">
                <span className="mr-2 text-violet-400">
                  ✦
                </span>
                CreatorStudio AI
              </p>

              <p className="text-xs text-slate-500">
                My creative gallery
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">

            {wallet && (
              <Link
                href="/credits"
                className="rounded-xl border border-violet-500/20 bg-violet-500/10 px-4 py-2.5 text-sm text-violet-300"
              >
                ◈{" "}
                {wallet.unlimited
                  ? "Unlimited"
                  : `${wallet.balance ?? 0} credits`}
              </Link>
            )}

            <Link
              href="/tools/image"
              className="rounded-xl bg-violet-600 px-4 py-3 text-sm font-semibold text-white hover:bg-violet-500"
            >
              + Create image
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] px-5 py-8 lg:px-8">

        {/* PAGE TITLE */}

        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">

          <div>
            <p className="mb-3 text-xs font-semibold tracking-widest text-violet-400">
              CREATIVE LIBRARY
            </p>

            <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
              Your creations
            </h1>

            <p className="mt-3 text-sm text-slate-400">
              Explore, organize and manage
              your AI-generated images.
            </p>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadGallery()}
            className="rounded-xl border border-white/10 px-4 py-3 text-sm hover:bg-white/5 disabled:opacity-50"
          >
            {refreshing
              ? "Refreshing..."
              : "↻ Refresh gallery"}
          </button>
        </div>

        {/* ALERTS */}

        {error && (
          <div
            role="alert"
            className="mb-5 flex items-start justify-between gap-3 rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-300"
          >
            <span>{error}</span>

            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setError("")}
            >
              ✕
            </button>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="mb-5 flex items-start justify-between gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-4 text-sm text-emerald-300"
          >
            <span>{notice}</span>

            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => setNotice("")}
            >
              ✕
            </button>
          </div>
        )}

        {/* STATISTICS */}

        <section className="mb-8 grid gap-4 sm:grid-cols-3">

          <div className="rounded-2xl border border-white/10 bg-[#151824] p-6">
            <p className="text-sm text-slate-400">
              Loaded images
            </p>

            <p className="mt-3 text-3xl font-bold">
              {images.length}
            </p>

            <p className="mt-2 text-xs text-violet-400">
              Your creative collection
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#151824] p-6">
            <p className="text-sm text-slate-400">
              Assigned projects
            </p>

            <p className="mt-3 text-3xl font-bold">
              {assignedProjectCount}
            </p>

            <p className="mt-2 text-xs text-violet-400">
              Organized creative work
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#151824] p-6">
            <p className="text-sm text-slate-400">
              Loaded image size
            </p>

            <p className="mt-3 text-3xl font-bold">
              {formatSize(totalStorage)}
            </p>

            <p className="mt-2 text-xs text-violet-400">
              Active gallery files
            </p>
          </div>
        </section>

        {/* FILTERS */}

        <section className="mb-6 rounded-2xl border border-white/10 bg-[#151824] p-5">

          <label
            htmlFor="gallery-search"
            className="sr-only"
          >
            Search images
          </label>

          <input
            id="gallery-search"
            type="search"
            value={search}
            onChange={(event) =>
              setSearch(event.target.value)
            }
            placeholder="Search by prompt, style or project..."
            className="w-full rounded-xl border border-white/10 bg-[#10131e] px-4 py-3.5 text-sm text-white outline-none placeholder:text-slate-500 focus:border-violet-500"
          />

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">

            <select
              aria-label="Filter by image style"
              value={styleFilter}
              onChange={(event) =>
                setStyleFilter(event.target.value)
              }
              className={SELECT_CLASS}
            >
              <option value="all">
                All styles
              </option>

              {availableStyles.map((style) => (
                <option
                  key={style}
                  value={style}
                >
                  {styleLabel(style)}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by aspect ratio"
              value={ratioFilter}
              onChange={(event) =>
                setRatioFilter(event.target.value)
              }
              className={SELECT_CLASS}
            >
              <option value="all">
                All aspect ratios
              </option>

              {availableRatios.map((ratio) => (
                <option
                  key={ratio}
                  value={ratio}
                >
                  {ratio}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by project"
              value={projectFilter}
              onChange={(event) =>
                setProjectFilter(
                  event.target.value
                )
              }
              className={SELECT_CLASS}
            >
              <option value="all">
                All projects
              </option>

              <option value="unassigned">
                Unassigned images
              </option>

              {projects.map((project) => (
                <option
                  key={project.id}
                  value={project.id}
                >
                  {project.title}
                </option>
              ))}
            </select>

            <select
              aria-label="Sort images"
              value={sortOrder}
              onChange={(event) =>
                setSortOrder(event.target.value)
              }
              className={SELECT_CLASS}
            >
              <option value="newest">
                Newest first
              </option>

              <option value="oldest">
                Oldest first
              </option>
            </select>
          </div>

          <div className="mt-4 flex items-center justify-between gap-3">

            <p className="text-xs text-slate-400">
              Showing {filteredImages.length} of{" "}
              {images.length} loaded images
            </p>

            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-medium text-violet-400 hover:text-violet-300"
            >
              Reset filters
            </button>
          </div>
        </section>

        {/* LOAD FAILURE */}

        {loadFailed ? (
          <section className="rounded-2xl border border-white/10 bg-[#151824] p-12 text-center">

            <h2 className="text-xl font-semibold">
              Unable to load your gallery
            </h2>

            <button
              type="button"
              onClick={() => void loadGallery(true)}
              className="mt-5 rounded-xl bg-violet-600 px-5 py-3 text-sm font-semibold"
            >
              Try again
            </button>
          </section>

        ) : images.length === 0 ? (

          /* EMPTY GALLERY */

          <section className="rounded-2xl border border-dashed border-white/10 bg-[#151824] px-6 py-20 text-center">

            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-2xl bg-violet-500/10 text-4xl text-violet-400">
              ✦
            </div>

            <h2 className="mt-6 text-xl font-semibold">
              Your gallery is empty
            </h2>

            <p className="mx-auto mt-3 max-w-sm text-sm leading-relaxed text-slate-400">
              Generate your first AI image
              and start building your creative
              collection.
            </p>

            <Link
              href="/tools/image"
              className="mt-6 inline-block rounded-xl bg-violet-600 px-6 py-3 text-sm font-semibold text-white"
            >
              Create your first image
            </Link>
          </section>

        ) : filteredImages.length === 0 ? (

          /* NO FILTER RESULTS */

          <section className="rounded-2xl border border-white/10 bg-[#151824] py-16 text-center">

            <h2 className="text-lg font-semibold">
              No matching images
            </h2>

            <p className="mt-2 text-sm text-slate-400">
              Try a different search or
              reset your filters.
            </p>

            <button
              type="button"
              onClick={resetFilters}
              className="mt-5 rounded-xl border border-violet-500/30 px-5 py-3 text-sm text-violet-300"
            >
              Clear all filters
            </button>
          </section>

        ) : (

          /* IMAGE GRID */

          <section className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">

            {filteredImages.map((image) => {
              const projectName =
                projects.find(
                  (project) =>
                    project.id === image.projectId
                )?.title;

              return (
                <article
                  key={image.id}
                  className="group min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-[#151824] transition hover:border-violet-500/40"
                >

                  {/* THUMBNAIL */}

                  <button
                    type="button"
                    onClick={() =>
                      void openPreview(image)
                    }
                    className="relative block aspect-[4/3] w-full cursor-pointer overflow-hidden bg-[#090b12]"
                    aria-label={`Preview ${image.prompt}`}
                  >

                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={image.previewUrl}
                      alt={image.prompt}
                      loading="lazy"
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    />

                    <span className="absolute right-3 top-3 rounded-md bg-black/60 px-2 py-1 text-xs text-white">
                      {image.aspectRatio}
                    </span>
                  </button>

                  {/* IMAGE INFORMATION */}

                  <div className="p-4">

                    <p
                      title={image.prompt}
                      className="line-clamp-2 min-h-[40px] text-sm font-medium leading-5"
                    >
                      {image.prompt}
                    </p>

                    <div className="mt-3 flex flex-wrap gap-2">

                      <span className="rounded-md bg-violet-500/10 px-2 py-1 text-[11px] text-violet-300">
                        {styleLabel(image.style)}
                      </span>

                      <span className="rounded-md bg-white/5 px-2 py-1 text-[11px] text-slate-400">
                        {image.width} × {image.height}
                      </span>
                    </div>

                    <p className="mt-3 truncate text-xs text-slate-500">
                      {projectName
                        ? `Project: ${projectName}`
                        : "No project assigned"}
                    </p>

                    <div className="mt-2 flex flex-wrap justify-between gap-2 text-[11px] text-slate-500">
                      <span>
                        {formatDate(image.createdAt)}
                      </span>

                      <span>
                        {formatSize(image.size)}
                      </span>
                    </div>

                    {/* CARD ACTIONS */}

                    <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/10 pt-4">

                      <button
                        type="button"
                        onClick={() =>
                          void openPreview(image)
                        }
                        className="cursor-pointer rounded-lg border border-white/10 px-2 py-2.5 text-xs hover:bg-white/5"
                      >
                        Preview
                      </button>

                      <button
                        type="button"
                        disabled={
                          downloadingId !== null
                        }
                        onClick={() =>
                          void downloadImage(image.id)
                        }
                        className="cursor-pointer rounded-lg bg-violet-600/15 px-2 py-2.5 text-xs text-violet-300 hover:bg-violet-600/25 disabled:opacity-50"
                      >
                        {downloadingId === image.id
                          ? "Wait..."
                          : "Download"}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          confirmDelete(image)
                        }
                        className="cursor-pointer rounded-lg bg-red-500/10 px-2 py-2.5 text-xs text-red-300 hover:bg-red-500/20"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </section>
        )}

        <footer className="mt-10 border-t border-white/5 py-6 text-center text-xs text-slate-600">
          CreatorStudio AI · Creative library
        </footer>
      </div>

      {/* ==================================
          IMAGE PREVIEW DIALOG
      ================================== */}

      <dialog
        ref={previewDialogRef}
        aria-labelledby="preview-title"
        onCancel={(event) => {
          event.preventDefault();
          closePreview();
        }}
        className="fixed inset-0 m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-6xl overflow-y-auto rounded-2xl border border-white/10 bg-[#151824] p-0 text-slate-100 backdrop:bg-black/80"
      >

        {selectedImage && (
          <>
            <div className="flex items-center justify-between gap-4 border-b border-white/10 p-5">

              <h2
                id="preview-title"
                className="text-lg font-semibold"
              >
                Image preview
              </h2>

              <button
                type="button"
                aria-label="Close preview"
                onClick={closePreview}
                className="rounded-lg border border-white/10 px-3 py-2 hover:bg-white/5"
              >
                ✕
              </button>
            </div>

            {error && (
              <p
                role="alert"
                className="mx-5 mt-4 rounded-lg bg-red-500/10 p-3 text-sm text-red-300"
              >
                {error}
              </p>
            )}

            {notice && (
              <p
                role="status"
                className="mx-5 mt-4 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-300"
              >
                {notice}
              </p>
            )}

            <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1fr)_320px]">

              {/* FULL IMAGE */}

              <div className="flex min-h-[250px] items-center justify-center overflow-hidden rounded-xl bg-[#090b12]">

                {previewLoading ? (
                  <div className="h-8 w-8 animate-spin rounded-full border-4 border-violet-500/20 border-t-violet-500" />
                ) : (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={selectedImage.previewUrl}
                    alt={selectedImage.prompt}
                    className="max-h-[65vh] w-full object-contain"
                  />
                )}
              </div>

              {/* DETAILS */}

              <div className="min-w-0 space-y-5">

                <div>
                  <p className="text-xs font-semibold tracking-wider text-slate-500">
                    ORIGINAL PROMPT
                  </p>

                  <p className="mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-300">
                    {selectedImage.prompt}
                  </p>

                  <button
                    type="button"
                    onClick={() =>
                      void copyPrompt(
                        selectedImage.prompt
                      )
                    }
                    className="mt-3 text-xs font-medium text-violet-400"
                  >
                    Copy prompt
                  </button>
                </div>

                <div className="space-y-3 rounded-xl bg-[#10131e] p-4 text-xs">

                  {[
                    [
                      "Style",
                      styleLabel(
                        selectedImage.style
                      ),
                    ],
                    [
                      "Aspect ratio",
                      selectedImage.aspectRatio,
                    ],
                    [
                      "Resolution",
                      `${selectedImage.width} × ${selectedImage.height}`,
                    ],
                    [
                      "File size",
                      formatSize(
                        selectedImage.size
                      ),
                    ],
                    [
                      "Format",
                      selectedImage.contentType,
                    ],
                    [
                      "Model",
                      selectedImage.model,
                    ],
                    [
                      "Created",
                      formatDate(
                        selectedImage.createdAt
                      ),
                    ],
                  ].map(([label, value]) => (
                    <div
                      key={label}
                      className="flex justify-between gap-4"
                    >
                      <span className="shrink-0 text-slate-500">
                        {label}
                      </span>

                      <span className="break-all text-right text-slate-300">
                        {value}
                      </span>
                    </div>
                  ))}
                </div>

                {/* PROJECT ASSIGNMENT */}

                <div>
                  <label
                    htmlFor="preview-project"
                    className="mb-3 block text-sm font-medium"
                  >
                    Assign to project
                  </label>

                  <select
                    id="preview-project"
                    disabled={assigning}
                    value={
                      selectedImage.projectId || ""
                    }
                    onChange={(event) =>
                      void assignProject(
                        selectedImage.id,
                        event.target.value
                      )
                    }
                    className={SELECT_CLASS}
                  >
                    <option value="">
                      No project
                    </option>

                    {projects.map((project) => (
                      <option
                        key={project.id}
                        value={project.id}
                      >
                        {project.title}
                      </option>
                    ))}
                  </select>

                  {assigning && (
                    <p className="mt-2 text-xs text-slate-400">
                      Saving project...
                    </p>
                  )}

                  {projects.length === 0 && (
                    <p className="mt-2 text-xs text-slate-500">
                      Create an image project
                      from your dashboard first.
                    </p>
                  )}
                </div>

                {/* PREVIEW ACTIONS */}

                <button
                  type="button"
                  disabled={downloadingId !== null}
                  onClick={() =>
                    void downloadImage(
                      selectedImage.id
                    )
                  }
                  className="w-full rounded-xl bg-violet-600 px-4 py-3 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
                >
                  {downloadingId === selectedImage.id
                    ? "Preparing download..."
                    : "↓ Download image"}
                </button>

                <button
                  type="button"
                  disabled={previewLoading}
                  onClick={() =>
                    void openPreview(selectedImage)
                  }
                  className="w-full rounded-xl border border-white/10 px-4 py-3 text-sm hover:bg-white/5"
                >
                  Refresh preview
                </button>

                <button
                  type="button"
                  onClick={() =>
                    confirmDelete(selectedImage)
                  }
                  className="w-full rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300"
                >
                  Delete image
                </button>
              </div>
            </div>
          </>
        )}
      </dialog>

      {/* ==================================
          DELETE CONFIRMATION DIALOG
      ================================== */}

      <dialog
        ref={deleteDialogRef}
        aria-labelledby="delete-title"
        onCancel={(event) => {
          event.preventDefault();

          if (!deleting) {
            setDeleteTarget(null);
          }
        }}
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-white/10 bg-[#151824] p-6 text-slate-100 backdrop:bg-black/80"
      >

        {deleteTarget && (
          <>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-500/10 text-2xl text-red-400">
              !
            </div>

            <h2
              id="delete-title"
              className="mt-5 text-xl font-semibold"
            >
              Delete this image?
            </h2>

            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              This image will be removed from
              your gallery and will no longer
              be accessible through the app.
              Previously spent generation credits
              will not be refunded.
            </p>

            <div className="mt-4 rounded-xl bg-[#10131e] p-3">

              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={deleteTarget.previewUrl}
                alt={deleteTarget.prompt}
                className="mx-auto max-h-40 rounded-lg object-contain"
              />

              <p className="mt-3 line-clamp-2 text-xs text-slate-400">
                {deleteTarget.prompt}
              </p>
            </div>

            {error && (
              <p
                role="alert"
                className="mt-3 text-xs text-red-300"
              >
                {error}
              </p>
            )}

            <div className="mt-6 grid grid-cols-2 gap-3">

              <button
                type="button"
                disabled={deleting}
                onClick={() =>
                  setDeleteTarget(null)
                }
                className="rounded-xl border border-white/10 px-4 py-3 text-sm hover:bg-white/5 disabled:opacity-50"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={deleting}
                onClick={() =>
                  void deleteImage()
                }
                className="rounded-xl bg-red-600 px-4 py-3 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {deleting
                  ? "Deleting..."
                  : "Delete image"}
              </button>
            </div>
          </>
        )}
      </dialog>
    </main>
  );
}

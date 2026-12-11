"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { request, ApiError, message, type User } from "../lib/studio";
export default function StudioShell({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) {
  const [user, setUser] = useState<User | null>(null),
    [error, setError] = useState(""),
    [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false);
  const router = useRouter(),
    path = usePathname();
  useEffect(() => {
    let live = true;
    request<User>("/me")
      .then((u) => {
        if (live) setUser(u);
      })
      .catch((e) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 401) router.replace("/login");
        else setError(message(e));
      });
    return () => {
      live = false;
    };
  }, [router, path]);
  async function logout() {
    setBusy(true);
    try {
      await request("/logout", "POST");
      router.replace("/login");
      router.refresh();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }
  const nav = [
    ["Overview", "/dashboard"],
    ["My Projects", "/projects"],
    ["My Gallery", "/gallery"],
    ["Image Generator", "/tools/image"],
    ["Video Generator", "/tools/video"],
    ["Video Gallery", "/videos"],
    ["Story to Video", "/stories"],
    ...(user?.role === "owner" ? [["Master Story", "/master-stories"]] : []),
    ["Credits", "/credits"],
    ["Plans", "/pricing"],
    ["Settings", "/settings"],
    ...(user && ["owner", "admin"].includes(user.role)
      ? [["Admin Dashboard", "/admin"]]
      : []),
  ];
  if (!user)
    return (
      <main className="p-8 text-slate-100">
        {error || "Loading workspace…"}{" "}
        {error && <Link href="/login">Log in</Link>}
      </main>
    );
  return (
    <div className="min-h-screen bg-[#0b0d15] text-slate-100 lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="border-b border-white/10 bg-[#151824] p-5 lg:min-h-screen lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between">
          <Link href="/dashboard" className="font-bold text-violet-300">
            ✦ CreatorStudio AI
          </Link>
          <button
            type="button"
            className="lg:hidden"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            Menu
          </button>
        </div>
        <nav
          className={`${open ? "block" : "hidden"} mt-6 space-y-2 lg:block`}
          aria-label="Studio navigation"
        >
          {nav.map(([label, href]) => (
            <Link
              key={href}
              href={href}
              aria-current={
                path === href || path.startsWith(href + "/")
                  ? "page"
                  : undefined
              }
              className={`block rounded-lg px-3 py-2 text-sm ${path === href || path.startsWith(href + "/") ? "bg-violet-600/25 text-violet-200" : "text-slate-300 hover:bg-white/5"}`}
            >
              {label}
            </Link>
          ))}
          <p className="px-3 pt-4 text-xs text-slate-500">COMING SOON</p>
          {["Social Posts", "Thumbnail Maker"].map((t) => (
            <span key={t} className="block px-3 py-2 text-sm text-slate-500">
              {t}
            </span>
          ))}
          <div className="mt-6 border-t border-white/10 pt-4">
            <p className="break-all text-sm">{user.name}</p>
            <p className="text-xs text-slate-400">{user.role}</p>
            <button type="button" disabled={busy} onClick={() => void logout()}>
              Sign out
            </button>
          </div>
        </nav>
      </aside>
      <main className="min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <span className="text-sm text-slate-400">Workspace / {title}</span>
          <Link
            href="/credits"
            className="rounded-lg bg-violet-500/10 px-3 py-2 text-violet-300"
          >
            {user.unlimited ? "∞ Unlimited" : `${user.balance ?? 0} credits`}
          </Link>
        </header>
        <div className="mx-auto max-w-[1500px] p-5 lg:p-8">
          {error && (
            <p role="alert" className="text-red-300">
              {error}
            </p>
          )}
          {children}
        </div>
      </main>
    </div>
  );
}

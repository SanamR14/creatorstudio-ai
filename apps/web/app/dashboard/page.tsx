import Link from "next/link";
import StudioShell from "../components/studio-shell";
export default function Dashboard() {
  return (
    <StudioShell title="Overview">
      <h1 className="text-3xl font-bold">Local AI Production Studio</h1>
      <p className="my-4">Create stories and books without paid AI APIs.</p>
      <div className="grid gap-4 md:grid-cols-2">
        {[
          ["Master Story", "/master-stories"],
          ["Storybook Studio", "/storybooks"],
        ].map(([t, h]) => (
          <Link
            key={h}
            className="rounded-xl border border-white/10 p-6"
            href={h}
          >
            {t}
          </Link>
        ))}
      </div>
      <p className="mt-6">Local image and video generation: upcoming.</p>
    </StudioShell>
  );
}

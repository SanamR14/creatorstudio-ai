"use client";
import Link from "next/link";
import StudioShell from "../components/studio-shell";
import { action } from "../lib/studio";
import { VideoLibrary } from "./video-library";
export default function Videos() {
  return (
    <StudioShell title="Video gallery">
      <div className="mb-5 flex justify-between">
        <h1 className="text-2xl font-bold">Video gallery</h1>
        <Link className={action} href="/tools/video">
          Create video
        </Link>
      </div>
      <VideoLibrary />
    </StudioShell>
  );
}

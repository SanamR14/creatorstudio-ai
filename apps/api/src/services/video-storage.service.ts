import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { uploadFile } from "./storage.service";
import { CreditError } from "./credit.service";
import ffmpegStatic from 'ffmpeg-static';

const run = promisify(execFile);
export function assetType(b: Buffer) {
  if (b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255)
    return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    return "image/png";
  if (
    b.toString("ascii", 0, 4) === "RIFF" &&
    b.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  if (
    b.toString("ascii", 0, 4) === "RIFF" &&
    b.toString("ascii", 8, 12) === "WAVE"
  )
    return "audio/wav";
  if (
    b.toString("ascii", 0, 3) === "ID3" ||
    (b.length > 2 && b[0] === 255 && (b[1] & 224) === 224)
  )
    return "audio/mpeg";
  throw new CreditError("Unsupported file signature", 400);
}
export async function storeVideo(
  url: string,
  userId: string,
  jobId: string,
  silent: boolean,
) {
  const u = new URL(url);
  if (
    u.protocol !== "https:" ||
    !(u.hostname === "fal.media" || u.hostname.endsWith(".fal.media")) ||
    u.username ||
    u.password ||
    u.port
  )
    throw new Error("Untrusted video URL");
  const r = await fetch(u, {
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
  if (!r.ok || !r.body) throw new Error("Video download failed");
  const max = 100 * 1024 * 1024;
  const reader = r.body.getReader();
  let size = 0;
  const chunks: Buffer[] = [];
  try {
    while (true) {
      const x = await reader.read();
      if (x.done) break;
      size += x.value.length;
      if (size > max) {
        await reader.cancel();
        throw new Error("Video exceeds 100 MB");
      }
      chunks.push(Buffer.from(x.value));
    }
  } finally {
    reader.releaseLock();
  }
  let b = Buffer.concat(chunks);
  if (b.toString("ascii", 4, 8) !== "ftyp") throw new Error("Invalid MP4");
  if (silent) {
    const dir = await mkdtemp(join(tmpdir(), "studio-video-"));
    try {
      await writeFile(join(dir, "in.mp4"), b);
      await run(
        process.env.FFMPEG_PATH ||ffmpegStatic || "ffmpeg",
        [
          "-nostdin",
          "-i",
          join(dir, "in.mp4"),
          "-map",
          "0:v:0",
          "-c:v",
          "copy",
          "-an",
          join(dir, "out.mp4"),
        ],
        { timeout: 120000, maxBuffer: 1024 * 1024 },
      );
      b = await readFile(join(dir, "out.mp4"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  return uploadFile(`users/${userId}/videos/${jobId}.mp4`, b, "video/mp4");
}
export async function storeAsset(userId: string, b: Buffer) {
  const type = assetType(b);
  return uploadFile(`users/${userId}/assets/${randomUUID()}`, b, type);
}

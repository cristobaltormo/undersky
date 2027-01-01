import { spawn } from "node:child_process";
import { once } from "node:events";
import { rename, rm } from "node:fs/promises";
import { UserError } from "./errors.js";

export async function encodeVideo(path: string, framesPerSecond: number, produce: (write: (image: Buffer) => Promise<void>) => Promise<unknown>): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp.mp4`;
  const ffmpeg = spawn("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-c:v", "png", "-framerate", String(framesPerSecond), "-i", "-",
    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-crf", "14", "-preset", "medium",
    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-movflags", "+faststart", temporary,
  ], { stdio: ["pipe", "ignore", "pipe"] });
  let problem = "";
  ffmpeg.stderr.on("data", (chunk: Buffer) => (problem = (problem + chunk.toString()).slice(-2000)));
  ffmpeg.stdin.on("error", () => {});
  const finished = new Promise<void>((done, fail) => {
    ffmpeg.on("error", (error: NodeJS.ErrnoException) => fail(new UserError(error.code === "ENOENT" ? "ffmpeg is not installed" : error.message)));
    ffmpeg.on("close", (code) => (code === 0 ? done() : fail(new UserError(`ffmpeg failed: ${problem.trim() || `code ${code}`}`))));
  });
  finished.catch(() => {});
  try {
    await produce(async (image) => {
      if (!ffmpeg.stdin.write(image)) await Promise.race([once(ffmpeg.stdin, "drain"), finished]);
    });
    ffmpeg.stdin.end();
    await finished;
    await rename(temporary, path);
  } catch (error) {
    ffmpeg.kill("SIGKILL");
    await finished.catch(() => {});
    await rm(temporary, { force: true });
    throw error;
  }
}

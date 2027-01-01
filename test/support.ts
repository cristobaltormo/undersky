import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { Renderer } from "../src/renderer.js";

export const sandbox = process.env.UNDERSKY_SANDBOX !== "off";

export async function temporary(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "undersky-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

export function rendererFor(t: TestContext, timeoutMs = 30_000): Renderer {
  const renderer = new Renderer({ sandbox, timeoutMs });
  t.after(() => renderer.close());
  return renderer;
}

export async function writeScene(directory: string, script: string, manifest: object = {}): Promise<string> {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "scene.json"), JSON.stringify({ title: "Test", ...manifest }));
  await writeFile(join(directory, "scene.js"), script);
  return directory;
}

export const SMALL = { width: 200, height: 200, scale: 1 };

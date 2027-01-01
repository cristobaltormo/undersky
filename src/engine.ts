import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { bucket } from "./clock.js";
import { type Config, resolveWallpaper, type Wallpaper } from "./config.js";
import { type Picture, type Variant, VARIANTS } from "./devices.js";
import { messageOf, UserError } from "./errors.js";
import { readIfExists, ROOT, stableJson, writeAtomic } from "./files.js";
import type { Renderer } from "./renderer.js";
import { hashDirectory } from "./scene.js";
import { collect, dropFields } from "./source.js";

export interface Published {
  key: string;
  scene: string;
  renderedAt: string;
  files: Partial<Record<Variant, string>>;
  state: unknown;
}

export interface Status {
  checkedAt: string | null;
  renderedAt: string | null;
  error: string | null;
}

export interface Outcome {
  published: Published;
  changed: boolean;
}

const IMAGE = /^(lock|home)-[0-9a-f]{16}\.png$/;
const LEFTOVER_MS = 10 * 60_000;
const BACKOFF_MS = 60_000;

function isPublished(value: unknown): value is Published {
  const { key, scene, renderedAt, files } = (value ?? {}) as Record<string, unknown>;
  return [key, scene, renderedAt].every((item) => typeof item === "string") && typeof files === "object" && files !== null
    && Object.entries(files).every(([variant, file]) => VARIANTS.includes(variant as Variant) && IMAGE.test(String(file)));
}

export class Engine {
  readonly #failed = new Map<string, { key: string; count: number; until: number; message: string }>();
  readonly #running = new Map<string, Promise<Outcome>>();
  readonly #status = new Map<string, { checkedAt: string; error: string | null }>();
  #version: Promise<string> | undefined;

  constructor(readonly config: Config, readonly renderer: Renderer, readonly now: () => Date = () => new Date()) {}

  wallpaper(name: string): Wallpaper {
    const wallpaper = this.config.wallpapers.get(name);
    if (!wallpaper) throw new UserError(`unknown wallpaper "${name}"; there is: ${[...this.config.wallpapers.keys()].join(", ")}`);
    return wallpaper;
  }

  directory(name: string): string {
    return join(this.config.output, name);
  }

  async published(name: string): Promise<Published | undefined> {
    const text = await readIfExists(join(this.directory(name), "current.json"));
    if (text === undefined) return undefined;
    try {
      const value: unknown = JSON.parse(text);
      return isPublished(value) ? value : undefined;
    } catch {
      return undefined;
    }
  }

  async image(name: string, published: Published, variant: Variant): Promise<Buffer | undefined> {
    const file = published.files[variant];
    if (!file) return undefined;
    return readFile(join(this.directory(name), file)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
  }

  async status(name: string): Promise<Status> {
    const last = this.#status.get(name);
    const published = await this.published(name).catch(() => undefined);
    return { checkedAt: last?.checkedAt ?? null, renderedAt: published?.renderedAt ?? null, error: last?.error ?? null };
  }

  refresh(name: string): Promise<Outcome> {
    const running = this.#running.get(name);
    if (running) return running;
    const started = this.#refresh(this.wallpaper(name)).then(
      (outcome) => {
        this.#status.set(name, { checkedAt: this.now().toISOString(), error: null });
        return outcome;
      },
      (error: unknown) => {
        this.#status.set(name, { checkedAt: this.now().toISOString(), error: messageOf(error) });
        throw error;
      },
    ).finally(() => this.#running.delete(name));
    this.#running.set(name, started);
    return started;
  }

  async prepare(wallpaper: Wallpaper) {
    const { scene, params } = await resolveWallpaper(wallpaper);
    const instant = this.now();
    const data = await collect(wallpaper.sources, scene.manifest.data, { now: instant, timeZone: wallpaper.timeZone });
    const now = bucket(instant, scene.manifest.clock, wallpaper.timeZone);
    const { locale, timeZone, device } = wallpaper;
    return { scene, params, data, now, locale, timeZone, device };
  }

  async #refresh(wallpaper: Wallpaper): Promise<Outcome> {
    const directory = this.directory(wallpaper.name);
    const input = await this.prepare(wallpaper);
    const { scene, data, ...rest } = input;
    const visible = Object.fromEntries(Object.entries(data).map(([name, value]) => [name, dropFields(value, scene.manifest.data[name]?.quiet ?? [])]));
    this.#version ??= hashDirectory(join(ROOT, "runner"));
    const key = createHash("sha256")
      .update(stableJson({ ...rest, data: visible, scene: scene.hash, runner: await this.#version, variants: wallpaper.variants }))
      .digest("hex");
    const previous = await this.published(wallpaper.name);
    if (previous?.key === key && (await this.#complete(directory, previous))) return { published: previous, changed: false };

    const failure = this.#failed.get(wallpaper.name);
    if (failure?.key === key && performance.now() < failure.until) throw new UserError(failure.message);
    await mkdir(directory, { recursive: true });
    const files: Published["files"] = {};
    let state: unknown = previous?.scene === scene.name ? previous.state : null;
    try {
      for (const variant of wallpaper.variants) {
        const result = await this.renderer.still({ ...input, variant, offline: false, state });
        state = result.state;
        files[variant] = await this.#store(directory, variant, result.image);
      }
    } catch (error) {
      const kept = Object.values(previous?.files ?? {});
      await Promise.all(Object.values(files).filter((file) => !kept.includes(file)).map((file) => rm(join(directory, file), { force: true })));
      const count = failure?.key === key ? failure.count + 1 : 0;
      this.#failed.set(wallpaper.name, { key, count, until: performance.now() + BACKOFF_MS * 2 ** Math.min(count, 5), message: messageOf(error) });
      throw error;
    }
    this.#failed.delete(wallpaper.name);
    const published: Published = { key, scene: scene.name, renderedAt: this.now().toISOString(), files, state };
    await writeAtomic(join(directory, "current.json"), JSON.stringify(published));
    await this.#clean(directory, [previous, published]);
    return { published, changed: true };
  }

  async offline(name: string): Promise<Partial<Record<Picture, Buffer>>> {
    const wallpaper = this.wallpaper(name);
    const { data, ...input } = await this.prepare(wallpaper);
    if (!input.scene.manifest.offline) return {};
    const previous = await this.published(name);
    const state = previous?.scene === input.scene.name ? previous.state : null;
    const images: Partial<Record<Picture, Buffer>> = {};
    for (const variant of wallpaper.variants) images[`${variant}-offline`] = (await this.renderer.still({ ...input, data, variant, offline: true, state })).image;
    return images;
  }

  async #store(directory: string, variant: Variant, image: Buffer): Promise<string> {
    const file = `${variant}-${createHash("sha256").update(image).digest("hex").slice(0, 16)}.png`;
    await writeAtomic(join(directory, file), image);
    return file;
  }

  async #complete(directory: string, published: Published): Promise<boolean> {
    const present = await readdir(directory);
    return Object.values(published.files).every((file) => present.includes(file));
  }

  async #clean(directory: string, keep: (Published | undefined)[]): Promise<void> {
    const wanted = new Set(keep.flatMap((item) => (item ? Object.values(item.files) : [])));
    const old = (await readdir(directory)).filter((file) => IMAGE.test(file) && !wanted.has(file));
    await Promise.all(old.map(async (file) => {
      const path = join(directory, file);
      const written = await stat(path).then((info) => info.mtimeMs, () => Date.now());
      if (Date.now() - written > LEFTOVER_MS) await rm(path, { force: true });
    }));
  }
}

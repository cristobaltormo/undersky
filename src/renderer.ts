import { readFile, realpath, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, join, sep } from "node:path";
import { type Browser, type BrowserServer, chromium, type Page, type Route } from "playwright";
import { type Device, type Insets, safeInsets, type Variant } from "./devices.js";
import { messageOf, UserError } from "./errors.js";
import { ROOT } from "./files.js";
import type { ParamValue } from "./params.js";
import type { Scene } from "./scene.js";

export interface SceneContext {
  variant: Variant;
  offline: boolean;
  params: Record<string, ParamValue>;
  data: Record<string, unknown>;
  state: unknown;
  now: string;
  locale: string;
  timeZone: string;
  device: Device;
  safe: Insets;
}

export interface RenderJob {
  scene: Scene;
  variant: Variant;
  offline: boolean;
  params: Record<string, ParamValue>;
  data: Record<string, unknown>;
  state: unknown;
  now: Date;
  locale: string;
  timeZone: string;
  device: Device;
}

export interface RendererOptions {
  sandbox: boolean;
  timeoutMs?: number;
  idleMs?: number;
}

const ORIGIN = "https://scene.invalid";
const FONTS = dirname(createRequire(import.meta.url).resolve("@fontsource-variable/inter/package.json"));
const MAX_STATE_BYTES = 256 * 1024;
const MAX_SERVED_BYTES = 200 * 2 ** 20;
const TYPES: Record<string, string> = {
  ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".html": "text/html",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif",
  ".gif": "image/gif", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf", ".wasm": "application/wasm",
};
const POLICY = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "font-src 'self' data:", "media-src 'self' data: blob:", "connect-src 'self' data: blob:", "worker-src 'self' blob:", "base-uri 'none'", "form-action 'none'",
].join("; ");
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/fonts/index.css"><link rel="stylesheet" href="/runner/runner.css"><link rel="stylesheet" href="/scene/scene.css"></head><body><main id="stage"></main></body></html>`;
const ARGUMENTS = [
  "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--force-color-profile=srgb", "--disable-lcd-text", "--disable-gpu-rasterization", "--disable-threaded-animation", "--font-render-hinting=none",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--proxy-bypass-list=<-loopback>",
  "--host-resolver-rules=MAP * ~NOTFOUND",
];

const controlled = (now: Date) => `(() => {
  const now = ${now.getTime()};
  const RealDate = Date;
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, given, from) => Reflect.construct(target, given.length ? given : [now], from),
    apply: () => new RealDate(now).toString(),
    get: (target, name) => (name === "now" ? () => now : Reflect.get(target, name)),
  });
  RealDate.prototype.constructor = Date;
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) delete globalThis[name];
  let state = 0x9e3779b9;
  Math.random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
})()`;

class SceneFiles {
  #served = 0;
  #queue: Promise<void> = Promise.resolve();

  constructor(readonly scene: Scene) {}

  handle(route: Route): Promise<void> {
    this.#queue = this.#queue.then(() => this.#answer(route)).catch(() => {});
    return this.#queue;
  }

  async #answer(route: Route): Promise<void> {
    const headers = { "content-security-policy": POLICY };
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort("blockedbyclient");
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", headers, body: PAGE });
    let body: Buffer;
    let file: string;
    try {
      const [, mount = "", ...rest] = decodeURIComponent(url.pathname).split("/");
      const directory = new Map([["scene", this.scene.directory], ["runner", join(ROOT, "runner")], ["fonts", FONTS]]).get(mount);
      if (!directory) throw new Error("unknown folder");
      const root = await realpath(directory);
      file = await realpath(join(root, ...rest));
      if (!file.startsWith(root + sep)) throw new Error("outside the scene");
      this.#served += (await stat(file)).size;
      if (this.#served > MAX_SERVED_BYTES) throw new Error("too much");
      body = await readFile(file);
    } catch {
      return route.fulfill(url.pathname === "/scene/scene.css" ? { contentType: "text/css", headers, body: "" } : { status: 404, headers, body: "" });
    }
    await route.fulfill({ contentType: TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", headers, body });
  }
}

export class Renderer {
  #browser: Browser | undefined;
  #server: BrowserServer | undefined;
  #closed = false;
  #queue: Promise<unknown> = Promise.resolve();
  #idle: NodeJS.Timeout | undefined;
  readonly #sandbox: boolean;
  readonly #timeoutMs: number;
  readonly #idleMs: number;

  constructor(options: RendererOptions) {
    this.#sandbox = options.sandbox;
    this.#timeoutMs = options.timeoutMs ?? 20_000;
    this.#idleMs = options.idleMs ?? 30_000;
  }

  still(job: RenderJob): Promise<{ image: Buffer; state: unknown }> {
    return this.#exclusive(async () => {
      let image: Buffer | undefined;
      const work = this.#play(job, [job.scene.manifest.still], async (frame) => {
        image = frame;
      });
      const state = await this.#within(work, "draw").catch(async (error: unknown) => {
        await this.#shutdown();
        throw error;
      });
      return { image: image as Buffer, state };
    });
  }

  animate(job: RenderJob, frames: number, onFrame: (image: Buffer, index: number) => Promise<void>): Promise<unknown> {
    const times = Array.from({ length: frames }, (_, index) => (frames === 1 ? 1 : index / (frames - 1)));
    return this.#exclusive(() => this.#play(job, times, onFrame));
  }

  async close(): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#idle);
    await this.#shutdown();
    await this.#queue;
    await this.#shutdown();
  }

  #exclusive<T>(work: () => Promise<T>): Promise<T> {
    clearTimeout(this.#idle);
    const result = this.#queue.then(() => {
      if (this.#closed) throw new UserError("the renderer is closed");
      return work();
    });
    const settled = result.then(() => {}, () => {});
    this.#queue = settled;
    void settled.then(() => {
      if (this.#queue !== settled || !this.#browser || this.#closed) return;
      this.#idle = setTimeout(() => void this.#exclusive(() => this.#shutdown()).catch(() => {}), this.#idleMs);
      this.#idle.unref();
    });
    return result;
  }

  async #shutdown(): Promise<void> {
    const server = this.#server;
    this.#server = undefined;
    this.#browser = undefined;
    await server?.kill().catch(() => {});
  }

  async #launch(): Promise<Browser> {
    if (this.#browser?.isConnected()) return this.#browser;
    try {
      const { PATH = "", HOME = "", LANG = "C.UTF-8" } = process.env;
      this.#server = await chromium.launchServer({
        host: "127.0.0.1", chromiumSandbox: this.#sandbox, args: ARGUMENTS, proxy: { server: "http://127.0.0.1:9" }, env: { PATH, HOME, LANG },
        timeout: this.#timeoutMs, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
      });
      this.#browser = await chromium.connect(this.#server.wsEndpoint(), { timeout: this.#timeoutMs });
    } catch (error) {
      await this.#shutdown();
      const text = String(error);
      if (/Executable doesn't exist/.test(text)) throw new UserError('Chromium is missing; run "npx playwright install chromium"');
      if (/sandbox/i.test(text)) throw new UserError("Chromium cannot start its sandbox on this system; see docs/installation.md");
      throw error;
    }
    return this.#browser;
  }

  async #within<T>(work: Promise<T>, step: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new UserError(`the scene took more than ${this.#timeoutMs / 1000} s to ${step}`)), this.#timeoutMs);
    });
    try {
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
      work.catch(() => {});
    }
  }

  async #capture(page: Page, device: Device, fast: boolean): Promise<() => Promise<Buffer>> {
    if (!fast) return () => page.screenshot({ type: "png", scale: "device", animations: "allow" });
    const session = await page.context().newCDPSession(page);
    const clip = { x: 0, y: 0, width: device.width, height: device.height, scale: device.scale };
    return async () => Buffer.from((await session.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true, clip })).data, "base64");
  }

  async #play(job: RenderJob, times: number[], onFrame: (image: Buffer, index: number) => Promise<void>): Promise<unknown> {
    const { scene, variant, offline, params, data, state, now, locale, timeZone, device } = job;
    const browser = await this.#launch();
    let problem: string | undefined;
    const files = new SceneFiles(scene);
    try {
      const context = await browser.newContext({
        viewport: { width: device.width, height: device.height }, deviceScaleFactor: device.scale, locale, timezoneId: timeZone,
        colorScheme: "dark", serviceWorkers: "block", acceptDownloads: false,
      });
      const page: Page = await context.newPage();
      page.on("pageerror", (error) => (problem ??= messageOf(error)));
      await context.route("**/*", (route) => files.handle(route));
      await context.addInitScript(controlled(now));
      await this.#within(page.goto(`${ORIGIN}/`), "load");
      const input: SceneContext = { variant, offline, params, data, state: state ?? null, now: now.toISOString(), locale, timeZone, device, safe: safeInsets(device, variant) };
      const next = await this.#within(
        page.evaluate(`import("/runner/runner.js").then((runner) => runner.open(JSON.parse(${JSON.stringify(JSON.stringify(input))}), ${scene.manifest.duration}, ${MAX_STATE_BYTES}))`),
        "start",
      );
      if (Buffer.byteLength(JSON.stringify(next ?? null)) > MAX_STATE_BYTES) throw new UserError("the scene state is larger than 256 KB");
      const capture = await this.#capture(page, device, times.length > 1);
      for (const [index, t] of times.entries()) {
        await this.#within(page.evaluate(`import("/runner/runner.js").then((runner) => runner.frame(${t}))`), "draw");
        const image = await this.#within(capture(), "capture");
        if (problem) throw new UserError(problem);
        await onFrame(image, index);
      }
      await this.#within(context.close(), "close");
      return next;
    } catch (error) {
      await this.#shutdown();
      throw new UserError(`scene "${scene.name}" failed: ${problem ?? messageOf(error).replace(/^page\.\w+: (Error: )?/, "")}`);
    }
  }
}

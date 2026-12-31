import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { type Variant, VARIANTS } from "./devices.js";
import type { Engine, Published } from "./engine.js";
import { messageOf, UserError } from "./errors.js";

export interface ServerOptions {
  token: string;
  onUpdate?: (name: string) => void;
  refreshOnRequest?: boolean;
  deadlineMs?: number;
  minimumAgeMs?: number;
  log?: (line: string) => void;
}

const digest = (value: string) => createHash("sha256").update(value).digest();

const versionOf = (published: Published) => digest(Object.values(published.files).join(" ")).toString("hex").slice(0, 12);

export function checkToken(token: string | undefined): string {
  if (!token || !/^[A-Za-z0-9_-]{24,200}$/.test(token)) {
    throw new UserError("set UNDERSKY_TOKEN to at least 24 letters, numbers, - or _; for example with: openssl rand -hex 24");
  }
  return token;
}

export function createWallpaperServer(engine: Engine, options: ServerOptions): Server {
  const { deadlineMs = 25_000, minimumAgeMs = 15_000, refreshOnRequest = true, onUpdate, log = () => {} } = options;
  const expected = digest(options.token);
  const checked = new Map<string, number>();

  async function latest(name: string, force = false): Promise<{ published: Published | undefined; stale: boolean }> {
    if (!refreshOnRequest && !force) {
      const published = await engine.published(name);
      if (published) return { published, stale: (await engine.status(name)).error !== null };
    }
    const last = checked.get(name);
    if (!force && last !== undefined && performance.now() - last < minimumAgeMs) {
      return { published: await engine.published(name), stale: false };
    }
    const work = engine.refresh(name).then(
      (outcome) => {
        checked.set(name, performance.now());
        if (outcome.changed) log(`${name}: redrawn`);
        return outcome.published;
      },
      (error: unknown) => {
        log(`${name}: ${messageOf(error)}`);
        return undefined;
      },
    );
    let timer: NodeJS.Timeout | undefined;
    const fresh = await Promise.race([work, new Promise<undefined>((done) => {
      timer = setTimeout(() => done(undefined), deadlineMs);
    })]);
    clearTimeout(timer);
    return fresh ? { published: fresh, stale: false } : { published: await engine.published(name), stale: true };
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const send = (status: number, body: string | Buffer, headers: Record<string, string> = {}) => {
      response.writeHead(status, {
        "content-type": "text/plain; charset=utf-8", "content-length": String(Buffer.byteLength(body)), "cache-control": "no-cache",
        "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", ...headers,
      });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    request.resume();
    const path = (request.url ?? "/").split("?")[0] ?? "/";
    const reading = request.method === "GET" || request.method === "HEAD";
    if (path === "/health") return send(200, "ok\n");
    const [, token = "", name = "", file, ...rest] = path.split("/");
    if (!timingSafeEqual(digest(token), expected)) return send(404, "not found\n");
    if (file === "update" && !rest.length && onUpdate && engine.config.wallpapers.has(name)) {
      if (request.method !== "POST") return send(405, "use POST\n", { allow: "POST" });
      onUpdate(name);
      return send(202, "checking\n");
    }
    if (!reading) return send(405, "method not allowed\n", { allow: "GET, HEAD" });
    if (name === "status" && file === undefined) {
      const entries = await Promise.all([...engine.config.wallpapers.keys()].map(async (key) => [key, await engine.status(key)] as const));
      return send(200, `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`, { "content-type": "application/json" });
    }
    if (file === "version" && !rest.length && engine.config.wallpapers.has(name)) {
      const { published } = await latest(name);
      return published ? send(200, versionOf(published)) : send(503, "there is no image yet; see /status\n", { "retry-after": "30" });
    }
    const variant = VARIANTS.find((item) => file === `${item}.png`) as Variant | undefined;
    const wallpaper = engine.config.wallpapers.get(name);
    if (!variant || rest.length || !wallpaper?.variants.includes(variant)) return send(404, "not found\n");
    let { published, stale } = await latest(name);
    let image = published && (await engine.image(name, published, variant));
    if (!image) {
      ({ published, stale } = await latest(name, true));
      image = published && (await engine.image(name, published, variant));
    }
    if (!published || !image) return send(503, "there is no image yet; see /status\n", { "retry-after": "30" });
    const headers = { etag: `"${published.files[variant]}"`, "content-type": "image/png", ...(stale ? { "x-undersky-stale": "1" } : {}) };
    if (request.headers["if-none-match"] === headers.etag) {
      response.writeHead(304, { etag: headers.etag, "cache-control": "no-cache", ...(stale ? { "x-undersky-stale": "1" } : {}) });
      response.end();
      return;
    }
    send(200, image, headers);
  }

  return createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      log(`request failed: ${messageOf(error)}`);
      if (response.headersSent) response.destroy();
      else response.writeHead(500, { "content-type": "text/plain" }).end("internal error\n");
    });
  });
}

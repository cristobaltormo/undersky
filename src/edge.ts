import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import * as webpush from "web-push";
import { type Picture, PICTURES, type Variant, VARIANTS } from "./devices.js";
import { messageOf, UserError } from "./errors.js";
import { ROOT, writeAtomic } from "./files.js";

interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

interface Stored {
  files: Partial<Record<Picture, string>>;
  sources: Partial<Record<Picture, string>>;
  announced: string | null;
}

interface Phone {
  secret: string | null;
  subscription: Subscription | null;
}

export interface EdgeOptions {
  state: string;
  contact: string;
  base?: string;
  absenceMs?: number;
  pauseMs?: number;
  settleMs?: number;
  leftoverMs?: number;
  push?: (subscription: Subscription, body: string) => Promise<unknown>;
  log?: (line: string) => void;
  now?: () => number;
}

const MAX_PUBLISH = 8 * 2 ** 20;
const MAX_SMALL = 8192;
const PAIR_MS = 10 * 60_000;
const PAIR_TRIES = 5;
const FETCH_MS = 120_000;
const STATIC: Record<string, [string, string]> = {
  "": ["index.html", "text/html; charset=utf-8"], "app.js": ["app.js", "text/javascript"], "style.css": ["style.css", "text/css"],
  "sw.js": ["sw.js", "text/javascript"], "app.webmanifest": ["app.webmanifest", "application/manifest+json"], icon: ["icon.png", "image/png"],
};
const HEADERS = {
  "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "x-robots-tag": "noindex",
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const digest = (value: string | Buffer) => createHash("sha256").update(value);
const same = (given: string, expected: string) => timingSafeEqual(digest(given).digest(), digest(expected).digest());
const secret = () => randomBytes(24).toString("base64url");

function load<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new UserError(`${path}: ${messageOf(error)}`);
  }
}

const save = (path: string, value: unknown) => writeAtomic(path, JSON.stringify(value), 0o600);

async function read(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new UserError("the request is too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseSubscription(value: unknown): Subscription {
  const { endpoint, keys } = (value ?? {}) as Partial<Subscription>;
  if (typeof endpoint !== "string" || !URL.canParse(endpoint)) throw new UserError("the subscription has no address");
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".push.apple.com")) throw new UserError("only Apple push addresses are accepted");
  if (typeof keys?.p256dh !== "string" || typeof keys.auth !== "string") throw new UserError("the subscription has no keys");
  return { endpoint: url.href, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

export async function createPairing(state: string, now = Date.now()): Promise<string> {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const code = String(randomInt(0, 10 ** 8)).padStart(8, "0");
  await save(join(state, "pairing.json"), { code: digest(code).digest("hex"), until: now + PAIR_MS });
  return code;
}

export async function edgeKeys(state: string): Promise<{ view: string; publish: string }> {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const path = join(state, "keys.json");
  const found = load<{ view: string; publish: string }>(path);
  if (found) return found;
  const keys = { view: secret(), publish: secret() };
  await save(path, keys);
  return keys;
}

export class Edge {
  readonly #options: Required<EdgeOptions>;
  readonly #keys: { view: string; publish: string };
  readonly #vapid: { publicKey: string; privateKey: string };
  #stored: Stored;
  #phone: Phone | undefined;
  #heard: number;
  #changedAt = -Infinity;
  #wanted: string | null = null;
  #sentAt = -Infinity;
  #retryAt = -Infinity;
  #failures = 0;
  #tries = 0;
  #triedCode = "";
  #awaited: Set<Variant> | undefined;
  #away = false;
  #timer: NodeJS.Timeout | undefined;
  #ticking: Promise<void> | undefined;
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(options: Required<EdgeOptions>, keys: Edge["keys"], vapid: { publicKey: string; privateKey: string }) {
    this.#options = options;
    this.#keys = keys;
    this.#vapid = vapid;
    this.#stored = { files: {}, sources: {}, announced: null, ...load<Partial<Stored>>(join(options.state, "current.json")) };
    this.#phone = load<Phone>(join(options.state, "phone.json"));
    this.#away = this.#stored.announced?.includes("-offline-") ?? false;
    this.#heard = this.#away ? -Infinity : options.now();
  }

  static async open(options: EdgeOptions): Promise<Edge> {
    const keys = await edgeKeys(options.state);
    const path = join(options.state, "vapid.json");
    let vapid = load<{ publicKey: string; privateKey: string }>(path);
    if (!vapid) await save(path, (vapid = webpush.generateVAPIDKeys()));
    const { publicKey, privateKey } = vapid;
    const push = (subscription: Subscription, body: string) => webpush.sendNotification(subscription, body, {
      TTL: 86_400, urgency: "high", topic: "undersky", timeout: 10_000, vapidDetails: { subject: options.contact, publicKey, privateKey },
    });
    return new Edge({ base: "", absenceMs: 90_000, pauseMs: 30_000, settleMs: 1500, leftoverMs: 60_000, push, log: () => {}, now: Date.now, ...options }, keys, vapid);
  }

  get keys() {
    return this.#keys;
  }

  get away(): boolean {
    return this.#away;
  }

  start(everyMs = 500): void {
    this.#timer = setInterval(() => void this.tick(), everyMs);
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    await this.#ticking;
    await this.#writing;
  }

  tick(): Promise<void> {
    this.#ticking ??= this.#tick().catch((error: unknown) => this.#options.log(messageOf(error))).finally(() => (this.#ticking = undefined));
    return this.#ticking;
  }

  #file(variant: Variant): string | undefined {
    return (this.#away && this.#stored.files[`${variant}-offline`]) || this.#stored.files[variant];
  }

  async #tick(): Promise<void> {
    const { now, absenceMs, settleMs, pauseMs, push, log } = this.#options;
    const time = now();
    const away = time - this.#heard > absenceMs;
    if (away !== this.#away) {
      this.#away = away;
      log(away ? "no news from home" : "home is back");
    }
    const version = VARIANTS.map((variant) => this.#file(variant) ?? "").join(" ").trim();
    if (version !== this.#wanted) {
      this.#wanted = version;
      this.#changedAt = time;
      this.#retryAt = -Infinity;
    }
    const missed = this.#awaited?.size && time - this.#sentAt > FETCH_MS && version === this.#stored.announced;
    if (!version || !this.#phone?.subscription || (version === this.#stored.announced && !missed)) return;
    if (time - this.#changedAt < settleMs || time - this.#sentAt < pauseMs || time < this.#retryAt) return;
    const phone = this.#phone;
    try {
      await push(this.#phone.subscription, JSON.stringify({ id: digest(version).digest("hex").slice(0, 8) }));
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      this.#retryAt = now() + Math.min(300_000, 5000 * 2 ** this.#failures++);
      log(`push failed: ${status ?? messageOf(error)}`);
      if ((status === 404 || status === 410) && this.#phone === phone) {
        this.#phone = { ...phone, subscription: null };
        await save(join(this.#options.state, "phone.json"), this.#phone);
        log("the phone is no longer subscribed; open the web app on it");
      }
      return;
    }
    this.#failures = 0;
    this.#sentAt = now();
    await this.#update((stored) => ({ ...stored, announced: version }));
    this.#awaited = missed ? undefined : new Set(VARIANTS.filter((variant) => this.#file(variant)));
    log(missed ? "phone told again, it had not asked for the pictures" : "phone told");
  }

  #update(change: (stored: Stored) => Stored | Promise<Stored>): Promise<void> {
    const work = this.#writing.then(async () => {
      const next = await change(this.#stored);
      await save(join(this.#options.state, "current.json"), next);
      this.#stored = next;
    });
    this.#writing = work.catch(() => {});
    return work;
  }

  async #publish(body: Buffer): Promise<void> {
    const given = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
    const entries = Object.entries(given);
    if (!entries.length || entries.some(([picture]) => !PICTURES.includes(picture as Picture))) throw new UserError(entries.length ? "unknown picture" : "there are no pictures");
    const images = entries.filter(([, item]) => item !== null).map(([picture, item]) => {
      const { image: text, source } = (item ?? {}) as Record<string, unknown>;
      if (typeof text !== "string" || typeof source !== "string") throw new UserError("unknown picture");
      const image = Buffer.from(text, "base64");
      if (image.length < 4 || image.readUInt16BE(0) !== 0xffd8) throw new UserError("pictures must be JPEG");
      return { picture: picture as Picture, image, source, file: `${picture}-${digest(image).digest("hex").slice(0, 16)}.jpg` };
    });
    const held = <T>(before: Partial<Record<Picture, T>>, after: [Picture, T][]) =>
      Object.fromEntries([...Object.entries(before).filter(([picture]) => given[picture] !== null), ...after]) as Partial<Record<Picture, T>>;
    let old: string[] = [];
    await this.#update(async (stored) => {
      await Promise.all(images.filter(({ picture, file }) => stored.files[picture] !== file).map(({ file, image }) => writeAtomic(join(this.#options.state, file), image)));
      const files = held(stored.files, images.map(({ picture, file }) => [picture, file]));
      const kept = Object.values(files);
      old = Object.values(stored.files).filter((file) => !kept.includes(file));
      return { ...stored, files, sources: held(stored.sources, images.map(({ picture, source }) => [picture, source])) };
    });
    for (const file of old) setTimeout(() => void this.#discard(file), this.#options.leftoverMs).unref();
  }

  #discard(file: string): Promise<void> {
    return this.#update(async (stored) => {
      if (!Object.values(stored.files).includes(file)) await rm(join(this.#options.state, file), { force: true });
      return stored;
    }).catch((error: unknown) => this.#options.log(messageOf(error)));
  }

  async #subscribe(body: Buffer): Promise<string> {
    const given = JSON.parse(body.toString("utf8")) as { code?: unknown; device?: unknown; subscription?: unknown };
    const subscription = parseSubscription(given.subscription);
    const known = this.#phone?.secret;
    if (known && typeof given.device === "string" && same(digest(given.device).digest("hex"), known)) {
      this.#phone = { secret: known, subscription };
      await save(join(this.#options.state, "phone.json"), this.#phone);
      return given.device;
    }
    const path = join(this.#options.state, "pairing.json");
    const pairing = load<{ code: string; until: number }>(path);
    if (!pairing || this.#options.now() > pairing.until) throw new UserError("there is no pairing open");
    if (this.#triedCode !== pairing.code) [this.#triedCode, this.#tries] = [pairing.code, 0];
    if (typeof given.code !== "string" || !same(digest(given.code).digest("hex"), pairing.code)) {
      if (++this.#tries >= PAIR_TRIES) {
        unlinkSync(path);
        this.#tries = 0;
      }
      throw new UserError("wrong code");
    }
    unlinkSync(path);
    this.#tries = 0;
    const device = secret();
    this.#phone = { secret: digest(device).digest("hex"), subscription };
    await save(join(this.#options.state, "phone.json"), this.#phone);
    await this.#update((stored) => ({ ...stored, announced: null }));
    this.#options.log("phone paired");
    return device;
  }

  server(): Server {
    return createServer((request, response) => {
      this.#handle(request, response).catch((error: unknown) => {
        const expected = error instanceof UserError || error instanceof SyntaxError;
        if (!expected) this.#options.log(`request failed: ${messageOf(error)}`);
        if (response.headersSent) return response.destroy();
        response.writeHead(expected ? 400 : 500, { ...HEADERS, "content-type": "text/plain", connection: "close" }).end(expected && error instanceof UserError ? `${error.message}\n` : "bad request\n");
      });
    });
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const send = (status: number, body: string | Buffer = "", type = "text/plain; charset=utf-8", extra: Record<string, string> = {}) => {
      response.writeHead(status, { ...HEADERS, "content-type": type, "content-length": Buffer.byteLength(body), ...extra });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    const missing = () => send(404, "not found\n");
    const path = (request.url ?? "/").split("?")[0] ?? "/";
    const { base, state } = this.#options;
    if (!path.startsWith(`${base}/`)) return missing();
    const [first = "", name = "", ...rest] = path.slice(base.length + 1).split("/");
    if (rest.length) return missing();
    const posting = request.method === "POST";

    if (posting && !name && ["publish", "beat"].includes(first)) {
      if (!same(request.headers.authorization ?? "", `Bearer ${this.#keys.publish}`)) return missing();
      if (first === "publish") await this.#publish(await read(request, MAX_PUBLISH));
      this.#heard = this.#options.now();
      return send(200, JSON.stringify(this.#stored.sources), "application/json");
    }
    if (!same(first, this.#keys.view)) return missing();
    if (posting) {
      if (name !== "subscribe") return missing();
      return send(200, JSON.stringify({ device: await this.#subscribe(await read(request, MAX_SMALL)) }), "application/json");
    }
    if (request.method !== "GET" && request.method !== "HEAD") return send(405, "method not allowed\n");
    if (name === "key") return send(200, this.#vapid.publicKey);
    const variant = VARIANTS.find((item) => name === item || name === `${item}.jpg`);
    if (variant) {
      const file = this.#file(variant);
      if (!file) return send(503, "there is no image yet\n");
      const shortcut = /BackgroundShortcutRunner/.test(request.headers["user-agent"] ?? "");
      if (shortcut) this.#awaited?.delete(variant);
      this.#options.log(`${variant} served${this.#away ? " (away)" : ""} to ${shortcut ? "the shortcut" : "a visitor"}`);
      return send(200, await readFile(join(state, file)), "image/jpeg");
    }
    const asset = Object.hasOwn(STATIC, name) ? STATIC[name] : undefined;
    return asset ? send(200, await readFile(join(ROOT, "app", asset[0])), asset[1]) : missing();
  }
}

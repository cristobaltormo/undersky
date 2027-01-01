import { type FSWatcher, watch } from "node:fs";
import { basename, dirname, join } from "node:path";
import { bucket, type Granularity } from "./clock.js";
import { type Notify, resolveWallpaper } from "./config.js";
import type { Engine, Published } from "./engine.js";
import type { EdgeTarget } from "./publisher.js";
import { messageOf, UserError } from "./errors.js";
import { type Picture, PICTURES, type Variant } from "./devices.js";
import { readIfExists, writeAtomic } from "./files.js";
import { beat, type Held, type Images, publish } from "./publisher.js";
import { DataError } from "./source.js";

const MINUTE = 60_000;
const QUARTER = 15 * MINUTE;
const BEAT_MS = 20_000;
const RETRY_MS = 10_000;
const BROKEN_MS = 10 * MINUTE;

export async function sendNotice(notify: Notify, name: string): Promise<void> {
  const fill = (text: string) => text.replaceAll("{name}", name);
  let response: Response;
  try {
    response = await fetch(fill(notify.url), {
      method: "POST", headers: notify.headers, body: fill(notify.body), redirect: "error", signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    throw new UserError(`notice not sent: ${error instanceof Error && error.name === "TimeoutError" ? "no answer in 10 s" : "cannot reach the notification server"}`);
  }
  await response.body?.cancel();
  if (!response.ok) throw new UserError(`notice not sent: the notification server answered ${response.status}`);
}

export function nextCheck(now: number, clock: Granularity, watchMs: number | null, timeZone: string): number | null {
  if (clock === "none") return watchMs;
  const step = clock === "minute" ? MINUTE : QUARTER;
  const limit = watchMs ?? QUARTER;
  const current = bucket(new Date(now), clock, timeZone).getTime();
  for (let wait = step - (now % step); wait < limit; wait += step) {
    if (bucket(new Date(now + wait), clock, timeZone).getTime() !== current) return wait + 500;
  }
  return watchMs ?? step - (now % step) + 500;
}

export class Watcher {
  readonly #timers = new Map<string, NodeJS.Timeout>();
  readonly #busy = new Map<string, Promise<void>>();
  readonly #again = new Set<string>();
  readonly #sentAt = new Map<string, number>();
  #active = false;
  #blind = true;
  #brokenSince: number | undefined;
  #held: Held | undefined;
  readonly #files: FSWatcher[] = [];
  #beating: NodeJS.Timeout | undefined;

  constructor(readonly engine: Engine, readonly log: (line: string) => void = () => {}, readonly send = sendNotice, readonly outlet = { beat, publish }) {}

  get blind(): boolean {
    return this.#blind;
  }

  start(): void {
    this.#active = true;
    const { edge } = this.engine.config;
    if (edge) {
      this.#beating = setInterval(() => void this.#beat(edge), BEAT_MS);
    }
    for (const { name, sources } of this.engine.config.wallpapers.values()) {
      for (const source of Object.values(sources)) {
        if (source.kind !== "file") continue;
        try {
          const file = watch(dirname(source.path), (_event, changed) => {
            if (changed === basename(source.path)) void this.check(name);
          });
          this.#files.push(file.on("error", (error) => this.log(messageOf(error))));
        } catch (error) {
          this.log(`${name}: ${messageOf(error)}`);
        }
      }
    }
    for (const name of this.engine.config.wallpapers.keys()) void this.check(name);
  }

  async stop(): Promise<void> {
    this.#active = false;
    clearInterval(this.#beating);
    for (const file of this.#files.splice(0)) file.close();
    this.#again.clear();
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    await Promise.all(this.#busy.values());
  }

  check(name: string): Promise<void> {
    const running = this.#busy.get(name);
    if (running) {
      this.#again.add(name);
      return running;
    }
    const work = this.#cycle(name).finally(() => this.#busy.delete(name));
    this.#busy.set(name, work);
    return work;
  }

  async #cycle(name: string): Promise<void> {
    let retry: number | null = null;
    do {
      this.#again.delete(name);
      try {
        retry = await this.#update(name);
      } catch (error) {
        this.log(`${name}: ${messageOf(error)}`);
        retry = this.engine.config.edge?.wallpaper === name ? RETRY_MS : MINUTE;
      }
    } while (this.#again.has(name));
    if (!this.#active) return;
    const wallpaper = this.engine.wallpaper(name);
    const clock = await resolveWallpaper(wallpaper).then(({ scene }) => scene.manifest.clock, () => "none" as const);
    const remote = Object.values(wallpaper.sources).some((source) => source.kind !== "value");
    const waits = [retry, nextCheck(Date.now(), clock, remote ? wallpaper.watchMs : null, wallpaper.timeZone)].filter((wait) => wait !== null);
    if (!this.#active || !waits.length) return;
    clearTimeout(this.#timers.get(name));
    this.#timers.set(name, setTimeout(() => void this.check(name), Math.min(...waits)));
  }

  async #update(name: string): Promise<number | null> {
    const { edge } = this.engine.config;
    const watched = edge?.wallpaper === name;
    const { published, changed } = await this.engine.refresh(name).catch((error: unknown) => {
      if (watched) {
        this.#brokenSince ??= performance.now();
        this.#blind = error instanceof DataError || performance.now() - this.#brokenSince > BROKEN_MS;
      }
      throw error;
    });
    if (watched) {
      this.#blind = false;
      this.#brokenSince = undefined;
    }
    if (changed) this.log(`${name}: redrawn`);
    let retry: number | null = null;
    if (watched && edge) {
      await this.#deliver(edge, name, published).catch((error: unknown) => {
        this.log(`${name}: ${messageOf(error)}`);
        retry = RETRY_MS;
      });
    }
    return (await this.#notify(name, published)) ?? retry;
  }

  async #notify(name: string, published: Published): Promise<number | null> {
    const { notify } = this.engine.config;
    if (!notify) return null;
    const path = join(this.engine.directory(name), "announced");
    const picture = Object.values(published.files).join(" ");
    if ((await readIfExists(path)) === picture) return null;
    const left = notify.pauseMs - (performance.now() - (this.#sentAt.get(name) ?? -Infinity));
    if (left > 0) return left;
    await this.send(notify, name);
    this.#sentAt.set(name, performance.now());
    await writeAtomic(path, picture);
    this.log(`${name}: notice sent`);
    return null;
  }

  async #beat(edge: EdgeTarget): Promise<void> {
    if (this.#blind) return;
    try {
      const before = JSON.stringify(this.#held);
      this.#held = await this.outlet.beat(edge);
      if (JSON.stringify(this.#held) !== before) void this.check(edge.wallpaper);
    } catch (error) {
      this.log(messageOf(error));
    }
  }

  async #deliver(edge: EdgeTarget, name: string, published: Published): Promise<void> {
    const held = (this.#held ??= await this.outlet.beat(edge));
    const variants = Object.keys(published.files) as Variant[];
    const wanted = variants.map((variant) => [variant, published.files[variant]!] as const).filter(([variant, file]) => held[variant] !== file);
    const unused = PICTURES.filter((picture) => held[picture] !== undefined && !variants.some((variant) => picture === variant || picture === `${variant}-offline`));
    if (wanted.length || unused.length) {
      const images: Images = Object.fromEntries(unused.map((picture) => [picture, null]));
      for (const [variant, source] of wanted) {
        const image = await this.engine.image(name, published, variant);
        if (image) images[variant] = { image, source };
      }
      this.#held = await this.outlet.publish(edge, images);
      this.log(`${name}: delivered`);
    }
    if (this.#again.has(name) || variants.every((variant) => this.#held?.[`${variant}-offline`] === published.key)) return;
    const drawn = await this.engine.offline(name);
    const offline: Images = {};
    for (const variant of variants) {
      const picture: Picture = `${variant}-offline`;
      const image = drawn[picture];
      if (image) offline[picture] = { image, source: published.key };
      else if (this.#held?.[picture] !== undefined) offline[picture] = null;
    }
    if (!Object.keys(offline).length) return;
    this.#held = await this.outlet.publish(edge, offline);
    this.log(`${name}: offline ${Object.keys(drawn).length ? "delivered" : "withdrawn"}`);
  }
}

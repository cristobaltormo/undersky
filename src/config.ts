import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parse } from "yaml";
import { isLocale, isTimeZone } from "./clock.js";
import { type Device, parseDevice, type Variant, VARIANTS } from "./devices.js";
import { messageOf, UserError } from "./errors.js";
import { type ParamValue, resolveParams } from "./params.js";
import { loadScene } from "./scene.js";
import type { EdgeTarget } from "./publisher.js";
import { type Format, FORMATS, type Source } from "./source.js";

export interface Wallpaper {
  name: string;
  scene: string;
  base: string;
  params: Record<string, unknown>;
  sources: Record<string, Source>;
  variants: Variant[];
  device: Device;
  locale: string;
  timeZone: string;
  watchMs: number;
}

export interface Notify {
  url: string;
  headers: Record<string, string>;
  body: string;
  pauseMs: number;
}

export interface Config {
  output: string;
  notify: Notify | null;
  edge: EdgeTarget | null;
  wallpapers: Map<string, Wallpaper>;
}

type Environment = Record<string, string | undefined>;
type Fields = Record<string, unknown>;

function fields(value: unknown, where: string, allowed?: string[]): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new UserError(`${where} must be a group of fields`);
  const unknown = allowed && Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown) throw new UserError(`${where} has an unknown field "${unknown}"; it can have: ${allowed.join(", ")}`);
  return value as Fields;
}

function text(value: unknown, where: string): string {
  if (typeof value !== "string" || !value) throw new UserError(`${where} must be text`);
  return value;
}

function expand(value: string, environment: Environment, where: string): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, name: string) => {
    const found = environment[name];
    if (!found) throw new UserError(`${where} needs the environment variable ${name}`);
    return found;
  });
}

function duration(value: unknown, where: string): number {
  const match = typeof value === "string" ? /^(\d{1,4})(s|m|h)$/.exec(value) : null;
  const milliseconds = match ? Number(match[1]) * { s: 1000, m: 60_000, h: 3_600_000 }[match[2] as "s" | "m" | "h"] : 0;
  if (milliseconds < 10_000 || milliseconds > 86_400_000) throw new UserError(`${where} must be a time between 10s and 24h, like "5m"`);
  return milliseconds;
}

function parseAddress(value: unknown, where: string, environment: Environment): string {
  const url = expand(text(value, `${where}.url`), environment, where).replace(/^webcal:\/\//i, "https://");
  if (!URL.canParse(url) || !["http:", "https:"].includes(new URL(url).protocol)) throw new UserError(`${where}: url must start with http:// or https://`);
  if (new URL(url).username || new URL(url).password) throw new UserError(`${where}: put the user and password in an Authorization header, not in the url`);
  return url;
}

function parseHeaders(value: unknown, where: string, environment: Environment): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fields(value ?? {}, `${where}.headers`)).map(([name, item]) => {
      const content = expand(text(item, `${where}.headers.${name}`), environment, where).trim();
      if (!/^[A-Za-z0-9-]+$/.test(name) || !/^[\x20-\x7e]+$/.test(content)) throw new UserError(`${where}: header "${name}" has characters that are not allowed`);
      return [name, content];
    }),
  );
}

function parseNotify(input: unknown, environment: Environment): Notify {
  const notify = fields(input, "notify", ["url", "headers", "body", "pause"]);
  return {
    url: parseAddress(notify.url, "notify", environment),
    headers: parseHeaders(notify.headers, "notify", environment),
    body: expand(text(notify.body ?? "{name}", "notify.body"), environment, "notify"),
    pauseMs: duration(notify.pause ?? "5m", "notify.pause"),
  };
}

function parseSource(input: unknown, where: string, base: string, environment: Environment): Source {
  const source = fields(input, where, ["value", "file", "url", "headers", "as", "maxAge"]);
  const kinds = ["value", "file", "url"].filter((kind) => Object.hasOwn(source, kind));
  if (kinds.length !== 1) throw new UserError(`${where} needs exactly one of value, file or url`);
  if (kinds[0] !== "url" && source.headers !== undefined) throw new UserError(`${where}: headers only go with url`);
  if (kinds[0] !== "file" && source.maxAge !== undefined) throw new UserError(`${where}: maxAge only goes with file`);
  if (kinds[0] === "value") return { kind: "value", value: source.value };
  const as = source.as ?? "json";
  if (!FORMATS.includes(as as Format)) throw new UserError(`${where}: as must be one of ${FORMATS.join(", ")}`);
  const format = as as Format;
  if (kinds[0] === "file") return { kind: "file", path: resolve(base, text(source.file, `${where}.file`)), as: format, ...(source.maxAge === undefined ? {} : { maxAgeMs: duration(source.maxAge, `${where}.maxAge`) }) };
  return { kind: "url", url: parseAddress(source.url, where, environment), headers: parseHeaders(source.headers, where, environment), as: format };
}

function parseEdge(input: unknown, environment: Environment, wallpapers: Map<string, Wallpaper>): EdgeTarget {
  const edge = fields(input, "edge", ["url", "key", "wallpaper"]);
  const wallpaper = text(edge.wallpaper, "edge.wallpaper");
  if (!wallpapers.has(wallpaper)) throw new UserError(`edge.wallpaper: there is no wallpaper "${wallpaper}"`);
  return { url: parseAddress(edge.url, "edge", environment).replace(/\/+$/, ""), key: expand(text(edge.key, "edge.key"), environment, "edge"), wallpaper };
}

function parseVariants(value: unknown, where: string): Variant[] {
  if (!Array.isArray(value) || !value.length || !value.every((item) => VARIANTS.includes(item))) throw new UserError(`${where} must be a list with lock, home or both`);
  return VARIANTS.filter((variant) => value.includes(variant));
}

export function parseConfig(input: unknown, base: string, environment: Environment): Config {
  const root = fields(input, "the config", ["output", "device", "locale", "timeZone", "notify", "edge", "watch", "wallpapers"]);
  const defaults = {
    device: root.device ?? "iphone-17",
    locale: root.locale ?? "en-US",
    timeZone: root.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  const wallpapers = new Map<string, Wallpaper>();
  for (const [name, value] of Object.entries(fields(root.wallpapers, "wallpapers"))) {
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) throw new UserError(`wallpaper name "${name}" can only have lowercase letters, numbers and hyphens`);
    const item = fields(value, `wallpaper "${name}"`, ["scene", "params", "data", "variants", "device", "locale", "timeZone", "watch"]);
    const locale = text(item.locale ?? defaults.locale, "locale");
    const timeZone = text(item.timeZone ?? defaults.timeZone, "timeZone");
    if (!isLocale(locale)) throw new UserError(`unknown locale "${locale}"`);
    if (!isTimeZone(timeZone)) throw new UserError(`unknown time zone "${timeZone}"`);
    wallpapers.set(name, {
      name, base, locale, timeZone,
      scene: text(item.scene, `wallpaper "${name}": scene`),
      params: fields(item.params ?? {}, `wallpaper "${name}": params`),
      sources: Object.fromEntries(
        Object.entries(fields(item.data ?? {}, `wallpaper "${name}": data`)).map(([key, source]) => [key, parseSource(source, `wallpaper "${name}": data.${key}`, base, environment)]),
      ),
      variants: parseVariants(item.variants ?? VARIANTS, `wallpaper "${name}": variants`),
      device: parseDevice(item.device ?? defaults.device),
      watchMs: duration(item.watch ?? root.watch ?? "5m", `wallpaper "${name}": watch`),
    });
  }
  if (!wallpapers.size) throw new UserError("the config has no wallpapers");
  return { output: resolve(base, text(root.output ?? "output", "output")), notify: root.notify === undefined ? null : parseNotify(root.notify, environment), edge: root.edge === undefined ? null : parseEdge(root.edge, environment, wallpapers), wallpapers };
}

export function loadVariables(config: string): void {
  const file = join(dirname(resolve(config)), ".env");
  if (!existsSync(file)) return;
  try {
    process.loadEnvFile(file);
  } catch (error) {
    throw new UserError(`cannot read ${file}: ${(error as NodeJS.ErrnoException).code ?? messageOf(error)}`);
  }
}

export async function loadConfig(path: string, environment: Environment = process.env): Promise<Config> {
  const absolute = resolve(path);
  let content: string;
  try {
    content = await readFile(absolute, "utf8");
  } catch (error) {
    throw new UserError(`cannot read ${absolute}: ${(error as NodeJS.ErrnoException).code ?? messageOf(error)}`);
  }
  let document: unknown;
  try {
    document = parse(content);
  } catch (error) {
    throw new UserError(`${absolute}: ${messageOf(error)}`);
  }
  return parseConfig(document, dirname(absolute), environment);
}

export async function resolveWallpaper(wallpaper: Wallpaper) {
  const scene = await loadScene(wallpaper.scene, wallpaper.base);
  const params: Record<string, ParamValue> = resolveParams(scene.manifest.params, wallpaper.params);
  for (const name of Object.keys(wallpaper.sources)) {
    if (!Object.hasOwn(scene.manifest.data, name)) throw new UserError(`scene "${scene.name}" does not use data "${name}"; it uses: ${Object.keys(scene.manifest.data).join(", ") || "none"}`);
  }
  for (const [name, spec] of Object.entries(scene.manifest.data)) {
    if (spec.required && !Object.hasOwn(wallpaper.sources, name)) throw new UserError(`scene "${scene.name}" needs data "${name}": ${spec.description}`);
  }
  return { scene, params };
}

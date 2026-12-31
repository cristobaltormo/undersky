import { createHash } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { GRANULARITIES, type Granularity } from "./clock.js";
import { messageOf, UserError } from "./errors.js";
import { readIfExists, ROOT } from "./files.js";
import { parseParam, type ParamSpec, type ParamSpecs } from "./params.js";

export interface DataSpec {
  description: string;
  required: boolean;
  pick?: string[];
  quiet?: string[];
}

export interface Manifest {
  title: string;
  description: string;
  clock: Granularity;
  duration: number;
  still: number;
  offline: boolean;
  params: ParamSpecs;
  data: Record<string, DataSpec>;
}

export interface Sample {
  now?: string;
  data?: Record<string, unknown>;
}

export interface Scene {
  name: string;
  directory: string;
  manifest: Manifest;
  sample: Sample;
  hash: string;
}

const NAME = /^[a-z][a-zA-Z0-9]{0,40}$/;
const PARAM_TYPES = ["string", "number", "boolean", "color", "date", "choice", "list"];
const MAX_SCENE_BYTES = 50 * 2 ** 20;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string");

export function parseManifest(input: unknown): Manifest {
  if (!isObject(input)) throw new UserError("scene.json must be an object");
  const allowed = ["title", "description", "clock", "duration", "still", "offline", "params", "data"];
  const unknown = Object.keys(input).find((key) => !allowed.includes(key));
  if (unknown) throw new UserError(`scene.json has an unknown field "${unknown}"`);
  const { title, description = "", clock = "none", duration = 0, still = 1, offline = false, params = {}, data = {} } = input;
  if (typeof title !== "string" || !title) throw new UserError("scene.json needs a title");
  if (typeof description !== "string") throw new UserError("description must be text");
  if (!GRANULARITIES.includes(clock as Granularity)) throw new UserError(`clock must be one of ${GRANULARITIES.join(", ")}`);
  if (typeof duration !== "number" || !(duration >= 0 && duration <= 10)) throw new UserError("duration must be between 0 and 10 seconds");
  if (typeof still !== "number" || !(still >= 0 && still <= 1)) throw new UserError("still must be between 0 and 1");
  if (typeof offline !== "boolean") throw new UserError("offline must be true or false");
  if (!isObject(params) || !isObject(data)) throw new UserError("params and data must be objects");
  for (const [name, spec] of Object.entries(params)) {
    if (!NAME.test(name) || !isObject(spec) || !PARAM_TYPES.includes(spec.type as string) || typeof spec.description !== "string") {
      throw new UserError(`param "${name}" needs a type (${PARAM_TYPES.join(", ")}) and a description`);
    }
    for (const limit of [spec.min, spec.max]) {
      if (limit !== undefined && typeof limit !== "number") throw new UserError(`param "${name}": min and max must be numbers`);
    }
    if (spec.type === "choice" && !isTexts(spec.choices)) throw new UserError(`param "${name}" needs choices`);
    parseParam(name, spec as unknown as ParamSpec, spec.default);
  }
  const sources: Record<string, DataSpec> = {};
  for (const [name, spec] of Object.entries(data)) {
    if (!NAME.test(name) || !isObject(spec) || typeof spec.description !== "string") throw new UserError(`data "${name}" needs a description`);
    if (spec.required !== undefined && typeof spec.required !== "boolean") throw new UserError(`data "${name}": required must be true or false`);
    for (const list of ["pick", "quiet"]) {
      if (spec[list] !== undefined && !isTexts(spec[list])) throw new UserError(`data "${name}": ${list} must be a list of field names`);
    }
    sources[name] = { description: spec.description, required: spec.required === true, ...(spec.pick ? { pick: spec.pick as string[] } : {}), ...(spec.quiet ? { quiet: spec.quiet as string[] } : {}) };
  }
  return { title, description, clock: clock as Granularity, duration, still, offline, params: params as unknown as ParamSpecs, data: sources };
}

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  const link = entries.find((entry) => entry.isSymbolicLink());
  if (link) throw new UserError(`scene folders cannot contain links: ${link.name}`);
  return entries.filter((entry) => entry.isFile()).map((entry) => relative(directory, join(entry.parentPath, entry.name)).split(sep).join("/")).sort();
}

export async function hashDirectory(directory: string): Promise<string> {
  const hash = createHash("sha256");
  let total = 0;
  for (const file of await listFiles(directory)) {
    total += (await stat(join(directory, file))).size;
    if (total > MAX_SCENE_BYTES) throw new UserError(`${directory} is larger than 50 MB`);
    const content = await readFile(join(directory, file));
    hash.update(`${file}\0${content.length}\0`).update(content);
  }
  return hash.digest("hex");
}

export async function builtInScenes(): Promise<string[]> {
  const entries = await readdir(join(ROOT, "scenes"), { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

export async function loadScene(reference: string, base: string): Promise<Scene> {
  const isPath = reference.startsWith(".") || isAbsolute(reference);
  if (!isPath && !(await builtInScenes()).includes(reference)) {
    throw new UserError(`unknown scene "${reference}"; built in: ${(await builtInScenes()).join(", ")}. For your own, give a path like ./my-scene`);
  }
  const wanted = isPath ? resolve(base, reference) : join(ROOT, "scenes", reference);
  const directory = await realpath(wanted).catch(() => {
    throw new UserError(`scene folder not found: ${wanted}`);
  });
  const hash = await hashDirectory(directory);
  const read = async (file: string): Promise<unknown> => {
    const text = await readIfExists(join(directory, file));
    if (text === undefined) return undefined;
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new UserError(`${join(directory, file)}: ${messageOf(error)}`);
    }
  };
  const manifest = await read("scene.json");
  if (manifest === undefined) throw new UserError(`${directory} has no scene.json`);
  if ((await readIfExists(join(directory, "scene.js"))) === undefined) throw new UserError(`${directory} has no scene.js`);
  try {
    return { name: reference, directory, manifest: parseManifest(manifest), sample: ((await read("sample.json")) ?? {}) as Sample, hash };
  } catch (error) {
    if (error instanceof UserError) throw new UserError(`scene "${reference}": ${error.message}`);
    throw error;
  }
}

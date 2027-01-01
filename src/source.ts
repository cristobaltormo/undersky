import { open } from "node:fs/promises";
import { UserError } from "./errors.js";
import type { Moment } from "./ics.js";
import { readCalendarApart } from "./ics-reader.js";
import type { DataSpec } from "./scene.js";

export type Source =
  | { kind: "value"; value: unknown }
  | { kind: "file"; path: string; as: Format; maxAgeMs?: number }
  | { kind: "url"; url: string; headers: Record<string, string>; as: Format };

export const FORMATS = ["json", "text", "ics"] as const;
export type Format = (typeof FORMATS)[number];

const ACCEPT: Record<Format, string> = { json: "application/json", text: "*/*", ics: "text/calendar" };
const MAX_BYTES = 5 * 2 ** 20;
const TIMEOUT_MS = 10_000;

async function readLimited(chunks: AsyncIterable<Uint8Array>): Promise<string> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of chunks) {
    total += chunk.byteLength;
    if (total > MAX_BYTES) throw new UserError("the answer is larger than 5 MB");
    parts.push(chunk);
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

export class DataError extends UserError {}

async function readFileSource(path: string, maxAgeMs = Infinity): Promise<string> {
  const file = await open(path, "r");
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new UserError("it is not a regular file");
    if (Date.now() - info.mtimeMs > maxAgeMs) throw new UserError(`it has not been updated for ${Math.round((Date.now() - info.mtimeMs) / 1000)} s`);
    return await readLimited(file.createReadStream({ autoClose: false }));
  } finally {
    await file.close();
  }
}

async function readUrlSource(source: Extract<Source, { kind: "url" }>): Promise<string> {
  const response = await fetch(source.url, {
    headers: { accept: ACCEPT[source.as], ...source.headers },
    redirect: Object.keys(source.headers).length ? "error" : "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new UserError(`the server answered ${response.status}`);
  }
  return response.body ? await readLimited(response.body as unknown as AsyncIterable<Uint8Array>) : "";
}

export function pickFields(value: unknown, fields: string[]): unknown {
  if (Array.isArray(value)) return value.map((item) => pickFields(item, fields));
  if (typeof value !== "object" || value === null) return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(fields.filter((field) => Object.hasOwn(record, field)).map((field) => [field, pickFields(record[field], fields)]));
}

export function dropFields(value: unknown, dropped: string[]): unknown {
  if (Array.isArray(value)) return value.map((item) => dropFields(item, dropped));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).filter(([field]) => !dropped.includes(field)).map(([field, item]) => [field, dropFields(item, dropped)]));
}

function describe(name: string, error: unknown): DataError {
  if (error instanceof UserError) return new DataError(`data "${name}": ${error.message}`);
  if (error instanceof SyntaxError) return new DataError(`data "${name}": it is not valid JSON`);
  if (error instanceof Error && error.name === "TimeoutError") return new DataError(`data "${name}": no answer in ${TIMEOUT_MS / 1000} s`);
  if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return new DataError(`data "${name}": file not found: ${(error as NodeJS.ErrnoException).path}`);
  const code = (error as NodeJS.ErrnoException)?.code ?? ((error as Error)?.cause as NodeJS.ErrnoException | undefined)?.code;
  return new DataError(`data "${name}": ${code ?? "it could not be read"}`);
}

async function decode(text: string, format: Format, moment: Moment): Promise<unknown> {
  if (format === "json") return JSON.parse(text);
  return format === "ics" ? readCalendarApart(text, moment) : text;
}

export async function collect(sources: Record<string, Source>, specs: Record<string, DataSpec>, moment: Moment = { now: new Date(), timeZone: "UTC" }): Promise<Record<string, unknown>> {
  const entries = await Promise.all(
    Object.entries(sources).map(async ([name, source]) => {
      try {
        let value: unknown;
        if (source.kind === "value") value = source.value;
        else {
          const text = source.kind === "file" ? await readFileSource(source.path, source.maxAgeMs) : await readUrlSource(source);
          value = await decode(text, source.as, moment);
        }
        const pick = specs[name]?.pick;
        return [name, pick ? pickFields(value, pick) : value] as const;
      } catch (error) {
        throw describe(name, error);
      }
    }),
  );
  return Object.fromEntries(entries);
}

import sharp from "sharp";
import type { Picture } from "./devices.js";
import { UserError } from "./errors.js";

export interface EdgeTarget {
  url: string;
  key: string;
  wallpaper: string;
}

export type Held = Partial<Record<Picture, string>>;
export type Images = Partial<Record<Picture, { image: Buffer; source: string } | null>>;

async function post(target: EdgeTarget, path: string, body: string | undefined, timeoutMs: number): Promise<Held> {
  let response: Response;
  try {
    response = await fetch(`${target.url}/${path}`, { method: "POST", headers: { authorization: `Bearer ${target.key}` }, body, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    throw new UserError(`edge: ${error instanceof Error && error.name === "TimeoutError" ? "no answer in time" : "it cannot be reached"}`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new UserError(`edge: it answered ${response.status}`);
  }
  return (await response.json()) as Held;
}

export const beat = (target: EdgeTarget) => post(target, "beat", undefined, 8000);

export async function publish(target: EdgeTarget, images: Images): Promise<Held> {
  const entries = await Promise.all(Object.entries(images).map(async ([picture, item]) => {
    if (!item) return [picture, null] as const;
    const light = await sharp(item.image).jpeg({ quality: 98, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer();
    return [picture, { image: light.toString("base64"), source: item.source }] as const;
  }));
  return post(target, "publish", JSON.stringify(Object.fromEntries(entries)), 60_000);
}

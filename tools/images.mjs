import { mkdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";

const run = promisify(execFile);
const shots = [["homelab"], ["homelab", "--offline"], ["calendar"], ["progress"]];
await mkdir("output/images", { recursive: true });
await mkdir("docs/images", { recursive: true });

const pictures = await Promise.all(shots.map(async ([scene, ...options]) => {
  const path = `output/images/${[scene, ...options].join("")}.png`;
  await run(process.execPath, ["dist/src/cli.js", "preview", scene, path, ...options]);
  return path;
}));

async function phone(path, width) {
  const height = Math.round((width * 874) / 402);
  const edge = Math.round(width * 0.022);
  const radius = width * 0.14;
  const shape = (w, h, r, fill) => Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${r}" fill="${fill}"/></svg>`);
  const screen = await sharp(path).resize(width, height).composite([{ input: shape(width, height, radius, "#fff"), blend: "dest-in" }]).png().toBuffer();
  const input = await sharp(shape(width + 2 * edge, height + 2 * edge, radius + edge, "#30343d")).composite([{ input: screen, left: edge, top: edge }]).png().toBuffer();
  return { input, width: width + 2 * edge, height: height + 2 * edge };
}

async function row(paths, width, gap) {
  const phones = await Promise.all(paths.map((path) => phone(path, width)));
  return { width: phones.length * phones[0].width + (phones.length - 1) * gap, height: phones[0].height, items: phones.map(({ input, width: step }, index) => ({ input, left: index * (step + gap), top: 0 })) };
}

const canvas = (width, height, background) => sharp({ create: { width, height, channels: 4, background } });
const all = await row(pictures, 420, 36);
await canvas(all.width, all.height, "#0000").composite(all.items).webp({ quality: 90 }).toFile("docs/images/scenes.webp");

const text = Buffer.from(`<svg width="560" height="640" font-family="Inter, DejaVu Sans, sans-serif" fill="#f2f3f5"><text x="72" y="300" font-size="76" font-weight="700">undersky</text><text x="74" y="356" font-size="27" fill="#a4a9b3">iPhone wallpapers that redraw</text><text x="74" y="394" font-size="27" fill="#a4a9b3">themselves from your own data</text></svg>`);
const pair = await row([pictures[0], pictures[2]], 250, 30);
await canvas(1280, 640, "#0b0d12")
  .composite([{ input: text, left: 0, top: 0 }, ...pair.items.map(({ input, left }) => ({ input, left: left + 640, top: Math.round((640 - pair.height) / 2) }))])
  .png({ palette: true }).toFile(".github/social-preview.png");

import { generator } from "./orbits.js";

const TURN = 2 * Math.PI;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const scaled = (color, amount) => color.map((channel) => channel * amount);
const whiter = (color, amount, white) => color.map((channel) => channel * amount + white);

export function arc(lights, x, y, radius, sigma, color, strength, { from = 0, to = TURN, squash = 1, roll = 0, hide } = {}) {
  const count = Math.max(24, Math.ceil(Math.abs(to - from) * radius * 2));
  const weight = (Math.abs(to - from) * radius) / count;
  for (let step = 0; step < count; step++) {
    const angle = from + ((to - from) * (step + 0.5)) / count;
    const u = radius * Math.cos(angle);
    const v = radius * Math.sin(angle) * squash;
    if (hide?.(u, v)) continue;
    lights.add(x + u * Math.cos(roll) - v * Math.sin(roll), y + u * Math.sin(roll) + v * Math.cos(roll), sigma, color, weight * strength);
  }
}

function glint(lights, x, y, length, sigma, color, strength, roll = 0) {
  const count = Math.ceil(length * 3);
  for (let arm = 0; arm < 4; arm++) {
    const reach = arm % 2 ? length * 0.62 : length;
    const angle = roll + (arm * Math.PI) / 2;
    for (let step = 0; step < count; step++) {
      const along = (step + 0.5) / count;
      lights.add(x + Math.cos(angle) * along * reach, y + Math.sin(angle) * along * reach, sigma, color, ((1 - along) ** 3 * reach * strength) / count);
    }
  }
}

export function comet(lights, { x, y, radius, sigma, scale, crowd, status, load, color, trail }) {
  const gap = 5 * crowd;
  if (status === "off" || status === "unknown") {
    for (let part = 0; part < 6; part++) {
      const from = (part * TURN) / 6;
      arc(lights, x, y, radius + gap, sigma, color, 0.72, { from, to: from + (TURN / 6) * (status === "off" ? 1 : 0.45) });
    }
    return;
  }
  if (status === "down") {
    arc(lights, x, y, radius + gap, sigma, color, 1.9);
    lights.disc(x, y, radius * 0.34, sigma, scaled(color, 1.5));
    return;
  }
  const reach = { on: 260 + 420 * Math.sqrt(load), disk: 250, busy: 720, failing: 330 }[status] * crowd;
  const count = Math.floor(reach * 6);
  for (let step = 0; step < count; step++) {
    const along = step / count;
    if (status === "failing" && along * reach > 24 * crowd && (along * reach) % (34 * crowd) > 17 * crowd) continue;
    const [tailX, tailY, tailScale, blur] = trail(radius * 0.6 + along * reach);
    const spread = Math.max(blur, 0.8 + radius * (status === "busy" ? 0.3 : 0.2) * (1 - along));
    lights.add(tailX, tailY, spread, color, (((1 - along) ** 2.4 * reach) / count) * tailScale * (1.1 + radius * 0.42) * (status === "busy" ? 1.5 : 1));
  }
  const tint = status === "on" ? whiter(color, 1.6, 1.5) : whiter(color, 3.2, 0.35);
  lights.disc(x, y, radius, Math.max(sigma, 0.9), tint);
  if (status === "disk") arc(lights, x, y, radius + 9 * crowd, sigma, color, 2.6);
  if (status === "busy") glint(lights, x, y, (radius * 5 + 22) * crowd, 1, color, 3.6, Math.PI / 4);
  if (status === "failing") {
    for (let part = 0; part < 3; part++) {
      const from = (part * TURN) / 3 + 0.35;
      arc(lights, x, y, radius + 11 * crowd, sigma, color, 1.9, { from, to: from + 1.35 });
      arc(lights, x, y, radius + 21 * crowd, sigma, color, 1, { from, to: from + 1.35 });
    }
  }
}

export function planet(lights, { x, y, radius, sigma, status, color, sun, seed }) {
  const lit = ["on", "disk", "busy", "failing"].includes(status);
  const random = generator(seed);
  const phase = random.uniform() * TURN;
  const roll = 0.42;
  const distance = Math.hypot(sun[0] - x, sun[1] - y) || 1;
  const light = [(sun[0] - x) / distance, (sun[1] - y) / distance];
  const count = Math.ceil(radius * radius * 9);
  const weight = (Math.PI * radius * radius) / count;
  for (let index = 0; index < count; index++) {
    const r = Math.sqrt((index + 0.5) / count);
    const angle = index * Math.PI * (3 - Math.sqrt(5));
    const [nx, ny] = [r * Math.cos(angle), r * Math.sin(angle)];
    const nz = Math.sqrt(1 - r * r);
    const day = clamp((nx * light[0] + ny * light[1]) * 0.86 + nz * 0.42, 0, 1);
    const latitude = -nx * Math.sin(roll) + ny * Math.cos(roll);
    const bands = 0.72 + 0.2 * Math.sin(latitude * 11 + phase) + 0.08 * Math.sin(latitude * 27 + phase * 2);
    const rim = (1 - nz) ** 3;
    const glow = lit ? day ** 1.2 * bands * 1.5 + rim * (0.22 + day) * 1.1 + 0.035 : day ** 1.6 * bands * 0.13 + rim * (0.06 + day * 0.4);
    lights.add(x + nx * radius, y + ny * radius, Math.max(0.7, sigma * 0.8), lit ? whiter(color, 1, 0.12 * day) : color, glow * weight);
  }
  const strength = { on: 0.8, disk: 1.5, busy: 1.5, failing: 1.6, down: 1.3 }[status] ?? 0.34;
  const squash = 0.3;
  const hide = (u, v) => v < 0 && Math.hypot(u, v) < radius;
  for (const [size, share] of [[1.48, 0.55], [1.62, 1], [1.76, 0.9], [2.02, 0.5]]) {
    if (status === "unknown" || status === "failing" || status === "down") {
      for (let part = 0; part < 8; part++) arc(lights, x, y, radius * size, sigma, color, strength * share, { from: (part * TURN) / 8, to: (part * TURN) / 8 + 0.5, squash, roll, hide });
    } else arc(lights, x, y, radius * size, sigma, color, strength * share, { squash, roll, hide });
  }
  if (status === "busy") glint(lights, x, y, radius * 4.2, 1, color, 2.6, Math.PI / 4);
  if (status === "disk") arc(lights, x, y, radius * 2.35, sigma, color, 1.5);
}

export function galaxy(lights, { x, y, size, status, color, seed }) {
  const lit = ["on", "disk", "busy", "failing"].includes(status);
  const random = generator(seed);
  const roll = 0.5;
  const squash = 0.42;
  const power = lit ? (status === "busy" ? 1.45 : 1) : 0.28;
  const count = 26_000;
  for (let index = 0; index < count; index++) {
    const radius = Math.min(1.5, random.gamma(1.7) * 0.25);
    const arm = index % 2 ? Math.PI : 0;
    const loose = random.normal() * (0.24 + 0.14 * radius);
    const angle = arm + 4.4 * Math.log(radius + 0.16) + loose;
    const grain = random.gamma(1.1);
    if (status === "failing" && Math.sin(angle * 2 + radius * 14) > 0.35) continue;
    const u = radius * Math.cos(angle) * size;
    const v = radius * Math.sin(angle) * size * squash + random.normal() * size * 0.012;
    const warmth = Math.exp(-radius * 5);
    lights.add(x + u * Math.cos(roll) - v * Math.sin(roll), y + u * Math.sin(roll) + v * Math.cos(roll), 0.8, whiter(color, 1 - warmth * 0.4, warmth * 0.5), grain * 0.3 * power * Math.exp(-radius * 1.1) * (size / 100) ** 2);
  }
  if (lit) {
    lights.disc(x, y, size * 0.045, 1.6, whiter(color, 1.9, 1.5 * (status === "on" ? 1 : 0.3)));
    const reach = size * (status === "busy" ? 1.5 : 0.95);
    for (const side of [-1, 1]) {
      for (let step = 0; step < 500; step++) {
        const along = step / 500;
        const from = along * reach * side;
        lights.add(x - from * Math.sin(roll), y + from * Math.cos(roll), 0.9 + along * 3.2, color, ((1 - along) ** 2 * reach * 1.1 * power) / 500);
      }
    }
  } else arc(lights, x, y, size * 0.1, 0.9, color, status === "down" ? 2.4 : 1);
  if (status === "disk") arc(lights, x, y, size * 1.12, 0.9, color, 1.1, { squash, roll });
}

export function constellation(lights, stars) {
  for (let index = 1; index < stars.length; index++) {
    const [a, b] = [stars[index - 1], stars[index]];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const broken = [a, b].some(({ status }) => ["failing", "down", "off", "unknown"].includes(status));
    for (let at = 30; at < length - 30; at += 0.5) {
      if (broken && at % 14 > 5) continue;
      lights.add(a.x + ((b.x - a.x) * at) / length, a.y + ((b.y - a.y) * at) / length, 0.75, [0.3, 0.52, 0.72], 0.1);
    }
  }
  for (const { x, y, status, color } of stars) {
    if (["off", "down", "unknown"].includes(status)) {
      arc(lights, x, y, 9, 0.9, color, status === "down" ? 2.2 : 0.9);
      continue;
    }
    lights.disc(x, y, 5, 1.1, whiter(color, 1.7, status === "on" ? 1.3 : 0.3));
    glint(lights, x, y, status === "busy" ? 62 : 40, 0.85, color, 2.5);
    if (status === "disk") arc(lights, x, y, 17, 0.9, color, 1.8);
    if (status === "failing") {
      for (let part = 0; part < 3; part++) arc(lights, x, y, 17, 0.9, color, 2, { from: part * 2.09 + 0.3, to: part * 2.09 + 1.6 });
    }
  }
}

export function sun(lights, { x, y, status, color, gold, dim }) {
  const radius = 38;
  const random = generator(21);
  const dark = ["down", "off", "unknown"].includes(status);
  const tint = status === "on" ? gold : color;
  const streamers = Array.from({ length: 9 }, () => [Math.floor(3 + random.uniform() * 16), random.uniform() * TURN, 0.3 + random.uniform()]);
  const reach = { busy: 1.7, failing: 1.25 }[status] ?? 1;
  const rays = 34_000;
  for (let index = 0; index < rays; index++) {
    const angle = random.uniform() * TURN;
    const shape = streamers.reduce((sum, [count, phase, share]) => sum + share * Math.cos(count * angle + phase), 0) / 4;
    const length = (15 + 15 * Math.max(0, 0.5 + shape) ** 1.3) * reach * (dark ? 0.75 : 1);
    const out = -Math.log(1 - random.uniform()) * length;
    const from = radius + 1 + out;
    lights.add(x + from * Math.cos(angle), y + from * Math.sin(angle), 0.9 + out * 0.035, tint, (dark ? 0.13 : status === "on" ? 0.13 : 0.12) * (length / 34) * Math.exp(-out / 130) * dim);
  }
  if (dark) {
    arc(lights, x, y, radius, 1.1, color, status === "down" ? 2.6 : 1.1);
    arc(lights, x, y, radius, 1.6, whiter(color, 2, status === "down" ? 0.8 : 0.2), 2.8, { from: -0.95, to: -0.35 });
    return;
  }
  const count = 42_000;
  const weight = (Math.PI * radius * radius) / count;
  const cells = Array.from({ length: 90 }, () => [random.normal() * 0.55, random.normal() * 0.55, 0.05 + random.uniform() * 0.1, random.normal()]);
  const surface = (nx, ny) => cells.reduce((sum, [cx, cy, width, height]) => sum + height * Math.exp(-((nx - cx) ** 2 + (ny - cy) ** 2) / (2 * width * width)), 0);
  for (let index = 0; index < count; index++) {
    const r = Math.sqrt((index + 0.5) / count);
    const angle = index * Math.PI * (3 - Math.sqrt(5));
    const [nx, ny] = [r * Math.cos(angle), r * Math.sin(angle)];
    const limb = 0.42 + 0.58 * Math.sqrt(1 - r * r);
    const glow = clamp(1 + 0.16 * surface(nx, ny), 0.5, 1.6) * limb;
    lights.add(x + nx * radius, y + ny * radius, 0.9, whiter(tint, 1, status === "on" ? 0.34 * limb : 0.05 * limb), glow * weight * (status === "on" ? 0.9 : 0.7) * dim);
  }
  arc(lights, x, y, radius, 1.1, tint, 0.9 * dim);
  if (status === "disk") arc(lights, x, y, radius + 26, 1.2, tint, 3);
  if (status === "failing") {
    for (let part = 0; part < 5; part++) arc(lights, x, y, radius + 26, 1.2, tint, 3, { from: part * 1.257, to: part * 1.257 + 0.8 });
  }
}

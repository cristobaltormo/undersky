import { comet, constellation, galaxy, planet, sun } from "./bodies.js";
import { assignSlots, groupMachines, readMachines } from "./machines.js";
import { generator, innerFirst, makeSlots, project, RINGS } from "./orbits.js";
import { createPainter, Lights } from "./painter.js";

const CAPACITY = 400;
const FEW = 8;
const COMFORTABLE = 40;
const ICE = [0.34, 0.74, 1];
const GOLD = [1, 0.66, 0.3];
const SKY = [[0.1, 0.405], [0.5, 0.335], [0.3, 0.3], [0.72, 0.31]];
const FAR = [[0.6, 0.372], [0.755, 0.341], [0.9, 0.374], [0.69, 0.318], [0.85, 0.312], [0.95, 0.335]];

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const ease = (t) => 1 - (1 - clamp(t, 0, 1)) ** 4;
const focus = (scale) => 0.75 + clamp(Math.abs(scale - 1) - 0.06, 0, 1) * 9;
const linear = (hex) => [1, 3, 5].map((at) => (parseInt(hex.slice(at, at + 2), 16) / 255) ** 2.2);

export default function create(stage, { params, data, state, variant, device, offline }) {
  const machines = readMachines(data.machines, params.hide);
  const { host: reported, orbiting, stations, remotes } = groupMachines(machines);
  const host = offline ? "down" : reported;
  const dark = host === "down" || host === "off";
  const assigned = assignSlots(orbiting, state?.slots, CAPACITY, orbiting.length <= FEW ? innerFirst(48) : []);
  const drawn = orbiting.filter(({ id }) => Object.hasOwn(assigned, id));
  const slots = makeSlots(Math.max(48, ...drawn.map(({ id }) => assigned[id] + 1)));
  const crowd = Math.min(1, Math.sqrt(COMFORTABLE / Math.max(1, drawn.length)));
  const colors = {
    on: linear(params.on), disk: linear(params.disk), busy: linear(params.busy), failing: linear(params.failing),
    down: linear(params.failing), off: linear(params.off), unknown: linear(params.off),
  };
  const look = (status) => ({ status, color: colors[status] });

  const canvas = document.createElement("canvas");
  canvas.width = device.width * device.scale;
  canvas.height = device.height * device.scale;
  canvas.style.cssText = "display:block;width:100%;height:100%";
  stage.append(canvas);

  const unit = Math.min(canvas.width / 1206, canvas.height / 2100);
  const width = canvas.width / unit;
  const height = canvas.height / unit;
  const centerX = width * 0.5;
  const centerY = height * 0.635;
  const paint = createPainter(canvas, unit);
  const place = (radius, angle) => {
    const [x, y, scale] = project(radius, angle);
    return [centerX + x, centerY + y, scale];
  };
  const resting = (machine) => {
    const slot = slots[assigned[machine.id]];
    const [x, y, scale] = place(RINGS[slot.ring], slot.angle);
    const size = Math.sqrt(Math.min(1, machine.memory / 8));
    const radius = (machine.kind === "vm" ? 15 + 11 * size : 4 + 7 * size) * scale * crowd;
    return { x, y, radius };
  };

  const drawStars = (lights) => {
    const random = generator(4);
    for (let index = 0; index < 900; index++) {
      const x = random.uniform() * width;
      const y = random.uniform() * height;
      const brightness = Math.min(6, ((1 - random.uniform()) ** (-1 / 2.2) - 1) * 0.5 + 0.1) * clamp(1.15 - (y / height) * 0.7, 0.3, 1);
      const tint = random.uniform() < 0.25 ? [1, 0.82, 0.62] : [0.72, 0.86, 1];
      if (Math.hypot(x - centerX, y - centerY) >= 190) lights.add(x, y, 0.72, tint, brightness);
    }
  };

  const drawDust = (lights, t, hidden) => {
    const random = generator(9);
    for (let index = 0; index < 190_000; index++) {
      const radius = 95 + random.gamma(2.1) * 260;
      const angle = random.uniform() * 2 * Math.PI;
      const lift = random.normal() * (4 + radius * 0.012);
      const grain = random.gamma(1.2);
      const arm = 0.5 + 0.5 * Math.cos(2 * angle - 5.2 * Math.log(radius / 90));
      const lane = Math.max(...RINGS.map((ring) => Math.exp(-(((radius - ring) / 26) ** 2))));
      const [x, y, scale] = place(radius, angle + ((1 - ease(t)) * 40) / radius);
      if (hidden(x, y + lift)) continue;
      const weight = (0.15 + 0.85 * arm ** 2) * (1 - 0.75 * lane) * Math.exp(-radius / 620) * grain * (dark ? 0.03 : 0.095);
      const mix = dark ? 0 : clamp(Math.exp(-(radius - 95) / 210), 0, 1);
      lights.add(x, y + lift, focus(scale) + 0.1, ICE.map((channel, at) => channel * 0.8 * (1 - mix) + GOLD[at] * mix), weight);
    }
  };

  const drawRings = (lights, hidden) => {
    RINGS.forEach((ring, index) => {
      const count = ring * 9;
      for (let step = 0; step < count; step++) {
        const angle = (step / count) * 2 * Math.PI;
        const [x, y, scale] = place(ring, angle);
        if (hidden(x, y)) continue;
        const glow = 0.55 + 0.45 * Math.sin(angle + 0.6);
        lights.add(x, y, focus(scale), ICE, ((2 * Math.PI * ring) / count) * scale * (0.075 + 0.1 * glow) * (1 - index * 0.07) * (dark ? 0.45 : 1));
      }
    });
  };

  const drawMachine = (lights, machine, t) => {
    const slot = assigned[machine.id];
    const { ring, angle: target } = slots[slot];
    const orbit = RINGS[ring];
    const late = (slot % 7) * 0.045;
    const angle = target - (1 - ease((t - late) / (1 - late))) * (1.5 - ring * 0.16);
    const [x, y, scale] = place(orbit, angle);
    const { radius } = resting(machine);
    const body = { x, y, radius, scale, crowd, sigma: focus(scale), load: machine.load, ...look(dark ? "off" : machine.status) };
    if (machine.kind === "vm") planet(lights, { ...body, sigma: Math.min(1.1, body.sigma), sun: [centerX, centerY], seed: slot + 31 });
    else comet(lights, { ...body, trail: (along) => {
      const [tailX, tailY, tailScale] = place(orbit, angle - along / orbit);
      return [tailX, tailY, tailScale, focus(tailScale)];
    } });
  };

  return {
    state: { slots: assigned },
    frame(t) {
      const lights = new Lights();
      const solid = drawn.filter(({ kind, status }) => kind === "vm" || status === "off" || status === "down" || dark)
        .map((machine) => ({ ...resting(machine), pad: machine.kind === "vm" ? 0 : 5 * crowd }));
      const hidden = t < 1 ? () => false : (x, y) => solid.some((body) => Math.hypot(x - body.x, y - body.y) < body.radius + body.pad);
      drawStars(lights);
      drawDust(lights, t, hidden);
      drawRings(lights, hidden);
      for (const machine of drawn) drawMachine(lights, machine, t);
      stations.slice(0, SKY.length).forEach((machine, index) => {
        galaxy(lights, { x: (SKY[index][0] + 0.06) * width, y: SKY[index][1] * height, size: 92, seed: 51 + index, ...look(offline ? "unknown" : machine.status) });
      });
      constellation(lights, remotes.slice(0, FAR.length).map((machine, index) => ({ x: FAR[index][0] * width, y: FAR[index][1] * height, ...look(machine.status) })));
      sun(lights, { x: centerX, y: centerY, ...look(host), gold: GOLD, dim: variant === "home" ? 0.6 : 1 });
      paint(lights, variant === "home" ? 0.5 : 1);
    },
  };
}

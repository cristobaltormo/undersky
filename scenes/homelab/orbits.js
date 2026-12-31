export const RINGS = [205, 365, 545, 760, 1010, 1300];

const FIRST = [
  [4, 1.3573], [5, 5.3225], [3, 2.4004], [5, 4.4583], [2, 0.7669], [3, 1.6967],
  [4, 4.922], [2, 3.5443], [1, 2.2565], [1, 5.7499], [2, 4.5011], [2, 1.4015],
  [3, 5.7662], [3, 1.2034], [3, 2.0152], [2, 2.4501], [3, 4.1638], [0, 3.5816],
  [1, 0.9233], [3, 5.3109], [5, 4.7076], [5, 5.0595], [1, 4.9419], [1, 1.6643],
  [2, 6.2519], [4, 1.5087], [2, 1.8593], [3, 1.4596], [0, 1.1301], [1, 3.1161],
  [2, 5.1542], [3, 4.7697], [4, 4.5584], [0, 5.6737], [2, 5.7209], [2, 2.9675],
  [2, 1.115], [1, 0.3061], [4, 5.3318], [0, 2.0302], [4, 5.5422], [0, 4.528],
  [2, 2.12], [1, 3.8073], [2, 1.6321], [2, 4.2073], [3, 1.8552], [4, 4.3377],
];
const SHARE = [0.09, 0.15, 0.2, 0.22, 0.2, 0.14];
const ELEVATION = Math.PI / 6;
const ROLL = Math.PI / 9;
const DISTANCE = 3300;
const TURN = 2 * Math.PI;

export function project(radius, angle) {
  const x = Math.cos(angle) * radius;
  const y = Math.sin(angle) * radius;
  const scale = DISTANCE / (DISTANCE - y * Math.cos(ELEVATION));
  const u = x * scale;
  const v = y * Math.sin(ELEVATION) * scale;
  return [u * Math.cos(ROLL) + v * Math.sin(ROLL), v * Math.cos(ROLL) - u * Math.sin(ROLL), scale];
}

export function generator(seed) {
  let state = seed;
  const uniform = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(TURN * uniform());
  const gamma = (shape) => {
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      const x = normal();
      const v = (1 + c * x) ** 3;
      if (v > 0 && Math.log(1 - uniform()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
    }
  };
  return { uniform, normal, gamma };
}

export const innerFirst = (count) => [...Array(count).keys()].sort((a, b) => Math.abs(FIRST[a][0] - 1.4) - Math.abs(FIRST[b][0] - 1.4) || a - b);

export function makeSlots(count) {
  const { uniform } = generator(11);
  const slots = FIRST.slice(0, count).map(([ring, angle]) => ({ ring, angle, at: project(RINGS[ring], angle) }));
  while (slots.length < count) {
    let best;
    let distance = -1;
    for (let attempt = 0; attempt < 300 || !best; attempt++) {
      let pick = uniform();
      const ring = Math.max(0, SHARE.findIndex((share) => (pick -= share) < 0));
      const angle = uniform() * TURN;
      const at = project(RINGS[ring], angle);
      if (Math.abs(at[0]) > 508 || at[1] < -735 || at[1] > 627) continue;
      let nearest = Math.hypot(at[0], at[1]) * 1.15;
      for (const slot of slots) nearest = Math.min(nearest, Math.hypot(at[0] - slot.at[0], at[1] - slot.at[1]) * (slot.ring === ring ? 0.8 : 1));
      if (nearest > distance) {
        distance = nearest;
        best = { ring, angle, at };
      }
    }
    slots.push(best);
  }
  return slots;
}

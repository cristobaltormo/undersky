const nextPaint = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

let scene;
let duration;

export async function open(context, seconds, limit) {
  const stage = document.getElementById("stage");
  document.documentElement.lang = context.locale;
  document.documentElement.dataset.variant = context.variant;
  for (const side of ["top", "right", "bottom", "left"]) {
    document.documentElement.style.setProperty(`--safe-${side}`, `${context.safe[side]}px`);
  }
  duration = seconds * 1000;
  const { default: create } = await import("/scene/scene.js");
  if (typeof create !== "function") throw new Error("scene.js must export a default function");
  scene = (await create(stage, context)) ?? {};
  const state = scene.state ?? null;
  if (JSON.stringify(state).length > limit) throw new Error("the scene state is larger than 256 KB");
  return state;
}

export async function frame(t) {
  await scene.frame?.(t);
  const animations = document.getAnimations();
  for (const animation of animations) animation.pause();
  await Promise.all(animations.map((animation) => animation.ready.catch(() => {})));
  for (const animation of animations) {
    const end = animation.effect.getComputedTiming().endTime;
    animation.currentTime = duration ? t * duration : end === Infinity ? 0 : end;
  }
  document.body.getBoundingClientRect();
  await document.fonts.ready;
  await Promise.all([...document.images].map((image) => image.decode()));
  await nextPaint();
}

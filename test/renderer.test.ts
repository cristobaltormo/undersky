import assert from "node:assert/strict";
import { readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { createSocket } from "node:dgram";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { DEVICES } from "../src/devices.js";
import { resolveParams } from "../src/params.js";
import type { RenderJob } from "../src/renderer.js";
import { builtInScenes, loadScene } from "../src/scene.js";
import { rendererFor, SMALL, temporary, writeScene } from "./support.js";

async function jobFor(reference: string, changes: Partial<RenderJob> = {}): Promise<RenderJob> {
  const scene = await loadScene(reference, "/");
  return {
    scene, variant: "lock", offline: false, params: resolveParams(scene.manifest.params, {}), data: scene.sample.data ?? {}, state: null,
    now: new Date("2026-10-14T10:00:00Z"), locale: "en-US", timeZone: "UTC", device: SMALL, ...changes,
  };
}

test("animation frames have the size of the phone", async (t) => {
  const device = DEVICES["iphone-17"]!;
  await rendererFor(t).animate(await jobFor("progress", { device }), 2, async (image) => assert.deepEqual(size(image), [1206, 2622]));
});

const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];

test("built-in scenes draw the same picture twice, at the size of the phone", async (t) => {
  const device = DEVICES["iphone-17"]!;
  const [first, second] = [rendererFor(t), rendererFor(t)];
  for (const name of await builtInScenes()) {
    const job = await jobFor(name, { device });
    const [a, b] = await Promise.all([first.still(job), second.still(job)]);
    assert.deepEqual(size(a.image), [1206, 2622]);
    assert.ok(a.image.length > 20_000, `${name} looks empty`);
    assert.ok(a.image.equals(b.image), `${name} is not repeatable`);
  }
});

test("a scene cannot reach the network or other files", async (t) => {
  const directory = await temporary(t);
  let hits = 0;
  const server = createServer((_request, response) => {
    hits++;
    response.writeHead(200, { "access-control-allow-origin": "*" }).end("leak");
  });
  server.on("connection", () => hits++);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const target = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const datagrams = createSocket("udp4").on("message", () => hits++);
  await new Promise<void>((done) => datagrams.bind(0, "127.0.0.1", done));
  t.after(() => datagrams.close());
  await writeFile(join(directory, "secret.txt"), "secret");
  const scene = await writeScene(join(directory, "scene"), `
    export default async function create(stage) {
      const tries = [
        () => fetch("http://${target}/fetch"),
        () => fetch("https://${target}/fetch", { mode: "no-cors" }),
        () => new Promise((ok, fail) => { const s = new WebSocket("ws://${target}/ws"); s.onopen = ok; s.onerror = fail; }),
        () => new Promise((ok, fail) => { const i = new Image(); i.onload = ok; i.onerror = fail; i.src = "http://${target}/image"; }),
        async () => { navigator.sendBeacon("http://${target}/beacon"); throw 0; },
        async () => { if (!(await fetch("/scene/%ff")).ok) throw 0; },
        async () => {
          const peer = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${datagrams.address().port}" }] });
          peer.createDataChannel("x");
          await peer.setLocalDescription();
        },
        async () => { if (!(await fetch("/scene/link.txt")).ok) throw 0; },
        async () => { if (!(await fetch("/scene/..%2fsecret.txt")).ok) throw 0; },
        async () => { if (!(await fetch("/scene/%2e%2e/%2e%2e/etc/passwd")).ok) throw 0; },
      ];
      const results = await Promise.allSettled(tries.map((attempt) => attempt()));
      window.open("http://${target}/popup");
      const frame = document.createElement("iframe");
      frame.src = "http://${target}/frame";
      stage.append(frame);
      await new Promise((done) => setTimeout(done, 500));
      return { state: { reached: results.map((result) => result.status === "fulfilled") } };
    }`);
  const job = await jobFor(scene);
  await symlink(join(directory, "secret.txt"), join(scene, "link.txt"));
  await assert.rejects(loadScene(scene, "/"), /cannot contain links/);
  const { state } = await rendererFor(t).still(job);
  const { reached } = state as { reached: boolean[] };
  assert.equal(hits, 0);
  assert.deepEqual(reached, reached.map(() => false));
});

test("a scene that hangs, breaks or lies does not take the renderer down", async (t) => {
  const directory = await temporary(t);
  const renderer = rendererFor(t, 3000);
  const cases: [string, RegExp][] = [
    ["export default () => { for (;;) {} }", /more than 3 s/],
    ["export default () => ({ frame: () => new Promise(() => {}) })", /more than 3 s/],
    ["export default () => { throw new Error('boom') }", /boom/],
    ["export default () => { setTimeout(() => { throw new Error('later') }); return { frame: () => new Promise((r) => setTimeout(r, 50)) } }", /later/],
    ["export default () => { throw new Error('first\\nsecond' + 'x'.repeat(1e6)) }", /first$/],
    ["export const nothing = 1", /default function/],
    ["export default () => ({ state: 'x'.repeat(300000) })", /256 KB/],
  ];
  for (const [index, [script, expected]] of cases.entries()) {
    const scene = await writeScene(join(directory, String(index)), script);
    await assert.rejects(renderer.still(await jobFor(scene)), expected);
  }
  const good = await writeScene(join(directory, "good"), "export default (stage) => { stage.style.background = 'red' }");
  assert.deepEqual(size((await renderer.still(await jobFor(good))).image), [200, 200]);
});

test("the browser does not receive the secrets of the server", { skip: process.platform !== "linux" }, async (t) => {
  process.env.UNDERSKY_PROBE = "secret";
  t.after(() => delete process.env.UNDERSKY_PROBE);
  const renderer = rendererFor(t);
  const scene = await writeScene(join(await temporary(t), "scene"), "export default () => {}");
  await renderer.still(await jobFor(scene));
  const processes = (await readdir("/proc")).filter((entry) => /^\d+$/.test(entry));
  let browsers = 0;
  for (const id of processes) {
    const read = (file: string) => readFile(`/proc/${id}/${file}`, "utf8").catch(() => "");
    if (!(await read("cmdline")).includes("--host-resolver-rules") || !(await read("status")).includes(`PPid:\t${process.pid}\n`)) continue;
    browsers++;
    assert.ok(!(await read("environ")).includes("UNDERSKY_PROBE"));
  }
  assert.ok(browsers > 0);
});

test("closing does not wait for scenes that hang", async (t) => {
  const renderer = rendererFor(t);
  const scene = await writeScene(join(await temporary(t), "scene"), "export default () => { for (;;) {} }");
  const job = await jobFor(scene);
  const pending = [renderer.still(job), renderer.still(job)].map((work) => assert.rejects(work));
  await new Promise((done) => setTimeout(done, 1500));
  const start = performance.now();
  await renderer.close();
  await Promise.all(pending);
  assert.ok(performance.now() - start < 3000);
});

test("a scene without duration shows its CSS animations finished", async (t) => {
  const directory = await temporary(t);
  const scene = (name: string, css: string) => writeScene(join(directory, name), `export default (stage) => {
    const style = document.createElement("style");
    style.textContent = "@keyframes show { from { opacity: 0 } to { opacity: 1 } } @keyframes spin { to { rotate: 360deg } } div { height: 50px; background: red; ${css} }";
    stage.append(style, document.createElement("div"));
  }`);
  const renderer = rendererFor(t);
  const still = async (path: string) => (await renderer.still(await jobFor(path))).image;
  const plain = await still(await scene("plain", ""));
  assert.ok(plain.equals(await still(await scene("animated", "animation: show 3s both"))));
  assert.ok(plain.equals(await still(await scene("endless", "animation: spin 3s infinite"))));
});

test("time, chance and CSS animations are controlled", async (t) => {
  const directory = await temporary(t);
  const scene = await writeScene(join(directory, "scene"), `
    export default (stage) => {
      const style = document.createElement("style");
      style.textContent = "@keyframes grow { from { width: 0px } to { width: 100px } } #box { height: 9px; background: red; animation: grow 1s linear both }";
      const box = document.createElement("div");
      box.id = "box";
      stage.append(style, box);
      return { state: { date: new Date().toISOString(), hour: new Date().getHours(), random: Math.random() } };
    }`, { duration: 1 });
  const renderer = rendererFor(t);
  const job = await jobFor(scene, { timeZone: "Asia/Tokyo" });
  const frames: Buffer[] = [];
  const state = await renderer.animate(job, 3, async (image) => void frames.push(image));
  const again: Buffer[] = [];
  assert.deepEqual(state, await renderer.animate(job, 3, async (image) => void again.push(image)));
  assert.ok(again.every((image, index) => image.equals(frames[index]!)));
  assert.equal((state as { date: string }).date, "2026-10-14T10:00:00.000Z");
  assert.equal((state as { hour: number }).hour, 19);
  assert.equal(new Set(frames.map((frame) => frame.toString("base64"))).size, 3);
});

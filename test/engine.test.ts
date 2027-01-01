import assert from "node:assert/strict";
import { readdir, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseConfig } from "../src/config.js";
import { Engine } from "../src/engine.js";
import { createWallpaperServer, type ServerOptions } from "../src/server.js";
import { rendererFor, SMALL, temporary, writeScene } from "./support.js";

const TOKEN = "t".repeat(32);
const COUNTER = `export default (stage, { data, state, variant }) => {
  if (data.input.fail) throw new Error("bad data");
  stage.style.background = data.input.color;
  return { state: { ids: [...new Set([...(state?.ids ?? []), data.input.color + variant])] } };
}`;

async function setup(t: TestContext) {
  const directory = await temporary(t);
  await writeScene(join(directory, "scene"), COUNTER, { clock: "day", data: { input: { description: "", required: true, pick: ["color", "fail"] } } });
  const input = (value: object) => writeFile(join(directory, "input.json"), JSON.stringify(value));
  await input({ color: "red" });
  const config = parseConfig(
    { device: SMALL, timeZone: "UTC", wallpapers: { one: { scene: "./scene", data: { input: { file: "input.json" } } } } }, directory, {},
  );
  const clock = { now: new Date("2026-10-14T10:00:00Z") };
  return { directory, input, clock, engine: new Engine(config, rendererFor(t), () => clock.now) };
}

test("it redraws only when something visible changes", async (t) => {
  const { engine, input, clock, directory } = await setup(t);
  assert.equal((await engine.refresh("one")).changed, true);
  assert.equal((await engine.refresh("one")).changed, false);
  await input({ color: "red", uptime: 5 });
  assert.equal((await engine.refresh("one")).changed, false);
  clock.now = new Date("2026-10-14T23:59:00Z");
  assert.equal((await engine.refresh("one")).changed, false);
  clock.now = new Date("2026-10-15T00:00:00Z");
  assert.equal((await engine.refresh("one")).changed, true);
  await input({ color: "blue" });
  const { published } = await engine.refresh("one");
  assert.deepEqual(published.state, { ids: ["redlock", "redhome", "bluelock", "bluehome"] });
  await rm(join(directory, "output/one", published.files.lock!));
  assert.equal((await engine.refresh("one")).changed, true);
  assert.equal((await readdir(join(directory, "output/one"))).filter((file) => file.endsWith(".tmp")).length, 0);
});

test("a damaged record, a missing picture or another scene do not get it stuck", async (t) => {
  const { engine, directory } = await setup(t);
  await engine.refresh("one");
  for (const broken of ["{bad", "{}", "[]", "null", '{"key":"x","scene":"x","renderedAt":"x","files":{"lock":"../../etc/passwd"},"state":null}']) {
    await writeFile(join(directory, "output/one/current.json"), broken);
    assert.equal((await engine.refresh("one")).changed, true);
  }
  await writeScene(join(directory, "other"), "export default (stage, { state }) => { if (state && !state.mine) throw new Error('foreign state'); return { state: { mine: 1 } } }");
  const wallpaper = engine.wallpaper("one");
  Object.assign(wallpaper, { scene: "./other", sources: {} });
  assert.deepEqual((await engine.refresh("one")).published.state, { mine: 1 });
  const { get } = await serve(t, engine);
  await get(`/${TOKEN}/one/lock.png`);
  await rm(join(directory, "output/one", (await engine.published("one"))!.files.lock!));
  assert.equal((await get(`/${TOKEN}/one/lock.png`)).status, 200);
});

test("a failed redraw leaves nothing behind and is not repeated at once", async (t) => {
  const { engine, directory, input } = await setup(t);
  await engine.refresh("one");
  await writeScene(join(directory, "scene"), `export default (stage, { variant }) => { stage.style.background = "pink"; if (variant === "home") throw new Error("half"); }`, { data: { input: { description: "" } } });
  await assert.rejects(engine.refresh("one"), /half/);
  const start = performance.now();
  await assert.rejects(engine.refresh("one"), /half/);
  assert.ok(performance.now() - start < 100);
  assert.equal((await readdir(join(directory, "output/one"))).filter((file) => file.endsWith(".png")).length, 2);
  await input({ color: "red", other: 1 });
  await assert.rejects(engine.refresh("one"), /half/);
});

test("two processes on one folder do not delete each other's pictures", async (t) => {
  const { engine, input } = await setup(t);
  const other = new Engine(engine.config, rendererFor(t), engine.now);
  const first = (await engine.refresh("one")).published;
  for (const color of ["blue", "green", "gold"]) {
    await input({ color });
    await other.refresh("one");
  }
  assert.ok(await engine.image("one", first, "lock"));
});

test("simultaneous requests share one drawing", async (t) => {
  const { engine } = await setup(t);
  const outcomes = await Promise.all([engine.refresh("one"), engine.refresh("one"), engine.refresh("one")]);
  assert.ok(outcomes.every((outcome) => outcome === outcomes[0]));
});

async function serve(t: TestContext, engine: Engine, options: Partial<ServerOptions> = {}) {
  const lines: string[] = [];
  const server = createWallpaperServer(engine, { token: TOKEN, minimumAgeMs: 0, log: (line) => lines.push(line), ...options });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { lines, get: (path: string, init?: RequestInit) => fetch(base + path, init) };
}

test("a failure keeps the last good picture and says so", async (t) => {
  const { engine, input } = await setup(t);
  await input({ color: "red", fail: true });
  const { get, lines } = await serve(t, engine);
  assert.equal((await get(`/${TOKEN}/one/lock.png`)).status, 503);
  await input({ color: "red" });
  const good = await get(`/${TOKEN}/one/lock.png`);
  assert.equal(good.status, 200);
  assert.equal(good.headers.get("content-type"), "image/png");
  assert.equal(good.headers.get("x-undersky-stale"), null);
  const picture = Buffer.from(await good.arrayBuffer());
  await input({ color: "red", fail: true });
  const stale = await get(`/${TOKEN}/one/lock.png`);
  assert.equal(stale.headers.get("x-undersky-stale"), "1");
  assert.ok(Buffer.from(await stale.arrayBuffer()).equals(picture));
  const status = (await (await get(`/${TOKEN}/status`)).json()) as { one: { error: string } };
  assert.match(status.one.error, /bad data/);
  assert.ok(lines.length && lines.every((line) => !line.includes(TOKEN)));
});

test("a slow redraw does not keep the phone waiting", async (t) => {
  const { engine, input } = await setup(t);
  await engine.refresh("one");
  await input({ color: "green" });
  const { get } = await serve(t, engine, { deadlineMs: 1 });
  const response = await get(`/${TOKEN}/one/lock.png`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-undersky-stale"), "1");
  assert.equal((await engine.refresh("one")).published.files.lock !== undefined, true);
});

test("the version only changes with the picture", async (t) => {
  const { engine, input } = await setup(t);
  const { get } = await serve(t, engine);
  const version = async () => (await get(`/${TOKEN}/one/version`)).text();
  const first = await version();
  assert.match(first, /^[0-9a-f]{12}$/);
  await input({ color: "red", uptime: 9 });
  assert.equal(await version(), first);
  await input({ color: "blue" });
  assert.notEqual(await version(), first);
  assert.equal((await get("/wrong/one/version")).status, 404);
});

test("the server only answers what it should", async (t) => {
  const { engine } = await setup(t);
  const updates: string[] = [];
  const { get } = await serve(t, engine, { onUpdate: (name) => updates.push(name) });
  assert.equal((await get("/health")).status, 200);
  for (const path of ["/", "/status", "/wrong/one/lock.png", `/${TOKEN}`, `/${TOKEN}/two/lock.png`, `/${TOKEN}/one/current.json`, `/${TOKEN}/one/lock.png/x`, `/${TOKEN}/..%2f/lock.png`]) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal((await get(`/${TOKEN}/one/lock.png`, { method: "POST" })).status, 405);
  assert.equal((await get(`/${TOKEN}/one/update`)).status, 405);
  assert.equal((await get(`/${TOKEN}/one/update`, { method: "POST", body: "x" })).status, 202);
  assert.equal((await get("/wrong/one/update", { method: "POST" })).status, 404);
  assert.deepEqual(updates, ["one"]);
  const first = await get(`/${TOKEN}/one/home.png`);
  const again = await get(`/${TOKEN}/one/home.png`, { headers: { "if-none-match": first.headers.get("etag")! } });
  assert.equal(again.status, 304);
  const head = await get(`/${TOKEN}/one/home.png`, { method: "HEAD" });
  assert.equal(Number(head.headers.get("content-length")), (await first.arrayBuffer()).byteLength);
});

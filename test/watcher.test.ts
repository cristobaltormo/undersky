import assert from "node:assert/strict";
import { utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseConfig } from "../src/config.js";
import { Engine } from "../src/engine.js";
import { nextCheck, sendNotice, Watcher } from "../src/watcher.js";
import { rendererFor, SMALL, temporary, writeScene } from "./support.js";

async function setup(t: TestContext, pause = "10s") {
  const directory = await temporary(t);
  await writeScene(join(directory, "scene"), "export default (stage, { data }) => { stage.style.background = data.input.color }", {
    data: { input: { description: "", required: true, pick: ["color", "load"], quiet: ["load"] } },
  });
  const input = (value: object) => writeFile(join(directory, "input.json"), JSON.stringify(value));
  await input({ color: "red", load: 1 });
  const config = parseConfig(
    { device: SMALL, notify: { url: "http://127.0.0.1:1/x", pause }, wallpapers: { one: { scene: "./scene", data: { input: { file: "input.json" } } } } }, directory, {},
  );
  config.notify!.pauseMs = pause === "10s" ? 0 : config.notify!.pauseMs;
  const sent: string[] = [];
  const engine = new Engine(config, rendererFor(t));
  return { input, engine, sent, send: async (_: unknown, name: string) => void sent.push(name) };
}

test("the phone is only told when the picture changes", async (t) => {
  const { input, engine, sent, send } = await setup(t);
  const watcher = new Watcher(engine, () => {}, send);
  await watcher.check("one");
  await watcher.check("one");
  await input({ color: "red", load: 9 });
  await watcher.check("one");
  assert.equal(sent.length, 1);
  await input({ color: "blue", load: 9 });
  await watcher.check("one");
  assert.equal(sent.length, 2);
  await new Watcher(engine, () => {}, send).check("one");
  assert.equal(sent.length, 2);
});

test("a failed notice is sent again and a pause groups changes", async (t) => {
  const { input, engine, sent, send } = await setup(t, "1h");
  const lines: string[] = [];
  let broken = true;
  const watcher = new Watcher(engine, (line) => lines.push(line), async (notify, name) => {
    if (broken) throw new Error("push is down");
    await send(notify, name);
  });
  await watcher.check("one");
  assert.ok(lines.some((line) => line.includes("push is down")));
  broken = false;
  await watcher.check("one");
  assert.equal(sent.length, 1);
  await input({ color: "blue" });
  await watcher.check("one");
  assert.equal(sent.length, 1);
});

test("a change that arrives during a check is not lost", async (t) => {
  const { input, engine, sent, send } = await setup(t);
  const watcher = new Watcher(engine, () => {}, async (notify, name) => {
    if (!sent.length) {
      await input({ color: "blue" });
      void watcher.check("one");
    }
    await send(notify, name);
  });
  await watcher.check("one");
  assert.equal(sent.length, 2);
});

test("checks follow the clock of the scene and the sources", () => {
  const now = Date.UTC(2026, 0, 1, 10, 7);
  assert.equal(nextCheck(now, "none", null, "UTC"), null);
  assert.equal(nextCheck(now, "none", 300_000, "UTC"), 300_000);
  assert.equal(nextCheck(now, "day", null, "UTC"), 8 * 60_000 + 500);
  assert.equal(nextCheck(now, "minute", 300_000, "UTC"), 60_500);
  const early = Date.UTC(2027, 0, 1, 10, 5);
  assert.equal(nextCheck(early, "hour", 30 * 60_000, "UTC"), 30 * 60_000);
  assert.equal(nextCheck(early, "hour", 2 * 3_600_000, "UTC"), 55 * 60_000 + 500);
  assert.equal(nextCheck(early, "hour", 2 * 3_600_000, "Asia/Kolkata"), 25 * 60_000 + 500);
  assert.equal(nextCheck(early, "day", 86_400_000, "UTC"), (13 * 60 + 55) * 60_000 + 500);
});

test("notices carry the configured text and never reveal the address in errors", async (t) => {
  const seen: { url?: string; key?: string; body: string }[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk)).on("end", () => {
      seen.push({ url: request.url, key: request.headers["x-key"] as string, body });
      response.writeHead(request.url === "/one" ? 200 : 403).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const notify = { url: `${url}/{name}`, headers: { "x-key": "k" }, body: "new {name}", pauseMs: 0 };
  await sendNotice(notify, "one");
  assert.deepEqual(seen[0], { url: "/one", key: "k", body: "new one" });
  await assert.rejects(sendNotice(notify, "secret"), (error: Error) => /403/.test(error.message) && !error.message.includes("secret"));
  await assert.rejects(sendNotice({ ...notify, url: "http://127.0.0.1:1/secret" }, "one"), (error: Error) => !error.message.includes("secret"));
});

test("the edge gets the picture first, the one without contact after, and no beat with old data", async (t) => {
  const directory = await temporary(t);
  await writeScene(join(directory, "scene"), "export default (stage, { data, offline }) => { stage.style.background = offline ? 'black' : data.input.color }", { offline: true, data: { input: { description: "" } } });
  const file = join(directory, "input.json");
  await writeFile(file, '{"color":"red"}');
  const config = parseConfig({
    device: SMALL, edge: { url: "http://127.0.0.1:1/sky/", key: "${KEY}", wallpaper: "one" },
    wallpapers: { one: { scene: "./scene", data: { input: { file: "input.json", maxAge: "1m" } }, watch: "10s" } },
  }, directory, { KEY: "k" });
  assert.deepEqual(config.edge, { url: "http://127.0.0.1:1/sky", key: "k", wallpaper: "one" });
  const published: string[][] = [];
  const lines: string[] = [];
  let broken = true;
  let held: Record<string, string> = {};
  const watcher = new Watcher(new Engine(config, rendererFor(t)), (line) => lines.push(line), async () => {}, {
    beat: async () => held,
    publish: async (_, images) => {
      if (broken) throw new Error("edge is down");
      published.push(Object.keys(images));
      for (const [picture, item] of Object.entries(images)) held = { ...held, [picture]: item!.source };
      return held;
    },
  });
  await watcher.check("one");
  assert.ok(lines.some((line) => line.includes("edge is down")));
  broken = false;
  await watcher.check("one");
  await watcher.check("one");
  assert.deepEqual(published, [["lock", "home"], ["lock-offline", "home-offline"]]);
  assert.equal(watcher.blind, false);
  watcher.start();
  await writeFile(file, '{"color":"blue"}');
  for (let wait = 0; published.length < 4 && wait < 100; wait++) await new Promise((done) => setTimeout(done, 50));
  await watcher.stop();
  assert.deepEqual(published.slice(2), [["lock", "home"], ["lock-offline", "home-offline"]]);
  const old = new Date(Date.now() - 120_000);
  await utimes(file, old, old);
  await watcher.check("one");
  assert.equal(watcher.blind, true);
});

test("the edge drops what another wallpaper left and its failures do not stop the notice", async (t) => {
  const directory = await temporary(t);
  await writeScene(join(directory, "scene"), "export default (stage) => { stage.style.background = 'red' }");
  const config = parseConfig({
    device: SMALL, notify: { url: "http://127.0.0.1:1/x" }, edge: { url: "http://127.0.0.1:1", key: "k", wallpaper: "one" },
    wallpapers: { one: { scene: "./scene", variants: ["lock"] } },
  }, directory, {});
  const sent: string[] = [];
  const lines: string[] = [];
  let broken = true;
  let held: Record<string, string> = { lock: "old", home: "old", "lock-offline": "old", "home-offline": "old" };
  const watcher = new Watcher(new Engine(config, rendererFor(t)), (line) => lines.push(line), async (_, name) => void sent.push(name), {
    beat: async () => held,
    publish: async (_, images) => {
      if (broken) throw new Error("edge is down");
      held = Object.fromEntries([...Object.entries(held).filter(([picture]) => !(picture in images)), ...Object.entries(images).flatMap(([picture, item]) => (item ? [[picture, item.source]] : []))]) as Record<string, string>;
      return held;
    },
  });
  await watcher.check("one");
  assert.ok(lines.some((line) => line.includes("edge is down")));
  assert.deepEqual(sent, ["one"]);
  broken = false;
  await watcher.check("one");
  assert.deepEqual(Object.keys(held), ["lock"]);
  assert.notEqual(held.lock, "old");
  assert.deepEqual(sent, ["one"]);
});

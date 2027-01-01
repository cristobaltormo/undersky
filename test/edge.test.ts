import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createPairing, Edge, type EdgeOptions } from "../src/edge.js";
import { temporary } from "./support.js";

const jpeg = (text: string) => ({ source: text, image: Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from(`picture ${text}`)]).toString("base64") });
const SUBSCRIPTION = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "a", auth: "b" } };

async function setup(t: TestContext, changes: Partial<EdgeOptions> = {}, state?: string) {
  const folder = state ?? (await temporary(t));
  const clock = { now: 1_000_000 };
  const sent: string[] = [];
  const lines: string[] = [];
  const edge = await Edge.open({
    state: folder, contact: "https://example.com", base: "/sky", settleMs: 0, pauseMs: 30_000, now: () => clock.now,
    push: async (_, body) => void sent.push(body), log: (line) => lines.push(line), ...changes,
  });
  const server = edge.server();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/sky`;
  const view = (path: string, agent = "test") => fetch(`${base}/${edge.keys.view}/${path}`, { headers: { "user-agent": agent } });
  const post = (path: string, body?: unknown, key = edge.keys.publish) => fetch(`${base}/${path}`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  const subscribe = (body: object) => post(`${edge.keys.view}/subscribe`, { subscription: SUBSCRIPTION, ...body });
  const pair = async () => ((await (await subscribe({ code: await createPairing(folder, clock.now) })).json()) as { device: string }).device;
  return { folder, clock, sent, lines, edge, view, post, subscribe, pair };
}

test("silence from home shows the other picture, tells the phone once and recovers", async (t) => {
  const { clock, edge, post, pair, sent, view, folder } = await setup(t);
  await pair();
  await post("publish", { lock: jpeg("lock"), home: jpeg("home"), "lock-offline": jpeg("dark"), "home-offline": jpeg("dark home") });
  await edge.tick();
  assert.equal(sent.length, 1);
  assert.match(await (await view("lock")).text(), /lock$/);
  clock.now += 89_000;
  await edge.tick();
  assert.equal(edge.away, false);
  clock.now += 2000;
  await edge.tick();
  await edge.tick();
  assert.equal(edge.away, true);
  assert.equal(sent.length, 2);
  assert.match(await (await view("lock")).text(), /dark$/);
  const again = await setup(t, {}, folder);
  await again.edge.tick();
  assert.equal(again.edge.away, true);
  assert.equal(again.sent.length, 0);
  clock.now += 60_000;
  assert.equal((await post("beat")).status, 200);
  await edge.tick();
  assert.equal(edge.away, false);
  assert.equal(sent.length, 3);
});

test("changes in a row become one notice with the last picture", async (t) => {
  const { clock, edge, post, pair, sent } = await setup(t);
  await pair();
  for (const name of ["one", "two", "three"]) {
    await post("publish", { lock: jpeg(name) });
    await edge.tick();
    clock.now += 5000;
  }
  assert.equal(sent.length, 1);
  clock.now += 30_000;
  await edge.tick();
  await edge.tick();
  assert.equal(sent.length, 2);
  await post("publish", { lock: jpeg("four") });
  await post("publish", { lock: jpeg("three") });
  clock.now += 60_000;
  await edge.tick();
  assert.equal(sent.length, 2);
});

test("a failed push is repeated later and a dead subscription is forgotten", async (t) => {
  let answer: { statusCode: number } | null = { statusCode: 503 };
  let calls = 0;
  const { clock, edge, post, pair, lines } = await setup(t, { push: async () => {
    calls++;
    if (answer) throw answer;
  } });
  await pair();
  await post("publish", { lock: jpeg("one") });
  await edge.tick();
  await edge.tick();
  assert.equal(calls, 1);
  clock.now += 6000;
  answer = null;
  await edge.tick();
  assert.equal(calls, 2);
  answer = { statusCode: 410 };
  clock.now += 31_000;
  await post("publish", { lock: jpeg("two") });
  await edge.tick();
  assert.ok(lines.some((line) => line.includes("open the web app")));
});

test("seeing the picture does not allow replacing the phone", async (t) => {
  const { clock, subscribe, pair, folder } = await setup(t);
  assert.equal((await subscribe({ code: "12345678" })).status, 400);
  const device = await pair();
  assert.equal((await subscribe({})).status, 400);
  assert.equal((await subscribe({ device: "other" })).status, 400);
  assert.equal((await subscribe({ device })).status, 200);
  const code = await createPairing(folder, clock.now);
  for (let attempt = 0; attempt < 5; attempt++) assert.equal((await subscribe({ code: "wrong" })).status, 400);
  assert.equal((await subscribe({ code })).status, 400);
  const late = await createPairing(folder, clock.now);
  clock.now += 11 * 60_000;
  assert.equal((await subscribe({ code: late })).status, 400);
  assert.equal((await subscribe({ device, subscription: { ...SUBSCRIPTION, endpoint: "https://evil.example/web.push.apple.com" } })).status, 400);
  assert.ok(!(await readFile(join(folder, "phone.json"), "utf8")).includes(device));
});

test("only the publishing key can publish, and only JPEG", async (t) => {
  const { edge, post, view, folder } = await setup(t);
  assert.equal((await view("lock")).status, 503);
  for (const key of ["", "wrong", edge.keys.view]) {
    assert.equal((await post("publish", { lock: jpeg("x") }, key)).status, 404);
    assert.equal((await post("beat", undefined, key)).status, 404);
  }
  assert.equal((await post("publish", { lock: { source: "x", image: Buffer.from("text").toString("base64") } })).status, 400);
  assert.equal((await post("publish", { "../x": jpeg("x") })).status, 400);
  assert.equal((await post("publish", {})).status, 400);
  await writeFile(join(folder, "secret"), "x");
  for (const path of ["keys.json", "secret", "..%2fkeys.json", "lock/x", "phone.json"]) assert.equal((await view(path)).status, 404, path);
  assert.equal((await view("")).status, 200);
  assert.equal((await view("sw.js")).status, 200);
  await Promise.all(["a", "b", "c", "d"].map((name) => post("publish", { lock: jpeg(name), home: jpeg(name) })));
  const [lock, home] = await Promise.all(["lock", "home"].map(async (name) => (await view(name)).text()));
  assert.equal(lock, home);
  assert.ok(!(await readdir(folder)).some((file) => file.endsWith(".tmp")));
});

test("a picture that comes back is not deleted and the engine learns what is missing", async (t) => {
  const { post, view, folder } = await setup(t, { leftoverMs: 40 });
  assert.deepEqual(await (await post("beat")).json(), {});
  await post("publish", { lock: jpeg("a") });
  await post("publish", { lock: jpeg("b") });
  await post("publish", { lock: jpeg("a") });
  await new Promise((done) => setTimeout(done, 150));
  assert.equal((await view("lock")).status, 200);
  assert.deepEqual((await readdir(folder)).filter((file) => file.endsWith(".jpg")).length, 1);
  assert.deepEqual(await (await post("beat")).json(), { lock: "a" });
});

test("pictures that are no longer used are removed", async (t) => {
  const { clock, edge, post, view, folder } = await setup(t, { leftoverMs: 20 });
  await post("publish", { lock: jpeg("a"), home: jpeg("a"), "lock-offline": jpeg("dark"), "home-offline": jpeg("dark home") });
  const answer = await post("publish", { lock: jpeg("b"), home: null, "lock-offline": null, "home-offline": null });
  assert.deepEqual(await answer.json(), { lock: "b" });
  assert.equal((await view("home")).status, 503);
  clock.now += 100_000;
  await edge.tick();
  assert.equal(edge.away, true);
  assert.match(await (await view("lock")).text(), /b$/);
  await new Promise((done) => setTimeout(done, 150));
  assert.equal((await readdir(folder)).filter((file) => file.endsWith(".jpg")).length, 1);
  assert.equal((await post("publish", { "../x": null })).status, 400);
});

test("the phone is told once more if it did not ask for both pictures", async (t) => {
  const { clock, edge, post, pair, sent, view } = await setup(t);
  await pair();
  const agent = "BackgroundShortcutRunner/1";
  const round = async (pictures: string[]) => {
    await edge.tick();
    for (const picture of pictures) await view(picture, agent);
    for (let minute = 0; minute < 5; minute++) {
      clock.now += 60_000;
      await post("beat");
      await edge.tick();
    }
  };
  await post("publish", { lock: jpeg("1"), home: jpeg("1") });
  await round(["lock", "home"]);
  assert.equal(sent.length, 1);
  await post("publish", { lock: jpeg("2"), home: jpeg("2") });
  await round(["lock"]);
  assert.equal(sent.length, 3);
});

test("a phone whose subscription died comes back without another code", async (t) => {
  let dead = true;
  const { edge, post, pair, subscribe } = await setup(t, { push: async () => {
    if (dead) throw { statusCode: 410 };
  } });
  const device = await pair();
  await post("publish", { lock: jpeg("1") });
  await edge.tick();
  dead = false;
  assert.equal((await subscribe({ device })).status, 200);
});

test("a record from an older version is completed", async (t) => {
  const folder = await temporary(t);
  await writeFile(join(folder, "current.json"), '{"files":{},"announced":null}');
  const { post } = await setup(t, {}, folder);
  assert.deepEqual(await (await post("beat")).json(), {});
});

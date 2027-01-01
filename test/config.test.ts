import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { loadConfig, parseConfig, resolveWallpaper } from "../src/config.js";
import { DEVICES, parseDevice } from "../src/devices.js";
import { ROOT } from "../src/files.js";
import { resolveParams } from "../src/params.js";
import { builtInScenes, loadScene, parseManifest } from "../src/scene.js";
import { checkToken } from "../src/server.js";

const config = (wallpaper: object, root: object = {}) => parseConfig({ ...root, wallpapers: { one: { scene: "progress", ...wallpaper } } }, "/base", { TOKEN: "secret" });

test("the example configs are valid", async () => {
  const environment = { PROXMOX_TOKEN: "x", CALENDAR_URL: "webcal://calendar.example/me.ics", UNDERSKY_EDGE_KEY: "x", NTFY_TOPIC: "x" };
  const examples = (await readdir(join(ROOT, "examples"))).filter((file) => file.endsWith(".yaml")).map((file) => join("examples", file));
  assert.ok(examples.length);
  for (const file of ["config.example.yaml", ...examples]) {
    const parsed = parseConfig(parse(await readFile(join(ROOT, file), "utf8")), ROOT, environment);
    for (const wallpaper of parsed.wallpapers.values()) await resolveWallpaper(wallpaper);
  }
});

test("every built-in scene has a valid manifest and valid defaults", async () => {
  for (const name of await builtInScenes()) {
    const { manifest } = await loadScene(name, "/");
    resolveParams(manifest.params, {});
  }
});

test("mistakes are reported instead of ignored", async () => {
  assert.throws(() => config({ colour: 1 }), /unknown field "colour"/);
  assert.throws(() => config({}, { timeZone: "Mars/Base" }), /unknown time zone/);
  assert.throws(() => config({}, { locale: "not a locale" }), /unknown locale/);
  assert.throws(() => config({ variants: ["lock", "side"] }), /lock, home or both/);
  assert.throws(() => config({ data: { a: { file: "x", url: "http://x" } } }), /exactly one/);
  assert.throws(() => config({ data: { a: { url: "file:///etc/passwd" } } }), /http/);
  assert.throws(() => config({ data: { a: { url: "http://x", headers: { a: "${MISSING}" } } } }), /MISSING/);
  assert.throws(() => config({ data: { a: { url: "http://me:${TOKEN}@x/" } } }), (error: Error) => /Authorization/.test(error.message) && !error.message.includes("secret"));
  assert.throws(() => parseConfig({ wallpapers: { one: { scene: "progress", data: { a: { url: "http://x", headers: { k: "${BAD}" } } } } } }, "/", { BAD: "se\ncret" }), (error: Error) => /not allowed/.test(error.message) && !error.message.includes("cret"));
  assert.throws(() => parseConfig({ wallpapers: { "../up": { scene: "progress" } } }, "/", {}), /lowercase/);
  await assert.rejects(resolveWallpaper(config({ params: { accent: "red" } }).wallpapers.get("one")!), /color/);
  await assert.rejects(resolveWallpaper(config({ params: { nope: 1 } }).wallpapers.get("one")!), /unknown param/);
  await assert.rejects(resolveWallpaper(config({ scene: "homelab" }).wallpapers.get("one")!), /needs data "machines"/);
  await assert.rejects(resolveWallpaper(config({ data: { extra: { value: 1 } } }).wallpapers.get("one")!), /does not use data/);
  await assert.rejects(loadConfig("/does/not/exist.yaml"), /cannot read/);
});

test("environment variables fill addresses and headers", () => {
  const source = config({ data: { a: { url: "http://x/${TOKEN}", headers: { auth: "k=${TOKEN}" } } } }).wallpapers.get("one")?.sources.a;
  assert.deepEqual(source, { kind: "url", url: "http://x/secret", headers: { auth: "k=secret" }, as: "json" });
});

test("calendar subscriptions are read over https", () => {
  const source = config({ data: { a: { url: "webcal://calendar.example/me.ics", as: "ics" } } }).wallpapers.get("one")?.sources.a;
  assert.deepEqual(source, { kind: "url", url: "https://calendar.example/me.ics", headers: {}, as: "ics" });
  assert.throws(() => config({ data: { a: { url: "https://x", as: "xml" } } }), /json, text, ics/);
});

test("devices are validated", () => {
  for (const name of Object.keys(DEVICES)) parseDevice(name);
  assert.throws(() => parseDevice("nokia"), /unknown device/);
  assert.throws(() => parseDevice("constructor"), /unknown device/);
  assert.throws(() => parseDevice({ width: 402.5, height: 874, scale: 3 }), /whole numbers/);
});

test("manifests are validated", () => {
  assert.throws(() => parseManifest({}), /title/);
  assert.throws(() => parseManifest({ title: "x", clock: "week" }), /clock/);
  assert.throws(() => parseManifest({ title: "x", duration: "2" }), /duration/);
  assert.throws(() => parseManifest({ title: "x", params: { size: { type: "number", default: 9, max: "5", description: "" } } }), /min and max/);
  assert.throws(() => parseManifest({ title: "x", data: { input: { description: "", required: "true" } } }), /required/);
  assert.throws(() => parseManifest({ title: "x", params: { size: { type: "number", default: 9, max: 5, description: "" } } }), /between/);
});

test("short tokens are refused", () => {
  assert.throws(() => checkToken(undefined));
  assert.throws(() => checkToken("short"));
  assert.throws(() => checkToken(`${"a".repeat(30)}/..`));
  assert.equal(checkToken("a".repeat(24)), "a".repeat(24));
});

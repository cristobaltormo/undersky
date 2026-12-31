#!/usr/bin/env node
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { bucket, isLocale, isTimeZone } from "./clock.js";
import { loadConfig, loadVariables, resolveWallpaper } from "./config.js";
import { DEVICES, parseDevice, type Variant, VARIANTS } from "./devices.js";
import { Engine } from "./engine.js";
import { messageOf, UserError } from "./errors.js";
import { version } from "./files.js";
import { resolveParams } from "./params.js";
import { Renderer, type RenderJob } from "./renderer.js";
import { builtInScenes, loadScene } from "./scene.js";
import { checkToken, createWallpaperServer } from "./server.js";
import { pickFields } from "./source.js";
import { encodeVideo } from "./video.js";
import { Watcher } from "./watcher.js";

const HELP = `undersky <command>

  scenes                      list the built-in scenes and their settings
  devices                     list the known iPhones
  preview <scene> [out.png]   draw a scene with its sample data
  check                       validate the config without drawing
  build [name...]             draw the wallpapers in the config that have changed
  serve                       watch the data, redraw what changes and serve it over HTTP
  animate <name> [out.mp4]    export the animation of a wallpaper in the config

  --config <file>             default: config.yaml
  --variant <lock|home>       for preview and animate; default: lock
  --device <name>             for preview; default: iphone-17
  --params <json>             for preview
  --data <file>               for preview; JSON like sample.json
  --offline                   for preview; what is shown when the server cannot be reached
  --at <0-1>                  for preview; moment of the animation
  --locale, --time-zone       for preview
  --fps <number>              for animate; default: 30
  --host, --port              for serve; default: 127.0.0.1 and 8787
  --version                   print the version
`;

const log = (line: string) => console.log(line);

function variantOf(value: string): Variant {
  if (!VARIANTS.includes(value as Variant)) throw new UserError("--variant must be lock or home");
  return value as Variant;
}

function wholeNumber(value: string, name: string, low: number, high: number): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < low || number > high) throw new UserError(`--${name} must be between ${low} and ${high}`);
  return number;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: "string", default: "config.yaml" }, variant: { type: "string", default: "lock" }, device: { type: "string", default: "iphone-17" },
      params: { type: "string", default: "{}" }, data: { type: "string" }, offline: { type: "boolean", default: false }, at: { type: "string" }, locale: { type: "string", default: "en-US" }, "time-zone": { type: "string", default: "UTC" },
      fps: { type: "string", default: "30" }, host: { type: "string", default: "127.0.0.1" }, port: { type: "string", default: "8787" }, version: { type: "boolean" }, help: { type: "boolean", short: "h" },
    },
  });
  const [command, ...rest] = positionals;
  if (values.version) return log(version());
  if (values.help || !command) return log(HELP);
  const sandbox = process.env.UNDERSKY_SANDBOX !== "off";

  if (command === "devices") {
    for (const [name, device] of Object.entries(DEVICES)) log(`${name.padEnd(20)} ${device.width * device.scale} x ${device.height * device.scale}`);
    return;
  }
  if (command === "scenes") {
    for (const name of await builtInScenes()) {
      const { manifest } = await loadScene(name, ".");
      log(`${name}: ${manifest.description}`);
      for (const [key, spec] of Object.entries(manifest.params)) log(`  params.${key} (${spec.choices?.join(" | ") ?? spec.type}, default ${JSON.stringify(spec.default)}): ${spec.description}`);
      for (const [key, spec] of Object.entries(manifest.data)) log(`  data.${key} (${spec.required ? "required" : "optional"}): ${spec.description}`);
    }
    return;
  }
  if (command === "preview") {
    if (!rest[0]) throw new UserError("say which scene to draw");
    const scene = await loadScene(rest[0], process.cwd());
    if (values.data) {
      try {
        scene.sample = JSON.parse(await readFile(values.data, "utf8")) as typeof scene.sample;
      } catch (error) {
        throw new UserError(`--data: ${messageOf(error)}`);
      }
    }
    const variant = variantOf(values.variant);
    const data = Object.fromEntries(Object.entries(scene.sample.data ?? {}).map(([name, value]) => {
      const pick = scene.manifest.data[name]?.pick;
      return [name, pick ? pickFields(value, pick) : value];
    }));
    const missing = Object.entries(scene.manifest.data).find(([name, spec]) => spec.required && !Object.hasOwn(data, name));
    if (missing) throw new UserError(`this scene needs data "${missing[0]}" to be drawn; put an example in sample.json: { "data": { "${missing[0]}": ... } }`);
    const at = Number(values.at ?? scene.manifest.still);
    if (!(at >= 0 && at <= 1)) throw new UserError("--at must be between 0 and 1");
    scene.manifest.still = at;
    if (!isTimeZone(values["time-zone"])) throw new UserError("unknown --time-zone");
    if (!isLocale(values.locale)) throw new UserError("unknown --locale");
    let given: Record<string, unknown>;
    try {
      given = JSON.parse(values.params) as Record<string, unknown>;
      if (typeof given !== "object" || given === null || Array.isArray(given)) throw new Error("not an object");
    } catch {
      throw new UserError("--params must be a JSON object");
    }
    const job: RenderJob = {
      scene, variant, offline: values.offline, data, state: null, params: resolveParams(scene.manifest.params, given),
      now: bucket(scene.sample.now ? new Date(scene.sample.now) : new Date(), scene.manifest.clock, values["time-zone"]),
      locale: values.locale, timeZone: values["time-zone"], device: parseDevice(values.device),
    };
    const renderer = new Renderer({ sandbox });
    try {
      const { image } = await renderer.still(job);
      const path = resolve(rest[1] ?? `output/preview-${basename(scene.directory)}-${variant}.png`);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, image);
      return log(path);
    } finally {
      await renderer.close();
    }
  }
  if (!["check", "build", "serve", "animate"].includes(command)) throw new UserError(`unknown command "${command}"; see --help`);

  loadVariables(values.config);
  const config = await loadConfig(values.config);
  if (command === "check" || command === "serve") {
    let wrong = 0;
    for (const wallpaper of config.wallpapers.values()) {
      try {
        await resolveWallpaper(wallpaper);
        for (const [name, source] of Object.entries(wallpaper.sources)) {
          if (source.kind === "file") await access(source.path).catch(() => { throw new UserError(`data "${name}": file not found: ${source.path}`); });
        }
        if (command === "check") log(`${wallpaper.name}: valid`);
      } catch (error) {
        wrong++;
        console.error(`${wallpaper.name}: ${messageOf(error)}`);
      }
    }
    if (command === "check") {
      process.exitCode = wrong ? 1 : 0;
      return;
    }
  }

  const renderer = new Renderer({ sandbox });
  const engine = new Engine(config, renderer);
  if (command === "serve") {
    const token = checkToken(process.env.UNDERSKY_TOKEN);
    const port = wholeNumber(values.port, "port", 0, 65535);
    const record = (line: string) => log(`${new Date().toISOString()} ${line}`);
    const watcher = new Watcher(engine, record);
    const server = createWallpaperServer(engine, { token, log: record, refreshOnRequest: false, onUpdate: (name) => void watcher.check(name) });
    await new Promise<void>((done, fail) => server.once("error", fail).listen(port, values.host, done));
    log(`listening on ${values.host}:${port}; addresses: /<token>/<name>/lock.png, /<token>/<name>/home.png, /<token>/<name>/version, /<token>/<name>/update (POST), /<token>/status`);
    watcher.start();
    const stop = () => {
      server.close();
      server.closeAllConnections();
      void Promise.all([watcher.stop(), renderer.close()]).finally(() => process.exit(0));
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    return;
  }
  try {
    if (command === "build") {
      for (const name of rest.length ? rest : config.wallpapers.keys()) {
        try {
          const { changed } = await engine.refresh(name);
          log(`${name}: ${changed ? "redrawn" : "no changes"}`);
        } catch (error) {
          console.error(`${name}: ${messageOf(error)}`);
          process.exitCode = 1;
        }
      }
      return;
    }
    if (!rest[0]) throw new UserError("say which wallpaper to animate");
    const wallpaper = engine.wallpaper(rest[0]);
    const variant = variantOf(values.variant);
    const input = await engine.prepare(wallpaper);
    if (!input.scene.manifest.duration) throw new UserError(`scene "${input.scene.name}" has no animation`);
    const fps = wholeNumber(values.fps, "fps", 1, 60);
    const frames = Math.max(2, Math.round(input.scene.manifest.duration * fps));
    const path = resolve(rest[1] ?? `output/${wallpaper.name}-${variant}.mp4`);
    await mkdir(dirname(path), { recursive: true });
    const state = (await engine.published(wallpaper.name))?.state ?? null;
    await encodeVideo(path, fps, (write) => renderer.animate({ ...input, variant, offline: false, state }, frames, write));
    log(path);
  } finally {
    await renderer.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof UserError || (error as NodeJS.ErrnoException)?.code?.startsWith("ERR_PARSE_ARGS") ? messageOf(error) : error);
  process.exit(1);
});

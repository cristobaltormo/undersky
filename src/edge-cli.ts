#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { VARIANTS } from "./devices.js";
import { createPairing, Edge, edgeKeys } from "./edge.js";
import { messageOf, UserError } from "./errors.js";
import { version } from "./files.js";
import { buildShortcut } from "./shortcut.js";

const HELP = `undersky-edge <command>

  serve   keep the pictures, tell the phone and notice when home goes silent
  pair    open a pairing for ten minutes and print its code
  keys    print the address key and the publishing key
  shortcut <address> <web app id> [out.shortcut]
          write the shortcut that sets the wallpaper, to be signed on a Mac

  --state <folder>     default: edge-state
  --base <path>        default: none; for example /undersky
  --host, --port       default: 127.0.0.1 and 8788
  --contact <address>  https: or mailto: address of yours, for the push service
  --absence <seconds>  silence that counts as being down; default: 90
  --only <lock|home>   write the shortcut for one of the two pictures
  --version            print the version`;

async function main(): Promise<void> {
  const { values, positionals: [command, ...rest] } = parseArgs({
    allowPositionals: true,
    options: {
      state: { type: "string", default: "edge-state" }, base: { type: "string", default: "" }, host: { type: "string", default: "127.0.0.1" }, port: { type: "string", default: "8788" },
      contact: { type: "string" }, absence: { type: "string", default: "90" }, only: { type: "string" }, version: { type: "boolean" }, help: { type: "boolean", short: "h" },
    },
  });
  if (values.version) return console.log(version());
  if (values.help || !command) return console.log(HELP);
  if (command === "keys") return console.log(JSON.stringify(await edgeKeys(values.state), null, 2));
  if (command === "pair") return console.log(await createPairing(values.state));
  if (command === "shortcut") {
    const [address, app, out = "undersky-unsigned.shortcut"] = rest;
    if (!address || !app) throw new UserError("give the address of the web app and its identifier; see docs/iphone.md");
    const variants = VARIANTS.filter((variant) => values.only === undefined || values.only === variant);
    if (!variants.length) throw new UserError("--only must be lock or home");
    const shortcut = buildShortcut(address, app, variants);
    await writeFile(resolve(out), shortcut, { mode: 0o600 }).catch((error: NodeJS.ErrnoException) => {
      throw new UserError(`cannot write ${resolve(out)}: ${error.code}`);
    });
    return console.log(`${resolve(out)}\nsign it on a Mac: shortcuts sign --mode people-who-know-me --input ${out} --output Undersky.shortcut`);
  }
  if (command !== "serve") throw new UserError(`unknown command "${command}"; see --help`);
  if (!/^(https:\/\/|mailto:)./.test(values.contact ?? "")) throw new UserError("--contact must be an https: or mailto: address");
  if (!/^(\/[a-z0-9-]+)*$/.test(values.base)) throw new UserError("--base must look like /undersky");
  const [port, absence] = [Number(values.port), Number(values.absence)];
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UserError("--port must be between 1 and 65535");
  if (!(absence >= 30 && absence <= 86_400)) throw new UserError("--absence must be between 30 and 86400");
  const edge = await Edge.open({ state: values.state, base: values.base, contact: values.contact!, absenceMs: absence * 1000, log: (line) => console.log(line) });
  const server = edge.server();
  await new Promise<void>((done, fail) => server.once("error", fail).listen(port, values.host, done));
  console.log(`listening on ${values.host}:${port}`);
  edge.start();
  const stop = () => {
    server.close();
    server.closeAllConnections();
    void edge.stop().finally(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

main().catch((error: unknown) => {
  console.error(error instanceof UserError || (error as NodeJS.ErrnoException)?.code?.startsWith("ERR_PARSE_ARGS") ? messageOf(error) : error);
  process.exit(1);
});

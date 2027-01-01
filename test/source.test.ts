import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { collect, type Source } from "../src/source.js";
import { temporary } from "./support.js";

test("scenes only receive the fields they declare", async () => {
  const data = await collect(
    { machines: { kind: "value", value: { data: [{ id: 1, name: "secret" }], total: 1 } } },
    { machines: { description: "", required: true, pick: ["data", "id"] } },
  );
  assert.deepEqual(data, { machines: { data: [{ id: 1 }] } });
});

test("files are read and their problems are explained", async (t) => {
  const directory = await temporary(t);
  await writeFile(join(directory, "good.json"), '{"a":1}');
  await writeFile(join(directory, "bad.json"), '{"a":');
  const file = (name: string): Record<string, Source> => ({ d: { kind: "file", path: join(directory, name), as: "json" } });
  assert.deepEqual(await collect(file("good.json"), {}), { d: { a: 1 } });
  await assert.rejects(collect(file("bad.json"), {}), /data "d": it is not valid JSON/);
  await assert.rejects(collect(file("none.json"), {}), /data "d": file not found/);
  await assert.rejects(collect(file("."), {}), /data "d"/);
});

test("addresses are fetched, without sending headers to another site", async (t) => {
  const seen: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    seen.push(request.headers["x-key"] as string | undefined);
    if (request.url === "/ok") response.end("[1]");
    else if (request.url === "/moved") response.writeHead(302, { location: "/ok" }).end();
    else if (request.url === "/big") response.end(Buffer.alloc(6 * 2 ** 20, 32));
    else response.writeHead(500).end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const url = (path: string, headers: Record<string, string> = {}): Record<string, Source> => ({
    d: { kind: "url", url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, headers, as: "json" },
  });
  assert.deepEqual(await collect(url("/ok", { "x-key": "k" }), {}), { d: [1] });
  assert.equal(seen.at(-1), "k");
  assert.deepEqual(await collect(url("/moved"), {}), { d: [1] });
  await assert.rejects(collect(url("/moved", { "x-key": "k" }), {}), /data "d"/);
  await assert.rejects(collect(url("/big"), {}), /5 MB/);
  await assert.rejects(collect(url("/broken"), {}), /answered 500/);
});

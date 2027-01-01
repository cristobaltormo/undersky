import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { chromium } from "playwright";
import { createPairing, Edge } from "../src/edge.js";
import { sandbox, temporary } from "./support.js";

const ENDPOINT = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "a", auth: "b" } };

const stub = ({ device, current, ENDPOINT }: { device: string; current: number[]; ENDPOINT: object }) => `
  localStorage.setItem("undersky-device", ${JSON.stringify(device)});
  window.calls = [];
  const subscription = (key) => ({ options: { applicationServerKey: new Uint8Array(key).buffer }, unsubscribe: async () => calls.push("unsubscribe"), toJSON: () => (${JSON.stringify(ENDPOINT)}) });
  const pushManager = {
    getSubscription: async () => subscription(${JSON.stringify(current)}),
    subscribe: async ({ applicationServerKey }) => { calls.push([...applicationServerKey].join()); return subscription(applicationServerKey); },
  };
  Object.defineProperty(Navigator.prototype, "serviceWorker", { get: () => ({ register: async () => {}, ready: Promise.resolve({ pushManager }) }) });
  Object.defineProperty(Notification, "permission", { get: () => "granted" });
`;

test("the web app subscribes again only when the key of the server has changed", async (t) => {
  const state = await temporary(t);
  const edge = await Edge.open({ state, contact: "https://example.com" });
  const server = edge.server();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ chromiumSandbox: sandbox });
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/${edge.keys.view}/`;
  const paired = await fetch(`${address}subscribe`, { method: "POST", body: JSON.stringify({ code: await createPairing(state), subscription: ENDPOINT }) });
  const { device } = (await paired.json()) as { device: string };
  const key = [...Buffer.from(await (await fetch(`${address}key`)).text(), "base64url")];
  for (const [current, calls] of [[key, []], [key.toReversed(), ["unsubscribe", key.join()]]] as const) {
    const page = await (await browser.newContext()).newPage();
    await page.addInitScript(stub({ device, current: [...current], ENDPOINT }));
    await page.goto(address);
    await page.getByText("Connected").waitFor({ timeout: 10_000 });
    assert.deepEqual(await page.evaluate("calls"), calls);
  }
});

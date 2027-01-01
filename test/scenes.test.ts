import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { ROOT } from "../src/files.js";

const load = (path: string) => import(join(ROOT, "scenes", path));

test("machines keep their place when a partial list arrives", async () => {
  const { assignSlots, readMachines } = await load("homelab/machines.js");
  const all = readMachines(["a", "b", "c", "d"].map((id) => ({ id, status: "on" })));
  const first = assignSlots(all, undefined, 48);
  const partial = assignSlots(all.slice(0, 1), first, 48);
  assert.deepEqual(assignSlots(all, partial, 48), first);
  const added = assignSlots(readMachines([{ id: "new", status: "on" }]), partial, 48);
  assert.ok(!Object.values(first).includes(added.new));
});

test("places are only reused when none are left", async () => {
  const { assignSlots, readMachines } = await load("homelab/machines.js");
  const before = assignSlots(readMachines([{ id: "a" }, { id: "b" }]), undefined, 2);
  const after = assignSlots(readMachines([{ id: "b" }, { id: "c" }]), before, 2);
  assert.equal(after.b, before.b);
  assert.equal(after.c, before.a);
  assert.equal(Object.keys(assignSlots(readMachines([{ id: "x" }, { id: "y" }, { id: "z" }]), null, 2)).length, 2);
});

test("Proxmox answers are understood, even incomplete ones", async () => {
  const { readMachines } = await load("homelab/machines.js");
  const machines = readMachines({
    data: [
      { vmid: 100, type: "lxc", status: "running", maxmem: 4 * 2 ** 30, cpu: null },
      { vmid: 101, type: "qemu", status: "unknown" },
      { vmid: 102, type: "lxc", status: "stopped", template: 1 },
      { vmid: 103, type: "lxc", status: "stopped" },
      { id: "node/pve", type: "node", status: "online" },
      { id: "storage/pve/local", type: "storage", status: "available" },
    ],
  }, ["103"]);
  assert.deepEqual(machines.map(({ id, kind, status }: Record<string, string>) => [id, kind, status]), [["100", "container", "on"], ["node/pve", "host", "on"], ["101", "vm", "unknown"]].sort((a, b) => order(machines, a[0]!) - order(machines, b[0]!)));
  assert.equal(machines[0].memory, 4);
  assert.throws(() => readMachines([]), /no machines/);
  assert.throws(() => readMachines("offline"), /must be a list/);
});

const order = (machines: { id: string }[], id: string) => machines.findIndex((machine) => machine.id === id);

test("machines are grouped by kind and the worst host decides the sun", async () => {
  const { groupMachines, readMachines } = await load("homelab/machines.js");
  const { host, orbiting, stations, remotes } = groupMachines(readMachines([
    { id: "a", kind: "host", status: "on" }, { id: "b", kind: "host", status: "failing" }, { id: "c", status: "disk" },
    { id: "d", kind: "vm", status: "strange" }, { id: "e", kind: "station", status: "busy" }, { id: "f", kind: "remote", status: "down" },
  ]));
  assert.equal(host, "failing");
  assert.deepEqual(orbiting.map(({ id, status }: Record<string, string>) => [id, status]), [["c", "disk"], ["d", "unknown"]]);
  assert.equal(stations[0].status, "busy");
  assert.equal(remotes[0].status, "down");
  assert.equal(groupMachines(readMachines([{ id: "a" }])).host, "on");
  assert.throws(() => readMachines([{ id: "a", kind: "toaster" }]), /unknown kind/);
});

test("there is a place for every machine up to the limit", async () => {
  const { makeSlots } = await load("homelab/orbits.js");
  const slots = makeSlots(400);
  assert.equal(slots.length, 400);
  assert.deepEqual(makeSlots(60), slots.slice(0, 60));
});

test("months fit in whole weeks for any first day", async () => {
  const { monthGrid } = await load("calendar/events.js");
  for (let month = 0; month < 24; month++) {
    for (const weekStart of [0, 1, 6]) {
      const cells = monthGrid(2027, month, weekStart);
      const length = new Date(Date.UTC(2027, month + 1, 0)).getUTCDate();
      assert.equal(cells.length % 7, 0);
      assert.equal(cells.filter(Boolean).length, length);
      const first = cells.findIndex(Boolean);
      assert.ok(first < 7);
      assert.equal((weekStart + first) % 7, new Date(Date.UTC(2027, month, 1)).getUTCDay());
    }
  }
});

test("events that are over make room for the next ones", async () => {
  const { dayNumber, readEvents, upcoming } = await load("calendar/events.js");
  const now = new Date(2026, 9, 14, 18);
  const at = (hour: number) => new Date(2026, 9, 14, hour).toISOString();
  const events = readEvents([{ title: "over", start: at(9), end: at(10) }, { title: "now", start: at(17), end: at(19) }, { title: "later", start: at(21) }, { title: "all day", start: "2026-10-14" }]);
  assert.deepEqual(upcoming(events, now.getTime(), dayNumber(now)).map((event: { title: string }) => event.title), ["all day", "now", "later"]);
});

test("events cover the right days", async () => {
  const { readEvents } = await load("calendar/events.js");
  const [trip, single] = readEvents([
    { title: "One day", start: "2026-10-30" },
    { title: "Trip", start: "2026-10-22", end: "2026-10-26" },
  ]);
  assert.equal(trip.title, "Trip");
  assert.equal(trip.lastDay - trip.firstDay, 3);
  assert.equal(single.lastDay, single.firstDay);
  assert.deepEqual(readEvents(undefined), []);
  assert.throws(() => readEvents([{ title: "x", start: "soon" }]), /valid start/);
  assert.throws(() => readEvents([{ title: "x", start: "2026-02-30" }]), /valid start/);
  assert.throws(() => readEvents({}), /must be a list/);
});

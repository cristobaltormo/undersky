const GIB = 2 ** 30;
const IGNORED = ["storage", "sdn", "pool", "network"];
const KINDS = { lxc: "container", qemu: "vm", node: "host" };
const STATUSES = { running: "on", online: "on", stopped: "off", offline: "down" };

export const KNOWN_KINDS = ["host", "container", "vm", "station", "remote"];
export const KNOWN_STATUSES = ["on", "disk", "busy", "failing", "down", "off", "unknown"];
const WORST = ["down", "failing", "off", "unknown", "disk", "busy", "on"];

const number = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);

export function readMachines(input, hide = []) {
  const list = Array.isArray(input) ? input : input?.data;
  if (!Array.isArray(list)) throw new Error("machines must be a list");
  const hidden = new Set(hide);
  const machines = new Map();
  for (const item of list) {
    if (typeof item !== "object" || item === null) throw new Error("every machine must be an object");
    if (IGNORED.includes(item.type)) continue;
    const proxmox = item.vmid !== undefined;
    const id = String(item.vmid ?? item.id ?? "");
    if (!id) throw new Error("every machine needs an id");
    if (item.template || hidden.has(id)) continue;
    const kind = item.kind ?? KINDS[item.type] ?? "container";
    if (!KNOWN_KINDS.includes(kind)) throw new Error(`machine "${id}" has an unknown kind "${kind}"`);
    const memory = Math.max(0, proxmox ? number(item.maxmem) / GIB : number(item.memory, 1));
    const load = Math.min(1, Math.max(0, number(proxmox ? item.cpu : item.load)));
    const named = STATUSES[item.status] ?? item.status;
    machines.set(id, { id, kind, memory, load, status: KNOWN_STATUSES.includes(named) ? named : "unknown" });
  }
  if (!machines.size) throw new Error("there are no machines to draw");
  return [...machines.values()].sort((a, b) => b.memory - a.memory || (a.id < b.id ? -1 : 1));
}

export function groupMachines(machines) {
  const of = (...kinds) => machines.filter(({ kind }) => kinds.includes(kind));
  const hosts = of("host").map(({ status }) => status);
  return {
    host: WORST.find((status) => hosts.includes(status)) ?? "on",
    orbiting: of("container", "vm"),
    stations: of("station").sort((a, b) => (a.id < b.id ? -1 : 1)),
    remotes: of("remote").sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}

export function assignSlots(machines, previous, capacity, preferred = []) {
  const present = new Set(machines.map((machine) => machine.id));
  const slots = new Map();
  const used = new Set();
  for (const [id, slot] of Object.entries(previous ?? {})) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= capacity || used.has(slot)) continue;
    slots.set(id, slot);
    used.add(slot);
  }
  const free = [...new Set([...preferred, ...Array(capacity).keys()])].filter((slot) => !used.has(slot));
  const absent = [...slots.keys()].filter((id) => !present.has(id));
  for (const { id } of machines) {
    if (slots.has(id)) continue;
    let slot = free.shift();
    if (slot === undefined) {
      const leaver = absent.shift();
      if (leaver === undefined) break;
      slot = slots.get(leaver);
      slots.delete(leaver);
    }
    slots.set(id, slot);
  }
  return Object.fromEntries(slots);
}

import assert from "node:assert/strict";
import { test } from "node:test";
import { bucket, TIMELESS } from "../src/clock.js";

const at = (iso: string, granularity: "none" | "minute" | "hour" | "day", zone: string) => bucket(new Date(iso), granularity, zone).toISOString();

test("a day starts at local midnight and is represented by local noon", () => {
  assert.equal(at("2026-12-31T22:59:59Z", "day", "Europe/Madrid"), "2026-12-31T11:00:00.000Z");
  assert.equal(at("2026-12-31T23:00:00Z", "day", "Europe/Madrid"), "2027-01-01T11:00:00.000Z");
  assert.equal(at("2026-06-30T23:00:00Z", "day", "Pacific/Kiritimati"), "2026-06-30T22:00:00.000Z");
});

test("days with a clock change have a single value", () => {
  for (const day of ["2026-03-29", "2026-10-25"]) {
    const values = new Set(["03", "09", "15", "21"].map((hour) => at(`${day}T${hour}:30:00Z`, "day", "Europe/Madrid")));
    assert.equal(values.size, 1);
  }
});

test("hours follow zones that are not aligned with UTC", () => {
  assert.equal(at("2026-01-01T10:20:45Z", "hour", "Asia/Kolkata"), "2026-01-01T09:30:00.000Z");
  assert.equal(at("2026-01-01T10:20:45Z", "minute", "Asia/Kolkata"), "2026-01-01T10:20:00.000Z");
});

test("a scene without a clock never changes with time", () => {
  assert.equal(at("2026-01-01T10:20:45Z", "none", "UTC"), TIMELESS.toISOString());
});

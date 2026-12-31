export type Granularity = "none" | "minute" | "hour" | "day";
export const GRANULARITIES: readonly Granularity[] = ["none", "minute", "hour", "day"];

export const TIMELESS = new Date(Date.UTC(2000, 0, 1, 12));

interface LocalTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const known = formatters.get(timeZone);
  if (known) return known;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", calendar: "gregory", numberingSystem: "latn",
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  });
  formatters.set(timeZone, formatter);
  return formatter;
}

function localTime(instant: Date, timeZone: string): LocalTime {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: read("year"), month: read("month"), day: read("day"), hour: read("hour"), minute: read("minute"), second: read("second") };
}

function offsetAt(instant: Date, timeZone: string): number {
  const t = localTime(instant, timeZone);
  return Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second) - Math.floor(instant.getTime() / 1000) * 1000;
}

export function instantAt(wall: number, timeZone: string): Date {
  const guess = wall - offsetAt(new Date(wall), timeZone);
  return new Date(wall - offsetAt(new Date(guess), timeZone));
}

export function bucket(instant: Date, granularity: Granularity, timeZone: string): Date {
  if (granularity === "none") return TIMELESS;
  const minute = Math.floor(instant.getTime() / 60_000) * 60_000;
  if (granularity === "minute") return new Date(minute);
  const local = localTime(instant, timeZone);
  if (granularity === "hour") return new Date(minute - local.minute * 60_000);
  return instantAt(Date.UTC(local.year, local.month - 1, local.day, 12), timeZone);
}

export function monthStart(instant: Date, timeZone: string, later = 0): Date {
  const local = localTime(instant, timeZone);
  return instantAt(Date.UTC(local.year, local.month - 1 + later, 1), timeZone);
}

export function isTimeZone(value: string): boolean {
  try {
    formatterFor(value);
    return true;
  } catch {
    return false;
  }
}

export function isLocale(value: string): boolean {
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}

import ICAL from "ical.js";
import rrule from "rrule";
import { instantAt, isTimeZone, monthStart } from "./clock.js";
import { UserError } from "./errors.js";

export interface CalendarEvent {
  title: string;
  start: string;
  end?: string;
}

export interface Moment {
  now: Date;
  timeZone: string;
}

type Zone = string | ICAL.Timezone;

interface Stamp {
  allDay: boolean;
  wall: number;
  zone: Zone;
}

const { RRule } = rrule;
const DAY = 86_400_000;
const MONTHS_AHEAD = 3;
const PERIODS: Partial<Record<number, number>> = { [RRule.WEEKLY]: 7 * DAY, [RRule.DAILY]: DAY, [RRule.HOURLY]: DAY / 24 };
const MONTH_LENGTHS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const dayOf = (wall: number) => Math.floor(wall / DAY) * DAY;
const dateText = (wall: number) => new Date(wall).toISOString().slice(0, 10);
const list = (value: number | number[] | null | undefined) => (value === null || value === undefined ? [] : [value].flat());

function instantOf({ wall, zone }: Stamp): number {
  if (typeof zone === "string") return zone === "UTC" ? wall : instantAt(wall, zone).getTime();
  const date = new Date(wall);
  return ICAL.Time.fromData({
    year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds(), isDate: false,
  }, zone).toUnixTime() * 1000;
}

const textOf = (stamp: Stamp) => (stamp.allDay ? dateText(stamp.wall) : new Date(instantOf(stamp)).toISOString());

function canHappen(months: number[], days: number[]): boolean {
  return !months.length || !days.length || months.some((month) => days.some((day) => Math.abs(day) <= (MONTH_LENGTHS[month - 1] ?? 0)));
}

function attempt<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch {
    return undefined;
  }
}

class CalendarReader {
  readonly #zones = new Map<string, Zone>();
  readonly #from: number;
  readonly #to: number;

  constructor(readonly moment: Moment) {
    this.#from = monthStart(moment.now, moment.timeZone).getTime() - DAY;
    this.#to = monthStart(moment.now, moment.timeZone, MONTHS_AHEAD).getTime() + DAY;
  }

  read(calendar: ICAL.Component): CalendarEvent[] {
    for (const component of calendar.getAllSubcomponents("vtimezone")) {
      const name = String(component.getFirstPropertyValue("tzid"));
      if (!isTimeZone(name)) this.#zones.set(name, new ICAL.Timezone(component));
    }
    const components = calendar.getAllSubcomponents("vevent");
    const replaced = new Map<string, Set<string>>();
    for (const event of components) {
      const original = attempt(() => this.#stamps(event, "recurrence-id").map(textOf)[0]);
      if (!original) continue;
      const id = String(event.getFirstPropertyValue("uid"));
      replaced.set(id, (replaced.get(id) ?? new Set()).add(original));
    }
    return components.flatMap((event) => {
      if (String(event.getFirstPropertyValue("status")).toUpperCase() === "CANCELLED") return [];
      const skipped = event.hasProperty("recurrence-id") ? undefined : replaced.get(String(event.getFirstPropertyValue("uid")));
      return attempt(() => this.#occurrences(event, skipped ?? new Set())) ?? [];
    });
  }

  #zone(name: string | undefined): Zone {
    if (!name) return this.moment.timeZone;
    const known = this.#zones.get(name);
    if (known) return known;
    const zone = isTimeZone(name) ? name : this.moment.timeZone;
    this.#zones.set(name, zone);
    return zone;
  }

  #stamp(time: ICAL.Time, zoneName: string | undefined): Stamp {
    const wall = time.isDate ? Date.UTC(time.year, time.month - 1, time.day) : Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
    if (!Number.isFinite(wall)) throw new Error("invalid date");
    return { allDay: time.isDate, wall, zone: time.isDate || time.zone?.tzid === "UTC" ? "UTC" : this.#zone(zoneName) };
  }

  #stamps(event: ICAL.Component, name: string): Stamp[] {
    return event.getAllProperties(name).flatMap((property) =>
      property.getValues().map((value: unknown) => this.#stamp(value instanceof ICAL.Period ? value.start : (value as ICAL.Time), property.getFirstParameter("tzid"))),
    );
  }

  #endOf(event: ICAL.Component, first: Stamp): (start: Stamp) => Stamp | undefined {
    const end = this.#stamps(event, "dtend")[0];
    if (end && end.zone === first.zone) return end.wall > first.wall ? (start) => ({ ...start, wall: start.wall + end.wall - first.wall }) : () => undefined;
    const duration = event.getFirstPropertyValue("duration");
    const length = end ? instantOf(end) - instantOf(first) : duration instanceof ICAL.Duration ? duration.toSeconds() * 1000 : first.allDay ? DAY : 0;
    return length > 0 ? (start) => ({ allDay: start.allDay, wall: instantOf(start) + length, zone: "UTC" }) : () => undefined;
  }

  *#repeated(event: ICAL.Component, first: Stamp, from: number, to: number): Generator<Stamp> {
    for (const property of event.getAllProperties("rrule")) {
      const rule = property.getFirstValue() as ICAL.Recur;
      const until = rule.until ? this.#stamp(rule.until as ICAL.Time, undefined) : undefined;
      const { until: _until, ...options } = RRule.parseString(rule.toString());
      const interval = options.interval ?? 1;
      const frequency = options.freq ?? RRule.YEARLY;
      if (interval < 1 || frequency > RRule.HOURLY) throw new Error("unsupported rule");
      if (!canHappen(list(options.bymonth), list(options.bymonthday))) continue;
      const period = (PERIODS[frequency] ?? 0) * interval;
      const jump = period && !options.count ? Math.max(0, Math.floor((from - first.wall) / period) - 1) * period : 0;
      const byDay = until !== undefined && (until.allDay || first.allDay);
      const last = until === undefined ? Infinity : byDay ? dayOf(until.wall) : instantOf(until);
      const end = Math.min(to, (until?.wall ?? Infinity) + 2 * DAY);
      if (end < first.wall) continue;
      const dates = new RRule({ ...options, interval, dtstart: new Date(first.wall + jump), until: new Date(end) }).between(new Date(from), new Date(end), true);
      for (const date of dates) {
        const stamp = { ...first, wall: date.getTime() };
        if ((byDay ? dayOf(stamp.wall) : instantOf(stamp)) <= last) yield stamp;
      }
    }
  }

  #occurrences(event: ICAL.Component, skipped: Set<string>): CalendarEvent[] {
    const first = this.#stamps(event, "dtstart")[0];
    if (!first) return [];
    const endOf = this.#endOf(event, first);
    const firstEnd = endOf(first);
    const length = firstEnd ? instantOf(firstEnd) - instantOf(first) : 0;
    const [from, to] = [this.#from - length - DAY, this.#to + DAY];
    const title = String(event.getFirstPropertyValue("summary") ?? "");
    const excluded = new Set([...this.#stamps(event, "exdate").map(textOf), ...skipped]);
    const found = new Map<string, CalendarEvent>();
    const consider = (stamp: Stamp) => {
      if (stamp.wall < from || stamp.wall > to) return;
      const start = textOf(stamp);
      if (found.has(start) || excluded.has(start) || excluded.has(dateText(stamp.wall))) return;
      const at = instantOf(stamp);
      const end = endOf(stamp);
      if (at >= this.#to || (at < this.#from && (end ? instantOf(end) : at) <= this.#from)) return;
      found.set(start, { title, start, ...(end ? { end: textOf(end) } : {}) });
    };
    consider(first);
    if (!event.hasProperty("recurrence-id")) {
      for (const stamp of this.#stamps(event, "rdate")) consider(stamp);
      for (const stamp of this.#repeated(event, first, from, to)) consider(stamp);
    }
    return [...found.values()];
  }
}

function parse(text: string): ICAL.Component[] {
  const parsed = ICAL.parse(text) as unknown[];
  return (typeof parsed[0] === "string" ? [parsed] : parsed).map((item) => new ICAL.Component(item as never));
}

function parseTolerant(text: string): ICAL.Component[] {
  const whole = attempt(() => parse(text));
  if (whole) return whole;
  const blocks = text.match(/^BEGIN:VEVENT\r?$[\s\S]*?^END:VEVENT\r?$/gm) ?? [];
  const calendars = parse(text.replace(/^BEGIN:VEVENT\r?$[\s\S]*?^END:VEVENT\r?$\n?/gm, ""));
  for (const block of blocks) {
    const event = attempt(() => parse(`BEGIN:VCALENDAR\r\n${block}\r\nEND:VCALENDAR`)[0]?.getFirstSubcomponent("vevent"));
    if (event) calendars[0]?.addSubcomponent(event);
  }
  return calendars;
}

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function readCalendar(text: string, moment: Moment): CalendarEvent[] {
  const dated = text.replace(/^(DTSTART|DTEND|EXDATE|RECURRENCE-ID)((?:;(?!VALUE=)[^:;\r\n]*)*):(\d{8})(\r?)$/gm, "$1;VALUE=DATE$2:$3$4");
  const calendars = attempt(() => parseTolerant(dated)) ?? [];
  if (!calendars.length || calendars.some((calendar) => calendar.name !== "vcalendar")) throw new UserError("it is not a valid calendar");
  return calendars.flatMap((calendar) => new CalendarReader(moment).read(calendar)).sort((a, b) => order(a.start, b.start) || order(a.title, b.title) || order(a.end ?? "", b.end ?? ""));
}

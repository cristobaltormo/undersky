import assert from "node:assert/strict";
import { test } from "node:test";
import { readCalendar } from "../src/ics.js";
import { readCalendarApart } from "../src/ics-reader.js";

const MADRID = { now: new Date("2027-01-15T12:00:00Z"), timeZone: "Europe/Madrid" };
const event = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const calendar = (...parts: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:test", ...parts, "END:VCALENDAR", ""].join("\r\n");
const read = (...parts: string[]) => readCalendar(calendar(...parts), MADRID);
const starts = (...parts: string[]) => read(...parts).map(({ start }) => start);

test("single events keep their day, their time and their end", () => {
  assert.deepEqual(read(
    event("UID:1", "SUMMARY:Trip\\, far", "DTSTART;VALUE=DATE:20270122", "DTEND;VALUE=DATE:20270126", "DESCRIPTION:secret"),
    event("UID:2", "SUMMARY:Holiday", "DTSTART;VALUE=DATE:20270106"),
    event("UID:3", "SUMMARY:Call", "DTSTART:20270110T090000Z", "DURATION:PT45M"),
    event("UID:4", "SUMMARY:Dinner", "DTSTART;TZID=Europe/Madrid:20270108T210000", "DTEND;TZID=Europe/Madrid:20270108T230000"),
    event("UID:5", "SUMMARY:Reminder", "DTSTART:20270109T080000"),
  ), [
    { title: "Holiday", start: "2027-01-06", end: "2027-01-07" },
    { title: "Dinner", start: "2027-01-08T20:00:00.000Z", end: "2027-01-08T22:00:00.000Z" },
    { title: "Reminder", start: "2027-01-09T07:00:00.000Z" },
    { title: "Call", start: "2027-01-10T09:00:00.000Z", end: "2027-01-10T09:45:00.000Z" },
    { title: "Trip, far", start: "2027-01-22", end: "2027-01-26" },
  ]);
});

test("only what the calendar can show is kept", () => {
  assert.deepEqual(starts(
    event("UID:1", "DTSTART:20261220T090000Z"), event("UID:2", "DTSTART:20270601T090000Z"), event("UID:3", "DTSTART:20270301T090000Z"),
    event("UID:4", "DTSTART;VALUE=DATE:20261201", "DTEND;VALUE=DATE:20270105"), event("UID:5", "STATUS:CANCELLED", "DTSTART:20270115T090000Z"),
  ), ["2026-12-01", "2027-03-01T09:00:00.000Z"]);
});

test("repeated events keep the local time when the clocks change", () => {
  const found = starts(event("UID:1", "DTSTART;TZID=Europe/Madrid:20200105T090000", "RRULE:FREQ=WEEKLY;BYDAY=SU"));
  assert.ok(found.includes("2027-03-21T08:00:00.000Z"));
  assert.ok(found.includes("2027-03-28T07:00:00.000Z"));
});

test("the last repetition is included however it is written", () => {
  const start = "DTSTART;TZID=Europe/Madrid:20270104T090000";
  const last = (until: string) => starts(event("UID:1", start, `RRULE:FREQ=DAILY;UNTIL=${until}`)).at(-1);
  assert.equal(last("20270107T080000Z"), "2027-01-07T08:00:00.000Z");
  assert.equal(last("20270107T075959Z"), "2027-01-06T08:00:00.000Z");
  assert.equal(last("20270107"), "2027-01-07T08:00:00.000Z");
  assert.equal(starts(event("UID:1", start, "RRULE:FREQ=DAILY;COUNT=3")).length, 3);
  assert.deepEqual(starts(event("UID:1", "DTSTART;VALUE=DATE:20270104", "RRULE:FREQ=DAILY;UNTIL=20270105T235959Z")), ["2027-01-04", "2027-01-05"]);
});

test("removed, added and moved repetitions are respected", () => {
  const found = read(
    event("UID:1", "SUMMARY:Gym", "DTSTART;TZID=Europe/Madrid:20270104T180000", "RRULE:FREQ=DAILY;COUNT=5", "EXDATE:20270105T170000Z", "RDATE;TZID=Europe/Madrid:20270120T180000"),
    event("UID:1", "SUMMARY:Gym late", "RECURRENCE-ID;TZID=Europe/Madrid:20270106T180000", "DTSTART;TZID=Europe/Madrid:20270106T200000"),
    event("UID:1", "STATUS:CANCELLED", "RECURRENCE-ID:20270107T170000Z", "DTSTART:20270107T170000Z"),
  );
  assert.deepEqual(found.map(({ title, start }) => `${title} ${start.slice(0, 13)}`), ["Gym 2027-01-04T17", "Gym late 2027-01-06T19", "Gym 2027-01-08T17", "Gym 2027-01-20T17"]);
});

test("zones that only the calendar knows are used", () => {
  const zone = [
    "BEGIN:VTIMEZONE", "TZID:Romance Standard Time",
    "BEGIN:STANDARD", "DTSTART:16010101T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10", "END:STANDARD",
    "BEGIN:DAYLIGHT", "DTSTART:16010101T020000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3", "END:DAYLIGHT", "END:VTIMEZONE",
  ].join("\r\n");
  const text = calendar(zone, event("UID:1", "DTSTART;TZID=Romance Standard Time:20270115T090000"), event("UID:2", "DTSTART;TZID=Romance Standard Time:20270330T090000"));
  assert.deepEqual(readCalendar(text, { ...MADRID, timeZone: "Asia/Tokyo" }).map(({ start }) => start), ["2027-01-15T08:00:00.000Z", "2027-03-30T07:00:00.000Z"]);
});

test("broken events are left out and broken calendars are reported", () => {
  assert.deepEqual(starts(event("UID:1", "SUMMARY:no date"), event("UID:2", "DTSTART:20270110T090000Z"), event("UID:3", "DTSTART:20270111T090000Z", "RRULE:FREQ=SECONDLY")), ["2027-01-10T09:00:00.000Z"]);
  assert.deepEqual(read(), []);
  for (const text of ["", "<html>login</html>", "[]", "BEGIN:VCARD\r\nEND:VCARD\r\n"]) assert.throws(() => readCalendar(text, MADRID), /not a valid calendar/, text);
});

test("one broken line only loses its event", () => {
  const good = event("UID:1", "DTSTART:20270110T090000Z");
  for (const line of ["loose text", 'ATTENDEE;CN="Ana:mailto:a@b', "RRULE:FREQ=WEEKLY;BYDAY=XX"]) {
    assert.deepEqual(starts(good, event("UID:2", "DTSTART:20270111T090000Z", line)), ["2027-01-10T09:00:00.000Z"], line);
  }
});

test("less usual rules give the right days", () => {
  const days = (start: string, rule: string) => starts(event("UID:1", `DTSTART;VALUE=DATE:${start}`, `RRULE:${rule}`));
  assert.deepEqual(days("20260131", "FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1"), ["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"]);
  assert.deepEqual(days("20260126", "FREQ=YEARLY;BYWEEKNO=5;BYDAY=MO"), ["2027-02-01"]);
  assert.deepEqual(days("20240229", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29"), []);
  assert.deepEqual(days("20260105", "FREQ=WEEKLY;INTERVAL=3;BYDAY=MO,FR"), days("20260105", "FREQ=WEEKLY;INTERVAL=3;BYDAY=MO,FR;COUNT=900"));
});

test("exceptions written as a day apply to events with a time", () => {
  const series = event("UID:1", "SUMMARY:a", "DTSTART;TZID=Europe/Madrid:20270110T003000", "RRULE:FREQ=DAILY;COUNT=4", "EXDATE;VALUE=DATE:20270111");
  assert.deepEqual(starts(series, event("UID:1", "RECURRENCE-ID:20270112", "DTSTART;VALUE=DATE:20270120")), ["2027-01-09T23:30:00.000Z", "2027-01-12T23:30:00.000Z", "2027-01-20"]);
});

test("days without VALUE=DATE and nights with a clock change are understood", () => {
  assert.deepEqual(starts(event("UID:1", "DTSTART:20270106")), ["2027-01-06"]);
  const night = read(event("UID:1", "DTSTART;TZID=Europe/Madrid:20270327T220000", "DTEND;TZID=Europe/Madrid:20270328T060000", "RRULE:FREQ=DAILY;COUNT=2"));
  assert.deepEqual(night.map(({ end }) => end), ["2027-03-28T04:00:00.000Z", "2027-03-29T04:00:00.000Z"]);
});

test("rules made to never end and years of history are read quickly", () => {
  const start = performance.now();
  const impossible = ["SECONDLY", "HOURLY;BYMONTH=2;BYMONTHDAY=30", "DAILY;BYMONTH=4;BYMONTHDAY=31", "YEARLY;BYMONTH=2;BYMONTHDAY=30"];
  assert.ok(starts(...impossible.map((rule, index) => event(`UID:${index}`, "DTSTART:20200105T000000Z", `RRULE:FREQ=${rule}`))).length === 0);
  const series = Array.from({ length: 40 }, (_, index) => event(`UID:${index}`, "DTSTART;TZID=Europe/Madrid:20170101T090000", "RRULE:FREQ=DAILY"));
  assert.ok(starts(...series).length > 40 * 89);
  assert.ok(starts(event("UID:1", "DTSTART:20180101T000000Z", "RRULE:FREQ=HOURLY")).length > 2000);
  assert.ok(performance.now() - start < 6000);
});

test("a calendar that takes too long is abandoned without blocking", async () => {
  const text = calendar(event("UID:1", "SUMMARY:x", "DTSTART:20270110T090000Z"));
  assert.equal((await readCalendarApart(text, MADRID))[0]?.title, "x");
  await assert.rejects(readCalendarApart("nothing", MADRID), /not a valid calendar/);
  await assert.rejects(readCalendarApart(text, MADRID, 1), /takes more than/);
});

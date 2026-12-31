const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY = 86_400_000;

export const dayNumber = (date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;

function parseMoment(value) {
  if (typeof value !== "string") return null;
  const match = DATE.exec(value);
  if (match) {
    const day = Date.UTC(+match[1], match[2] - 1, +match[3]) / DAY;
    if (new Date(day * DAY).toISOString().slice(0, 10) !== value) return null;
    return { allDay: true, firstDay: day, lastDay: day - 1, order: day * DAY };
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const day = dayNumber(date);
  return { allDay: false, date, firstDay: day, lastDay: dayNumber(new Date(date.getTime() - 1)), order: day * DAY + (date.getHours() * 60 + date.getMinutes()) * 60_000 + 1 };
}

export function readEvents(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error("events must be a list");
  return input
    .map((event, index) => {
      const start = parseMoment(event?.start);
      if (!start) throw new Error(`event ${index + 1} has no valid start`);
      const end = event.end === undefined || event.end === null ? null : parseMoment(event.end);
      if (event.end && !end) throw new Error(`event ${index + 1} has no valid end`);
      return {
        title: String(event.title ?? "").trim() || "-",
        color: /^#[0-9a-f]{6}$/i.test(event.color ?? "") ? event.color : null,
        allDay: start.allDay,
        date: start.date ?? null,
        order: start.order,
        firstDay: start.firstDay,
        until: start.allDay ? null : (end?.date ?? start.date).getTime(),
        lastDay: Math.max(start.firstDay, end?.lastDay ?? start.firstDay),
      };
    })
    .sort((a, b) => a.order - b.order);
}

export const upcoming = (events, now, today) => events.filter((event) => (event.until === null ? event.lastDay >= today : event.until >= now));

export function monthGrid(year, month, weekStart) {
  const first = Date.UTC(year, month, 1) / DAY;
  const length = Date.UTC(year, month + 1, 1) / DAY - first;
  const lead = (new Date(first * DAY).getUTCDay() - weekStart + 7) % 7;
  return Array.from({ length: Math.ceil((lead + length) / 7) * 7 }, (_, index) => {
    const date = index - lead + 1;
    return date >= 1 && date <= length ? { date, day: first + date - 1 } : null;
  });
}

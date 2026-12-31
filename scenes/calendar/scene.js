import { dayNumber, monthGrid, readEvents, upcoming } from "./events.js";

const WEEK_STARTS = { sunday: 0, monday: 1, saturday: 6 };
const DAY = 86_400_000;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export default function create(stage, { params, data, now, locale, device, safe }) {
  const today = new Date(now);
  const current = dayNumber(today);
  const events = readEvents(data.events);
  const weekStart = WEEK_STARTS[params.weekStart];
  stage.style.setProperty("--accent", params.accent);
  stage.style.setProperty("--background", params.background);

  const calendar = element("section", "calendar");
  const language = new Intl.Locale(locale);
  calendar.dir = (language.getTextInfo?.() ?? language.textInfo)?.direction ?? "ltr";
  calendar.append(element("h1", "", new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(today)));

  const grid = element("div", "grid");
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" });
  for (let index = 0; index < 7; index++) grid.append(element("div", "weekday", weekday.format(Date.UTC(2023, 0, 1 + weekStart + index))));
  const cells = monthGrid(today.getFullYear(), today.getMonth(), weekStart);
  for (const cell of cells) {
    const node = element("div", "day");
    if (cell) {
      node.classList.toggle("past", cell.day < current);
      node.classList.toggle("today", cell.day === current);
      const marks = element("div", "marks");
      for (const event of events.filter((item) => item.firstDay <= cell.day && item.lastDay >= cell.day).slice(0, 3)) {
        const mark = element("i");
        if (event.color) mark.style.setProperty("--color", event.color);
        marks.append(mark);
      }
      node.append(element("span", "", new Intl.NumberFormat(locale).format(cell.date)), marks);
    }
    grid.append(node);
  }
  calendar.append(grid);

  const weeks = cells.length / 7;
  const height = device.height - safe.top - safe.bottom - 12 - 38 - 19;
  const room = Math.min(4, Math.max(0, Math.floor((height - weeks * 39 - 15) / 30)));
  const next = upcoming(events, today.getTime(), current).slice(0, room);
  if (!next.length) calendar.style.setProperty("--row", `${Math.min(54, Math.floor(height / weeks) - 1)}px`);
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const date = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
  const list = element("ul");
  for (const event of next) {
    const day = Math.max(event.firstDay, current);
    const ongoing = event.firstDay < current && event.lastDay > current;
    const near = day - current < 2 ? relative.format(day - current, "day") : date.format(day * DAY);
    const when = ongoing ? date.formatRange(event.firstDay * DAY, event.lastDay * DAY) : near;
    const item = element("li");
    if (event.color) item.style.setProperty("--color", event.color);
    const title = element("b", "", event.title);
    title.dir = "auto";
    item.append(title, element("time", "", event.allDay || event.firstDay < current ? when : `${when}, ${time.format(event.date)}`));
    list.append(item);
  }
  if (list.childElementCount) calendar.append(list);
  stage.append(calendar);

  const pieces = [...grid.querySelectorAll(".day"), ...list.children];
  return {
    frame(t) {
      list.style.borderColor = `rgb(from var(--ink) r g b / ${0.14 * Math.min(1, t * 2)})`;
      pieces.forEach((piece, index) => {
        const progress = Math.min(1, Math.max(0, t * 2.2 - (index / pieces.length) * 1.2));
        const eased = 1 - (1 - progress) ** 3;
        piece.style.opacity = 0.25 + 0.75 * eased;
        piece.style.transform = eased === 1 ? "none" : `translateY(${(1 - eased) * 14}px)`;
      });
    },
  };
}

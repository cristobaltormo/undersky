const DAY = 86_400_000;
const SVG = "http://www.w3.org/2000/svg";

export default function create(stage, { params, now, locale, safe, device }) {
  const today = new Date(now);
  const year = today.getFullYear();
  const start = Date.UTC(year, 0, 1);
  const total = (Date.UTC(year + 1, 0, 1) - start) / DAY;
  const current = (Date.UTC(year, today.getMonth(), today.getDate()) - start) / DAY;

  const width = device.width - 88;
  const height = Math.max(120, device.height - safe.top - safe.bottom - 76);
  const columns = Math.ceil(Math.sqrt((total * width) / height));
  const cell = Math.min(width / columns, height / Math.ceil(total / columns));
  const dot = cell * 0.56;
  const pitch = Math.min((width - dot) / (columns - 1), cell * 1.05);

  stage.style.setProperty("--accent", params.accent);
  stage.style.setProperty("--background", params.background);

  const wrapper = document.createElement("div");
  wrapper.className = "year";
  const grid = document.createElementNS(SVG, "svg");
  grid.setAttribute("class", "dots");
  grid.setAttribute("width", width);
  grid.setAttribute("height", dot + (Math.ceil(total / columns) - 1) * pitch);
  const dots = Array.from({ length: total }, (_, index) => {
    const item = document.createElementNS(SVG, "circle");
    const even = new Date(start + index * DAY).getUTCMonth() % 2 ? " even" : "";
    item.setAttribute("class", index < current ? `dot past${even}` : index === current ? "dot today" : "dot");
    item.setAttribute("cx", dot / 2 + (index % columns) * pitch);
    item.setAttribute("cy", dot / 2 + Math.floor(index / columns) * pitch);
    item.setAttribute("r", dot / 2);
    return item;
  });
  grid.append(...dots);

  const caption = document.createElement("div");
  caption.className = "caption";
  const label = document.createElement("span");
  label.textContent = String(year);
  const percent = document.createElement("strong");
  const format = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  caption.append(label, percent);
  wrapper.append(grid, caption);
  stage.append(wrapper);

  return {
    frame(t) {
      const eased = 1 - (1 - t) ** 3;
      const head = eased * (current + 1);
      dots.forEach((item, index) => {
        item.style.opacity = index > current ? 1 : Math.min(1, Math.max(0.16, head - index));
      });
      percent.textContent = format.format(Math.max(1, Math.floor((eased * (current + 1) * 100) / total)) / 100);
    },
  };
}

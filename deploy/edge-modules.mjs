import { existsSync, readFileSync } from "node:fs";

const found = new Set();
const visit = (name) => {
  const folder = `node_modules/${name}`;
  if (found.has(folder)) return;
  if (!existsSync(folder)) throw new Error(`${folder} is missing; run npm ci`);
  found.add(folder);
  for (const dependency of Object.keys(JSON.parse(readFileSync(`${folder}/package.json`, "utf8")).dependencies ?? {})) {
    if (!existsSync(`${folder}/node_modules/${dependency}`)) visit(dependency);
  }
};
visit("web-push");
console.log([...found].join("\n"));

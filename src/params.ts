import { UserError } from "./errors.js";

export type ParamValue = string | number | boolean | string[];

export interface ParamSpec {
  type: "string" | "number" | "boolean" | "color" | "date" | "choice" | "list";
  default: ParamValue;
  description: string;
  min?: number;
  max?: number;
  choices?: string[];
}

export type ParamSpecs = Record<string, ParamSpec>;

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function parseParam(name: string, spec: ParamSpec, value: unknown): ParamValue {
  const fail = (expected: string): never => {
    throw new UserError(`param "${name}" must be ${expected}, got ${JSON.stringify(value)}`);
  };
  switch (spec.type) {
    case "number": {
      const low = spec.min ?? -Infinity;
      const high = spec.max ?? Infinity;
      if (typeof value !== "number" || !Number.isFinite(value) || value < low || value > high) return fail(`a number between ${low} and ${high}`);
      return value;
    }
    case "boolean":
      return typeof value === "boolean" ? value : fail("true or false");
    case "color":
      return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fail('a color like "#5bbcff"');
    case "date":
      return typeof value === "string" && isDate(value) ? value : fail('a date like "2027-01-31"');
    case "choice":
      return typeof value === "string" && spec.choices?.includes(value) ? value : fail(`one of ${spec.choices?.join(", ")}`);
    case "list":
      if (!Array.isArray(value) || value.length > 500 || !value.every((item) => typeof item === "string" || typeof item === "number")) return fail("a list of texts or numbers");
      return value.map(String);
    case "string":
      return typeof value === "string" && value.length <= 500 ? value : fail("a text of up to 500 characters");
  }
}

export function resolveParams(specs: ParamSpecs, given: Record<string, unknown>): Record<string, ParamValue> {
  for (const name of Object.keys(given)) {
    if (!Object.hasOwn(specs, name)) throw new UserError(`unknown param "${name}"; this scene has: ${Object.keys(specs).join(", ") || "none"}`);
  }
  return Object.fromEntries(Object.entries(specs).map(([name, spec]) => [name, parseParam(name, spec, given[name] ?? spec.default)]));
}

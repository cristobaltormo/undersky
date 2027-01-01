import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { UserError } from "./errors.js";
import type { CalendarEvent, Moment } from "./ics.js";

export async function readCalendarApart(text: string, moment: Moment, timeoutMs = 15_000): Promise<CalendarEvent[]> {
  const worker = new Worker(new URL("./ics-worker.js", import.meta.url), { workerData: { text, moment }, env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 512 } });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new UserError(`the calendar takes more than ${timeoutMs / 1000} s to read`)), timeoutMs);
  });
  const answer = once(worker, "message").catch(() => {
    throw new UserError("the calendar could not be read");
  });
  answer.catch(() => {});
  try {
    const [{ events, problem }] = (await Promise.race([answer, timeout])) as [{ events?: CalendarEvent[]; problem?: string }];
    if (!events) throw new UserError(problem ?? "the calendar could not be read");
    return events;
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

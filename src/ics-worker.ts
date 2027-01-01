import { parentPort, workerData } from "node:worker_threads";
import { messageOf, UserError } from "./errors.js";
import { type Moment, readCalendar } from "./ics.js";

const { text, moment } = workerData as { text: string; moment: Moment };
try {
  parentPort?.postMessage({ events: readCalendar(text, moment) });
} catch (error) {
  parentPort?.postMessage({ problem: error instanceof UserError ? messageOf(error) : "it could not be read" });
}

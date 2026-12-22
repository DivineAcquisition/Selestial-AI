/** Watching a test or a real run go through the steps, one moment at a time. Pure. */
import { exitsOf, stepById, type Definition } from "../../../../convex/lib/workflows/custom/types";
import { TRIGGER } from "./canvas";

export type Moment = { stepId: string | null; exit?: string | null };

/** The steps and lines behind it, and where it is, after the first `upTo` moments. */
export function pathOf(def: Definition, moments: readonly Moment[], upTo = moments.length): { been: Set<string>; lines: Set<string>; here: string | null } {
  const been = new Set<string>();
  const lines = new Set<string>();
  let here: string | null = null;
  let before: string | null = null;
  for (const moment of moments.slice(0, upTo)) {
    const step = stepById(def, moment.stepId);
    if (!step) continue;
    if (step.id !== here) {
      if (!been.size && step.id === def.start) lines.add(`${TRIGGER}|start`);
      // The way taken is the one recorded; without one, the only way that leads there.
      const from = stepById(def, here ?? before);
      const ways = from ? exitsOf(from).filter((exit) => exit.to === step.id) : [];
      if (from && ways.length === 1) lines.add(`${from.id}|${ways[0].key}`);
      before = step.id;
    }
    been.add(step.id);
    here = step.id;
    if (moment.exit && exitsOf(step).some((exit) => exit.key === moment.exit)) lines.add(`${step.id}|${moment.exit}`);
  }
  return { been, lines, here };
}

/** How long after the start, in words: "2 days, 3 hours in". */
export function sinceStart(at: number, start: number): string {
  const minutes = Math.max(0, Math.round((at - start) / 60_000));
  if (minutes < 1) return "At the start";
  const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  const say = (n: number, unit: string) => (n ? `${n} ${unit}${n === 1 ? "" : "s"}` : "");
  return `${[say(days, "day"), say(hours, "hour"), days ? "" : say(rest, "minute")].filter(Boolean).join(", ")} in`;
}

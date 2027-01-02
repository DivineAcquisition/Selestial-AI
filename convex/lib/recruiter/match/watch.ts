/**
 * What Recruiter notices about a role once a day, as one note for a person: holds that are due, people on the waitlist
 * when a place is free, answers still missing, and a question many people stop at. The same note is brought up to date
 * while it is open and closed when nothing is left, so nobody gets a second one about the same role. Reads and tells;
 * it asks nobody anything and moves nobody.
 */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { liveTaskByKey, openTask, setTaskState } from "../../taskState";
import { RECRUITER, SYSTEM } from "../applications";
import { DAY } from "../settings";
import { openingsOf } from "./capacity";
import { scanAll } from "./search";
import { questionDropOff } from "./setup";

const people = (count: number, more = false) => `${count}${more ? "+" : ""} ${count === 1 && !more ? "person" : "people"}`;
/** Enough to say something about a question, and not only one person's afternoon. */
const STOPPED_AT_LEAST = 5;

export async function lookOver(ctx: MutationCtx, need: Doc<"hiringNeeds">, now: number): Promise<string | null> {
  const open = await scanAll(ctx, need.companyId, { filter: { needId: need._id, open: true }, sort: "newest", now });
  const some = !open.exact;
  const due = open.rows.filter((row) => row.hold === "hold" && (row.holdDueAt ?? Infinity) <= now).length;
  const waiting = open.rows.filter((row) => row.hold === "waitlist").length;
  const missing = open.rows.filter((row) => !row.hold && row.pending.includes("missing_answer") && row.next !== "applicant").length;
  const { left } = await openingsOf(ctx, need, now);
  const stops = await questionDropOff(ctx, need);
  const worst = stops.questions[0];
  const lines = [
    ...(due ? [`${people(due, some)} on hold ${due === 1 ? "is" : "are"} due for another look.`] : []),
    ...(waiting && left > 0 ? [`${people(waiting, some)} on the waitlist, and ${left} opening${left === 1 ? " is" : "s are"} free.`] : []),
    ...(missing ? [`${people(missing, some)} left an answer out and ${missing === 1 ? "hasn't" : "haven't"} been asked.`] : []),
    ...(worst && worst.stopped >= STOPPED_AT_LEAST && worst.stopped * 2 >= stops.unfinished ? [`${worst.stopped} of ${stops.unfinished} unfinished applications stopped at “${worst.label}”. Rewording it may help.`] : []),
  ];
  const key = `recruiter.watch:${need._id}`;
  const task = await liveTaskByKey(ctx, need.companyId, key);
  if (!lines.length) {
    if (task) await setTaskState(ctx, task, "done", { outcome: "Nothing is left to look at.", closedAt: now }, SYSTEM);
    return null;
  }
  const words = lines.join(" ").slice(0, 1000);
  if (task) {
    // Brought up to date where it is. Someone who already read it isn't told again as if it were new.
    if (task.openQuestion !== words) await ctx.db.patch(task._id, { openQuestion: words, nextAction: words.slice(0, 500) });
    return words;
  }
  const taskId = await openTask(ctx, { companyId: need.companyId, agent: "recruiter", title: `Look over ${need.title} applicants`.slice(0, 200), nextAction: words.slice(0, 500), dueAt: now + 2 * DAY, completionCondition: "Someone looked at them, or nothing is left", about: { table: "hiringNeeds", id: need._id }, key, actor: RECRUITER });
  await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: words, dueAt: now + 2 * DAY, withPersonSince: now }, RECRUITER);
  return words;
}

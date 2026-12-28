/** The repeat-business sequences: saved in the company's words, and run by one workflow each. Anyone already lapsed is only counted. */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { marketingAddress } from "../../messaging/policy";
import { definitionKey } from "../../workflows/custom/types";
import * as store from "../../workflows/custom/store";
import type { ProgramKey } from "../plan";
import { programWorkflow, startingProgram, type Program } from "../programs";
import { needsYou, notOnPlan, type Env, type Outcome } from "./env";
import { publishWorkflow } from "./workflows";

const DAY = 86_400_000;
type Ctx = QueryCtx | MutationCtx;

export const programRow = (ctx: Ctx, companyId: Doc<"companies">["_id"], key: ProgramKey) => ctx.db.query("retentionPrograms").withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", key)).first();
export const asProgram = (row: Doc<"retentionPrograms">): Program => ({ key: row.key, messages: row.messages, timing: row.timing });

/** Real counts from finished visits: people with one clean and no plan, people on a plan with a sign of trouble, and people gone a while. */
export async function audiences(ctx: Ctx, companyId: Doc<"companies">["_id"], lapseDays: number, now: number) {
  const visits = (await ctx.db.query("jobs").withIndex("by_company_status_start", (q) => q.eq("companyId", companyId).eq("status", "completed").gt("startsAt", now - 730 * DAY)).order("desc").take(3000));
  const last = new Map<string, number>();
  const planned = new Set<string>();
  for (const visit of visits) last.set(visit.customerId, Math.max(last.get(visit.customerId) ?? 0, visit.startsAt));
  for (const state of ["active", "paused"] as const) for (const plan of await ctx.db.query("servicePlans").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", state)).take(1000)) planned.add(plan.customerId);
  const ahead = new Set((await ctx.db.query("jobs").withIndex("by_company_status_start", (q) => q.eq("companyId", companyId).eq("status", "scheduled").gt("startsAt", now)).take(2000)).map((job) => job.customerId as string));
  const active = new Set((await ctx.db.query("customers").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "active")).take(5000)).map((row) => row._id as string));
  const signals = await ctx.db.query("retentionSignals").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "open")).take(500);
  const free = [...last].filter(([id]) => active.has(id) && !planned.has(id) && !ahead.has(id));
  return { completed: visits.length, first_clean: free.filter(([, at]) => at > now - 14 * DAY).length, protect_recurring: new Set(signals.map((row) => row.customerId as string | undefined).filter((id) => id !== undefined && planned.has(id))).size, win_back: free.filter(([, at]) => at <= now - lapseDays * DAY).length };
}

export async function publishProgram(env: Env): Promise<Outcome> {
  const { ctx, item, now } = env;
  if (!env.f.included.retention) return notOnPlan("Retention isn't on your plan.");
  const key = item.about.program as ProgramKey;
  let row = await programRow(ctx, ctx.companyId, key);
  const made = !row;
  if (!row) {
    const plan = env.company.retention?.followUpPlan;
    const start = startingProgram(key, { cadence: env.f.inputs.cadence ?? null, lapseDays: plan?.lapseDays ?? null });
    const id = await ctx.db.insert("retentionPrograms", { companyId: ctx.companyId, key, messages: start.messages, timing: start.timing, revision: 1, createdAt: now, updatedAt: now });
    row = (await ctx.db.get(id))!;
  }
  const program = asProgram(row);
  const count = await audiences(ctx, ctx.companyId, program.timing.lapseDays ?? 60, now);
  const facts = [
    { label: key === "first_clean" ? "One-time customers from the last two weeks" : key === "protect_recurring" ? "Plan customers with a warning sign" : "Past customers away this long", value: String(count[key]) },
    { label: "Messages", value: program.messages.length ? `At most ${program.messages.length}, to one person` : "None. It brings them to you" },
    { label: "Stops when", value: key === "protect_recurring" ? "You've dealt with it" : "They reply, book, opt out or have a complaint open" },
  ];
  // An invitation back is marketing: only to people who said yes to it, and email needs the business's address at its foot.
  if (key === "win_back") facts.push({ label: "Goes to", value: `Only people who agreed to marketing${(await marketingAddress(ctx, ctx.companyId)) ? "" : ". Email also waits for your mailing address, in Booking rules"}` });
  const links = [{ label: "Edit sequence", href: "/app/setup/launch/repeat-business" }];
  const work = programWorkflow(program);
  // Without the Owner's go-ahead for workflows, the sequence is saved and says so. Nothing is published for it.
  if (!env.d.authorize.workflows) return { state: "held", how: made ? "created" : "reused", words: "Saved. It isn't running, because you didn't allow workflows.", ref: { table: "retentionPrograms", id: row._id }, links, facts, live: { published: false, running: false, why: "Workflows aren't allowed yet." } };
  const wanted = definitionKey(work.definition);
  const live = row.workflowId ? await ctx.db.get(row.workflowId) : null;
  if (live?.state === "live" && live.draftKey !== wanted) {
    const at = { ref: { table: "retentionPrograms", id: row._id }, links: [...links, { label: "Open workflow", href: `/app/workflows/${live._id}` }], facts, live: { published: true, running: true } };
    if (live.draftKey !== row.publishedKey) return needsYou("Its workflow was changed in Workflow Builder, so these words weren't put over it.", "Open workflow", `/app/workflows/${live._id}`, at);
    // Edited here since: the new words are tested and published as the next revision. Anyone already inside finishes on theirs.
    const saved = await store.editDraft(ctx, live, { version: live.draftVersion, edits: [{ op: "replace", definition: work.definition }] });
    if (!saved.ok) return needsYou(saved.words, "Edit sequence", "/app/setup/launch/repeat-business", at);
    const test = await store.testDraft(ctx, (await ctx.db.get(live._id))!, saved.version);
    if (!test.ok || !test.result.passed) return needsYou(test.ok ? (test.result.problems[0] ?? "Its test found something to fix.") : test.words, "Edit sequence", "/app/setup/launch/repeat-business", at);
    const next = await store.publishDraft(ctx, (await ctx.db.get(live._id))!, { version: saved.version, note: "Your edited sequence." });
    if (!next.ok) return needsYou(next.words, "Edit sequence", "/app/setup/launch/repeat-business", at);
    await ctx.db.patch(row._id, { publishedKey: wanted });
    return { state: "done", how: "changed", words: "Running with your new words.", ...at, log: { what: "changed", words: `${work.name} is published at revision ${next.revision}.` } };
  }
  const run = await publishWorkflow(env, { template: work.template, name: work.name, definition: work.definition, about: work.about });
  if (run.ref?.table === "customWorkflows") await ctx.db.patch(row._id, { workflowId: ctx.db.normalizeId("customWorkflows", run.ref.id) ?? undefined, ...(run.state === "done" && run.how !== "reused" ? { publishedKey: wanted } : {}) });
  const ready = run.state === "done";
  // Saved words are useful on any plan. Only the running part needs the plan, so the sequence is kept and says what runs it.
  return {
    ...run, state: run.state === "not_on_plan" ? "held" : run.state, how: made ? "created" : (run.how ?? "reused"),
    words: ready ? (key === "first_clean" && count.completed === 0 ? "Ready for your first completed clean." : run.words) : run.state === "not_on_plan" ? "Your sequence is saved, with its messages. Running it by itself needs workflows, which your plan leaves out." : run.words,
    ref: { table: "retentionPrograms", id: row._id }, links: [...links, ...(run.links ?? [])], facts: [...facts, ...(run.facts ?? [])], live: run.live ?? { published: false, running: false },
    undo: [...(made ? [{ how: "made" as const, table: "retentionPrograms", id: row._id }] : []), ...(run.undo ?? [])],
  };
}

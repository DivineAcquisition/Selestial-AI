/**
 * The starter workflows, tested and published in Workflow Builder, and the ones an agent already runs itself, checked.
 * Published and running are told apart: a workflow whose channel isn't connected is made and tested, says what it waits
 * for, and is published by trying again once that is there. Publishing starts nothing for anyone already on file: only
 * something that happens afterwards starts a workflow (store.publishDraft liveSince).
 */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { agentVerdict } from "../../billing/access";
import { AGENT_PROFILES } from "../../departments";
import { mayRunCustom } from "../../workflows/custom/access";
import * as store from "../../workflows/custom/store";
import { templateOf } from "../../workflows/custom/templates";
import type { Definition } from "../../workflows/custom/types";
import { STARTERS, type Starter } from "../plan";
import { ensureEmailFrom } from "./channels";
import { needsYou, notOnPlan, type Env, type Outcome } from "./env";

type Workflow = Doc<"customWorkflows">;

export async function workflowFrom(ctx: QueryCtx | MutationCtx, companyId: Doc<"companies">["_id"], templateKey: string): Promise<Workflow | null> {
  const rows = (await ctx.db.query("customWorkflows").withIndex("by_company_updated", (q) => q.eq("companyId", companyId)).order("desc").take(400)).filter((row) => row.templateKey === templateKey && row.state !== "deleted");
  return rows.find((row) => row.state === "live") ?? rows.find((row) => row.state !== "draft") ?? rows[0] ?? null;
}

const linkTo = (row: Workflow) => [{ label: "Open workflow", href: `/app/workflows/${row._id}` }];

/** Tests this company's workflow for a template, making it first when there is none, and publishes it when nothing stands in its way. */
export async function publishWorkflow(env: Env, input: { template: string; name: string; definition: Definition; about: string }): Promise<Outcome> {
  const { ctx, item, d } = env;
  const access = mayRunCustom(env.company);
  if (!access.ok) return access.code === "plan" ? notOnPlan(`${input.about} ${access.words}`) : { state: "waiting", words: access.words, blocker: { words: access.words, who: "selestial" } };
  await ensureEmailFrom(env);
  let row = await workflowFrom(ctx, ctx.companyId, input.template);
  if (row?.state === "live") {
    const blocked = (await store.prerequisitesOf(ctx, row.draft)).find((need) => need.blocks);
    return { state: blocked ? "held" : "done", how: "reused", words: blocked ? `Published, but not running: ${blocked.words}` : "Already live. Left as you had it.", ref: { table: "customWorkflows", id: row._id }, links: linkTo(row), facts: [{ label: "Revision", value: String(row.liveRevision ?? 1) }], live: { published: true, running: !blocked, ...(blocked ? { why: blocked.words } : {}) }, ...(blocked ? { blocker: { words: blocked.words, who: "owner" as const, ...(blocked.href ? { action: { label: "Fix this", href: blocked.href } } : {}) } } : {}), log: { what: "reused", words: `${row.name} was already live.` } };
  }
  if (row && ["paused", "held", "stopped"].includes(row.state)) {
    if (!d.restore.includes(item.key)) return needsYou(`You ${row.state === "held" ? "put it on hold" : row.state}, so it was left that way. Bring it back in the review if you want it.`, "Open the review", undefined, { ref: { table: "customWorkflows", id: row._id }, links: linkTo(row), live: { published: true, running: false } });
    const back = await store.controlWorkflow(ctx, row, "resume");
    row = (await ctx.db.get(row._id))!;
    return back.ok ? { state: "done", how: "changed", words: "Running again, as you asked.", ref: { table: "customWorkflows", id: row._id }, links: linkTo(row), live: { published: true, running: true }, undo: [...(item.undo ?? []), { how: "changed", table: "customWorkflows", id: row._id, before: { state: "paused" } }], log: { what: "changed", words: `${row.name} is running again.` } } : needsYou(back.words, "Open workflow", linkTo(row)[0].href);
  }
  let how: Outcome["how"] = "changed";
  if (!row) {
    row = await store.createDraft(ctx, { name: input.name, definition: input.definition, origin: "template", templateKey: input.template });
    how = "created";
  }
  const base = { ref: { table: "customWorkflows", id: row._id }, links: linkTo(row), how };
  const test = await store.testDraft(ctx, row, row.draftVersion);
  if (!test.ok) return { state: "failed", words: test.words, ...base };
  const facts = [{ label: "Test", value: test.result.passed ? `${test.result.cases.length} cases passed` : "Found something to fix" }];
  if (!test.result.passed) return needsYou(test.result.problems[0] ?? "Its test found something to fix.", "Open workflow", base.links[0].href, { ...base, facts });
  const review = await store.reviewOf(ctx, row);
  const stop = review.prerequisites.find((need) => need.blocks);
  if (!review.ready) {
    const words = stop?.words ?? review.next ?? "It isn't ready to publish.";
    return { state: stop ? "held" : "needs_you", words: `Made and tested, not published: ${words}`, ...base, facts, live: { published: false, running: false, why: words }, blocker: { words, who: "owner", ...(stop?.href ? { action: { label: "Fix this", href: stop.href } } : { action: { label: "Open workflow", href: base.links[0].href } }) }, log: { what: "held", words: `${row.name} is made and tested. It waits: ${words}` } };
  }
  const published = await store.publishDraft(ctx, row, { version: row.draftVersion, note: "Published from your setup." });
  if (!published.ok) return needsYou(published.words, "Open workflow", base.links[0].href, { ...base, facts });
  const waits = review.prerequisites[0]?.words;
  const overlap = review.overlaps.find((other) => other.workflowId === null);
  return {
    state: "done", words: `Published. Runs for ${input.about.charAt(0).toLowerCase()}${input.about.slice(1)}`, ...base,
    facts: [...facts, { label: "Revision", value: String(published.revision) }, ...(waits ? [{ label: "Good to know", value: waits }] : []), ...(overlap ? [{ label: "Alongside", value: overlap.words }] : [])],
    live: { published: true, running: true }, undo: [...(item.undo ?? []), { how: "made", table: "customWorkflows", id: row._id }], log: { what: "published", words: `${row.name} is published at revision ${published.revision}.` },
  };
}

const STARTS: Record<string, string> = {
  respond_to_inquiry: "Each new inquiry from now on.", follow_up_open_quote: "Each quote sent from now on.", schedule_walkthrough: "Each new commercial inquiry from now on.", commercial_proposal_follow_up: "Each proposal sent from now on.",
  remind_applicants: "Each application link sent from now on.", request_acceptance: "Each visit booked from now on.", remind_visit: "Each visit booked from now on.", check_arrival: "Each visit booked from now on.", find_replacement: "Each call-out from now on.",
  review_work: "Each visit reported done from now on.", recover_experience: "Each complaint from now on.", check_in_recurring: "Each finished visit on a plan from now on.", ask_referral: "Each new piece of feedback from now on.",
};

export function starterOf(key: string): Starter | undefined {
  return STARTERS.find((row) => row.key === key);
}

export async function publishStarter(env: Env): Promise<Outcome> {
  const starter = starterOf(env.item.about.starter)!;
  if (starter.by === "agent") return nativeWork(env, starter);
  const template = templateOf(starter.template);
  if (!template || template.status !== "ready") return { state: "failed", words: "This workflow isn't available any more." };
  return publishWorkflow(env, { template: template.key, name: template.name, definition: template.definition, about: STARTS[template.key] ?? "Work that starts from now on." });
}

/** Work an agent does by itself: nothing is made in Workflow Builder for it, so nobody hears from two places. */
async function nativeWork(env: Env, starter: Extract<Starter, { by: "agent" }>): Promise<Outcome> {
  const name = AGENT_PROFILES[starter.agent].name;
  const verdict = agentVerdict(env.company, starter.agent as never);
  if (!verdict.ok) return notOnPlan(`${name} does this, and isn't on your plan.`);
  const paused = env.company.pausedAgents.includes(starter.agent);
  return { state: paused ? "held" : "done", how: "reused", words: paused ? `${name} does this, and is paused.` : starter.does, links: [{ label: `Open ${name}`, href: starter.href }], facts: [{ label: "Done by", value: `${name}, without a separate workflow` }], live: { published: true, running: !paused, ...(paused ? { why: `${name} is paused.` } : {}) }, ...(paused ? { blocker: { words: `${name} is paused.`, who: "owner" as const, action: { label: "Resume", href: "/app/settings/agents" } } } : {}) };
}

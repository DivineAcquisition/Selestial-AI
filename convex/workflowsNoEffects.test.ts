/**
 * @vitest-environment edge-runtime
 *
 * Phase 4: testing a workflow has zero external effects (docs/workflows/08-running-work.md). A company whose
 * texting and email are ready, with Workflows switched on, saves and tests a draft of every workflow, including
 * AI-written wording. Every table in the schema and the scheduler are counted before and after. The only rows
 * that may appear are the draft, its Test run and the company's own history note that a draft was saved. Nothing is queued to send, billed, metered, scheduled or
 * written to anyone's record. Fictional company and people only.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { person, staffWith } from "../tests/harness";
import { agentSetup, agentTestEnv, flush } from "../tests/salesHarness";
import { api } from "./_generated/api";
import schema from "./schema";
import type { MessageDesign } from "./lib/workflows/messageDesign";

type S = Awaited<ReturnType<typeof agentSetup>>;

/** Every table's row ids, plus the scheduled functions, so a change anywhere shows up by name. */
async function snapshot(s: S): Promise<Record<string, Set<string>>> {
  const rows = await s.t.run(async (ctx) => {
    const out: Record<string, string[]> = {};
    for (const table of Object.keys(schema.tables)) {
      const found = await ctx.db.query(table as keyof typeof schema.tables).collect();
      out[table] = found.map((row) => `${row._id}:${JSON.stringify(row)}`);
    }
    out._scheduled_functions = (await ctx.db.system.query("_scheduled_functions").collect()).map((row) => `${row._id}:${row.state.kind}`);
    return out;
  });
  return Object.fromEntries(Object.entries(rows).map(([table, ids]) => [table, new Set(ids)]));
}

/** The tables whose rows were added, removed or changed between two snapshots. */
function changed(before: Record<string, Set<string>>, after: Record<string, Set<string>>): string[] {
  return Object.keys(after).filter((table) => {
    const a = before[table] ?? new Set<string>();
    const b = after[table];
    return a.size !== b.size || [...b].some((row) => !a.has(row));
  });
}

const PERSONAL_QUOTE: MessageDesign = { mode: "personalize", subject: "Your quote from {company}", body: "Hi {first_name}! Your {service} quote for {price} is open until {valid_until}. {personal_line} You can accept it here: {link}", instructions: "Say they can reply with any question." };
const PERSONAL_APPLICATION: MessageDesign = { mode: "personalize", subject: "Your {role} application at {company}", body: "Hi {first_name},\n\n{personal_line}\n\nYou can finish here:\n{link}", instructions: "Say the form takes about ten minutes." };

describe("Testing a workflow has no external effects", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => undo());

  it("saves and tests a draft of every workflow, and only the draft, its Test run and its history note are written", async () => {
    const s = await agentSetup({ autonomous: true, cleaners: 3 });
    const staff = person("staff-ada");
    await staffWith(s.t, staff, []);
    await s.t.withIdentity(staff).mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled: true });
    await flush(s.t);
    const { companyId } = s;

    const before = await snapshot(s);

    const callout = await s.as.mutation(api.workflows.saveDraft, { companyId, settings: { offerMinutes: 5, withinHours: 24, maxAttempts: 2, careUpdate: true }, expectedVersion: null });
    const calloutRun = await s.as.mutation(api.workflows.testRun, { companyId, draftVersion: callout.version });
    const quote = await s.as.mutation(api.workflowsSales.saveDraft, { companyId, settings: { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }, { wait: 3, unit: "days" }], message: PERSONAL_QUOTE }, expectedVersion: null });
    const quoteRun = await s.as.mutation(api.workflowsSales.testRun, { companyId, draftVersion: quote.version });
    const application = await s.as.mutation(api.workflowsRecruiter.saveDraft, { companyId, settings: { hours: [24, 72], message: PERSONAL_APPLICATION }, expectedVersion: null });
    const applicationRun = await s.as.mutation(api.workflowsRecruiter.testRun, { companyId, draftVersion: application.version });
    // Whatever a Test run might have scheduled gets every chance to run.
    await flush(s.t);

    // The runs are real runs over every case, with messages a person would read...
    for (const run of [calloutRun, quoteRun, applicationRun]) expect(run.runs.length).toBeGreaterThan(5);
    expect(quoteRun.runs.some((row) => row.texts > 0)).toBe(true);
    expect(applicationRun.runs.some((row) => row.emails > 0)).toBe(true);

    // ...and nothing but the drafts and their Test runs was written anywhere.
    const after = await snapshot(s);
    expect(changed(before, after).sort()).toEqual(["auditEntries", "events", "workflowDrafts", "workflowTestRuns"]);
    // The company's own history notes each saved draft, and nothing else.
    const added = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => !before.events.has(`${row._id}:${JSON.stringify(row)}`)));
    expect(added.map((row) => row.type)).toEqual(["workflow.draft_saved", "workflow.draft_saved", "workflow.draft_saved"]);
    expect(after.workflowDrafts.size - before.workflowDrafts.size).toBe(3);
    expect(after.workflowTestRuns.size - before.workflowTestRuns.size).toBe(3);

    // A Test run shows links as a placeholder, never a working token.
    const shown = JSON.stringify([quoteRun.runs, applicationRun.runs]);
    const stored = JSON.stringify(await s.t.run((ctx) => ctx.db.query("workflowTestRuns").collect()));
    expect(shown).toContain("[secure link]");
    for (const words of [shown, stored]) expect(words).not.toMatch(/https?:\/\/[^"\s]*\/[A-Za-z]+\/[A-Za-z0-9_-]{16,}/);
    // ...and no working link was made for anyone.
    expect(after.actionLinks.size).toBe(before.actionLinks.size);
  });
});

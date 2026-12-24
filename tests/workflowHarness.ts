/** Shared by the tests of a company's own workflows: switched on, built through the studio's own functions, and read back. */
import { expect } from "vitest";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { Definition } from "../convex/lib/workflows/custom/types";
import { person, staffWith, type T } from "./harness";

type As = ReturnType<T["withIdentity"]>;
export type Studio = ReturnType<typeof studio>;

export function studio(s: { t: T; as: As; companyId: Id<"companies"> }) {
  const { t, companyId } = s;
  const staff = person("staff-ada");
  const enable = async (enabled = true) => {
    if (!(await t.run((ctx) => ctx.db.query("staff").first()))) await staffWith(t, staff, []);
    await t.withIdentity(staff).mutation(api.workflows.setEnabled, { companyId, enabled });
  };
  /** A draft with exactly this definition, made the way the editor makes one. */
  const draft = async (name: string, definition: Definition, as: As = s.as) => {
    const { id } = await as.mutation(api.workflowStudio.create, { companyId, name });
    const saved = await as.mutation(api.workflowStudio.edit, { companyId, workflowId: id, version: 1, edits: [{ op: "replace", definition }] });
    expect(saved).toMatchObject({ ok: true });
    return { id, version: (saved as { version: number }).version };
  };
  const test = (id: string, version: number, as: As = s.as) => as.mutation(api.workflowStudio.test, { companyId, workflowId: id, version });
  const publish = async (id: string, version: number, as: As = s.as) => {
    const tested = await test(id, version, as);
    expect(tested.ok && tested.result.passed, JSON.stringify(tested.ok ? tested.result.cases.filter((row) => !row.passed).map((row) => [row.title, row.broken]) : tested)).toBe(true);
    return as.mutation(api.workflowStudio.publish, { companyId, workflowId: id, version });
  };
  /** Drafts, tests and publishes. */
  const live = async (name: string, definition: Definition) => {
    const made = await draft(name, definition);
    const out = await publish(made.id, made.version);
    expect(out, JSON.stringify(out)).toMatchObject({ ok: true });
    return made.id;
  };
  const get = (id: string, as: As = s.as) => as.query(api.workflowStudio.get, { companyId, workflowId: id });
  const runs = async (args: { workflowId?: string; status?: "active" | "held" | "needs_person" | "completed" | "stopped" | "skipped" } = {}) => (await s.as.query(api.workflowStudio.runs, { companyId, ...args })).rows;
  const run = (runId: string, as: As = s.as) => as.query(api.workflowStudio.run, { companyId, runId });
  const control = (id: string, change: "pause" | "hold" | "stop", as: As = s.as) => as.mutation(api.workflowStudio.control, { companyId, workflowId: id, change });
  const resume = (id: string, as: As = s.as) => as.mutation(api.workflowStudio.resume, { companyId, workflowId: id });
  const attention = () => s.as.query(api.workflowStudio.attention, { companyId });
  const messages = (purpose?: string) => t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.workflowRunId && (!purpose || row.purpose === purpose)));
  /** What happened, one line for each thing, for a readable failure. */
  const story = async (runId: string) => (await run(runId)).steps.map((row) => `${row.kind}: ${row.words}`);
  return { enable, draft, test, publish, live, get, runs, run, control, resume, attention, messages, story };
}

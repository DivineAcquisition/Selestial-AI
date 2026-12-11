/**
 * @vitest-environment edge-runtime
 *
 * "What this agent knows": the context an agent reads, by section with sources, and company memory with who wrote
 * it. An agent's own note is never shown as confirmed. Owner only; each company sees its own.
 */
import { describe, expect, it } from "vitest";

import { addMember, company, refusal, start } from "../../tests/harness";
import { api } from "../_generated/api";

describe("what an agent knows", () => {
  it("shows the agent's context with sources, and memory with who wrote it, to the Owner only", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await as.mutation(api.agentRuntime.addMemory, { companyId, text: "We never clean on Sundays.", kind: "rule" });
    await t.run((ctx) => ctx.db.insert("agentMemories", { companyId, scope: "company", agent: "recruiter", kind: "note", text: "Applicants prefer texts.", source: "agent", createdAt: Date.now(), updatedAt: Date.now() }));
    const view = await as.query(api.agentKnowledge.forAgent, { companyId, agent: "recruiter" });
    expect(view.sections.find((s) => s.section === "company")).toMatchObject({ label: "Your business", lines: [expect.objectContaining({ kind: "From your records", href: "/app/settings/business" })] });
    expect(view.memories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: "We never clean on Sundays.", by: "You", confirmed: true }),
        expect.objectContaining({ text: "Applicants prefer texts.", by: "An agent (not confirmed)", confirmed: false }),
      ]),
    );
    // Recruiter's role doesn't read services: that is said, not hidden.
    expect(view.withheld).toContain("Services and prices");

    const manager = await addMember(t, as, companyId, "manager-b", "manager");
    expect(await refusal(manager.query(api.agentKnowledge.forAgent, { companyId, agent: "recruiter" }))).toBeTruthy();
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect((await other.as.query(api.agentKnowledge.forAgent, { companyId: other.companyId, agent: "recruiter" })).memories).toEqual([]);

    // Forgetting removes it from what the agent reads.
    const forgotten = view.memories.find((m) => m.by === "You")!;
    await as.mutation(api.agentRuntime.deleteMemory, { companyId, memoryId: forgotten.memoryId });
    expect((await as.query(api.agentKnowledge.forAgent, { companyId, agent: "recruiter" })).memories.map((m) => m.text)).toEqual(["Applicants prefer texts."]);
  });
});

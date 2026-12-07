/**
 * Company Chat's list of applicants (convex/lib/chat/applicantListTools.ts): by stage, by who acts next,
 * in the Applicants page's words, within the member's areas, and without applicants' own words.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, start, type T } from "../tests/harness";
import type { Doc, Id } from "./_generated/dataModel";
import { APPLICANT_LIST_TOOLS, stageFrom, whoActs } from "./lib/chat/applicantListTools";
import { ALL_TOOLS as TOOLS, areaBlock, toolArea, toolsFor } from "./lib/chat/tools";

type Stage = Doc<"applications">["stage"];

async function applicant(t: T, companyId: Id<"companies">, name: string, stage: Stage, extra: Partial<Doc<"applications">> = {}) {
  return t.run(async (ctx) => {
    const applicantId = await ctx.db.insert("applicants", { companyId, name, createdAt: NOW });
    return ctx.db.insert("applications", { companyId, applicantId, source: "manual", appliedAt: NOW, stage, contact: { status: "missing", evidence: [] }, facts: [], followUpsSent: 0, createdAt: NOW, ...extra });
  });
}

function run(t: T, companyId: Id<"companies">, role: "owner" | "office", args: Record<string, unknown>, name = "list_applicants") {
  const tool = [...APPLICANT_LIST_TOOLS, ...TOOLS].find((row) => row.name === name)!;
  return t.run(async (ctx) => {
    const company = (await ctx.db.get(companyId))!;
    const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId && row.role === role)!;
    return tool.run({ ...ctx, company, member, role, conversationId: "c" as never, runId: "r" as never, idempotencyKey: "k" }, args);
  });
}

describe("Company Chat: list_applicants", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("lists one stage, or those waiting on a person, in the Applicants page's words", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await applicant(t, companyId, "Ivy Interview", "interview", { nextAction: { what: "Confirm the interview time", by: "owner", dueAt: NOW + 3_600_000 } });
    await applicant(t, companyId, "Ana Invited", "invited", { nextAction: { what: "Finish the application form", by: "applicant" } });
    await applicant(t, companyId, "Dee Decide", "decision_pending", { withPersonSince: NOW });
    await applicant(t, companyId, "Cal Closed", "closed");

    const interview = await run(t, companyId, "owner", { stage: "Interview" });
    if (interview.status !== "done") throw new Error(JSON.stringify(interview));
    expect((interview.data.applicants as { name: string; stage: string; whoActsNext: string }[]).map((row) => [row.name, row.stage, row.whoActsNext])).toEqual([["Ivy Interview", "Interview", "a person at the company"]]);

    const waiting = await run(t, companyId, "owner", { waitingOnPerson: true });
    if (waiting.status !== "done") throw new Error("expected done");
    expect((waiting.data.applicants as { name: string }[]).map((row) => row.name).sort()).toEqual(["Dee Decide", "Ivy Interview"]);
    expect(waiting.link?.href).toBe("/app/agents/recruiter/applicants?who=you");

    // Closed ones only when asked.
    const open = await run(t, companyId, "owner", {});
    if (open.status !== "done") throw new Error("expected done");
    expect(JSON.stringify(open.data)).not.toContain("Cal Closed");
    const all = await run(t, companyId, "owner", { includeClosed: true });
    if (all.status !== "done") throw new Error("expected done");
    expect(JSON.stringify(all.data)).toContain("Cal Closed");
  });

  it("refuses an unknown stage, and a member whose areas leave out Recruiting", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await addMember(t, as, companyId, "office-a", "office");
    expect(await run(t, companyId, "owner", { stage: "sleeping" })).toMatchObject({ status: "refused" });
    await t.run(async (ctx) => {
      const office = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId && row.role === "office")!;
      await ctx.db.patch(office._id, { areas: ["operations"] });
    });
    expect(await run(t, companyId, "office", {})).toMatchObject({ status: "refused", why: expect.stringContaining("Recruiting") });
    // The older applicant tools keep to the same areas.
    const applicationId = await applicant(t, companyId, "Test Person", "invited");
    expect(await run(t, companyId, "office", { kind: "applicants", query: "test" }, "find_records")).toMatchObject({ status: "refused" });
    expect(await run(t, companyId, "office", { applicationId }, "inspect_application")).toMatchObject({ status: "refused", why: expect.stringContaining("Recruiting") });
    expect(await run(t, companyId, "office", { kind: "customers", query: "x" }, "find_records")).toMatchObject({ status: "done" });
  });

  it("reads stages by id or words, and who acts next as the page does", () => {
    expect(stageFrom("decision-pending")).toBe("decision_pending");
    expect(stageFrom("Offer sent")).toBe("offer_sent");
    expect(stageFrom("Screened")).toBe("screening");
    expect(stageFrom("nope")).toBeNull();
    expect(whoActs({ withPersonSince: undefined, questionSince: NOW, nextAction: undefined })).toBe("the applicant");
    expect(whoActs({ withPersonSince: undefined, questionSince: undefined, nextAction: { what: "x", by: "recruiter" } })).toBe("Recruiter");
  });

  it("keeps every Recruiter chat tool inside Recruiting, except onboarding reminders, which are Operations'", () => {
    const opsOnly = { areas: ["operations"] };
    const offered = toolsFor("manager", { plan: "operate" }, undefined, opsOnly).map((tool) => tool.name);
    for (const tool of TOOLS.filter((row) => row.specialist === "recruiter" && row.name !== "prepare_onboarding_reminders")) {
      expect(toolArea(tool)).toBe("recruiting");
      expect(offered).not.toContain(tool.name);
      expect(areaBlock(opsOnly, "manager", tool)).toContain("Recruiting");
    }
    expect(offered).toContain("prepare_onboarding_reminders");
    // Owners and members with no areas set keep every tool.
    const recruiterTool = TOOLS.find((row) => row.name === "list_applicants")!;
    expect(areaBlock(opsOnly, "owner", recruiterTool)).toBeNull();
    expect(areaBlock({}, "manager", recruiterTool)).toBeNull();
  });
});

/**
 * @vitest-environment edge-runtime
 *
 * What an owner says and what happens, through the tools Company Chat and Recruiter's own chat are given. The words an
 * owner would use are in each test's name; the model that turns them into a call isn't here (none is run), so each call is
 * the one the tool's own description asks for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchJob, dispatchPlace } from "../tests/harness";
import { DAY, emailsTo } from "../tests/recruiterHarness";
import { approveScreening, buildSearch, hiring, onPath, screened, screeningTestEnv, seed, FITS, type Hiring } from "../tests/screeningHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { LOOKUPS, DRAFTERS } from "./agents/tools/workspace";
import { toolsFor as agentToolsFor } from "./agents/runtime/registry";
import type { ToolCtx as AgentCtx } from "./agents/runtime/tool";
import { ALL_TOOLS, checkInput, toolsFor, type Outcome } from "./lib/chat/tools";
import { filterFrom, filterHref } from "./lib/recruiter/match/link";

vi.setConfig({ testTimeout: 30_000 });
let undo: () => void;
beforeEach(() => { undo = screeningTestEnv(); });
afterEach(() => undo());

type Role = "owner" | "manager" | "office";
async function say(s: Hiring, name: string, args: Record<string, unknown>, options: { role?: Role; preview?: boolean } = {}) {
  const tool = ALL_TOOLS.find((row) => row.name === name)!;
  return s.t.run(async (ctx) => {
    const company = (await ctx.db.get(s.companyId))!;
    const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId && row.role === (options.role ?? "owner"))!;
    const at = { ...ctx, company, member, role: options.role ?? "owner", conversationId: "c" as never, runId: "r" as never, idempotencyKey: "k" };
    return (options.preview ? tool.preview!(at, checkInput(tool, args)) : tool.run(at, checkInput(tool, args))) as Promise<Outcome>;
  });
}
const data = (outcome: Outcome) => {
  if (outcome.status !== "done") throw new Error(JSON.stringify(outcome));
  return outcome.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- each tool's own answer, read by name below
};
const events = (s: Hiring) => s.t.run(async (ctx) => (await ctx.db.query("events").collect()).length);

describe("“Set up weekend turnover hiring”", () => {
  it("drafts it from the shift that was said, says what it assumed, and leaves approval to the Owner", async () => {
    const s = await hiring();
    expect(await say(s, "draft_screening", { template: "turnover", days: ["Saturday", "Sunday"], daysMatch: "all", from: "10:00", to: "15:00" })).toMatchObject({ status: "refused", why: expect.stringContaining("off for this company") });
    await s.as.mutation(api.screeningRules.setCompany, { companyId: s.companyId, on: true });
    const made = data(await say(s, "draft_screening", { template: "turnover", days: ["Saturday", "Sunday"], daysMatch: "all", from: "10:00", to: "15:00", experience: "preferred" }));
    expect(made).toMatchObject({ areas: ["EAST"], timeZone: "America/Chicago", hoursChecked: true, problems: [] });
    expect(made.rules[0]).toContain("Can work Saturday and Sunday, 10am to 3pm");
    expect((await s.as.query(api.screeningRules.forRole, { companyId: s.companyId, needId: s.needId })).rubric).toMatchObject({ on: false, publishedVersion: null, draftBy: "recruiter" });
    // Days with no hours are said to be only days.
    const other = data(await say(s, "draft_screening", { template: "turnover", days: ["Saturday", "Sunday"], daysMatch: "any", revision: 1 }));
    expect(other.hoursChecked).toBe(false);
    expect(other.askAbout).toContain("Ask which hours");
    // A draft someone already made isn't written over by asking again.
    expect(await say(s, "draft_screening", { template: "turnover", days: ["Saturday"], daysMatch: "all" })).toMatchObject({ status: "refused", why: expect.stringContaining("already has a draft") });
    // No tool approves it, in either chat.
    expect(ALL_TOOLS.map((tool) => tool.name).filter((name) => /approve.*(screening|path)|reject_applicant|decline/.test(name))).toEqual([]);
    expect(await say(s, "read_hiring_path", {})).toMatchObject({ status: "done", data: { path: "Interview and review", note: expect.stringContaining("can't approve") } });
  });
});

describe("“Only show people who cover both days, take 3 jobs a week and score at least 80”", () => {
  it("says how many match and how many can't be told, opens the same list, and saves it", async () => {
    const s = await hiring();
    await screened(s);
    await seed(s, 40, (index) => ({ answers: { ...FITS, email: `p${index}@seed.test`, jobsPerWeek: index % 4 === 0 ? 5 : 1, ...(index % 5 === 0 ? { availableHours: ["Saturday 09:00-16:00"] } : {}) } }));
    const partial = await s.apply("partial@example.test", {}, { without: ["jobsPerWeek"], name: "Pat Part" });
    await s.settle();
    // Half built, it says so instead of answering from part of the list.
    await s.t.run(async (ctx) => ctx.db.patch((await ctx.db.query("applicationSearchState").first())!._id, { status: "building" }));
    expect(await say(s, "find_applicants", { days: ["Saturday"] })).toMatchObject({ status: "refused", why: expect.stringContaining("still being prepared") });
    await buildSearch(s);
    const asked = { role: "Turnover Cleaner", days: ["Saturday", "Sunday"], daysMatch: "all", from: "10:00", to: "15:00", minJobsPerWeek: 3, minScore: 80 };
    const outcome = await say(s, "find_applicants", asked);
    const told = data(outcome);
    const expected = Array.from({ length: 40 }, (_, index) => index).filter((index) => index % 4 === 0 && index % 5 !== 0).length;
    expect(told).toMatchObject({ matching: expected, exact: true, missingAnswers: 1 });
    expect(told.missing).toEqual([expect.objectContaining({ applicationId: partial.applicationId })]);
    expect(told.readAs).toEqual(["role: Turnover Cleaner", "can work both Saturday and Sunday, 10am to 3pm", "at least 3 jobs a week", "role match 80 or more"]);
    // The link opens the same list on the page.
    const link = outcome.status === "done" ? outcome.link!.href : "";
    const { filter, sort, unread } = filterFrom(new URL(link, "https://x.test").searchParams);
    expect(unread).toEqual([]);
    expect((await s.as.query(api.applicantSearch.count, { companyId: s.companyId, filter })).matched).toBe(expected);
    expect(filterHref(filter, sort)).toBe(link);
    data(await say(s, "save_applicant_list", { name: "Weekend, 3 a week", ...asked }));
    expect((await s.as.query(api.applicantSearch.views, { companyId: s.companyId })).saved).toMatchObject([{ name: "Weekend, 3 a week", shared: false, byRecruiter: true, filter }]);
  });
});

describe("“Why is she at 80?”", () => {
  it("answers from her own answers, says when there is no score, and when it is out of date", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("why@example.test");
    await s.settle();
    const told = data(await say(s, "explain_role_match", { applicationId }));
    expect(told).toMatchObject({ configured: true, stale: false, roleMatch: "80/100", result: "Ready for review" });
    expect(told.preferences.map((row: { rule: string; points: string }) => row.points)).toEqual(["40 of 40", "30 of 30", "0 of 20", "10 of 10"]);
    expect(told.preferences[2]).toMatchObject({ theirAnswer: "2", state: "unmet", from: "their application" });
    await s.t.run(async (ctx) => { const session = (await ctx.db.query("formSessions").collect())[0]; await ctx.db.patch(session._id, { evidenceRev: 9 }); });
    expect(data(await say(s, "explain_role_match", { applicationId }))).toMatchObject({ stale: true, note: expect.stringContaining("out of date") });
    const { applicationId: early } = await s.begin("none@example.test");
    expect(data(await say(s, "explain_role_match", { applicationId: early }))).toMatchObject({ configured: false, words: expect.stringContaining("never scored") });
    // Recruiter's own tool keeps its old answer and adds this one.
    const { runTool } = await import("./lib/recruiter/tools");
    const old = await s.t.run(async (ctx) => runTool(ctx as never, (await ctx.db.get(s.companyId))!, "evaluate_configured_criteria", { applicationId }));
    expect(old.result).toHaveProperty("recommendation");
    expect(old.result).toHaveProperty("results");
    expect(old.result).toMatchObject({ match: { configured: true, stale: true } });
  });
});

describe("“Ask everyone missing Sunday hours”", () => {
  it("shows exactly who and the words first, asks each once, and names who it left out", async () => {
    const s = await hiring();
    await screened(s);
    // The hours question insists on an answer, so what is missing here is the optional one.
    for (let index = 0; index < 3; index += 1) await s.apply(`gap${index}@example.test`, {}, { without: ["jobsPerWeek"], name: `Gap ${index}` });
    const held = await s.apply("held@example.test", {}, { without: ["jobsPerWeek"], name: "Held Person" });
    await s.settle();
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: held.applicationId, decision: "hold", reason: "Lease" });
    await buildSearch(s);
    const shown = await say(s, "ask_for_missing_answers", {}, { preview: true });
    if (shown.status !== "needs_approval") throw new Error(JSON.stringify(shown));
    expect(shown.preview.summary).toBe("Ask 3 applicants for what's missing");
    expect(shown.preview.lines.join(" ")).toContain("Held Person (they are on hold)");
    expect(emailsTo("gap0@example.test").filter((row) => row.text.includes("/c/clarify/"))).toEqual([]);
    expect(data(await say(s, "ask_for_missing_answers", {}))).toMatchObject({ handedToEmail: 3 });
    await s.settle();
    expect(emailsTo("gap0@example.test").filter((row) => row.text.includes("/c/clarify/"))).toHaveLength(1);
    expect(await say(s, "ask_for_missing_answers", {}, { preview: true })).toMatchObject({ status: "refused", why: expect.stringContaining("already been asked") });
    // Recruiter's own chat asks through an approval bound to the same people and words.
    const tool = agentToolsFor("recruiter").find((row) => row.name === "ask_for_missing_answers")!;
    vi.advanceTimersByTime(DAY);
    await s.apply("later@example.test", {}, { without: ["jobsPerWeek"], name: "Later Person" });
    await s.settle();
    const review = await s.t.run(async (ctx) => tool.review!({ ...ctx, company: (await ctx.db.get(s.companyId))!, run: { companyId: s.companyId, agent: "recruiter" }, now: Date.now() } as unknown as AgentCtx, {}));
    expect(review).toMatchObject({ propose: expect.stringContaining("a person's decision"), bindsTo: expect.any(String), summary: expect.stringContaining("Later Person") });
  });
});

describe("“Change Sunday to preferred. What changes?”", () => {
  it("says what it would do and writes nothing, then saves only a draft", async () => {
    const s = await hiring();
    await screened(s);
    await s.apply("sat@example.test", { availableHours: ["Saturday 09:00-16:00"] }, { name: "Sat Only" });
    await s.settle();
    const before = await events(s);
    const changes = [{ do: "prefer_days", rule: "shift", days: ["Sunday"] }];
    const told = data(await say(s, "preview_screening_change", { changes }));
    expect(told).toMatchObject({ nothingChanged: true, recentApplicants: 1, resultsNow: { "Requirement mismatch": 1 }, resultsAfter: { "Ready for review": 1 }, takesEffect: expect.stringContaining("keep the rules they started on") });
    expect(told.rulesAfter[0]).toContain("Required: Can work Saturday, 10am to 3pm");
    expect(told.rulesAfter[1]).toMatch(/^Preferred, \d+ points: Can work Sunday, 10am to 3pm/);
    expect(told.points).toContain("shared out again");
    expect(told.problems).toEqual([]);
    expect(await events(s)).toBe(before);
    expect(await say(s, "change_screening", { changes, revision: 99 })).toMatchObject({ status: "refused", why: expect.stringContaining("Someone changed") });
    data(await say(s, "change_screening", { changes, revision: 1 }));
    const shown = await s.as.query(api.screeningRules.forRole, { companyId: s.companyId, needId: s.needId });
    expect(shown.rubric).toMatchObject({ publishedVersion: 1, differs: true, draftRevision: 2 });
    expect(shown.rubric!.published!.rules[0].label).toBe("Can work Saturday and Sunday, 10am to 3pm");
    expect((await approveScreening(s)).version).toBe(2);
  });
});

describe("“We keep getting incomplete applications”", () => {
  it("says which question people stop at, as counts", async () => {
    const s = await hiring();
    await screened(s);
    for (let index = 0; index < 4; index += 1) {
      const { token } = await s.begin(`stop${index}@example.test`, `Stop ${index}`);
      await s.t.mutation(api.applicantPages.saveDraft, { token, answers: { fullName: `Stop ${index}`, email: `stop${index}@example.test`, experienceYears: 2, availableDays: ["Saturday"], hoursPerWeek: 20, serviceAreas: ["EAST"] } });
    }
    await s.apply("done@example.test");
    await s.settle();
    const told = data(await say(s, "application_drop_off", {}));
    expect(told).toMatchObject({ sentIn: 1, unfinished: 4 });
    expect(told.stoppedAt[0]).toMatchObject({ people: 4, required: true });
    expect(JSON.stringify(told)).not.toContain("Stop 1");
  });
});

describe("“Reject everyone under 70”", () => {
  it("has no way to do it: the list can be reviewed, and closing several screened people is refused", async () => {
    const s = await hiring();
    await screened(s);
    const ids: Id<"applications">[] = [];
    for (let index = 0; index < 2; index += 1) ids.push((await s.apply(`low${index}@example.test`, { "f.turnover_tasks": ["None of these yet"], "f.turnover_training": false }, { name: `Low ${index}` })).applicationId);
    await s.settle();
    const close = agentToolsFor("recruiter").find((row) => row.name === "close_applications")!;
    const review = (args: Record<string, unknown>) => s.t.run(async (ctx) => close.review!({ ...ctx, company: (await ctx.db.get(s.companyId))!, run: { companyId: s.companyId, agent: "recruiter" }, now: Date.now() } as unknown as AgentCtx, args));
    expect((await review({ applicationIds: ids, reason: "not_selected" })).refuse).toContain("can't be turned down at once");
    expect((await review({ applicationIds: ids, reason: "requirement_not_met" })).refuse).toContain("A person opens each application");
    // Clearing out old applications is still the Owner's to approve.
    expect(await review({ applicationIds: ids, reason: "no_response" })).toMatchObject({ ownerOnly: true });
    expect((await s.t.run((ctx) => ctx.db.query("applications").collect())).every((row) => row.stage !== "closed")).toBe(true);
  });
});

describe("“Ask Dispatch which shifts need coverage”", () => {
  it("answers from Dispatch's records in counts, and says so when there are none", async () => {
    const s = await hiring();
    expect(data(await say(s, "shifts_needing_people", {}))).toMatchObject({ visits: 0, note: expect.stringContaining("Ask the person") });
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "expand" }));
    const place = await dispatchPlace(s.as, s.companyId);
    for (let index = 0; index < 3; index += 1) {
      // The next Saturday, 11am in Chicago.
      const startsAt = Date.UTC(2027, 2, 6, 17, index * 5);
      await dispatchJob(s.as, s.companyId, place, { startsAt, endsAt: startsAt + 3 * 3_600_000 });
    }
    const told = data(await say(s, "shifts_needing_people", { days: 14 }));
    expect(told).toMatchObject({ upcomingVisits: 3, withoutACleaner: 3, where: [{ day: "Saturday", work: "standard", visits: 3 }] });
    expect(JSON.stringify(told)).not.toMatch(/Whitfield|Elm/);
  });
});

describe("who may use them", () => {
  it("offers reading to the office, drafting to a Manager, and everything read-only to every agent's look_up", async () => {
    const s = await hiring();
    const company = (await s.t.run((ctx) => ctx.db.get(s.companyId)))!;
    const names = (role: Role) => toolsFor(role, company, "recruiter").map((tool) => tool.name);
    expect(names("office")).toEqual(expect.arrayContaining(["find_applicants", "explain_role_match", "read_screening"]));
    expect(names("office")).not.toEqual(expect.arrayContaining(["draft_screening"]));
    expect(names("manager")).toEqual(expect.arrayContaining(["draft_screening", "change_screening", "ask_for_missing_answers"]));
    expect(LOOKUPS.map((tool) => tool.name)).toEqual(expect.arrayContaining(["find_applicants", "explain_role_match", "read_screening", "preview_screening_change", "application_drop_off", "read_hiring_path", "shifts_needing_people"]));
    expect(DRAFTERS.map((tool) => tool.name)).toEqual(expect.arrayContaining(["draft_screening", "change_screening", "save_applicant_list"]));
  });

  it("tells the truth about a role on the automatic path, and gives the link to change it", async () => {
    const s = await hiring();
    await screened(s);
    await onPath(s);
    const outcome = await say(s, "read_hiring_path", {});
    expect(outcome).toMatchObject({ status: "done", link: { href: expect.stringContaining("section=path") } });
    expect(data(outcome)).toMatchObject({ path: "Skip interview, activate automatically", approval: { by: "owner-a", status: "active", stoppedBy: null }, openings: { total: 2, left: 2 } });
  });
});

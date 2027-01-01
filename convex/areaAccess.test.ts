/**
 * @vitest-environment edge-runtime
 *
 * What someone may do in the areas the Owner gave them (convex/lib/areas.ts), when day-to-day work isn't one of them:
 * they can look at clients and visits, and change nothing there, whichever way they ask.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { company, person, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { availability } from "./agents/chat/start";
import { type Area, areasFor, EVERYTHING, JOBS, jobOf, LOOK_ONLY_WORDS, memberMayChange, partsOf } from "./lib/areas";
import { toolsFor } from "./lib/chat/tools";

const NOW = Date.now();
const HOUR = 3_600_000;

async function team(areas: Area[] | null, role: "manager" | "office" = "manager") {
  const t = start();
  const { as: owner, companyId } = await company(t, "owner_a", "Bright Homes");
  const memberId = await t.run((ctx) => ctx.db.insert("members", { companyId, userId: "person_a", userIssuer: "https://clerk.selestial.test", email: "person_a@example.com", name: "Dana", role, status: "active", createdAt: NOW }));
  if (areas) await owner.mutation(api.members.setAreas, { companyId, memberId, areas });
  const { customerId, jobId } = await t.run(async (ctx) => {
    const customerId = await ctx.db.insert("customers", { companyId, name: "Pat Lee", kind: "home", status: "active", createdAt: NOW });
    const propertyId = await ctx.db.insert("properties", { companyId, customerId, address: { line1: "1 Test Street", city: "Austin", region: "TX", postalCode: "78701" }, kind: "home", status: "active", createdAt: NOW });
    const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "Visit", requiredSkills: [], startsAt: NOW + HOUR, endsAt: NOW + 2 * HOUR, status: "scheduled", createdAt: NOW });
    return { customerId, jobId };
  });
  return { t, owner, companyId, memberId, customerId, jobId, as: t.withIdentity(person("person_a")) };
}
const task = (s: Awaited<ReturnType<typeof team>>, agent: "dispatch" | "recruiter"): Promise<Id<"tasks">> =>
  s.owner.mutation(api.tasks.create, { companyId: s.companyId, agent, title: "Look at this", nextAction: "Look", dueAt: NOW + HOUR, completionCondition: "Looked at" });

describe("someone without day-to-day work", () => {
  it("looks at clients and visits, and changes neither", async () => {
    const s = await team(["reporting"]);
    const { companyId, customerId, jobId, as } = s;
    expect(await as.query(api.jobs.list, { companyId, from: 0, to: NOW + 48 * HOUR })).toHaveLength(1);
    expect(await as.query(api.customers.get, { companyId, customerId })).toMatchObject({ customer: { name: "Pat Lee" } });
    expect(await refusal(as.mutation(api.customers.update, { companyId, customerId, name: "Someone else" }))).toBe(LOOK_ONLY_WORDS);
    expect(await refusal(as.mutation(api.jobs.cancel, { companyId, jobId, reason: "No longer needed" }))).toBe(LOOK_ONLY_WORDS);
    // A Manager's changes are refused the same way.
    expect(await refusal(as.mutation(api.cleaners.create, { companyId, name: "New", engagement: "contractor", skills: [], serviceAreas: [] } as never))).toBe(LOOK_ONLY_WORDS);
    expect(await s.t.run(async (ctx) => [(await ctx.db.get(customerId))!.name, (await ctx.db.get(jobId))!.status])).toEqual(["Pat Lee", "scheduled"]);
    // Their own areas still open, and one they weren't given doesn't.
    await as.query(api.performance.goals, { companyId } as never);
    expect(await refusal(as.query(api.applications.list, { companyId }))).toMatch(/doesn't include Hiring/);
    // What is their own stays theirs.
    await as.mutation(api.notifications.markAllRead, { companyId });
    // Given back, it works on the next call.
    await s.owner.mutation(api.members.setAreas, { companyId, memberId: s.memberId, areas: null });
    await as.mutation(api.customers.update, { companyId, customerId, name: "Pat Leigh" });
  });

  it("acts on Recruiter's tasks when hiring is their work, and on nobody else's", async () => {
    const s = await team(["recruiting"], "office");
    const [hiring, visits] = [await task(s, "recruiter"), await task(s, "dispatch")];
    await s.as.mutation(api.tasks.complete, { companyId: s.companyId, taskId: hiring, outcome: "Done" });
    expect(await refusal(s.as.mutation(api.tasks.complete, { companyId: s.companyId, taskId: visits, outcome: "Done" }))).toBe(LOOK_ONLY_WORDS);
    expect(await refusal(s.as.mutation(api.tasks.create, { companyId: s.companyId, agent: "dispatch", title: "Move it", nextAction: "Move", dueAt: NOW + HOUR, completionCondition: "Moved" }))).toBe(LOOK_ONLY_WORDS);
  });

  it("can't have an agent or Company Chat do it for them", async () => {
    const s = await team(["reporting"]);
    const access = await s.t.run(async (ctx) => ({ member: (await ctx.db.get(s.memberId))!, company: (await ctx.db.get(s.companyId))!, role: "manager" as const, companyId: s.companyId }));
    expect(await s.t.run((ctx) => availability(ctx, access, "dispatch"))).toEqual({ ok: false, why: LOOK_ONLY_WORDS });
    const offered = toolsFor("manager", access.company, undefined, access.member);
    expect(offered.map((tool) => tool.name)).toEqual(expect.arrayContaining(["list_jobs", "save_draft", "explain_cleaner_score"]));
    expect(offered.filter((tool) => (tool.kind === "write" || tool.kind === "draft") && !tool.anyArea).map((tool) => tool.name)).toEqual([]);
    expect(offered.map((tool) => tool.name)).not.toContain("agent_permissions");
  });

  it("a dispatcher changes visits as before, and doesn't see applicants", async () => {
    const s = await team(["operations"], "office");
    await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId: s.customerId, name: "Pat Leigh" });
    expect(await refusal(s.as.query(api.applications.list, { companyId: s.companyId }))).toMatch(/doesn't include Hiring/);
  });
});

it("giving someone more access needs the Owner's recent sign-in; taking it away never does", async () => {
  const s = await team(["finance"]);
  const stale = s.t.withIdentity(person("owner_a", { fva: [45, -1] }));
  expect(await refusal(stale.mutation(api.members.setAreas, { companyId: s.companyId, memberId: s.memberId, areas: ["finance", "operations"] }))).toMatch(/confirm it's you/);
  expect(await refusal(stale.mutation(api.members.setAreas, { companyId: s.companyId, memberId: s.memberId, areas: null }))).toMatch(/confirm it's you/);
  await s.owner.mutation(api.members.setAreas, { companyId: s.companyId, memberId: s.memberId, areas: null });
  await stale.mutation(api.members.setAreas, { companyId: s.companyId, memberId: s.memberId, areas: ["reporting"] });
});

it("finds the job a set of areas is, and says when it is none", () => {
  for (const job of JOBS) expect(jobOf(areasFor(job.parts)?.reverse())).toBe(job.id);
  expect(areasFor(["reporting", "operations", "recruiting"])).toBeNull();
  // Day-to-day pages read what agents may do, so it always comes along. Revenue never does: it is given by name.
  expect(partsOf(null)).toEqual([...EVERYTHING]);
  expect(areasFor(["operations", "recruiting", "finance", "reporting"])).toEqual(["operations", "recruiting", "finance", "reporting", "admin"]);
  expect(areasFor(["operations"])).toEqual(["operations", "admin"]);
  expect(jobOf(["operations", "recruiting", "admin"])).toBeNull();
  expect(partsOf(["operations", "recruiting", "admin"])).toEqual(["operations", "recruiting"]);
  expect(memberMayChange({ areas: ["finance"] }, "owner", undefined)).toBe(true);
});

/** Changes open to everyone whatever their areas. Adding one is a decision: it must be the person's own, only read, or judge the area itself. */
const OPEN: Record<string, string> = {
  agentChat: "openFeed read registerUpload remove rename send setPinned stop uploadUrl",
  agentCollabWork: "addNote answer cancel followUp pause",
  agreementFiles: "downloadUrl",
  agreementSigning: "signedDownload",
  approvals: "decide decideMany",
  chat: "decideStep registerUpload remove rename retry send setArchived setModel setPinned stop uploadUrl",
  chatArtifacts: "create save setState",
  clientFailures: "askForHelp report",
  clients: "prepareDirectory",
  commercialReading: "recordingUrl",
  companyAgreements: "exportVersion",
  drafts: "clear save",
  fileChecks: "retry",
  inbox: "heartbeat leave markRead",
  knowledgeBase: "start",
  managedEmail: "markRead openAttachment",
  mcpAccess: "connect createToken disconnect revokeToken",
  members: "acceptOwnership",
  notifications: "clearBlock markAllRead markRead setEmail setProductNews setText setTextQuiet",
  onboarding: "record",
  releaseFeed: "begin seen",
  supportAssistant: "ask escalate feedback prepareEscalation stop",
  supportEmailAgent: "askForPerson setCheckIns",
  supportHealth: "checkAgain",
  supportRequests: "addAttachment confirmResolved create discardDraft fromIssue markSeen removeAttachment reply saveDraft uploadUrl",
  tasks: "cancel closeMany complete create escalate setNextAction wait",
  trust: "dismissDocumentNotice",
  tutorials: "markStep reportOutdated track welcomeShown",
  waitlist: "joinFromApp",
};

it("lists every change that is open without day-to-day work", () => {
  const dir = join(process.cwd(), "convex");
  const found = readdirSync(dir)
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .flatMap((file) => [...readFileSync(join(dir, file), "utf8").matchAll(/^export const (\w+) = \w+\(\{((?:\n {2}.*)*?)\n {2}(?:args|handler):/gm)].filter((match) => match[2].includes("anyArea: true")).map((match) => `${file.slice(0, -3)}.${match[1]}`));
  expect(found.sort()).toEqual(Object.entries(OPEN).flatMap(([module, names]) => names.split(" ").map((name) => `${module}.${name}`)).sort());
});

#!/usr/bin/env node
/**
 * The UX redesign's journeys (docs/ux-redesign), signed in with real tokens against a real Convex runtime.
 * Same rules and set-up as tests/backend/journeys.mjs: Clerk's DEVELOPMENT instance only, a throwaway backend
 * on this machine only, no provider keys, so nothing is sent to anyone.
 *
 *   node tests/backend/journeys.mjs --configure     (once, sets the backend's sign-in issuer)
 *   node tests/backend/redesign-journeys.mjs
 *
 * Not covered here, and why: a Recruiter-only plan is written only from the billing provider's record
 * (convex/billing.ts storeAccount), which a throwaway backend has no key for. Its setup rules are proved in
 * convex/setup.test.ts; adding a way to set a plan without billing would be a backdoor in production code.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

import { ConvexHttpClient } from "convex/browser";

import { testedSha } from "../../scripts/journey-evidence.mjs";
import { assertDevelopment, claimsOf, removeTestPeople, testPerson } from "./clerk-dev.mjs";

const URL_ = process.env.CONVEX_SELF_HOSTED_URL?.trim() ?? "";
if (!["127.0.0.1", "localhost", "::1"].includes(new URL(URL_ || "http://invalid").hostname)) throw new Error("Set CONVEX_SELF_HOSTED_URL to a backend on this machine.");

const results = [];
async function check(name, work) {
  const started = Date.now();
  try {
    const detail = await work();
    results.push({ name, ok: true, ms: Date.now() - started, detail: detail ?? null });
    console.log(`  ok    ${name}`);
  } catch (error) {
    results.push({ name, ok: false, ms: Date.now() - started, detail: error instanceof Error ? error.message : String(error) });
    console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.message : String(error)}`);
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message);
}
async function refused(promise) {
  try {
    await promise;
  } catch (error) {
    return typeof error?.data?.message === "string" ? error.data.message : String(error?.message ?? error);
  }
  throw new Error("expected a refusal, but the call succeeded");
}
function as(who) {
  const call = async (kind, name, args) => {
    const client = new ConvexHttpClient(URL_);
    client.setAuth(await who.token());
    return client[kind](name, args ?? {});
  };
  return { query: (name, args) => call("query", name, args), mutation: (name, args) => call("mutation", name, args), action: (name, args) => call("action", name, args) };
}
/** The runtime drops `fva` from the identity. Inviting a Manager needs the Owner to confirm the session first. */
async function confirmSignIn(who) {
  const token = await who.token();
  const fva = claimsOf(token).fva;
  const client = new ConvexHttpClient(URL_);
  client.setAuth(token);
  const answer = await client.action("signInFactors:confirm", { token });
  expect(answer?.recorded === true, `sign-in factors were not recorded: ${JSON.stringify(answer)} fva=${JSON.stringify(fva)}`);
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  await assertDevelopment();
  const owner = await testPerson("rd-owner");
  const office = await testPerson("rd-office");
  const manager = await testPerson("rd-manager");
  console.log(`Redesign journeys against ${URL_}\n`);

  let companyId;
  let revision = 0;
  const O = as(owner);

  await check("a new owner is taken to setup, offered every first outcome (no verified plan), and Home's plan scope agrees", async () => {
    companyId = await O.mutation("companies:create", { acceptTerms: (await new ConvexHttpClient(URL_).query("agreements:currentTerms", {})).documentId, name: "Redesign Cleaning", timezone: "America/Chicago", setupKey: `rd-${Date.now()}` });
    const state = await O.query("setup:state", { companyId });
    expect(state.required === true && state.setup.step === "outcome", `setup did not start on the outcome: ${JSON.stringify({ required: state.required, step: state.setup?.step })}`);
    expect(state.scope.recruiterOnly === false && JSON.stringify(state.scope.outcomes) === JSON.stringify(["sales", "pricing", "booking", "recruiter", "dispatch", "retention", "marketing", "prospector", "care", "quality"]), `scope was ${JSON.stringify(state.scope)}`);
    expect((await O.query("billing:planScope", { companyId })).recruiterOnly === false, "Home would hide operations from a company without a Recruiter-only plan");
    return state.scope;
  });

  const permissionsBefore = await O.query("permissions:list", { companyId }).catch(() => null);

  await check("a full-platform owner starts with recruiting: progress saves per step and an older tab is refused", async () => {
    ({ revision } = await O.mutation("setup:save", { companyId, expectedRevision: revision, step: "essentials", priority: "recruiter", secondary: [] }));
    ({ revision } = await O.mutation("setup:save", { companyId, expectedRevision: revision, step: "context", methods: ["manual"], facts: { "company.location": "Austin, TX", "services.categories": ["residential"] } }));
    expect(/changed somewhere else/i.test(await refused(O.mutation("setup:save", { companyId, expectedRevision: revision - 1, step: "outcome", priority: "sales" }))), "a save from an older tab was not refused");
    const questions = await O.query("setup:questions", { companyId });
    const ids = questions.questions.map((row) => row.id);
    expect(ids.every((id) => id.startsWith("hiring.") || id.startsWith("workforce.")), `recruiting asked non-hiring questions: ${ids.join(", ")}`);
    return { asked: ids, stillNeeded: questions.stillNeeded };
  });

  await check("an existing owner keeps their progress: Save and exit opens the workspace, and setup still holds their step and answers", async () => {
    ({ revision } = await O.mutation("setup:save", { companyId, expectedRevision: revision, step: "context", answers: { "hiring.now": "now" }, facts: { "workforce.arrangement": ["contractors"] } }));
    const before = (await O.query("setup:state", { companyId })).setup;
    await O.mutation("setup:exit", { companyId });
    const back = await O.query("setup:state", { companyId });
    // Save and exit lets the owner into the workspace (Home's checklist brings them back); what they chose and
    // answered is not touched.
    expect(back.required === false && back.setup.step === before.step && back.setup.priority === "recruiter" && back.setup.answers["hiring.now"] === "now", `progress changed after leaving: ${JSON.stringify({ required: back.required, step: back.setup.step, priority: back.setup.priority, answers: back.setup.answers })}`);
    expect(back.setup.exitedAt !== null, "leaving was not recorded, so coming back would not offer to resume");
    expect(back.facts["workforce.arrangement"]?.state === "confirmed", "a stated fact was not kept as confirmed");
    revision = back.setup.revision;
  });

  let plan;
  await check("Build starts real work and ends with a plan read from stored states, with credits and a missing connection named", async () => {
    revision = (await O.query("setup:state", { companyId })).setup.revision;
    await O.mutation("setup:build", { companyId, expectedRevision: revision });
    let status;
    for (let i = 0; i < 20; i++) {
      status = await O.query("setup:buildStatus", { companyId });
      if (status?.started && status.counts.preparing === 0) break;
      await wait(1500);
    }
    expect(status?.started === true, "the build did not start");
    plan = status.plan;
    // Every build item appears once; a missing connection (no build item of its own) is listed besides them.
    const listed = [...plan.working, ...plan.forReview, ...plan.needs.filter((row) => row.title !== "Hiring inbox").map((row) => row.title), ...plan.failed];
    expect(listed.length === status.counts.total - status.counts.published - status.counts.notAvailable, `the plan lists ${listed.length} of ${status.counts.total} items`);
    expect(new Set(listed).size === listed.length, "an item is listed twice in the plan");
    expect(status.allowance === null || typeof status.allowance.words === "string", "the credit allowance has no words");
    for (const row of plan.needs) expect(typeof row.words === "string" && row.words.length > 0, `"${row.title}" needs something but says nothing`);
    // No hiring inbox is connected in this company: the plan names it, with the step to connect it, and the
    // rest of the build still ran (the missing connection blocks nothing else).
    const inbox = plan.needs.find((row) => row.title === "Hiring inbox");
    expect(inbox?.action?.href === "/app/agents/recruiter/hiring-setup#inbox", `the missing hiring inbox is not named with its next step: ${JSON.stringify(plan.needs)}`);
    expect(plan.forReview.length + plan.working.length > 0, "the missing inbox stopped the rest of the build");
    return { counts: status.counts, plan, allowance: status.allowance };
  });

  await check("finishing setup grants no new authority: every agent permission is as it was before Build", async () => {
    const after = await O.query("permissions:list", { companyId });
    expect(JSON.stringify(after) === JSON.stringify(permissionsBefore), "permissions changed during setup");
  });

  await check("Home's sections read signed in: decisions, agent work and recent activity, each tied to a record", async () => {
    const now = Date.now();
    const decisions = await O.query("overview:decisions", { companyId, asOf: now });
    const team = await O.query("overview:team", { companyId });
    const activity = await O.query("details:activity", { companyId, asOf: now, limit: 12 });
    expect(Array.isArray(decisions) && Array.isArray(team.departments) && Array.isArray(activity), "a Home section did not load");
    for (const row of decisions) expect(row.ref?.id && row.ref?.kind, "a decision has no record to open");
    for (const line of team.departments.flatMap((d) => d.agents.flatMap((a) => a.lines))) expect(line.taskId, "an in-progress line has no task to open");
    return { decisions: decisions.length, lines: team.departments.flatMap((d) => d.agents.flatMap((a) => a.lines)).length, activity: activity.length };
  });

  let applicationId;
  let needId;
  await check("the owner can find an applicant, and see their stage and next step", async () => {
    const needs = await O.query("hiringNeeds:list", { companyId });
    needId =
      needs[0]?._id ??
      needs[0]?.needId ??
      (await O.mutation("hiringNeeds:create", { companyId, title: "House Cleaner", responsibilities: "Clean homes to our checklist.", location: "Austin, TX", requiredAvailability: "Weekdays", engagement: "contractor", openings: 1 }));
    await O.mutation("applications:addManually", { companyId, needId, name: "Jordan Journey", email: `jordan-${Date.now()}+clerk_test@example.com` });
    const rows = await O.query("applications:list", { companyId });
    const row = rows.find((r) => r.name === "Jordan Journey");
    expect(row, "the added applicant is not in the list");
    applicationId = row.applicationId;
    const detail = await O.query("applications:get", { companyId, applicationId });
    expect(detail && typeof detail.stage === "string", "the applicant has no stage");
    return { stage: row.stage, next: detail.nextAction ?? detail.next ?? null };
  });

  await check("a hiring offer can't be drafted until a person decides to offer", async () => {
    expect(applicationId, "no applicant to try it on");
    const why = await refused(O.mutation("hiringOffers:draft", { companyId, applicationId, startConditions: "Start next week.", expectations: "Follow the checklist." }));
    expect(/decid|offer|person/i.test(why), `refused for an unexpected reason: ${why}`);
    return why;
  });

  await check("a restricted user is refused: Office can't change setup, build, add applicants or read applicant documents", async () => {
    const { invitationId } = await O.mutation("invitations:create", { companyId, email: office.email, name: "Office", role: "office" });
    const { token } = await O.mutation("invitations:link", { companyId, invitationId });
    expect((await as(office).mutation("invitations:accept", { token })).status === "joined", "office did not join");
    await confirmSignIn(owner);
    const { invitationId: mId } = await O.mutation("invitations:create", { companyId, email: manager.email, name: "Manager", role: "manager" });
    const { token: mToken } = await O.mutation("invitations:link", { companyId, invitationId: mId });
    expect((await as(manager).mutation("invitations:accept", { token: mToken })).status === "joined", "manager did not join");
    const state = await as(office).query("setup:state", { companyId });
    expect(state.required === false && state.canEdit === false, "Office would be sent to setup or allowed to edit it");
    const notAllowed = (words) => /not allowed|not found|owner|manager/i.test(words);
    expect(notAllowed(await refused(as(office).mutation("setup:save", { companyId, expectedRevision: 0, step: "outcome" }))), "Office saved setup");
    expect(notAllowed(await refused(as(manager).mutation("setup:build", { companyId }))), "a Manager built the workspace");
    expect(notAllowed(await refused(as(office).mutation("applications:addManually", { companyId, needId, name: "N", email: "n+clerk_test@example.com" }))), "Office added an applicant");
    // A Manager reads the same brief, so the refusal is the role and not a bad request.
    await as(manager).query("applicantBriefs:forApplication", { companyId, applicationId });
    expect(notAllowed(await refused(as(office).query("applicantBriefs:forApplication", { companyId, applicationId }))), "Office read applicant documents");
  });

  await removeTestPeople();
  const failed = results.filter((row) => !row.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  // The evidence the release depends on (scripts/journey-evidence.mjs): which commit, when, and that it finished.
  const sha = testedSha(process.env, () => spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout);
  if (process.env.REDESIGN_JOURNEYS_REPORT) writeFileSync(process.env.REDESIGN_JOURNEYS_REPORT, JSON.stringify({ kind: "redesign-journeys", sha, at: new Date().toISOString(), complete: true, results }, null, 2));
  process.exit(failed ? 1 : 0);
}

main().catch(async (error) => {
  await removeTestPeople();
  console.error(`Setup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

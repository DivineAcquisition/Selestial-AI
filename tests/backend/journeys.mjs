#!/usr/bin/env node
/**
 * Backend journeys: real sign-in tokens against a real Convex runtime.
 *
 * What is real: Clerk's development instance issues every token (signature, issuer, audience, `fva`), and a
 * self-hosted Convex backend runs the deployed functions, scheduler and HTTP routes exactly as production
 * would. What is not: no provider key is set, so nothing reaches Stripe, Autumn, Telnyx, Resend or Google,
 * and the backend is not production by name (convex/lib/environment.ts), so it sends to nobody. Provider
 * behaviour (duplicates, out-of-order events, 429s, lost answers) is proved with simulated providers in the
 * convex-test suite; provider sandboxes are a separate acceptance run (docs/launch/release-checks.md).
 *
 * The backend must be throwaway and on this machine:
 *   CONVEX_SELF_HOSTED_URL        http://127.0.0.1:3210 (refused unless loopback)
 *   CONVEX_SELF_HOSTED_ADMIN_KEY  its admin key
 *   CONVEX_SELF_HOSTED_SITE_URL   optional, default: the URL with port 3211
 *   CLERK_SECRET_KEY              the development instance's key (or CLERK_E2E_PROXY=1, see clerk-dev.mjs)
 *   BACKEND_JOURNEYS_REPORT       optional path for a JSON record of every check
 *
 * Run (after `npx convex deploy` to that backend):  node tests/backend/journeys.mjs --configure
 * `--configure` sets the backend's own settings first (sign-in issuer, link secret, support access on).
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

import { ConvexHttpClient } from "convex/browser";

import { testedSha } from "../../scripts/journey-evidence.mjs";
import { assertDevelopment, claimsOf, removeTestPeople, testPerson } from "./clerk-dev.mjs";
import { lostDispute } from "./lost-dispute.mjs";

const URL_ = process.env.CONVEX_SELF_HOSTED_URL?.trim() ?? "";
const ADMIN_KEY = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY?.trim() ?? "";
const SITE = process.env.CONVEX_SELF_HOSTED_SITE_URL?.trim() || URL_.replace(/:3210\b/, ":3211");

function assertThrowaway() {
  let host;
  try {
    host = new URL(URL_).hostname;
  } catch {
    throw new Error("Set CONVEX_SELF_HOSTED_URL to the throwaway backend's address.");
  }
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) throw new Error(`Refusing ${host}: backend journeys run only against a backend on this machine.`);
  if (!ADMIN_KEY) throw new Error("Set CONVEX_SELF_HOSTED_ADMIN_KEY.");
}

// ── A small reporter ─────────────────────────────────────────────────────────────────────────────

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
/** The words of a refusal, or throws if the call succeeded. */
async function refused(promise) {
  try {
    await promise;
  } catch (error) {
    const data = error?.data;
    return typeof data?.message === "string" ? data.message : String(error?.message ?? error);
  }
  throw new Error("expected a refusal, but the call succeeded");
}

/** The Terms in force: a company is created only with the Owner's agreement to them (convex/companies.ts). */
let terms;
async function termsId() {
  terms ??= (await new ConvexHttpClient(URL_).query("agreements:currentTerms", {})).documentId;
  return terms;
}

// ── Talking to the backend as a person ───────────────────────────────────────────────────────────

/** A client signed in as this person, with a fresh token per call (Clerk's tokens last a minute). */
function as(who) {
  const call = async (kind, name, args) => {
    const client = new ConvexHttpClient(URL_);
    if (who) client.setAuth(await who.token());
    return client[kind](name, args ?? {});
  };
  return { query: (name, args) => call("query", name, args), mutation: (name, args) => call("mutation", name, args), action: (name, args) => call("action", name, args) };
}
/** The backend's own console (admin key): only for setting up staff, as `npx convex run` would. */
function admin() {
  const client = new ConvexHttpClient(URL_);
  client.setAdminAuth(ADMIN_KEY);
  return client;
}

function setEnv(name, value) {
  const result = spawnSync("npx", ["convex", "env", "set", name, value], { encoding: "utf8", env: { ...process.env, CONVEX_DEPLOY_KEY: "", CONVEX_DEPLOYMENT: "" } });
  if (result.status !== 0) throw new Error(`Could not set ${name} on the backend: ${(result.stderr || result.stdout).trim().split("\n").pop()}`);
}

// ── The journeys ─────────────────────────────────────────────────────────────────────────────────

async function main() {
  assertThrowaway();
  await assertDevelopment();
  const owner = await testPerson("owner", { signsIn: true });
  const ownerClaims = claimsOf(await owner.token());

  if (process.argv.includes("--configure")) {
    // The backend trusts exactly this development instance, signs invitation links with a throwaway secret,
    // and has support sessions on so their refusals can be checked. TEST_RECIPIENTS stays unset: it sends to nobody.
    setEnv("CLERK_JWT_ISSUER_DOMAIN", ownerClaims.iss);
    setEnv("ACTION_LINK_SECRET", randomBytes(32).toString("hex"));
    setEnv("SUPPORT_ACCESS", "on");
    // Settings reach functions on their next run; give the backend a moment.
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }

  console.log(`Backend journeys against ${URL_} (sign-in: ${ownerClaims.iss})\n`);

  await check("the backend is a throwaway, and its public health answer carries no detail", async () => {
    const response = await fetch(`${SITE}/health`);
    const body = await response.json();
    expect([200, 503].includes(response.status), `/health answered ${response.status}`);
    const extra = Object.keys(body).filter((key) => !["ok", "reasons"].includes(key));
    expect(extra.length === 0, `/health returned extra fields: ${extra.join(", ")}`);
    expect((body.reasons ?? []).every((reason) => /^[a-z_]+$/.test(reason)), "/health reasons must be codes only");
    return { status: response.status, body };
  });

  await check("the session token carries the record's claims and fva; the old template has no fva", async () => {
    const template = claimsOf(await owner.templateToken());
    expect(ownerClaims.aud === "convex" && ownerClaims.email && ownerClaims.email_verified === true, "session token lacks aud, email or email_verified");
    expect(Array.isArray(ownerClaims.fva), "session token lacks fva");
    expect(!("fva" in template), "the template unexpectedly carries fva; the client could go back to it");
    return { sessionClaims: Object.keys(ownerClaims).sort(), templateClaims: Object.keys(template).sort() };
  });

  await check("a caller who is not signed in is told nothing", async () => {
    expect(/not found/i.test(await refused(as(null).query("companies:mine"))), "an unsigned call was answered");
  });

  let companyId;
  await check("a signed-in owner creates a company once, even when the request is sent twice", async () => {
    const setupKey = `journey-${Date.now()}`;
    companyId = await as(owner).mutation("companies:create", { acceptTerms: await termsId(), name: "Journey Cleaning", timezone: "America/Chicago", setupKey });
    const again = await as(owner).mutation("companies:create", { acceptTerms: await termsId(), name: "Journey Cleaning", timezone: "America/Chicago", setupKey });
    expect(again === companyId, "a retried create made a second company");
    const mine = await as(owner).query("companies:mine");
    expect(mine.filter((row) => (row.companyId ?? row._id ?? row.id) === companyId).length === 1, "companies:mine does not list the company once");
    return { companyId };
  });

  const manager = await testPerson("manager");
  const office = await testPerson("office");
  const invite = async (who, role) => {
    const { invitationId } = await as(owner).mutation("invitations:create", { companyId, email: who.email, name: who.label, role });
    const { token } = await as(owner).mutation("invitations:link", { companyId, invitationId });
    expect(token, "the owner could not get the invitation link");
    return token;
  };

  await check("inviting a Manager needs the Owner's sign-in confirmed: refused before, allowed after", async () => {
    // This runtime drops `fva` from the identity, so nothing is known of the sign-in until the session confirms it, as the app does.
    const before = await refused(as(owner).mutation("invitations:create", { companyId, email: manager.email, name: "Manager", role: "manager" }));
    expect(/confirm it's you/i.test(before), `before confirming, inviting a Manager answered: ${before}`);
    const confirmed = await as(owner).action("signInFactors:confirm", { token: await owner.token() });
    expect(confirmed.recorded === true, `the Owner's sign-in was not recorded: ${JSON.stringify(confirmed)}`);
    const { fva } = claimsOf(await owner.token());
    expect(fva?.[0] >= 0 && fva[0] <= 10, `the Owner just signed in, but the token says ${JSON.stringify(fva)}`);
    return { before, fva };
  });

  await check("invitations: each person joins with the role on their invitation, and no one else can use the link", async () => {
    const managerLink = await invite(manager, "manager");
    const officeLink = await invite(office, "office");
    const wrong = await as(office).mutation("invitations:accept", { token: managerLink });
    expect(wrong.status === "wrong_account", `another person's link answered ${wrong.status}`);
    expect((await as(manager).mutation("invitations:accept", { token: managerLink })).status === "joined", "manager did not join");
    expect((await as(office).mutation("invitations:accept", { token: officeLink })).status === "joined", "office did not join");
    const reused = await as(office).mutation("invitations:accept", { token: managerLink });
    expect(reused.status === "used", `a spent link answered ${reused.status}`);
    const roles = Object.fromEntries((await as(owner).query("members:list", { companyId })).map((row) => [row.email, row.role]));
    expect(roles[manager.email] === "manager" && roles[office.email] === "office", `roles are ${JSON.stringify(roles)}`);
  });

  await check("roles are enforced by the backend, not the screens", async () => {
    await as(office).query("members:list", { companyId });
    expect(/not allowed|not found/i.test(await refused(as(office).query("approvalRules:list", { companyId }))), "Office read a Manager-only list");
    await as(manager).query("approvalRules:list", { companyId });
    expect(/not allowed|not found/i.test(await refused(as(manager).query("invitations:list", { companyId }))), "a Manager read the Owner's invitation list");
    expect(/not allowed|not found/i.test(await refused(as(manager).mutation("invitations:create", { companyId, email: "x+clerk_test@example.com", name: "X", role: "office" }))), "a Manager invited someone");
  });

  await check("another company's id is answered exactly like one that does not exist", async () => {
    const outsider = await testPerson("outsider");
    await as(outsider).mutation("companies:create", { acceptTerms: await termsId(), name: "Outsider Co", timezone: "America/Chicago" });
    const words = await refused(as(outsider).query("companies:get", { companyId }));
    expect(/^not found\.?$/i.test(words.trim()), `an outsider was told: ${words}`);
    expect(/^not found\.?$/i.test((await refused(as(outsider).query("members:list", { companyId }))).trim()), "an outsider read the member list");
  });

  await check("the crew builder finds the one job without a cleaner behind more than 200 that have one, and says all are staffed only once every page is read", async () => {
    const DAY = 86_400_000;
    const busy = await as(owner).mutation("companies:create", { acceptTerms: await termsId(), name: "Busy Cleaning", timezone: "America/Chicago" });
    const from = Math.floor(Date.now() / DAY) * DAY;
    const range = { companyId: busy, from, to: from + 15 * DAY };
    const places = await admin().mutation("capacitySeed:customers", { companyId: busy, offset: 0, count: 10 });
    await admin().mutation("capacitySeed:cleaners", { companyId: busy, offset: 0, count: 25 });
    await admin().mutation("capacitySeed:jobs", { companyId: busy, places, offset: 0, count: 240, from: from + DAY, days: 12, held: true });
    /** Every page the picker reads, as it reads them (src/components/app/cleaners/crews.tsx). */
    const read = async () => {
      const pages = [];
      for (let cursor = null; ; cursor = pages.at(-1).continueCursor) {
        pages.push(await as(owner).query("crews:jobsToStaff", { ...range, paginationOpts: { numItems: 100, cursor } }));
        if (pages.at(-1).isDone) return pages;
        expect(pages.length < 10, "the pages never ended");
      }
    };
    const open = (pages) => pages.flatMap((one) => one.page).filter((job) => job.openPlaces > 0);
    const staffed = await read();
    expect(staffed.flatMap((one) => one.page).length === 240 && open(staffed).length === 0, `240 staffed jobs read as ${staffed.flatMap((one) => one.page).length}, ${open(staffed).length} of them open`);

    // One more, after all of those, with nobody on it.
    await admin().mutation("capacitySeed:jobs", { companyId: busy, places, offset: 0, count: 1, from: from + 13 * DAY, days: 1 });
    const pages = await read();
    const jobs = pages.flatMap((one) => one.page);
    expect(new Set(jobs.map((job) => job.jobId)).size === 241 && jobs.length === 241, `241 jobs read as ${jobs.length}`);
    expect(open(pages).length === 1 && jobs.at(-1).openPlaces === 1, `${open(pages).length} open jobs were found, not the one`);
    expect(open(pages.slice(0, -1)).length === 0 && pages.slice(0, -1).every((one) => one.isDone === false), "a page before the last said it was the whole range");
    return { jobs: jobs.length, pages: pages.length };
  });

  await check("a role change takes effect on the very next call", async () => {
    const list = await as(owner).query("members:list", { companyId });
    const officeRow = list.find((row) => row.email === office.email);
    await as(owner).mutation("members:setRole", { companyId, memberId: officeRow.id, role: "manager" });
    await as(office).query("approvalRules:list", { companyId });
    await as(owner).mutation("members:setRole", { companyId, memberId: officeRow.id, role: "office" });
    expect(/not allowed|not found/i.test(await refused(as(office).query("approvalRules:list", { companyId }))), "a demoted member kept Manager access");
  });

  await check("an area limit set by the Owner takes effect on the very next call, and lifting it restores access", async () => {
    const officeRow = (await as(owner).query("members:list", { companyId })).find((row) => row.email === office.email);
    await as(office).query("applications:list", { companyId });
    await as(owner).mutation("members:setAreas", { companyId, memberId: officeRow.id, areas: ["operations"] });
    expect(/doesn't include Hiring/.test(await refused(as(office).query("applications:list", { companyId }))), "a member limited to day-to-day work still read applications");
    await as(office).query("jobs:list", { companyId, from: 0, to: Date.now() });
    expect(/not allowed/i.test(await refused(as(office).mutation("members:setAreas", { companyId, memberId: officeRow.id, areas: null }))), "a member changed their own areas");
    await as(owner).mutation("members:setAreas", { companyId, memberId: officeRow.id, areas: null });
    await as(office).query("applications:list", { companyId });
  });

  await check("a removed member loses access immediately, with their session still signed in", async () => {
    await as(manager).query("companies:get", { companyId });
    const row = (await as(owner).query("members:list", { companyId })).find((member) => member.email === manager.email);
    await as(owner).mutation("members:remove", { companyId, memberId: row.id });
    expect(/^not found\.?$/i.test((await refused(as(manager).query("companies:get", { companyId }))).trim()), "a removed member still read the company");
    expect(/not found|not allowed/i.test(await refused(as(manager).mutation("companies:update", { companyId, name: "Taken over" }))), "a removed member wrote to the company");
    const mine = await as(manager).query("companies:mine");
    expect(!mine.some((entry) => (entry.companyId ?? entry._id ?? entry.id) === companyId), "the company still appears in the removed member's list");
  });

  await check("an Owner without two-step can't require it for the team (real token, fva second factor -1)", async () => {
    // The Owner's other session: signing in may have asked for an emailed code, which counts as a second step.
    const plain = { token: owner.plainToken };
    const plainClaims = claimsOf(await plain.token());
    expect(plainClaims.fva?.[1] === -1, `expected a test person with no second factor, fva was ${JSON.stringify(plainClaims.fva)}`);
    const confirmed = await as(plain).action("signInFactors:confirm", { token: await plain.token() });
    expect(confirmed.recorded === true, `the Owner's factors were not recorded: ${JSON.stringify(confirmed)}`);
    expect(/your own account first/.test(await refused(as(plain).mutation("teamSecurity:setRequireTwoStep", { companyId, required: true }))), "the rule was turned on without two-step");
  });

  await check("staff: factor times reach the backend only from a verified token of the same session; the console stays closed without two-step, and to everyone else it doesn't exist", async () => {
    const staffer = await testPerson("staff");
    await admin().mutation("staff:grant", { email: staffer.email, name: "Journey Staff", role: "admin" });
    // The runtime drops `fva` from the identity: until the session confirms its factors, nothing is known.
    const before = await as(staffer).query("staff:me");
    expect(before?.role === "admin" && before.twoStep.age === null, `before confirming, staff:me answered ${JSON.stringify(before)}`);
    expect(/doesn't say/.test(await refused(as(staffer).query("staff:list"))), "a staff read ran with no factor evidence");
    // Someone else's genuine token, and a tampered one, are not recorded for this session.
    const foreign = await as(staffer).action("signInFactors:confirm", { token: await office.token() });
    expect(foreign.recorded === false && /another (person|session)/.test(foreign.reason), `another person's token was accepted: ${JSON.stringify(foreign)}`);
    const own = await staffer.token();
    const [head, body, signature] = own.split(".");
    const better = Buffer.from(JSON.stringify({ ...claimsOf(own), fva: [0, 0] })).toString("base64url");
    const tampered = await as(staffer).action("signInFactors:confirm", { token: `${head}.${better}.${signature}` });
    expect(tampered.recorded === false && /signature/.test(tampered.reason), `a tampered token was accepted: ${JSON.stringify(tampered)}`);
    expect(body.length > 0, "token has no body");
    const confirmed = await as(staffer).action("signInFactors:confirm", { token: own });
    expect(confirmed.recorded === true, `the session's own token was not recorded: ${JSON.stringify(confirmed)}`);
    const me = await as(staffer).query("staff:me");
    expect(me?.role === "admin" && me.twoStep.age === -1 && me.twoStep.firstFactorAge >= 0, `after confirming, staff:me answered ${JSON.stringify(me)}`);
    expect(/two-step verification/.test(await refused(as(staffer).query("staff:list"))), "a staff read ran without two-step");
    expect(/two-step verification/.test(await refused(as(staffer).mutation("support:start", { companyId, reason: "Journey check of support access" }))), "a support session started without two-step");
    expect(/^not found\.?$/i.test((await refused(as(office).query("staff:list"))).trim()), "a non-staff person was told the console exists");
  });

  await check("webhooks refuse unsigned deliveries", async () => {
    const answers = {};
    for (const path of ["/webhooks/stripe", "/webhooks/stripe-billing", "/webhooks/telnyx", "/webhooks/resend", "/webhooks/autumn"]) {
      const response = await fetch(`${SITE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "evt_journey", type: "invoice.paid" }) });
      answers[path] = response.status;
      expect(response.status >= 400 && response.status < 500, `${path} answered ${response.status} to an unsigned delivery`);
    }
    return answers;
  });

  await check("a lost card dispute stops counting as paid: the invoice is owed again and the Owner is told until it is settled", () => lostDispute({ owner: as(owner), admin: admin(), companyId }));
}

let complete = false;
try {
  await main();
  complete = true;
} catch (error) {
  results.push({ name: "setup", ok: false, detail: error instanceof Error ? error.message : String(error) });
  console.error(`Setup failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await removeTestPeople();
}
const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
// The report is the evidence the release depends on (scripts/journey-evidence.mjs): which commit, when, whether it finished.
const sha = testedSha(process.env, () => spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout);
if (process.env.BACKEND_JOURNEYS_REPORT) writeFileSync(process.env.BACKEND_JOURNEYS_REPORT, JSON.stringify({ kind: "journeys", sha, at: new Date().toISOString(), complete, backend: URL_, results }, null, 2));
process.exit(failed.length ? 1 : 0);

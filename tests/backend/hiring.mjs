#!/usr/bin/env node
/**
 * The whole way from an application to an active cleaner on a real Convex deployment: the sandbox's, through the same
 * public functions the app calls, with made-up companies and people. Then everyone at once, and then a mixed load of 10, 50
 * and 100 people. What convex-test can't show is here: real transactions that conflict and run again, the real scheduler,
 * and real time.
 *
 *   node tests/backend/hiring.mjs [flow,races,load] [--minutes 2] [--applications 5000] [--report FILE] [--keep]
 *   node tests/backend/hiring.mjs tidy
 *   node tests/backend/hiring.mjs flow,races --local
 *
 * CONVEX_DEV_URL and CONVEX_DEV_DEPLOY_KEY are the sandbox's, and are read from the environment only. A production key or
 * address is refused before anything is asked (scripts/sandbox-data/load.mjs destination), and convex/hiringLoad.ts refuses
 * again on the backend: on anything that isn't the sandbox, and while email, texts, live AI or any outside host is on.
 *
 * `--local`: a throwaway backend on this machine instead, with no account and no cloud key. Real transactions, conflicts and
 * scheduler, on one machine: its times are a worst case. docs/recruiter/16-screening-reference-and-proof.md says how to start it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

import { ConvexClient, ConvexHttpClient } from "convex/browser";

import { steady } from "../../convex/agents/runtime/steady.ts";
import { destination } from "../../scripts/sandbox-data/load.mjs";

/** A throwaway backend on this machine (`npx convex dev`, no account), by the settings file it keeps in this folder. */
function local() {
  const kept = JSON.parse(readFileSync(new URL("../../.convex/local/default/config.json", import.meta.url), "utf8"));
  return { url: `http://127.0.0.1:${Number(kept.ports.cloud)}`, key: kept.adminKey, name: "local" };
}
const to = process.argv.includes("--local") ? local() : destination(process.env);
if (to.refused) throw new Error(to.refused);
if (to.name === "stoic-gazelle-731") throw new Error("That is the live backend.");
const argv = process.argv.slice(2);
const option = (name, or) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : or);
const PARTS = (argv[0] && !argv[0].startsWith("--") ? argv[0] : "flow,races,load").split(",");
const MINUTES = Number(option("--minutes", "2"));
const EARLIER = Number(option("--applications", "5000"));
const RUN = randomBytes(3).toString("hex");
const NOBODY = "@hiring-load.invalid";
const ISSUER = "https://hiring-load.invalid";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const report = { ranAt: new Date().toISOString(), backend: to.name, run: RUN, checks: [], timings: {} };
let failed = 0;
function check(name, ok, detail) {
  if (!ok) failed += 1;
  report.checks.push({ name, ok, ...(ok ? {} : { detail }) });
  console.log(`${ok ? "  ok   " : "  FAIL "} ${name}${ok ? "" : `: ${JSON.stringify(detail)?.slice(0, 600)}`}`);
}
const wordsOf = (error) => error?.data?.message ?? String(error?.message ?? error).split("\n").slice(0, 3).join(" ").slice(0, 300);

// ── Calls ─────────────────────────────────────────────────────────────────────────────────────────

const client = (identity) => {
  const made = new ConvexHttpClient(to.url, { logger: false });
  made.setAdminAuth(to.key, identity);
  return made;
};
const operator = client();
/** A call as someone: each has a connection of their own, and a mutation never waits for their last one. */
const as = (who) => ({ query: (name, args) => who.query(name, args), mutation: (name, args) => who.mutation(name, args, { skipQueue: true }) });
const inside = as(operator);
/** A visitor with a private link, or none: nobody is signed in. */
const visitor = () => as(new ConvexHttpClient(to.url, { logger: false }));
/**
 * What someone presses on their own page (the offer, the agreement, their onboarding), over the live connection that page
 * holds. A plain call is given a moment's collision as an error; what the page does with one is the page's to prove.
 */
async function press(name, args) {
  const page = new ConvexClient(to.url, { logger: false });
  try { return await page.mutation(name, args); } finally { await page.close(); }
}
/** Waits for what the scheduler does next. */
async function until(what, ask, done, seconds = 60) {
  const from = Date.now();
  for (;;) {
    const got = await ask();
    if (done(got)) return { got, ms: Date.now() - from };
    if (Date.now() - from > seconds * 1000) throw new Error(`Waited ${seconds}s for ${what}. Last: ${JSON.stringify(got)?.slice(0, 300)}`);
    await wait(250);
  }
}

// ── A made-up company, with a role anyone can apply for ───────────────────────────────────────────

const TURNOVER = { title: "Turnover Cleaner", responsibilities: "Turn over short-term rentals between guests, from our checklist.", location: "Austin, TX", coverageAreas: ["EAST"], requiredAvailability: "Saturday and Sunday, 10am to 3pm.", serviceTypes: ["short_term_rental"], engagement: "contractor", questions: [], criteria: [] };
const WEEKEND = { days: ["Saturday", "Sunday"], match: "all", from: 600, to: 900 };
const FITS = { city: "Austin", experienceYears: 3, availableDays: ["Saturday", "Sunday"], hoursPerWeek: 20, serviceAreas: ["EAST"], availableHours: ["Saturday 09:00-16:00", "Sunday 09:00-16:00"], jobsPerWeek: 2, "f.same_day": true, "f.turnover_tasks": ["Short-term rental or hotel turnovers"], "f.turnover_training": true };
const ASKED = { startConditions: "After onboarding is complete.", expectations: "Saturday and Sunday turnovers, 10am to 3pm.", days: 90 };
const AGREEMENT = { governingState: "TX", payFrequency: "Weekly", setsOwnSchedule: true, ownEquipment: false, equipmentIssued: ["Checklist binder"], returnDays: 7 };
let phones = 0;
const phoneOf = (n) => `512555${String(1000 + (n % 9000)).slice(-4)}`;

const companies = [];
async function company(label, openings) {
  const person = (role) => ({ subject: `hiring-load:${RUN}-${label}-${role}`, issuer: ISSUER, tokenIdentifier: `${ISSUER}|hiring-load:${RUN}-${label}-${role}`, email: `${RUN}-${label}-${role}${NOBODY}`, emailVerified: true, name: role === "owner" ? "Olive Owner" : "Mara Manager" });
  const people = { owner: person("owner"), manager: person("manager") };
  for (const who of Object.values(people)) await inside.mutation("hiringLoad:admit", { email: who.email });
  const owner = as(client(people.owner));
  const manager = as(client(people.manager));
  const name = `Load ${label} ${RUN}`;
  const companyId = await owner.mutation("companies:create", { acceptTerms: (await owner.query("agreements:currentTerms", {})).documentId, name, timezone: "America/Chicago" });
  companies.push(companyId);
  const handle = `load-${label}-${RUN}`;
  const { subject, issuer, email } = people.manager;
  await inside.mutation("hiringLoad:equip", { companyId, handle, manager: { subject, issuer, email, name: people.manager.name } });
  const role = { companyId, needId: await owner.mutation("hiringNeeds:create", { companyId, ...TURNOVER, openings }) };
  await owner.mutation("hiringNeeds:setCompensation", { ...role, pay: { kind: "share", shareBps: 4500 } });
  await owner.mutation("hiringNeeds:setPublicApply", { ...role, publicApply: true });
  await owner.mutation("recruiter:connectMailbox", { companyId, provider: "mock", address: `hiring-${label}-${RUN}${NOBODY}`, processFrom: Date.now() });
  const slug = (await owner.query("hiringNeeds:list", { companyId })).find((row) => row._id === role.needId)?.slug;
  return { label, name, companyId, needId: role.needId, role, handle, slug, owner, manager, openings };
}

/** The Owner turns screening on, drafts it from the turnover template and approves exactly what is shown. */
async function screened(c) {
  await c.owner.mutation("screeningRules:setCompany", { companyId: c.companyId, on: true });
  await c.owner.mutation("screeningRules:start", { ...c.role, template: "turnover", shift: WEEKEND, equipment: "company" });
  const shown = await c.owner.query("screeningRules:forRole", c.role);
  await c.owner.mutation("screeningRules:approve", { ...c.role, hash: shown.rubric.hash });
}
/** And the path without an interview, as previewed; with the agreement signed ahead when it is asked for. */
async function onPath(c, { seats, path = "skip_interview_auto", ahead = false }) {
  await c.owner.mutation("hiringPath:setCompany", { companyId: c.companyId, on: true });
  if (ahead) {
    const { fields } = await c.owner.query("hiringAgreement:preview", { ...c.role, answers: {} });
    const answers = Object.fromEntries(Object.entries(AGREEMENT).filter(([key]) => fields.some((field) => field.key === key)));
    const shown = await c.owner.query("hiringAgreement:preview", { ...c.role, answers });
    if (shown.problems.length) throw new Error(JSON.stringify(shown.problems));
    await c.owner.mutation("hiringAgreement:approve", { ...c.role, answers, hash: shown.hash, typedName: "Olive Owner", agreed: true });
  }
  const asked = { path, ...ASKED, seats };
  const shown = await c.owner.query("hiringPath:preview", { ...c.role, ...asked });
  if (shown.blockers.length || !shown.hash) throw new Error(`The path can't be approved: ${JSON.stringify(shown.blockers)}`);
  await c.owner.mutation("hiringPath:approve", { ...c.role, ...asked, hash: shown.hash, sendOffers: true, activate: path === "skip_interview_auto" });
}

/** Someone opens the public page, and the answers they will send. */
async function opened(c, key, answers = {}) {
  const n = (phones += 1);
  const name = `Person ${key}`;
  const email = `${RUN}-${c.label}-${key}${NOBODY}`;
  // As Selestial's own server does for a visitor (src/app/apply/actions.ts): turned away for a moment, it asks again.
  const { token, applicationId } = await steady(() => inside.mutation("hiringLoad:begin", { companyId: c.companyId, handle: c.handle, slug: c.slug, name, email, visitor: `${RUN}-${key}` }), [250, 700, 1_500, 2_000]);
  return { key, name, email, token, applicationId, phone: phoneOf(n), answers: { ...FITS, fullName: name, email, phone: phoneOf(n), ...answers } };
}
const send = (person) => press("applicantPages:submit", { token: person.token, answers: person.answers, attested: true });

async function all(c, table) {
  const rows = [];
  for (let cursor = null; ; ) {
    const page = await inside.query("hiringLoad:facts", { companyId: c.companyId, table, cursor });
    rows.push(...page.rows);
    if (page.done) return rows;
    cursor = page.cursor;
  }
}
const routeOf = async (c, applicationId) => (await c.owner.query("applications:get", { companyId: c.companyId, applicationId })).route ?? null;
const offerTo = async (c, person, seconds = 60) => (await until(`an offer to ${person.key}`, () => inside.query("hiringLoad:mail", { companyId: c.companyId, applicationId: person.applicationId, purpose: "hiring-offer" }), Boolean, seconds)).got.token;
const accept = async (token) => (await press("applicantPages:acceptOffer", { token, onboardingEmailConsent: true })).onboardingUrl.split("/c/portal/")[1];
const onboardingOf = (token) => visitor().query("cleanerOnboarding:view", { token, asOf: Date.now() });
const signOwn = async (person, token) => {
  const { got } = await until(`${person.key}'s agreement`, () => onboardingOf(token), (page) => Boolean(page?.agreement?.hash));
  return press("cleanerOnboarding:signAgreement", { token, typedName: person.name, hash: got.agreement.hash, agreed: true });
};
/** The new cleaner's own steps, everything the company asks for before work. */
async function onboard(c, person, token) {
  await press("cleanerOnboarding:sendPhoneCode", { token, phone: person.phone });
  const { got } = await until("the texted code", () => inside.query("hiringLoad:textedCode", { companyId: c.companyId, phone: `+1${person.phone}` }), Boolean);
  await press("cleanerOnboarding:verifyPhone", { token, code: got.code });
  await press("portal:setAvailability", { token, windows: [{ weekday: 6, startMinute: 540, endMinute: 960 }, { weekday: 0, startMinute: 540, endMinute: 960 }] });
  for (const guide of (await onboardingOf(token)).guides) await press("cleanerOnboarding:acknowledgeGuide", { token, key: guide.key, hash: guide.hash, agreed: true });
}
const tally = (rows, of) => rows.reduce((sum, row) => ({ ...sum, [of(row)]: (sum[of(row)] ?? 0) + 1 }), {});
const settled = (results) => ({ done: results.filter((row) => row.status === "fulfilled").map((row) => row.value), words: results.filter((row) => row.status === "rejected" && row.reason?.data?.message).map((row) => row.reason.data.message), faults: results.filter((row) => row.status === "rejected" && !row.reason?.data?.message).map((row) => wordsOf(row.reason)) });

// ── One person, all the way ───────────────────────────────────────────────────────────────────────

async function flow() {
  console.log("\nOne person, from the public page to active");
  const c = await company("flow", 2);
  await screened(c);
  await onPath(c, { seats: 2, ahead: true });
  const from = Date.now();
  const steps = {};
  const step = (name) => (steps[name] = Date.now() - from);
  const dana = await opened(c, "dana");
  await send(dana);
  step("sent in");
  const offer = await offerTo(c, dana);
  step("offer emailed");
  const portal = await accept(offer);
  step("accepted");
  const signed = await signOwn(dana, portal);
  step("agreement signed");
  check("their agreement is signed by both the moment they sign: the Owner had signed it ahead", signed.complete === true, signed);
  await onboard(c, dana, portal);
  step("onboarding done");
  const { got: end } = await until("Dana to be active", () => all(c, "cleaners"), (rows) => rows[0]?.status === "ready");
  step("active");
  check("one worker, active", end.length === 1 && end[0].status === "ready", end);
  const [handoffs, agreements, links, offers] = [await all(c, "onboardingHandoffs"), await all(c, "agreements"), await all(c, "agreementSigningLinks"), await all(c, "hiringOffers")];
  check("one offer, one onboarding, one agreement, all finished", offers.length === 1 && offers[0].status === "accepted" && handoffs.length === 1 && handoffs[0].status === "complete" && agreements.length === 1 && agreements[0].workflow === "signed", { offers, handoffs, agreements });
  const [worker, companySide] = [links.find((row) => row.signerEmail === dana.email), links.find((row) => row.signerEmail !== dana.email)];
  check("they signed first, and the company's signature names the approval it rests on", worker?.signedAt <= companySide?.signedAt && companySide?.standing?.version === 1 && worker?.standing === undefined, { worker, companySide });
  report.timings.flow = steps;
  console.log(`        ${JSON.stringify(steps)}`);

  // The places it must stop.
  const short = await opened(c, "short", { availableHours: ["Saturday 09:00-16:00"] });
  await send(short);
  const stopped = (await until("someone who can't work Sundays to be with a person", () => routeOf(c, short.applicationId), (route) => route?.state === "exception")).got;
  check("someone who doesn't meet a requirement goes to a person, with no offer and no no", stopped.code === "mismatch" && (await all(c, "hiringOffers")).length === 1, stopped);

  // Two who stop part-way, in a company of their own: neither ever gets the company's signature.
  const e = await company("stopped", 2);
  await screened(e);
  await onPath(e, { seats: 2, ahead: true });
  const [left, held] = [await opened(e, "left"), await opened(e, "held")];
  await Promise.all([send(left), send(held)]);
  const pages = await Promise.all([left, held].map(async (person) => accept(await offerTo(e, person))));
  await Promise.all(pages.map((token) => until("their agreement", () => onboardingOf(token), (page) => Boolean(page?.agreement?.hash))));
  const heldPage = await onboardingOf(pages[1]);
  await e.owner.mutation("applications:recordWithdrawal", { companyId: e.companyId, applicationId: left.applicationId });
  const cleanerId = (await all(e, "onboardingHandoffs")).find((row) => row.applicationId === held.applicationId).cleanerId;
  const request = await e.manager.mutation("personnel:request", { companyId: e.companyId, cleanerId, kind: "suspend", reason: "Load run" });
  await e.owner.mutation("personnel:decide", { companyId: e.companyId, requestId: request.requestId ?? request, decision: "approved" });
  const leftSigns = await press("cleanerOnboarding:signAgreement", { token: pages[0], typedName: left.name, hash: heldPage.agreement.hash, agreed: true }).then(() => "signed", (error) => wordsOf(error));
  await press("cleanerOnboarding:signAgreement", { token: pages[1], typedName: held.name, hash: heldPage.agreement.hash, agreed: true }).catch(() => undefined);
  await wait(2_000);
  const [papers, signers, ended] = [await all(e, "agreements"), await all(e, "agreementSigningLinks"), await all(e, "onboardingHandoffs")];
  check("someone who withdrew has their agreement withdrawn and can't sign it", leftSigns !== "signed" && papers.some((row) => row.workflow === "withdrawn") && ended.some((row) => row.applicationId === left.applicationId && row.status === "cancelled"), { leftSigns, papers: papers.map((row) => row.workflow), ended: ended.map((row) => row.status) });
  check("neither someone who withdrew nor someone suspended gets the company's signature", signers.every((row) => !row.standing), signers.filter((row) => row.standing));

  // An answer left out: asked once, by email, and offered the work when it comes.
  const d = await company("ask", 2);
  await d.owner.mutation("screeningRules:setCompany", { companyId: d.companyId, on: true });
  await d.owner.mutation("permissions:set", { companyId: d.companyId, action: "recruiter.acknowledge_and_collect", level: "execute" });
  await d.owner.mutation("screeningRules:start", { ...d.role, template: "turnover", shift: WEEKEND, equipment: "company" });
  const shown = await d.owner.query("screeningRules:forRole", d.role);
  const rules = shown.rubric.draft.rules.flatMap((rule) => (rule.key === "more_jobs" ? [{ ...rule, key: "jobs", use: "required", weight: 0, label: "Can take at least 2 jobs a week", test: { kind: "at_least", value: 2 }, ask: "How many jobs a week would you like?" }, rule] : [rule]));
  const saved = await d.owner.mutation("screeningRules:save", { ...d.role, rubric: { ...shown.rubric.draft, rules }, expectedRevision: shown.rubric.draftRevision });
  if (!saved.ok || saved.problems.length) throw new Error(JSON.stringify(saved));
  await d.owner.mutation("screeningRules:approve", { ...d.role, hash: (await d.owner.query("screeningRules:forRole", d.role)).rubric.hash });
  await onPath(d, { seats: 2 });
  const blank = await opened(d, "blank");
  delete blank.answers.jobsPerWeek;
  await send(blank);
  const { token } = (await until("a question to be sent", () => inside.query("hiringLoad:mail", { companyId: d.companyId, applicationId: blank.applicationId, purpose: "clarify" }), Boolean)).got;
  const waiting = await routeOf(d, blank.applicationId);
  check("someone who left an answer out is asked for it, and offered nothing yet", waiting.state === "needs_information" && (await all(d, "hiringOffers")).length === 0, waiting);
  await press("applicantPages:answerClarify", { token, answers: { jobsPerWeek: 4 } });
  const answered = (await until("the offer once they answer", () => routeOf(d, blank.applicationId), (route) => route?.state === "awaiting_acceptance")).got;
  check("and offered the work once they answer", answered.state === "awaiting_acceptance", answered);
  return c;
}

// ── Everyone at once ──────────────────────────────────────────────────────────────────────────────

async function races() {
  console.log("\nEveryone at once");
  const c = await company("race", 1);
  await screened(c);
  await onPath(c, { seats: 1, ahead: true });

  // A hundred people who all fit, one opening.
  const people = [];
  // They press "Start" together too, fifty at a time. Someone who gets an error is one who may never come back.
  const pressed = [];
  for (let from = 0; from < 100; from += 50) pressed.push(...(await Promise.allSettled(Array.from({ length: 50 }, (_, i) => opened(c, `r${from + i}`)))));
  const starts = settled(pressed);
  people.push(...starts.done);
  check("fifty people who press Start in the same moment all get the form", starts.done.length === 100, { opened: starts.done.length, words: tally(starts.words, (row) => row), faults: tally(starts.faults, (row) => row.replace(/ID \\?"[^"]+"/, "ID …")) });
  for (let n = people.length; n < 100; n += 1) people.push(await opened(c, `again${n}`));
  let started = Date.now();
  const sent = settled(await Promise.allSettled(people.map(send)));
  report.timings.hundredSentMs = Date.now() - started;
  check("a hundred applications sent in the same moment are all kept", sent.done.length === 100, { kept: sent.done.length, words: sent.words.slice(0, 3), faults: sent.faults.slice(0, 3) });
  const line = await until("everyone to have an answer from the path", () => all(c, "hiringRoutes"), (rows) => rows.length === 100 && rows.every((row) => row.state === "awaiting_acceptance" || row.state === "capacity" || row.state === "exception"), 180).catch(async (error) => ({ got: await all(c, "hiringRoutes"), ms: -1, error: wordsOf(error) }));
  report.timings.hundredSettledMs = Date.now() - started;
  let offers = await all(c, "hiringOffers");
  check("one offer for the one opening, and ninety-nine in line", offers.filter((row) => row.status === "sent").length === 1 && offers.length === 1 && line.got.filter((row) => row.state === "capacity").length === 99, { offers: tally(offers, (row) => row.status), routes: tally(line.got, (row) => `${row.state}:${row.code ?? ""}`), error: line.error });

  // The same offer accepted twenty times at once.
  const lucky = people.find((person) => person.applicationId === offers[0]?.applicationId);
  if (!lucky) return check("somebody got the offer", false, offers);
  const offer = await offerTo(c, lucky);
  const took = settled(await Promise.allSettled(Array.from({ length: 20 }, () => accept(offer))));
  const [handoffs, cleaners] = [await all(c, "onboardingHandoffs"), await all(c, "cleaners")];
  check("the same yes twenty times at once makes one worker and one onboarding, and answers the same page", handoffs.length === 1 && cleaners.length === 1 && took.faults.length === 0 && new Set(took.done).size === 1, { handoffs: handoffs.length, cleaners: cleaners.length, done: took.done.length, pages: new Set(took.done).size, words: tally(took.words, (row) => row), faults: took.faults.slice(0, 3) });

  // The same agreement signed twenty times at once.
  const portal = took.done[0];
  const { got: page } = await until("their agreement", () => onboardingOf(portal), (view) => Boolean(view?.agreement?.hash));
  const signs = settled(await Promise.allSettled(Array.from({ length: 20 }, () => press("cleanerOnboarding:signAgreement", { token: portal, typedName: lucky.name, hash: page.agreement.hash, agreed: true }))));
  const [agreements, links] = [await all(c, "agreements"), await all(c, "agreementSigningLinks")];
  // Twenty presses of one button meet on one record. The page's connection asks again for the ones turned away, so every
  // press is answered and nobody is shown an error.
  const after = await press("cleanerOnboarding:signAgreement", { token: portal, typedName: lucky.name, hash: page.agreement.hash, agreed: true });
  report.timings.signedAtOnce = { answered: signs.done.length, turnedAway: signs.faults.length };
  check("the same signature twenty times at once is one signature each, on one agreement", agreements.length === 1 && agreements[0].workflow === "signed" && links.length === 2 && links.every((row) => row.signedAt) && signs.faults.length === 0 && signs.done.length === 20 && after.complete === true, { agreements, links, done: signs.done.length, words: tally(signs.words, (row) => row), faults: signs.faults.slice(0, 3), after });

  // One form, sent in fifty times at once.
  const eager = await opened(c, "eager");
  const again = settled(await Promise.allSettled(Array.from({ length: 50 }, () => send(eager))));
  const routes = (await until("their one place on the path", () => all(c, "hiringRoutes"), (rows) => rows.some((row) => row.applicationId === eager.applicationId))).got.filter((row) => row.applicationId === eager.applicationId);
  const evaluations = (await all(c, "matchEvaluations")).filter((row) => row.applicationId === eager.applicationId);
  check("one form sent in fifty times at once counts once", routes.length === 1 && evaluations.length === 1 && again.faults.length === 0 && again.done.length >= 1, { routes: routes.length, evaluations: evaluations.length, done: again.done.length, words: tally(again.words, (row) => row), faults: again.faults.slice(0, 3) });

  // Turned off while thirty more arrive: whatever was offered by then stands, and nothing is offered after.
  const d = await company("stop", 40);
  await screened(d);
  await onPath(d, { seats: 40 });
  const late = [];
  for (let from = 0; from < 30; from += 10) late.push(...(await Promise.all(Array.from({ length: 10 }, (_, i) => opened(d, `s${from + i}`)))));
  const arriving = Promise.allSettled(late.map(async (person, index) => { await wait(index * 60); return send(person); }));
  await wait(900);
  await d.owner.mutation("hiringPath:setCompany", { companyId: d.companyId, on: false });
  // An offer the switch allowed may be recorded in the same moment; none may be recorded a moment later.
  await wait(500);
  const atStop = (await all(d, "hiringOffers")).length;
  await arriving;
  await wait(8_000);
  const offeredBy = (await all(d, "hiringOffers")).length;
  check("nothing more is offered once the Owner turns it off, while people are still applying", offeredBy === atStop && offeredBy < 30, { atStop, offeredBy });
  report.timings.offersBeforeStop = atStop;

  // Another company's owner, with this company's own ids.
  const nosy = await Promise.allSettled([
    d.owner.query("applicantSearch:page", { companyId: c.companyId, filter: { open: true }, sort: "newest" }),
    d.owner.query("applications:get", { companyId: d.companyId, applicationId: people[0].applicationId }),
    d.owner.mutation("hiringPath:setCompany", { companyId: c.companyId, on: false }),
    d.owner.query("screeningRules:forRole", { companyId: d.companyId, needId: c.needId }),
  ]);
  check("another company's Owner gets nothing with this company's ids", nosy.every((row) => row.status === "rejected"), nosy.map((row) => row.status));
}

// ── Ten, fifty, a hundred people at work ──────────────────────────────────────────────────────────

const at = (sorted, share) => Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)] ?? 0);
const summary = (samples) => Object.fromEntries([...new Set(samples.map((row) => row.step))].sort().map((name) => {
  const ms = samples.filter((row) => row.step === name).map((row) => row.ms).sort((a, b) => a - b);
  return [name, { calls: ms.length, p50: at(ms, 0.5), p95: at(ms, 0.95), p99: at(ms, 0.99), max: Math.round(ms.at(-1)) }];
}));

async function load() {
  console.log(`\n${EARLIER} applications, then 10, 50 and 100 people at work for ${MINUTES} minutes each`);
  const OPENINGS = 90;
  const c = await company("busy", OPENINGS);
  const b = await company("other", 5);
  await Promise.all([screened(c), screened(b)]);
  const answersOf = (n) => ({ ...FITS, jobsPerWeek: 1 + (n % 6), phone: phoneOf(n), availableHours: n % 3 === 0 ? FITS.availableHours : n % 3 === 1 ? ["Saturday 09:00-16:00"] : ["Tuesday 09:00-16:00"], "f.turnover_tasks": n % 5 === 0 ? ["None of these yet"] : FITS["f.turnover_tasks"] });
  const file = async (who, count, name) => {
    const ids = new Array(count);
    const batches = Array.from({ length: Math.ceil(count / 40) }, (_, i) => i * 40);
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let from = batches.shift(); from !== undefined; from = batches.shift()) {
        const people = Array.from({ length: Math.min(40, count - from) }, (_, i) => ({ name: `${name} ${from + i}`, answers: answersOf(from + i) }));
        const made = await inside.mutation("hiringLoad:earlier", { companyId: who.companyId, needId: who.needId, from, people });
        made.forEach((id, i) => (ids[from + i] = id));
      }
    }));
    return ids;
  };
  let started = Date.now();
  const ids = await file(c, EARLIER, "Earlier");
  await file(b, 120, "Other");
  report.timings.seedSeconds = Math.round((Date.now() - started) / 1000);
  const filter = { open: true, needId: c.needId, shift: WEEKEND, jobsMin: 3, scoreMin: 80 };
  const count = async (who, asked) => {
    for (let after = null, matched = 0, looked = 0; ; ) {
      const got = await who.owner.query("applicantSearch:count", { companyId: who.companyId, filter: asked, after });
      matched += got.matched;
      looked += got.looked;
      if (got.done) return { matched, looked };
      after = got.next;
    }
  };
  const expected = ids.filter((_, n) => n % 3 === 0 && 1 + (n % 6) >= 3 && 40 + (n % 5 === 0 ? 0 : 30) + 20 + 10 >= 80).length;
  const counted = await count(c, filter);
  check("a filtered count over everyone is exact", counted.matched === expected && counted.looked === EARLIER, { counted, expected });

  await onPath(c, { seats: OPENINGS, ahead: true });
  // The network and the call itself, with nothing to work out: what every number below includes.
  const floor = [];
  for (let i = 0; i < 20; i += 1) { const from = performance.now(); await c.owner.query("agreements:currentTerms", {}); floor.push({ step: "nearest thing to nothing", ms: performance.now() - from }); }
  report.timings.floor = summary(floor)["nearest thing to nothing"];

  const samples = {};
  const failures = [];
  const refusals = [];
  const leaked = [];
  const offered = [];
  const joined = [];
  const seen = [];
  let serial = 0;
  let inLine = 0;
  for (const people of [10, 50, 100]) {
    const kept = (samples[people] = []);
    const end = performance.now() + MINUTES * 60_000;
    const time = async (step, run) => {
      const from = performance.now();
      try { return await run(); } catch (error) {
        (error?.data?.message ? refusals : failures).push(`${step}: ${wordsOf(error)}`);
        return undefined;
      } finally { kept.push({ step, ms: performance.now() - from }); }
    };
    const work = async (n) => {
      const person = n % 2 ? c.manager : c.owner;
      // People don't all press at once: they arrive over the first seconds.
      await wait((n * 97) % 4000);
      for (let turn = n; performance.now() < end; ) {
        turn += 7;
        switch (turn % 10) {
          case 0: case 1: case 2: {
            const page = await time("filtered first page", () => person.query("applicantSearch:page", { companyId: c.companyId, filter, sort: turn % 2 ? "newest" : "score" }));
            for (const row of page?.rows ?? []) if (row.name?.startsWith("Other")) leaked.push(row.name);
            break;
          }
          case 3: await time("count, one stretch", () => person.query("applicantSearch:count", { companyId: c.companyId, filter: { open: true, needId: c.needId } })); break;
          case 4: await time("open an applicant", () => person.query("applications:get", { companyId: c.companyId, applicationId: ids[(turn * 31) % ids.length] })); break;
          case 5: {
            const page = await time("the other company's list", () => b.owner.query("applicantSearch:page", { companyId: b.companyId, filter: { open: true }, sort: "newest" }));
            for (const row of page?.rows ?? []) if (!row.name?.startsWith("Other")) leaked.push(row.name ?? "nobody");
            break;
          }
          case 6: await time("record an answer", () => person.mutation("screeningRules:record", { companyId: c.companyId, applicationId: ids[(turn * 17 + n) % ids.length], key: "jobsPerWeek", value: 1 + (turn % 6), source: "phone" })); break;
          case 7: await time("put on hold", () => person.mutation("applications:decide", { companyId: c.companyId, applicationId: ids[(turn * 13 + n * 3) % ids.length], decision: "hold", reason: "Load" })); break;
          case 8: {
            const next = offered.shift();
            if (next) {
              // Once every opening is given there is nothing to wait for: they are told they are in line.
              if ((await routeOf(c, next.applicationId))?.state === "capacity") { inLine += 1; break; }
              const token = await time("find the offer in their email", () => offerTo(c, next).catch(async (error) => {
                const place = await routeOf(c, next.applicationId);
                if (place?.state === "capacity") { inLine += 1; return null; }
                throw new Error(`${error.message} They are at ${place?.state}.`);
              }));
              if (token === null) break;
              const portal = token && (await time("accept an offer", () => accept(token)));
              const done = portal && (await time("sign the agreement", () => signOwn(next, portal)));
              if (done?.complete) joined.push(next);
              else failures.push(`accept and sign: ${next.key} didn't finish`);
              break;
            }
          }
          // falls through: nobody has an offer to answer yet, so someone new applies instead
          default: {
            if (serial >= 80 * ([10, 50, 100].indexOf(people) + 1)) { await time("filtered first page", () => person.query("applicantSearch:page", { companyId: c.companyId, filter, sort: "newest" })); break; }
            const key = `new${(serial += 1)}`;
            const them = await time("open the application page", () => opened(c, key, { jobsPerWeek: 5 }));
            if (!them) break;
            const from = performance.now();
            if (!(await time("send in an application", () => send(them)))) { failures.push(`${key} was not sent in`); break; }
            // How long until the person at the list has them, asked the way the list asks.
            const { got } = await until(`${key} in the list`, () => person.query("applicantSearch:page", { companyId: c.companyId, filter, sort: "newest" }), (page) => page.rows.some((row) => row.applicationId === them.applicationId), 30).catch(() => ({ got: null }));
            seen.push(got ? performance.now() - from : Infinity);
            if ((await time("where they stand", () => routeOf(c, them.applicationId)))?.state !== undefined) offered.push(them);
          }
        }
        await wait(1000 + (turn * 37 + n * 11) % 2000);
      }
    };
    await Promise.all(Array.from({ length: people }, (_, n) => work(n)));
    console.log(`  ${people} people: ${kept.length} calls`);
  }
  const visible = seen.slice().sort((x, y) => x - y);
  report.load = {
    applications: EARLIER, minutesEach: MINUTES,
    people: Object.fromEntries(Object.entries(samples).map(([people, rows]) => [people, summary(rows)])),
    sentUntilInTheList: { count: visible.length, p50: at(visible, 0.5), p95: at(visible, 0.95), p99: at(visible, 0.99), max: Math.round(visible.at(-1) ?? 0) },
    refusals: tally(refusals, (row) => row), failures: failures.length, toldTheyAreInLine: inLine,
  };
  console.log(JSON.stringify(report.load, null, 1));
  check("nothing broke", failures.length === 0, { count: failures.length, kinds: tally(failures.map((row) => row.slice(0, 160)), (row) => row) });
  check("nobody saw another company's people", leaked.length === 0, leaked.slice(0, 5));
  await wait(5_000);
  const [offers, routes, agreements, links, handoffs, applications] = [await all(c, "hiringOffers"), await all(c, "hiringRoutes"), await all(c, "agreements"), await all(c, "agreementSigningLinks"), await all(c, "onboardingHandoffs"), await all(c, "applications")];
  const live = offers.filter((row) => row.status === "sent" || row.status === "accepted");
  report.load.path = { openings: OPENINGS, given: live.length, joined: joined.length, routes: tally(routes, (row) => `${row.state}${row.code ? `: ${row.code}` : ""}`) };
  check("no opening was given twice, and none was left while someone waited", live.length === Math.min(OPENINGS, routes.length) && new Set(live.map((row) => row.applicationId)).size === live.length, report.load.path);
  check("every worker who joined has one agreement, signed by them first and for the company after", agreements.length === handoffs.length && agreements.filter((row) => row.workflow === "signed").length === joined.length && agreements.every((row) => { const side = (role) => links.find((link) => link.agreementId === row._id && link.signerEmail === row.signers.find((party) => party.role === role)?.email); return !side("company")?.signedAt || side("worker")?.signedAt <= side("company").signedAt; }), { agreements: tally(agreements, (row) => row.workflow), handoffs: handoffs.length, joined: joined.length });
  const open = applications.filter((row) => !["closed", "withdrawn", "declined"].includes(row.stage)).length;
  const listed = await count(c, { open: true });
  check("the list after all of it is the records after all of it", listed.matched === open, { listed, open });
  const hundred = report.load.people[100];
  check("the first page of a filtered list answers within a second for 95 of 100, with 100 people at work", hundred["filtered first page"].p95 < 1000, hundred["filtered first page"]);
  check("someone who sends in their application is in the list within 5 seconds, for 95 of 100", report.load.sentUntilInTheList.p95 < 5000, report.load.sentUntilInTheList);
}

// ── Away again ────────────────────────────────────────────────────────────────────────────────────

async function tidy(ids) {
  let removed = 0;
  for (const companyId of ids) {
    for (let from = 0; ; ) {
      const step = await inside.mutation("hiringLoad:tidy", { companyId, from }).catch(async (error) => { if (error?.data) throw error; await wait(1500); return { from, removed: 0, done: false }; });
      removed += step.removed;
      from = step.from;
      if (step.done) break;
    }
  }
  const people = await inside.mutation("hiringLoad:tidyPeople", {});
  console.log(`\nTaken away: ${ids.length} companies, ${removed} records, ${people} people`);
  return { companies: ids.length, records: removed, people };
}

const target = await inside.query("hiringLoad:target", {});
if (target.deployment !== to.name) throw new Error(`The backend says it is ${target.deployment}, not ${to.name}.`);
if (PARTS.includes("tidy")) await tidy(await inside.query("hiringLoad:left", {}));
else {
  if (target.refusals.length || !target.screening || !target.autoHiring) throw new Error(`Not now: ${[...target.refusals, ...(target.screening ? [] : ["RECRUITER_SCREENING is not on."]), ...(target.autoHiring ? [] : ["RECRUITER_AUTO_HIRING is not on."])].join(" ")}`);
  for (const [name, part] of Object.entries({ flow, races, load })) {
    if (PARTS.includes(name)) await part().catch((error) => check(`${name} ran to the end`, false, error?.data ?? String(error?.stack ?? error).slice(0, 900)));
  }
  if (!argv.includes("--keep")) report.tidied = await tidy(companies).catch((error) => { check("everything made was taken away", false, wordsOf(error)); return null; });
  report.failed = failed;
  if (option("--report")) writeFileSync(option("--report"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(failed ? `\n${failed} checks failed` : `\nAll ${report.checks.length} checks passed`);
  process.exitCode = failed ? 1 : 0;
}

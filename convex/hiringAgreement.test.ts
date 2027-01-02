/**
 * @vitest-environment edge-runtime
 *
 * A working agreement the Owner signs ahead, through the real functions: the exact words approved, one copy for each new
 * worker with only their name and start date filled in, and the company's signature after theirs. Most of what is here is
 * when it must not happen: nobody's own signature is ever made for them, and anything the approval doesn't cover is the
 * Owner's again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, refusal } from "../tests/harness";
import { DAY, emailsTo, HOUR } from "../tests/recruiterHarness";
import { accept, AGREEMENT_ANSWERS, approvePath, ASKED, hiring, offerToken, onPath, routeState, screened, screeningTestEnv, selfServeOnboarding, signAhead, signAsWorker, sweep, type Hiring } from "../tests/screeningHarness";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { NOT_ALLOWED, NOT_FOUND } from "./lib/errors";
import { mockEmails } from "./lib/messaging/email";
import { mockOutbox } from "./lib/messaging/provider";
import { linkToken } from "./lib/sales/links";
import { SIGN_AHEAD, SIGN_AHEAD_CONSENT } from "./lib/recruiter/match/agreement";

vi.setConfig({ testTimeout: 30_000 });

let undo: () => void;
beforeEach(() => { undo = screeningTestEnv(); });
afterEach(() => undo());

const all = <T extends "agreements" | "agreementSignatureRequests" | "agreementSigningLinks" | "standingAgreements" | "onboardingHandoffs" | "cleaners" | "agreementVersions" | "events" | "tasks" | "applications" | "portalLinks">(s: Hiring, table: T): Promise<Doc<T>[]> => s.t.run((ctx) => ctx.db.query(table).collect() as Promise<Doc<T>[]>);
const target = (s: Hiring) => ({ companyId: s.companyId, needId: s.needId });
const signatures = async (s: Hiring) => Object.fromEntries((await all(s, "agreementSigningLinks")).map((row) => [row.signerEmail, row.signature ?? null]));
const forWorker = async (s: Hiring) => s.as.query(api.onboardingSetup.forCleaner, { companyId: s.companyId, cleanerId: (await all(s, "cleaners"))[0]._id, asOf: Date.now() });
const OWNER = "owner-a@example.com";

const automatic = async () => {
  const s = await hiring();
  await screened(s);
  await signAhead(s);
  await onPath(s, "skip_interview_auto");
  return s;
};
/** Applies, is offered the job and accepts. Returns their onboarding page's token. */
const hired = async (s: Hiring, email: string, answers = {}, options = {}) => {
  const applied = await s.apply(email, answers, options);
  await s.settle();
  return { ...applied, token: await accept(s, email) };
};
/** Their other steps before work. */
async function rest(s: Hiring, token: string) {
  await s.t.mutation(api.cleanerOnboarding.sendPhoneCode, { token, phone: "(512) 555-0177" });
  await s.settle();
  await s.t.mutation(api.cleanerOnboarding.verifyPhone, { token, code: /(\d{6})/.exec(mockOutbox.filter((row) => row.to === "+15125550177").at(-1)!.body)![1] });
  await s.t.mutation(api.portal.setAvailability, { token, windows: [{ weekday: 6, startMinute: 540, endMinute: 960 }, { weekday: 0, startMinute: 540, endMinute: 960 }] });
  for (const guide of (await s.t.query(api.cleanerOnboarding.view, { token, asOf: Date.now() }))!.guides) await s.t.mutation(api.cleanerOnboarding.acknowledgeGuide, { token, key: guide.key, hash: guide.hash!, agreed: true });
  await s.settle();
}

describe("signing ahead", () => {
  it("shows the Owner the exact words, asks only what the records don't say, and binds what was read", async () => {
    const s = await hiring();
    const first = await s.as.query(api.hiringAgreement.preview, { ...target(s), answers: {} });
    expect(first.hash).toBeNull();
    expect(first.fields.map((field) => field.key)).toEqual(expect.arrayContaining(["governingState", "payFrequency"]));
    // Pay, the role and who signs come from the records. They are never typed here, even if someone sends them.
    expect(first.fields.map((field) => field.key)).not.toEqual(expect.arrayContaining(["payRateText"]));
    const shown = await s.as.query(api.hiringAgreement.preview, { ...target(s), answers: { ...AGREEMENT_ANSWERS, payRateText: "90%", workerName: "Someone", companySigner: "Someone else" } });
    expect(shown).toMatchObject({ problems: [], signer: { email: OWNER }, text: { kind: "selestial" } });
    expect(shown.markdown).toContain("45% of the job price");
    expect(shown.markdown).toContain("[their full name]");
    expect(shown.markdown).toContain("[the day they accept]");
    expect(shown.markdown).not.toMatch(/90%|Someone|TO CONFIRM/);
    expect(shown.notes.map((note) => note.topic)).toContain("classification");

    const sign = (more: object) => s.as.mutation(api.hiringAgreement.approve, { ...target(s), answers: AGREEMENT_ANSWERS, hash: shown.hash!, typedName: "Olive Owner", agreed: true, ...more });
    expect(await refusal(sign({ agreed: false }))).toContain("Check the box");
    expect(await refusal(sign({ typedName: " " }))).toBeTruthy();
    expect(await refusal(sign({ hash: "0".repeat(64) }))).toContain("nothing was signed");
    expect(await refusal(sign({ answers: { ...AGREEMENT_ANSWERS, payFrequency: "Monthly" } }))).toContain("nothing was signed");
    expect(await all(s, "standingAgreements")).toEqual([]);
    const pressed = await Promise.allSettled(Array.from({ length: 20 }, () => sign({})));
    expect(pressed.every((row) => row.status === "fulfilled")).toBe(true);
    const rows = await all(s, "standingAgreements");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "active", typedName: "Olive Owner", consent: SIGN_AHEAD_CONSENT, markdown: shown.markdown, signer: { email: OWNER } });
  });

  it("is the Owner's alone: nobody else reads the text or signs, and a Manager may only stop it", async () => {
    const s = await hiring();
    await signAhead(s);
    const [manager, office] = [await s.manager(), await s.office()];
    for (const who of [manager, office]) {
      expect(await refusal(who.query(api.hiringAgreement.preview, { ...target(s), answers: {} }))).toBe(NOT_ALLOWED);
      expect(await refusal(who.mutation(api.hiringAgreement.approve, { ...target(s), answers: AGREEMENT_ANSWERS, hash: "x", typedName: "Not Owner", agreed: true }))).toBe(NOT_ALLOWED);
      const seen = await who.query(api.hiringAgreement.forRole, target(s));
      expect(seen.standing).toMatchObject({ signer: "owner-a", markdown: null, terms: null });
      expect(JSON.stringify(seen)).not.toMatch(/45%|4500/);
    }
    expect(await refusal(office.mutation(api.hiringAgreement.stop, target(s)))).toBe(NOT_ALLOWED);
    await manager.mutation(api.hiringAgreement.stop, target(s));
    expect((await s.as.query(api.hiringAgreement.forRole, target(s))).standing).toBeNull();
    const other = await company(s.t, "owner-b", "Beta Cleaning");
    expect(await refusal(other.as.query(api.hiringAgreement.forRole, { companyId: other.companyId, needId: s.needId }))).toBe(NOT_FOUND);
  });

  it("is off unless the deployment offers it", async () => {
    const s = await hiring();
    await signAhead(s);
    process.env.RECRUITER_AUTO_HIRING = "off";
    const seen = await s.as.query(api.hiringAgreement.forRole, target(s));
    expect(seen).toMatchObject({ available: false, standing: { problem: { code: "unavailable" } } });
    expect(await refusal(s.as.mutation(api.hiringAgreement.approve, { ...target(s), answers: AGREEMENT_ANSWERS, hash: "x", typedName: "Olive Owner", agreed: true }))).toContain("isn't available");
  });
});

describe("each new worker's agreement", () => {
  it("goes from application to active cleaner with an agreement required and no click by anyone at the company", async () => {
    const s = await automatic();
    const [policy] = await s.t.run((ctx) => ctx.db.query("hiringPolicies").collect());
    expect(policy.agreement).toMatchObject({ version: 1 });
    const clicks = (await all(s, "events")).filter((row) => row.actor.kind === "member").length;
    const { applicationId, email, token } = await hired(s, "dana@example.test");

    // One copy, sent to them and to nobody else: the approved words with their name and the day in them.
    const [agreement] = await all(s, "agreements");
    expect(await all(s, "agreements")).toHaveLength(1);
    expect(agreement).toMatchObject({ workflow: "sent", standing: { version: 1 }, parties: [{ role: "worker", email }, { role: "company", email: OWNER }] });
    const [standing] = await all(s, "standingAgreements");
    const [version] = await all(s, "agreementVersions");
    const day = /starting ([^.]+)\./.exec(version.markdown)![1];
    expect(version.markdown).toBe(standing.markdown.replaceAll("[their full name]", "Dana Reyes").replace("[the day they accept]", day));
    // It waits on their onboarding page, where they already are. The email with the same link follows the usual permission rules.
    expect((await s.t.query(api.cleanerOnboarding.view, { token, asOf: Date.now() }))!.agreement).toMatchObject({ canSign: true, hosted: true, markdown: version.markdown });
    expect((await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "signature_request")).toHaveLength(1);
    expect(emailsTo(OWNER).filter((message) => message.text.includes("/c/sign/"))).toEqual([]);
    expect(await routeState(s, applicationId)).toMatchObject({ state: "onboarding", who: "applicant" });

    // Nobody has signed anything yet, whatever runs.
    await sweep(s);
    await s.t.mutation(internal.hiringAgreement.sweep, {});
    await s.settle();
    expect(await signatures(s)).toEqual({ [email]: null, [OWNER]: null });

    expect(await signAsWorker(s, token)).toEqual({ complete: true });
    // Pressed again, as a second tap is: the same answer, and nothing is signed twice.
    const signings = async () => (await all(s, "events")).filter((row) => row.type.includes("agreement")).length;
    const before = await signings();
    expect(await signAsWorker(s, token)).toEqual({ complete: true });
    expect(await signings()).toBe(before);
    const signed = await signatures(s);
    expect(signed[email]).toMatchObject({ typedName: "Dana Reyes" });
    expect(signed[email]!.standing).toBeUndefined();
    // The company's says what it is: the name the Owner typed, when they typed it, and the approval it came from.
    expect(signed[OWNER]).toMatchObject({ typedName: "Olive Owner", consent: SIGN_AHEAD_CONSENT, hash: version.hash, standing: { standingId: standing._id, version: 1, approvedAt: standing.approvedAt } });
    expect(signed[OWNER]!.at).toBeGreaterThanOrEqual(signed[email]!.at);
    expect((await all(s, "agreements"))[0]).toMatchObject({ workflow: "signed", signedVersion: 1 });
    const copy = (await s.t.query(api.cleanerOnboarding.signedCopy, { token }))!;
    expect(copy.signatures).toMatchObject([{ typedName: "Dana Reyes", ahead: null }, { typedName: "Olive Owner", ahead: standing.approvedAt }]);

    await rest(s, token);
    expect(await routeState(s, applicationId)).toMatchObject({ state: "activated" });
    expect((await all(s, "cleaners"))[0].status).toBe("ready");
    expect((await all(s, "events")).filter((row) => row.actor.kind === "member")).toHaveLength(clicks);
  });

  it("goes out on the interview path too, after an offer a person made", async () => {
    const s = await hiring();
    await signAhead(s);
    const { applicationId, email } = await s.apply("met@example.test");
    await s.settle();
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId, decision: "offer" });
    const offerId = await s.as.mutation(api.hiringOffers.draft, { companyId: s.companyId, applicationId, startConditions: "", expectations: "" });
    await s.as.mutation(api.hiringOffers.requestSend, { companyId: s.companyId, offerId });
    const [approval] = await s.as.query(api.approvals.list, { companyId: s.companyId });
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
    await s.settle();
    const token = await accept(s, email);
    expect(await all(s, "agreements")).toHaveLength(1);
    expect(await signAsWorker(s, token)).toEqual({ complete: true });
    const [handoff] = await all(s, "onboardingHandoffs");
    expect(handoff.requirements.find((row) => row.key === "agreement")).toMatchObject({ status: "done" });
    // Being ready for work is still the Owner's to say here.
    expect((await all(s, "cleaners"))[0].status).toBe("onboarding");
  });

  it("is signed once and sent once, however many times it is asked for", async () => {
    const s = await automatic();
    const { token } = await hired(s, "often@example.test");
    const [handoff] = await all(s, "onboardingHandoffs");
    await Promise.all(Array.from({ length: 20 }, () => s.t.mutation(internal.hiringAgreement.send, { handoffId: handoff._id })));
    await s.settle();
    expect(await all(s, "agreements")).toHaveLength(1);
    const { agreement } = (await s.t.query(api.cleanerOnboarding.view, { token, asOf: Date.now() }))!;
    await Promise.allSettled(Array.from({ length: 20 }, () => s.t.mutation(api.cleanerOnboarding.signAgreement, { token, typedName: "Dana Reyes", hash: agreement!.hash!, agreed: true })));
    await s.settle();
    expect((await all(s, "events")).filter((row) => row.type === "agreement.signer_signed")).toHaveLength(2);
    expect((await all(s, "events")).filter((row) => row.type === "agreement.signed")).toHaveLength(1);
  });

  it("reaches someone who accepted while it wasn't allowed, once it is again", async () => {
    const s = await automatic();
    await s.as.mutation(api.permissions.set, { companyId: s.companyId, action: SIGN_AHEAD, level: "off" });
    const { applicationId } = await hired(s, "later@example.test");
    expect(await all(s, "agreements")).toEqual([]);
    expect(await routeState(s, applicationId)).toMatchObject({ state: "needs_verification", who: "office" });
    await s.as.mutation(api.permissions.set, { companyId: s.companyId, action: SIGN_AHEAD, level: "execute_and_report" });
    await s.t.mutation(internal.hiringAgreement.sweep, {});
    await s.settle();
    expect(await all(s, "agreements")).toHaveLength(1);
  });
});

describe("what the approval doesn't cover", () => {
  it("prepares nothing for a returning worker, an offer that pays something else, or someone who accepted before it", async () => {
    const s = await hiring();
    const { applicationId, email } = await s.apply("before@example.test");
    await s.settle();
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId, decision: "offer" });
    const offerId = await s.as.mutation(api.hiringOffers.draft, { companyId: s.companyId, applicationId, startConditions: "", expectations: "" });
    await s.as.mutation(api.hiringOffers.requestSend, { companyId: s.companyId, offerId });
    const [approval] = await s.as.query(api.approvals.list, { companyId: s.companyId });
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
    await s.settle();
    await accept(s, email);
    vi.advanceTimersByTime(DAY);
    await signAhead(s);
    const [handoff] = await all(s, "onboardingHandoffs");
    const send = () => s.t.mutation(internal.hiringAgreement.send, { handoffId: handoff._id });
    expect(await send()).toBe("no");
    const change = (patch: Partial<Doc<"onboardingHandoffs">>) => s.t.run((ctx) => ctx.db.patch(handoff._id, patch));
    await change({ createdAt: Date.now(), returning: true });
    expect(await send()).toBe("no");
    await change({ returning: undefined, terms: { ...handoff.terms, pay: { kind: "share", shareBps: 5000 } } });
    expect(await send()).toBe("no");
    expect(await all(s, "agreements")).toEqual([]);
    // Everything as approved: it goes.
    await change({ terms: handoff.terms });
    expect(await send()).toBe("sent");
  });

  it("stops when the role's pay or words change, the Owner is no longer one, or all agents are stopped", async () => {
    const s = await hiring();
    await signAhead(s);
    const problem = async () => (await s.as.query(api.hiringAgreement.forRole, target(s))).standing?.problem?.code ?? null;
    expect(await problem()).toBeNull();
    const need = (await s.t.run((ctx) => ctx.db.get(s.needId)))!;
    await s.t.run((ctx) => ctx.db.patch(s.needId, { responsibilities: "Something else entirely." }));
    expect(await problem()).toBe("role_changed");
    await s.t.run((ctx) => ctx.db.patch(s.needId, { responsibilities: need.responsibilities, compensation: { ...need.compensation!, pay: { kind: "share", shareBps: 3000 } } }));
    expect(await problem()).toBe("role_changed");
    await s.t.run((ctx) => ctx.db.patch(s.needId, { compensation: need.compensation }));
    expect(await problem()).toBeNull();
    await s.as.mutation(api.companies.pauseAgent, { companyId: s.companyId, agent: "recruiter" });
    expect(await problem()).toBe("agent_paused");
    await s.as.mutation(api.companies.resumeAgent, { companyId: s.companyId, agent: "recruiter" });
    await s.t.run(async (ctx) => { const [row] = await ctx.db.query("standingAgreements").collect(); await ctx.db.patch(row.signer.memberId, { name: "Renamed" }); });
    expect(await problem()).toBe("signer");
  });

  it("adds no signature once it is stopped: the worker's stands, and the Owner signs that one by hand", async () => {
    const s = await automatic();
    const { applicationId, email, token } = await hired(s, "midway@example.test");
    const page = async () => s.as.query(api.companyAgreements.get, { companyId: s.companyId, agreementId: (await all(s, "agreements"))[0]._id });
    // On the agreement's own page it is with the worker, and nobody is asked for the signature given ahead.
    expect(await page()).toMatchObject({ signedAhead: true, standing: { kind: "with_signer", who: "Dana Reyes" } });
    await s.as.mutation(api.hiringAgreement.stop, target(s));
    expect(await signAsWorker(s, token)).toEqual({ complete: false });
    expect(await page()).toMatchObject({ signedAhead: true, standing: { kind: "your_signature" } });
    expect((await signatures(s))[OWNER]).toBeNull();
    expect((await signatures(s))[email]).toMatchObject({ typedName: "Dana Reyes" });
    await s.t.mutation(internal.hiringPath.check, { applicationId });
    expect(await routeState(s, applicationId)).toMatchObject({ state: "needs_verification", who: "office" });
    expect(await forWorker(s)).toMatchObject({ agreement: { youCanCountersign: true } });
    // Starting again later doesn't reach back to a copy sent under the one that was stopped.
    await signAhead(s, "Olive Again");
    await s.t.mutation(internal.hiringAgreement.sweep, {});
    await s.settle();
    expect((await signatures(s))[OWNER]).toBeNull();
    const { url } = await s.as.mutation(api.onboardingSetup.countersignLink, { companyId: s.companyId, cleanerId: (await all(s, "cleaners"))[0]._id });
    const signToken = url.split("/c/sign/")[1];
    await s.t.mutation(api.sign.signNow, { token: signToken, typedName: "Olive By Hand", hash: (await s.t.query(api.sign.view, { token: signToken }))!.hash!, agreed: true });
    await s.settle();
    expect((await signatures(s))[OWNER]).toMatchObject({ typedName: "Olive By Hand" });
    expect((await signatures(s))[OWNER]!.standing).toBeUndefined();
  });

  it("never signs words a person changed, or for a worker who declined", async () => {
    const s = await automatic();
    const { token } = await hired(s, "changed@example.test");
    const [agreement] = await all(s, "agreements");
    const id = { companyId: s.companyId, agreementId: agreement._id };
    await s.as.mutation(api.agreementSigning.withdrawRequest, { ...id, reason: "Changing the schedule" });
    await s.settle();
    const answered = await s.as.mutation(api.companyAgreements.answer, { ...id, baseVersion: 1, answers: { payFrequency: "Monthly" } });
    expect(answered).toMatchObject({ ok: true });
    const detail = await s.as.query(api.companyAgreements.get, id);
    await s.as.mutation(api.companyAgreements.approveVersion, { ...id, version: detail.currentVersion, hash: detail.version.hash });
    await s.as.mutation(api.agreementSigning.send, id);
    await s.settle();
    expect(await signAsWorker(s, token)).toEqual({ complete: false });
    expect((await signatures(s))[OWNER]).toBeNull();
    expect(await all(s, "agreements")).toHaveLength(1);

    const other = await hired(s, "declined@example.test", {}, { name: "Lee Park" });
    const theirs = (await all(s, "agreementSigningLinks")).find((row) => row.signerEmail === "declined@example.test")!;
    await s.t.mutation(api.sign.decline, { token: (await linkToken("sign", theirs.publicId))!, reason: "Not for me" });
    await s.t.mutation(internal.hiringAgreement.sweep, {});
    await s.settle();
    expect((await all(s, "agreements")).filter((row) => row.workflow === "declined")).toHaveLength(1);
    expect(await all(s, "agreements")).toHaveLength(2);
    // The path's next look, within the hour, puts it in front of the office. Nobody is sent a second one.
    vi.advanceTimersByTime(HOUR + 1);
    await sweep(s);
    expect(await routeState(s, other.applicationId)).toMatchObject({ state: "needs_verification", who: "office" });
    expect(await all(s, "agreements")).toHaveLength(2);
  });
});

describe("someone who is no longer being hired", () => {
  const link = async (s: Hiring, email: string) => (await linkToken("sign", (await all(s, "agreementSigningLinks")).find((row) => row.signerEmail === email)!.publicId))!;
  const signByLink = async (s: Hiring, email: string) => {
    const token = await link(s, email);
    const { hash } = (await s.t.query(api.sign.view, { token })) as { hash: string };
    await s.t.mutation(api.sign.signNow, { token, typedName: "Dana Reyes", hash, agreed: true });
    await s.settle();
  };

  it("closes the agreement that was waiting for them when they withdraw, so nobody can sign it", async () => {
    const s = await automatic();
    const { applicationId, email } = await hired(s, "gone@example.test");
    await s.as.mutation(api.applications.recordWithdrawal, { companyId: s.companyId, applicationId });
    await s.settle();
    expect((await all(s, "onboardingHandoffs"))[0].status).toBe("cancelled");
    expect((await all(s, "agreementSignatureRequests"))[0].status).toBe("withdrawn");
    expect((await all(s, "agreements"))[0].workflow).toBe("withdrawn");
    await expect(signByLink(s, email)).rejects.toThrow();
    expect(await signatures(s)).toEqual({ [email]: null, [OWNER]: null });
    // And no new one is made for them.
    await s.t.mutation(internal.hiringAgreement.sweep, {});
    await s.settle();
    expect(await all(s, "agreements")).toHaveLength(1);
  });

  it("adds none once a person closed their application, and still adds it for someone already working", async () => {
    const s = await automatic();
    const { applicationId, email } = await hired(s, "closed@example.test");
    await s.as.mutation(api.applications.close, { companyId: s.companyId, applicationId, reason: "no_response" });
    await s.settle();
    // Their onboarding stops with it: the hand-off, their page, and the agreement waiting for them.
    expect((await all(s, "onboardingHandoffs"))[0].status).toBe("cancelled");
    expect((await all(s, "portalLinks")).every((row) => row.revokedAt !== undefined)).toBe(true);
    expect((await all(s, "agreementSignatureRequests"))[0].status).toBe("withdrawn");
    expect((await all(s, "tasks")).map((row) => row.title)).toContain("Dana Reyes's application was closed after they accepted");
    await expect(signByLink(s, email)).rejects.toThrow();
    expect((await signatures(s))[OWNER]).toBeNull();

    // Where the agreement doesn't hold work, someone can be active before they sign it. They are hired: it is signed for the company.
    const t = await hiring();
    await selfServeOnboarding(t);
    await screened(t);
    await signAhead(t);
    await onPath(t, "skip_interview_auto");
    const active = await hired(t, "active@example.test");
    await rest(t, active.token);
    expect((await all(t, "cleaners"))[0].status).toBe("ready");
    expect((await all(t, "onboardingHandoffs"))[0].status).toBe("complete");
    expect((await all(t, "applications"))[0].closure).toMatchObject({ reason: "hired" });
    expect((await all(t, "tasks")).map((row) => row.title).join()).not.toContain("after they accepted");
    await signByLink(t, active.email);
    expect((await signatures(t))[OWNER]).toMatchObject({ standing: { version: 1 } });
    expect((await all(t, "agreements"))[0].workflow).toBe("signed");
  });

  it("adds no company signature for someone suspended, restricted, or whose onboarding ended, however they sign", async () => {
    for (const stopped of ["suspended", "restricted", "cancelled"] as const) {
      const s = await automatic();
      const { email } = await hired(s, `${stopped}@example.test`);
      const [cleaner] = await all(s, "cleaners");
      const [handoff] = await all(s, "onboardingHandoffs");
      await s.t.run(async (ctx) => {
        if (stopped === "suspended") await ctx.db.patch(cleaner._id, { status: "suspended" });
        if (stopped === "cancelled") await ctx.db.patch(handoff._id, { status: "cancelled" });
        if (stopped === "restricted") {
          const owner = (await ctx.db.query("members").collect()).find((row) => row.role === "owner")!;
          const requestId = await ctx.db.insert("personnelRequests", { companyId: s.companyId, cleanerId: cleaner._id, kind: "rehire_restriction", details: {}, reason: "Test", status: "approved", requestedBy: owner._id, requestedAt: Date.now() });
          await ctx.db.patch(cleaner._id, { rehireRestriction: { requestId } });
        }
      });
      await signByLink(s, email);
      const signed = await signatures(s);
      expect(signed[email], stopped).toMatchObject({ typedName: "Dana Reyes" });
      expect(signed[OWNER], stopped).toBeNull();
      expect((await all(s, "agreements"))[0].workflow, stopped).toBe("partially_signed");
    }
  });
});

describe("with the hiring path", () => {
  it("takes the agreement off the office's list, and asks for the path to be approved again when it changes", async () => {
    const s = await hiring();
    await screened(s);
    await s.as.mutation(api.hiringPath.setCompany, { companyId: s.companyId, on: true });
    const asked = { ...target(s), path: "skip_interview_auto" as const, ...ASKED, seats: 2 };
    expect((await s.as.query(api.hiringPath.preview, asked)).office.map((row) => row.key)).toEqual(["agreement"]);
    await signAhead(s);
    expect((await s.as.query(api.hiringPath.preview, asked)).office).toEqual([]);
    await approvePath(s);
    expect((await s.as.query(api.hiringPath.forRole, target(s))).policy!.problem).toBeNull();
    await s.as.mutation(api.hiringAgreement.stop, target(s));
    expect((await s.as.query(api.hiringPath.forRole, target(s))).policy!.problem).toMatchObject({ code: "agreement_changed", kind: "stale" });
    // An offer isn't sent on a path that no longer says what happens next.
    const { applicationId } = await s.apply("stale@example.test");
    await s.settle();
    expect(await routeState(s, applicationId)).toMatchObject({ state: "exception", code: "policy_agreement_changed" });
    expect(() => offerToken("stale@example.test")).toThrow();
  });
});

describe("an agreement whose send was lost", () => {
  /** A new worker's agreement, made but never handed over: its one job is gone, and `minutes` go by. */
  const lost = async (minutes: number, more: Partial<Doc<"agreementSignatureRequests">> = {}) => {
    const s = await automatic();
    const { email, token } = await hired(s, "lost@example.test");
    await s.settle();
    const [request] = await all(s, "agreementSignatureRequests");
    const read = async () => ({ request: (await all(s, "agreementSignatureRequests"))[0], agreement: (await all(s, "agreements"))[0], links: (await all(s, "agreementSigningLinks")).length, written: (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "signature_request").length });
    await s.t.run(async (ctx) => {
      for (const link of await ctx.db.query("agreementSigningLinks").collect()) await ctx.db.delete(link._id);
      for (const message of await ctx.db.query("messages").collect()) if (message.purpose === "signature_request") await ctx.db.delete(message._id);
      await ctx.db.patch(request._id, { status: "queued", providerRequestId: undefined, sentAt: undefined, createdAt: Date.now(), ...more });
      await ctx.db.patch(request.agreementId, { workflow: "sent" });
    });
    vi.setSystemTime(Date.now() + minutes * 60_000);
    mockEmails.length = 0;
    const look = async () => { const seen = await s.t.mutation(internal.agreementSigning.sweepWaiting, {}); await s.settle(); return seen; };
    return { s, email, token, read, look };
  };

  it("is handed over again, once: it waits on the new worker's page, and its email is written once", async () => {
    const { s, token, read, look } = await lost(15);
    const page = async () => (await s.t.query(api.cleanerOnboarding.view, { token, asOf: Date.now() }))!.agreement;
    expect((await page())?.canSign ?? false).toBe(false);
    expect(await look()).toBe(1);
    expect(await read()).toMatchObject({ request: { status: "sent" }, agreement: { workflow: "sent" }, links: 2, written: 1 });
    expect(await page()).toMatchObject({ canSign: true });
    expect(await look()).toBe(0);
    expect(await read()).toMatchObject({ links: 2, written: 1 });
    expect(await signAsWorker(s, token)).toEqual({ complete: true });
  });

  it("is left alone while its job may still come, and while a restore is being settled", async () => {
    const early = await lost(5);
    expect(await early.look()).toBe(0);
    expect((await early.read()).request.status).toBe("queued");
    const restored = await lost(15);
    const lockdownId = await restored.s.t.run((ctx) => ctx.db.insert("lockdowns", { reason: "Restored from the 03:00 backup", startedAt: Date.now() }));
    expect(await restored.look()).toBe(0);
    await restored.s.t.run((ctx) => ctx.db.patch(lockdownId, { releasedAt: Date.now() }));
    expect(await restored.look()).toBe(0);
    expect((await restored.read()).request.status).toBe("queued");
    expect(emailsTo(restored.email)).toEqual([]);
  });

  it("is said to have failed a day later, or when another service may already have taken it, and can be sent again", async () => {
    for (const { minutes, more, words } of [{ minutes: 25 * 60, more: {}, words: "nobody was asked to sign" }, { minutes: 15, more: { provider: "another" }, words: "Check with the signing service" }]) {
      const { email, read, look } = await lost(minutes, more);
      expect(await look()).toBe(1);
      expect(await read()).toMatchObject({ request: { status: "failed", problem: expect.stringContaining(words) }, agreement: { workflow: "delivery_failed" }, links: 0, written: 0 });
      expect(emailsTo(email)).toEqual([]);
    }
  });
});

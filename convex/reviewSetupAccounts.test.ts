/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-071, P2-072, P3-056, P3-057, P3-058): company setup, texting registration and account
 * management. A texting evidence file is only one just uploaded, a company stopped on the older form can start again,
 * an unsigned agreement version is never labelled signed, erasing a cleaner removes their portal codes, and a required
 * video is not finished by reporting a shorter length. Each test failed before its repair. Telnyx is faked
 * (tests/textingHarness.ts); no real network calls and only fake credentials.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, readyMessaging, refusal, start, withLinkSecret, type T } from "../tests/harness";
import { ADMIN } from "../tests/trustHarness";
import { BUSINESS, fakeTelnyx, KEY, NUMBER, revision, settle } from "../tests/textingHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const HOUR = 60 * 60 * 1000;

function textingEnv() {
  vi.useFakeTimers();
  process.env.TELNYX_API_KEY = "KEY_test";
  process.env.MAILBOX_TOKEN_KEY = KEY;
  process.env.STAFF_BOOTSTRAP_EMAIL = ADMIN.email;
  process.env.TELNYX_WEBHOOK_URL = "https://deployment.convex.site.test";
  vi.stubGlobal("fetch", fakeTelnyx().fetcher);
}
function clearTextingEnv() {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const name of ["TELNYX_API_KEY", "MAILBOX_TOKEN_KEY", "STAFF_BOOTSTRAP_EMAIL", "TELNYX_WEBHOOK_URL", "ACTION_LINK_SECRET", "CONVEX_SITE_URL"]) delete process.env[name];
}

async function ownerMemberId(t: T, companyId: Id<"companies">): Promise<Id<"members">> {
  return t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId && row.role === "owner")!._id);
}

describe("texting registration", () => {
  beforeEach(textingEnv);
  afterEach(clearTextingEnv);

  // Scenario: company A keeps a cleaner's completed W-9 (a stored PDF on A's tax record). Three hours later the
  // Owner of company B, who has the file's storage id, adds it as evidence to B's texting setup, opens it, then
  // removes the item. Expected: refused, like every other upload path (lib/uploads.ts freshUpload, P3-022,
  // P3-040, P4-034, P4-062). Texting evidence only checks that no other texting evidence holds the id.
  // P2-071. Before the repair: accepted; B gets a signed address for A's W-9, and removing B's evidence item deletes A's W-9 from storage.
  it("does not let another company take a stored file into its texting evidence by its id", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const { cleanerId: rosa } = await a.as.mutation(api.workforce.add, { companyId: a.companyId, person: { name: "Rosa Diaz", engagement: "contractor" } });
    const w9 = await t.run(async (ctx) => {
      const documentId = await ctx.storage.store(new Blob(["%PDF-1.4 W-9 for Rosa Diaz, SSN ***-**-1234"], { type: "application/pdf" }));
      await ctx.db.insert("taxDocuments", { companyId: a.companyId, cleanerId: rosa, form: "w9", status: "completed", documentId, completedAt: Date.now(), updatedAt: Date.now() });
      return documentId;
    });
    vi.setSystemTime(Date.now() + 3 * HOUR);
    const b = await company(t, "owner-b", "Bravo Cleaning");
    await b.as.mutation(api.textingSetup.open, { companyId: b.companyId });
    let added: Id<"textingEvidence"> | null = null;
    try {
      added = (await b.as.mutation(api.textingCase.addEvidence, { companyId: b.companyId, purpose: "business_document", describes: "Our registration", storageId: w9, name: "registration.pdf" })).evidenceId;
    } catch {
      added = null;
    }
    await settle(t);
    let readable = false;
    if (added) {
      process.env.ACTION_LINK_SECRET = "x".repeat(40);
      process.env.CONVEX_SITE_URL = "https://deployment.convex.site.test";
      readable = Boolean((await b.as.query(api.textingCase.fileLink, { companyId: b.companyId, evidenceId: added })).url);
      await b.as.mutation(api.textingCase.removeEvidence, { companyId: b.companyId, evidenceId: added });
    }
    const stillStored = await t.run(async (ctx) => (await ctx.storage.get(w9)) !== null);
    expect({ accepted: added !== null, readable, aW9StillStored: stillStored }).toEqual({ accepted: false, readable: false, aW9StillStored: true });
  });

  // Scenario: a request filed with the older form (no guided setup) is picked up by provisioning, which stops it
  // with "Selestial needs you to finish Set up business texting." (texting.ts provision). The Owner opens Set up
  // business texting as told. open() attaches that failed request (only rejected/cancelled are left behind), and
  // editable() only allows needs_you/rejected/cancelled, so nothing can be changed or sent; withdraw needs
  // "requested", and staff approve/reject/sendBack need "requested" too. Expected: the Owner can fill in and save
  // the setup they were asked to finish.
  // P2-072. Before the repair: every change is refused with "Your details are with Selestial and the carriers now, so they can't be changed here."
  it("lets the Owner finish the texting setup an older-form request was stopped for", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const requestedBy = await ownerMemberId(t, companyId);
    const requestId = await t.run((ctx) =>
      ctx.db.insert("textingRequests", {
        companyId,
        status: "approved",
        phoneNumber: NUMBER,
        brand: { displayName: "Alpha Cleaning", companyName: "Alpha Cleaning LLC", phone: "+15125550100", street: "1 Main St", city: "Austin", state: "TX", postalCode: "78701", email: "help@alpha.example", website: "https://alpha.example", vertical: "PROFESSIONAL" },
        consentWording: "Alpha Cleaning texts you about your cleanings. Reply STOP to opt out.",
        requestedBy,
        requestedAt: Date.now(),
        decidedAt: Date.now(),
      }),
    );
    await t.action(internal.texting.provision, { requestId });
    const stopped = await t.run((ctx) => ctx.db.get(requestId));
    expect(stopped).toMatchObject({ status: "failed", step: "Selestial needs you to finish Set up business texting." });

    await as.mutation(api.textingSetup.open, { companyId });
    let saved = "saved";
    try {
      await as.mutation(api.textingSetup.save, { companyId, revision: await revision(as, companyId), step: "business", business: BUSINESS });
    } catch (error) {
      saved = await refusal(Promise.reject(error));
    }
    expect(saved).toBe("saved");
  });
});

describe("company agreements", () => {
  // Scenario: an agreement went through version 1 (the first draft) and version 2, and version 2 was signed
  // (the fields signingStore.ts writes when the last signer signs). The Owner opens version 1 under Versions &
  // Changes and downloads it (detail.tsx exports the version being viewed). Expected: the PDF footer does not
  // call the unsigned first draft signed. exportVersion labels by the agreement's workflow, not the version.
  // P3-056. Before the repair: the footer reads "<title> | version 1 | Signed | <hash>" on a draft nobody signed.
  it("does not label an earlier unsigned version as Signed when it is exported", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const agreementId = await as.mutation(api.companyAgreements.create, { companyId, docType: "contractor_agreement" });
    const first = await as.query(api.companyAgreements.get, { companyId, agreementId });
    await as.mutation(api.companyAgreements.saveText, { companyId, agreementId, baseVersion: first.currentVersion, markdown: `${first.version.markdown}\n\nPayment is due within 7 days.` });
    const second = await as.query(api.companyAgreements.get, { companyId, agreementId });
    expect(second.currentVersion).toBe(first.currentVersion + 1);
    await t.run((ctx) => ctx.db.patch(ctx.db.normalizeId("agreements", String(agreementId))!, { workflow: "signed", signedVersion: second.currentVersion, provenance: "provider_signed", updatedAt: Date.now() }));
    const signedCopy = await as.mutation(api.companyAgreements.exportVersion, { companyId, agreementId, version: second.currentVersion, format: "pdf" });
    expect(signedCopy.footer).toContain("| Signed |");
    const earlier = await as.mutation(api.companyAgreements.exportVersion, { companyId, agreementId, version: first.currentVersion, format: "pdf" });
    expect(earlier.footer).not.toContain("Signed");
  });
});

describe("erasing a cleaner", () => {
  beforeEach(() => {
    process.env.MESSAGING_PROVIDER = "mock";
  });
  afterEach(() => {
    delete process.env.MESSAGING_PROVIDER;
    vi.useRealTimers();
  });

  // Scenario: during onboarding the cleaner asks for a verification code on her own mobile (cleanerOnboarding
  // sendPhoneCode keeps the number in portalCodes.to). She later asks the company to erase her, and the Owner
  // erases her (dataRights.eraseCleaner). Expected: her number is gone everywhere, as the erasure record says
  // for her details and past messages. eraseCleanerRecords (lib/trust/erase.ts) never touches portalCodes.
  // P3-057. Before the repair: after erasure her mobile number is still stored on the code rows, with nothing that ever removes it.
  it("removes the cleaner's phone number from the verification codes sent to her", async () => {
    await withLinkSecret(async () => {
      vi.useFakeTimers();
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      await readyMessaging(t, companyId, "Alpha Cleaning");
      const { cleanerId } = await as.mutation(api.workforce.add, { companyId, person: { name: "Rosa Diaz", engagement: "contractor", phone: "+15125550101", email: "rosa@example.com", serviceAreas: ["78701"] } });
      const { linkId } = (await as.mutation(api.portalAccess.invite, { companyId, cleanerId })) as { linkId: Id<"portalLinks"> };
      const { url } = await as.mutation(api.portalAccess.reveal, { companyId, linkId });
      const token = url.split("/c/portal/")[1];
      await t.mutation(api.cleanerOnboarding.sendPhoneCode, { token, phone: "(512) 555-0177" });
      expect((await t.run((ctx) => ctx.db.query("portalCodes").collect())).map((row) => row.to)).toEqual(["+15125550177"]);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      await as.mutation(api.dataRights.eraseCleaner, { companyId, cleanerId, confirm: "ERASE" });
      const left = (await t.run((ctx) => ctx.db.query("portalCodes").collect())).filter((row) => row.to !== undefined).map((row) => row.to);
      expect(left).toEqual([]);
    });
  });
});

describe("cleaner onboarding training", () => {
  afterEach(() => vi.useRealTimers());

  // Scenario: the company's required training is a 30-minute video. The cleaner's page reports the real length
  // (1800 s) as she watches the first 30 seconds; then a report says the video is 30 seconds long, at 30 s.
  // Expected: still not watched; the length the page already reported (stored as durationSeconds) is not
  // replaced by a shorter one. Each call trusts the duration it is given.
  // P3-058. Before the repair: completed as "video_watched" and the training step is done 30 seconds into a 30-minute required video.
  it("does not count a required video as watched when the reported length shrinks", async () => {
    await withLinkSecret(async () => {
      vi.useFakeTimers();
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      const current = (await as.query(api.onboardingSetup.get, { companyId })).published.content;
      await as.mutation(api.onboardingSetup.saveDraft, { companyId, content: { ...current, training: { modules: [{ key: "safety", title: "Chemical safety", kind: "video", required: true, videoUrl: "https://videos.example.com/safety.mp4" }] } } });
      await as.mutation(api.onboardingSetup.publish, { companyId, again: [] });
      // Hired after publishing, so she follows the version with this training (people added earlier keep theirs).
      const { cleanerId } = await as.mutation(api.workforce.add, { companyId, person: { name: "Rosa Diaz", engagement: "contractor", phone: "+15125550101", email: "rosa@example.com", serviceAreas: ["78701"] } });
      const { linkId } = (await as.mutation(api.portalAccess.invite, { companyId, cleanerId })) as { linkId: Id<"portalLinks"> };
      const { url } = await as.mutation(api.portalAccess.reveal, { companyId, linkId });
      const token = url.split("/c/portal/")[1];
      await t.mutation(api.cleanerOnboarding.startModule, { token, moduleKey: "safety" });
      for (let at = 10; at <= 30; at += 10) {
        vi.setSystemTime(Date.now() + 10_000);
        await t.mutation(api.cleanerOnboarding.videoProgress, { token, moduleKey: "safety", position: at, duration: 1800 });
      }
      const result = await t.mutation(api.cleanerOnboarding.videoProgress, { token, moduleKey: "safety", position: 30, duration: 30 });
      expect(result).toMatchObject({ completed: false, trainingDone: false });
    });
  });
});

/** @vitest-environment edge-runtime */
/**
 * Platform review (P4-019 to P4-024): data handling. Erasing customers and cleaners, what a View-mode support session
 * shows, who can start a company deletion, and import rows that fail.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { company, HOUR, NOW, refusal, staffWith, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockOutbox } from "./lib/messaging/provider";

/** 10:00 in Chicago on the test day, outside quiet hours. */
const MORNING = NOW + 4 * HOUR;
const DANA = "+15125550188";

type S = Awaited<ReturnType<typeof setup>>;

/** The seeded client with her own phone and permission for work texts, as clientConversations.test.ts sets her up. */
async function client(s: S) {
  const customerId = s.place.customerId;
  await s.as.mutation(api.clients.saveContact, { companyId: s.companyId, customerId, name: "Dana Whitfield", phone: DANA, roles: ["primary"], propertyIds: [] });
  await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: customerId }, channel: "sms", category: "operational", status: "granted", source: "web_form" });
  return customerId;
}

const text = (s: S, customerId: Id<"customers">, body: string, extra: Record<string, unknown> = {}) =>
  s.as.mutation(api.clientConversations.send, { companyId: s.companyId, customerId, contactId: null, channel: "sms", to: DANA, body, ...extra });

const erase = (s: S, customerId: Id<"customers">) => s.as.mutation(api.dataRights.eraseCustomer, { companyId: s.companyId, customerId, confirm: "ERASE" });

describe("Erasing a customer", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    vi.setSystemTime(MORNING);
  });
  afterEach(() => undo());

  it("stops a follow-up text the office scheduled to her before she was erased", async () => {
    const s = await setup(["Lena"]);
    const customerId = await client(s);
    const scheduled = await text(s, customerId, "Checking in: how was the clean, Dana?", { sendAt: MORNING + 2 * HOUR });
    expect(scheduled.status).toBe("held");

    const result = await erase(s, customerId);
    // The deletion record promises this.
    expect(result.steps.find((step) => step.step === "Queued messages")?.detail).toBe("Any message still waiting to go to this customer was stopped.");

    // The scheduler reaches the time the follow-up was due.
    vi.advanceTimersByTime(3 * HOUR);
    await flush(s.t);
    // Nothing reaches the erased customer's phone.
    expect(mockOutbox.filter((m) => m.to === DANA).map((m) => m.body)).toEqual([]);
    const row = await s.t.run((ctx) => ctx.db.get(scheduled.messageId));
    expect(row?.status).toBe("not_sent");
    expect(row?.to).toBeUndefined();
  });

  it("removes her texts and phone number from the Inbox and from the messages sent to her", async () => {
    const s = await setup(["Lena"]);
    const customerId = await client(s);
    await text(s, customerId, "Hi Dana, Lena is on her way.");
    await flush(s.t);
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: DANA, body: "Thanks! The door code is 4471 and the dog is Biscuit.", receivedAt: Date.now() });
    await flush(s.t);

    await erase(s, customerId);

    const left = await s.t.run(async (ctx) => ({
      inbound: (await ctx.db.query("smsInbound").collect()).map((row) => row.body),
      conversations: (await ctx.db.query("smsConversations").collect()).map((row) => row.address),
      sent: (await ctx.db.query("messages").collect()).filter((row) => row.purpose === "customer_message").map((row) => ({ to: row.to, body: row.body })),
    }));
    // What she wrote and her number are gone from the Inbox's own copy; and, as for an erased cleaner,
    // past messages keep no phone number and no words naming her.
    expect({
      inboxWords: left.inbound.some((body) => body.includes("4471")),
      inboxNumber: left.conversations.includes(DANA),
      sentToHer: left.sent.filter((row) => row.to === DANA || row.body.includes("Dana")).length,
    }).toEqual({ inboxWords: false, inboxNumber: false, sentToHer: 0 });
  });
});

// ── Admin Support Sessions ───────────────────────────────────────────────────────────────────────────

/** A staff admin whose second factor was confirmed a minute ago, as support.test.ts uses. */
const STAFF = { subject: "user_review_admin", email: "review-admin@selestial.example", emailVerified: true, name: "Review Admin", fva: [1, 1] };

describe("A View-mode support session", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    vi.setSystemTime(MORNING);
    process.env.STAFF_BOOTSTRAP_EMAIL = STAFF.email;
    process.env.SUPPORT_ACCESS = "on";
  });
  afterEach(() => {
    undo();
    delete process.env.STAFF_BOOTSTRAP_EMAIL;
    delete process.env.SUPPORT_ACCESS;
  });

  it("does not show a customer's own texts until content is revealed with a reason", async () => {
    const s = await setup(["Lena"]);
    const customerId = await client(s);
    await text(s, customerId, "Hi Dana, Lena is on her way.");
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: DANA, body: "The door code is 4471, the alarm is off.", receivedAt: Date.now() });
    await flush(s.t);
    const conversationId = await s.t.run(async (ctx) => (await ctx.db.query("smsConversations").collect()).find((row) => row.address === DANA)!._id);

    const staff = s.t.withIdentity(STAFF);
    const supportSessionId = await staff.mutation(api.support.start, { companyId: s.companyId, reason: "Owner says the Inbox looks wrong" });
    const thread = (await staff.query(api.smsConversations.thread, { companyId: s.companyId, supportSessionId, conversationId }))!;
    // The company's own outgoing text is hidden, as designed...
    expect(thread.items.find((item) => item.direction === "outgoing")?.body).toBe("Hidden in support session");
    // ...and so must be what the customer wrote (Care's own copy already hides it; the Inbox does not).
    const incoming = thread.items.filter((item) => item.direction === "incoming").map((item) => item.body);
    expect(incoming).toEqual(["Hidden in support session"]);
  });
});

// ── Deleting a whole company ─────────────────────────────────────────────────────────────────────────

const DESTROYER = { subject: "user_review_destroyer", email: "review-destroyer@selestial.example", name: "Dee Stroyer", emailVerified: true, fva: [1, 1] };
const HELPER = { subject: "user_review_helper", email: "review-helper@selestial.example", name: "Helper", emailVerified: true, fva: [1, 1] };

describe("Starting a company deletion", () => {
  beforeEach(() => {
    process.env.PUBLIC_FORM_SECRET = "review-form-secret";
  });
  afterEach(() => {
    delete process.env.PUBLIC_FORM_SECRET;
  });

  it("needs a request verified as coming from the company itself, not a customer's own erasure request about it", async () => {
    const t = start();
    const alpha = await company(t, "owner-a", "Alpha Cleaning");
    await staffWith(t, HELPER, []);
    await staffWith(t, DESTROYER, ["records.destroy"]);
    // One of Alpha's customers asks, through the public site, for *her* details at Alpha to be deleted.
    const submitted = await t.mutation(api.requests.submit, {
      secret: "review-form-secret",
      kind: "privacy",
      subtype: "deletion",
      name: "Dana Whitfield",
      email: "dana@example.com",
      relationship: "customer_of_a_cleaning_company",
      businessName: "Alpha Cleaning",
      details: "Please delete my details from Alpha Cleaning.",
      visitorKey: "visitor-1",
    });
    expect(submitted.status).toBe("saved");
    const requestId = await t.run(async (ctx) => (await ctx.db.query("trustRequests").collect())[0]._id);
    // Staff keep it with Selestial, about Alpha: the ordinary way a request reaches the right records. Nobody verified anyone.
    await t.withIdentity(HELPER).mutation(api.requests.route, { requestId, routing: "selestial", companyId: alpha.companyId });

    // Starting the whole company's deletion from it must be refused: unverified, and not the company's own request.
    const answer = await refusal(t.withIdentity(DESTROYER).mutation(api.companyDeletion.start, { requestId, confirmName: "Alpha Cleaning" })).catch(() => "started: Alpha is now closing");
    const closing = (await t.run((ctx) => ctx.db.get(alpha.companyId)))?.closingAt !== undefined;
    expect({ answer, closing }).toMatchObject({ closing: false });
  });
});

// ── Erasing a cleaner ────────────────────────────────────────────────────────────────────────────────

describe("Erasing a cleaner", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    vi.setSystemTime(MORNING);
  });
  afterEach(() => undo());

  it("removes how she is paid, the documents she uploaded, and closes her portal link", async () => {
    const s = await setup(["Lena"]);
    const lena = s.cleaners.Lena;
    const now = Date.now();
    // What her onboarding portal records (cleanerOnboarding.setPayout, the identity step's upload, her portal link).
    const seeded = await s.t.run(async (ctx) => {
      const license = await ctx.storage.store(new Blob(["drivers-license-scan"], { type: "image/jpeg" }));
      await ctx.db.insert("payoutPreferences", { companyId: s.companyId, cleanerId: lena, method: "zelle", handle: "+15550101010", status: "replaced", recordedAt: now - 2, recordedBy: { kind: "system" } });
      await ctx.db.insert("payoutPreferences", { companyId: s.companyId, cleanerId: lena, method: "check", mailingAddress: "88 Cedar Ln, Austin TX 78702", status: "confirmed", recordedAt: now - 1, recordedBy: { kind: "system" } });
      await ctx.db.insert("workerRequirements", { companyId: s.companyId, cleanerId: lena, key: "identity", status: "accepted", evidence: { files: [{ storageId: license, name: "lena-drivers-license.jpg", contentType: "image/jpeg", size: 20, uploadedAt: now }] }, acceptedAt: now, updatedAt: now });
      const portal = await ctx.db.insert("portalLinks", { companyId: s.companyId, publicId: "review-portal-lena", holder: "cleaner", cleanerId: lena, purpose: "portal", allowed: ["view"], expiresAt: now + 30 * 24 * HOUR, issuedAt: now, issuedBy: { kind: "system" } });
      return { license, portal };
    });

    await s.as.mutation(api.dataRights.eraseCleaner, { companyId: s.companyId, cleanerId: lena, confirm: "ERASE" });

    const left = await s.t.run(async (ctx) => ({
      payout: (await ctx.db.query("payoutPreferences").collect()).filter((row) => row.cleanerId === lena).map((row) => [row.handle ?? null, row.mailingAddress ?? null]),
      licenseFile: (await ctx.storage.get(seeded.license)) !== null,
      portalRevoked: (await ctx.db.get(seeded.portal))?.revokedAt !== undefined,
    }));
    expect(left).toEqual({ payout: [[null, null], [null, null]], licenseFile: false, portalRevoked: true });
  });
});

// ── Migration ────────────────────────────────────────────────────────────────────────────────────────

const MIG_CUSTOMERS = `J-ID,Display Name,First Name,Last Name,E-mails,Main Phone #s
301,Pat Lee,Pat,Lee,pat@example.com,512-555-0301
`;
/** The site contact's email is mistyped in the old system (no domain ending). */
const MIG_PROPERTIES = `Property ID,Customer ID,Street,City,State,Zip,Site Contact,Site Contact Phone,Site Contact Email
P1,301,12 Elm St,Austin,TX,78701,Front Desk,512-555-0311,frontdesk@harbor
`;

describe("A migration row that fails", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("leaves nothing half made: no untracked property, and the corrected row is not a duplicate of its own leftover", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
    await as.mutation(api.migration.open, { companyId });
    await as.mutation(api.migration.save, { companyId, revision: 1, source: "jobber", wants: ["customers", "properties"] });
    const upload = async (name: string, csv: string) => {
      const storageId = await t.run((ctx) => ctx.storage.store(new Blob([csv], { type: "text/csv" })));
      const fileId = await as.mutation(api.migration.addFile, { companyId, storageId, name });
      await settle();
      return fileId;
    };
    await upload("clients.csv", MIG_CUSTOMERS);
    const propertiesFile = await upload("properties.csv", MIG_PROPERTIES);
    await as.mutation(api.migration.setFileKind, { companyId, fileId: propertiesFile, kind: "properties" });
    await settle();
    for (const file of (await as.query(api.migration.view, { companyId }))!.files) await as.mutation(api.migration.setMapping, { companyId, fileId: file.id, mapping: file.mapping, confirm: true });
    await settle();

    await as.mutation(api.migration.startImport, { companyId });
    await settle();
    const rows = async () => (await as.query(api.migration.rows, { companyId, kind: "properties", filter: "all", offset: 0, limit: 10 })).rows;
    const [p1] = await rows();
    expect(p1.result?.outcome).toBe("failed");
    const left = await t.run(async (ctx) => {
      const made = (await ctx.db.query("properties").collect()).filter((row) => row.address.line1 === "12 Elm St");
      const links = await ctx.db.query("migrationLinks").collect();
      // What the migration knows it made (and what its undo removes) is in migrationLinks.
      return { properties: made.length, untracked: made.filter((row) => !links.some((link) => link.recordId === row._id)).length };
    });

    // The owner corrects the email and imports the failed row again.
    await as.mutation(api.migration.reopen, { companyId });
    await as.mutation(api.migration.edit, { companyId, rowIds: [p1.id], field: "siteContactEmail", value: "frontdesk@harbor.example" });
    await settle();
    const again = (await rows())[0];
    // The row failed, so it left nothing: no property, nothing untracked, and the corrected row is ready to import, not a "duplicate" of its own leftover.
    expect({ ...left, state: again.state }).toEqual({ properties: 0, untracked: 0, state: "ready" });
  });
});

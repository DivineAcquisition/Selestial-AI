/** @vitest-environment edge-runtime */
/**
 * Platform review (P1-007 to P1-009, P4-062): setup and Chat. A changed outcome gets its own work, fixed gaps close
 * their items, Home stops asking for drafts that were archived or closed, and Chat takes only a fresh upload. Each
 * test failed before its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, readyCleaner, refusal, start, type T } from "../tests/harness";
import { agentTestEnv } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockChat } from "./lib/chat/model";
import { NOT_ALLOWED } from "./lib/errors";
import type { Priority } from "./lib/setup/schema";

type As = Awaited<ReturnType<typeof company>>["as"];

/** Runs the background work as the server would, with time moving forward and no page open. */
async function drain(t: T, rounds = 30, stepMs = 20_000) {
  for (let i = 0; i < rounds; i += 1) {
    vi.advanceTimersByTime(stepMs);
    await t.finishInProgressScheduledFunctions();
  }
}

const ownerOf = (t: T, companyId: Id<"companies">) => t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!);

// ── Chat uploads ────────────────────────────────────────────────────────────────────────────────────

describe("Chat uploads", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    mockChat.script = [];
    mockChat.seen = [];
    mockChat.onRespond = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.CHAT_MODEL;
  });

  const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

  it("does not let a member take another company's kept file into Chat by its id: the model never reads it and deleting the chat leaves it stored", async () => {
    const t = start();
    const alpha = await company(t, "owner-a", "Alpha Cleaning");
    const beta = await company(t, "owner-b", "Beta Cleaning");
    // Beta keeps a contract it uploaded to Agreements.
    const contract = "Beta Cleaning master services agreement with Northside Clinic. Monthly fee: $4,200. Termination: 90 days.";
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob([contract], { type: "text/plain" })));
    const betaOwner = await ownerOf(t, beta.companyId);
    await t.run((ctx) =>
      ctx.db.insert("agreementFiles", { companyId: beta.companyId, storageId, name: "northside-msa.txt", contentType: "text/plain", size: contract.length, classification: "unclassified", access: "restricted", extraction: { state: "pending" }, scan: "not_scanned", uploadedBy: betaOwner._id, createdAt: Date.now() }),
    );

    // Alpha's owner learned the storage id (it is part of every file address) and claims it as a chat upload.
    let registered = true;
    try {
      await alpha.as.mutation(api.chat.registerUpload, { companyId: alpha.companyId, storageId });
    } catch {
      registered = false;
    }
    if (registered) {
      mockChat.script = [{ text: "Here is a summary." }];
      const sent = await alpha.as.mutation(api.chat.send, { companyId: alpha.companyId, text: "Summarize this file.", clientKey: "k-steal", attachments: [{ storageId, name: "contract.txt" }] });
      await settle(t);
      await alpha.as.mutation(api.chat.remove, { companyId: alpha.companyId, conversationId: sent.conversationId });
      await settle(t);
    }
    const modelReadBetasContract = JSON.stringify(mockChat.seen).includes("Monthly fee: $4,200");
    const betasFileStillStored = await t.run(async (ctx) => (await ctx.storage.get(storageId)) !== null);
    expect({ registered, modelReadBetasContract, betasFileStillStored }).toEqual({ registered: false, modelReadBetasContract: false, betasFileStillStored: true });
  });

  it("does not let an Office member read the company's Owner-only W-9 through Chat by registering its stored file", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const office = await addMember(t, as, companyId, "office-a", "office");
    const cleanerId = await as.mutation(api.cleaners.create, { companyId, name: "Rosa Diaz", engagement: "contractor", skills: [] });
    // The finished W-9 Selestial prepared for the Owner (taxDocument downloads are Owner-only).
    const w9 = "%PDF-1.4 Form W-9 Rosa Diaz SSN 123-45-6789";
    const documentId = await t.run((ctx) => ctx.storage.store(new Blob([w9], { type: "application/pdf" })));
    await t.run((ctx) => ctx.db.insert("taxDocuments", { companyId, cleanerId, form: "w9", status: "completed", legalName: "Rosa Diaz", tinType: "ssn", tinLast4: "6789", documentId, completedAt: Date.now(), updatedAt: Date.now() }));
    expect(await refusal(office.mutation(api.onboardingSetup.taxDocument, { companyId, cleanerId }))).toBe(NOT_ALLOWED);

    let registered = true;
    try {
      await office.mutation(api.chat.registerUpload, { companyId, storageId: documentId });
    } catch {
      registered = false;
    }
    if (registered) {
      mockChat.script = [{ text: "Read it." }];
      await office.mutation(api.chat.send, { companyId, text: "What is the SSN on this form?", clientKey: "k-w9", attachments: [{ storageId: documentId, name: "w9.pdf" }] });
      await settle(t);
    }
    const modelGotTheW9 = JSON.stringify(mockChat.seen).includes(btoa(w9));
    expect({ registered, modelGotTheW9 }).toEqual({ registered: false, modelGotTheW9: false });
  });
});

// ── Setup: Build my workspace ───────────────────────────────────────────────────────────────────────

describe("Build my workspace", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function essentials(as: As, companyId: Id<"companies">, priority: Priority) {
    let { revision } = await as.mutation(api.setup.save, { companyId, expectedRevision: 0, step: "essentials", priority, secondary: [] });
    ({ revision } = await as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "context", methods: ["manual"], company: { timezone: "America/Chicago" }, facts: { "company.location": "Austin, TX", "services.categories": ["residential"], "workforce.arrangement": ["employees"] } }));
    ({ revision } = await as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "context", answers: { "pricing.path": "later", "inquiries.channels": ["phone"] } }));
    return revision;
  }

  it("starts the new outcome's own work when the owner changes outcome and builds again while the first batch is still running", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await essentials(as, companyId, "sales");
    const first = await as.mutation(api.setup.build, { companyId });
    expect(first.activationId).not.toBeNull();

    // Before the Sales batch has settled, the owner goes back and chooses "Find and onboard cleaners", then builds.
    const revision = (await as.query(api.setup.state, { companyId })).setup!.revision;
    await as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "outcome", priority: "recruiter" });
    await as.mutation(api.setup.build, { companyId });
    await drain(t);
    // And once more after everything settled, as a refresh would.
    await as.mutation(api.setup.build, { companyId });
    await drain(t);

    const status = (await as.query(api.setup.buildStatus, { companyId }))!;
    if (!status.started) throw new Error("expected started");
    const keys = [status.lead, ...status.rest].filter(Boolean).map((item) => item!.key);
    const roles = await t.run(async (ctx) => (await ctx.db.query("hiringNeeds").collect()).filter((row) => row.companyId === companyId).length);
    expect({ outcome: status.outcome, hasRoleDraftWork: keys.includes("activation:recruiter.role_draft"), roles }).toEqual({ outcome: "recruiter", hasRoleDraftWork: true, roles: 1 });
  });
});

// ── Activation: gap tasks ───────────────────────────────────────────────────────────────────────────

describe("activation readiness items", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => {
    undo();
  });

  it("closes Dispatch's 'Add cleaners who are ready for work' item once a cleaner is ready, instead of leaving it open and overdue", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    let { revision } = await as.mutation(api.setup.save, { companyId, expectedRevision: 0, step: "essentials", methods: ["manual"], facts: { "company.areas": "Austin", "services.categories": ["residential"] } });
    ({ revision } = await as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "outcome", priority: "dispatch", secondary: [] }));
    await as.mutation(api.activation.start, { companyId, source: "workspace" });
    await drain(t);
    const gap = await t.run(async (ctx) => (await ctx.db.query("tasks").collect()).find((row) => row.companyId === companyId && row.key === "activation.ready:cleaners")!);
    expect(gap).toMatchObject({ status: "open", agent: "dispatch" });

    // The owner does exactly what it asks: a cleaner is ready, with weekly availability.
    await readyCleaner(as, companyId, "Rosa");
    await drain(t);
    // Dispatch's readiness is checked again (a new batch, since the records changed) and finds no cleaner gap.
    const second = await as.mutation(api.activation.start, { companyId, source: "workspace" });
    await drain(t);
    const readiness = await t.run(async (ctx) => (await ctx.db.query("activationTasks").collect()).find((row) => row.activationId === second.activationId && row.template === "dispatch.readiness")!);
    expect(readiness.outputs.map((row) => row.ref.label)).not.toContain("Add cleaners who are ready for work");

    // Days later, the item it opened must not still be open and overdue in Dispatch's queue.
    vi.advanceTimersByTime(4 * 86_400_000);
    const after = await t.run((ctx) => ctx.db.get(gap._id));
    const overdue = await as.query(api.tasks.overdue, { companyId, asOf: Date.now() });
    expect({ status: after!.status, overdue: overdue.some((row) => row._id === gap._id) }).toEqual({ status: "done", overdue: false });
  });
});

// ── Setup: Home checklist ───────────────────────────────────────────────────────────────────────────

describe("setup checklist on Home", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stops asking the Owner to finish a setup draft they archived or closed", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const { experienceId } = await as.mutation(api.setup.prepareBooking, { companyId, kind: "residential" });
    const { needId } = await as.mutation(api.setup.prepareHiringBrief, { companyId });
    await as.mutation(api.setup.enter, { companyId });
    const before = (await as.query(api.setupProgress.checklist, { companyId }))!.items.map((item) => item.words);
    expect(before.some((words) => words.startsWith("Finish booking page"))).toBe(true);
    expect(before.some((words) => words.startsWith("Finish hiring brief"))).toBe(true);

    // The Owner decides against both: the booking page is archived and the role is closed.
    await as.mutation(api.bookingExperiences.archive, { companyId, experienceId, archived: true });
    await as.mutation(api.hiringNeeds.setStatus, { companyId, needId, status: "closed" });

    const after = ((await as.query(api.setupProgress.checklist, { companyId }))?.items ?? []).map((item) => item.words);
    const work = (await as.query(api.setup.firstWork, { companyId }))!;
    expect({
      checklist: after.filter((words) => /^Finish (booking page|hiring brief)/.test(words)),
      details: work.prepared.filter((row) => /^(Booking page|Hiring brief):/.test(row.label)).map((row) => row.detail),
    }).toEqual({ checklist: [], details: [expect.not.stringMatching(/takes no bookings until published|Paused until you open it/), expect.not.stringMatching(/takes no bookings until published|Paused until you open it/)] });

    // Asking for a booking page again starts a new one, not the one they removed.
    const again = await as.mutation(api.setup.prepareBooking, { companyId, kind: "residential" });
    expect(again.already).toBe(false);
    expect(again.experienceId).not.toBe(experienceId);
  });
});

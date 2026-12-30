/**
 * Phase 4 (docs/chat/configuration-actions.md): publishing in Services and Booking Forms from Company Chat and inside a
 * configuration plan. Chat prepares the exact preview; nothing goes live until the Owner approves that preview, and the
 * publish is checked again at that moment. Managers submit; the Owner approves what they submitted. No agent publishes.
 * All data is the test company's own; nobody is contacted.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, dispatchCleaner, NOW, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockChat } from "./lib/chat/model";
import { authorize } from "./lib/actions/contract";
import { PUBLISH_SERVICE } from "./lib/actions/services";
import { toolsFor } from "./lib/chat/tools";
import { blankSpec, type Spec } from "./lib/services/spec";
import { choosePayLater, PAY_LATER } from "../tests/payLater";

let keys = 0;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const notice = { required: false, note: "" };

function homeSpec(patch: Partial<Spec> = {}): Spec {
  return {
    ...blankSpec("residential"),
    name: "Standard clean",
    summary: "Kitchen, bathrooms and living areas.",
    included: [
      { id: "counters", label: "Wipe counters", section: "Kitchen", requiresPhoto: false },
      { id: "floors", label: "Mop floors", section: "Living areas", requiresPhoto: false },
    ],
    excluded: ["Inside the oven"],
    pricing: { method: "bed_bath", baseCents: 12000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 },
    team: { crewSize: 1, maxCrew: 3, maxVisitMinutes: 360, skills: [], arrivalWindowMinutes: 60 },
    ...patch,
  };
}

async function setup() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  await t.run(async (ctx) => ctx.db.patch(owner.companyId, { plan: "operate" }));
  const manager = await addMember(t, owner.as, owner.companyId, "manager-a", "manager");
  return { t, ...owner, manager };
}
type S = Awaited<ReturnType<typeof setup>>;
type As = S["as"];

/** A service with a draft and nothing live yet. */
async function drafted(s: S, spec: Spec = homeSpec(), who: As = s.as) {
  const { serviceId } = await who.mutation(api.services.startDraft, { companyId: s.companyId, category: spec.category, spec, origin: spec.illustrative ? "template" : "manual" });
  return serviceId;
}

async function published(s: S, spec: Spec = homeSpec()) {
  const serviceId = await drafted(s, spec);
  const { changeId } = await s.as.mutation(api.services.submit, { companyId: s.companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  const change = await s.as.query(api.services.change, { companyId: s.companyId, changeId });
  await s.as.mutation(api.services.approve, { companyId: s.companyId, changeId, hash: change.hash, publish: true });
  return serviceId;
}

/** One chat turn that calls one tool; answers with the step the thread shows for it. */
async function callTool(s: S, who: As, tool: string, input: Record<string, unknown>, conversationId?: Id<"conversations">) {
  mockChat.script = [{ toolCalls: [{ name: tool, input }] }, { text: "Review it above." }];
  const sent = await who.mutation(api.chat.send, { companyId: s.companyId, text: `Please ${tool}.`, clientKey: `pub-${(keys += 1)}`, ...(conversationId ? { conversationId } : {}) });
  await settle(s.t);
  const thread = await who.query(api.chat.thread, { companyId: s.companyId, conversationId: sent.conversationId });
  const steps = Object.values(thread.steps) as { stepId: Id<"chatActionSteps">; tool: string; status: string; summary: string | null; preview: { summary: string; lines: string[] } | null; link: { href: string } | null }[];
  return { conversationId: sent.conversationId, step: steps.filter((row) => row.tool === tool).at(-1)! };
}

/** Decides, and lets the answer go on as it does by itself afterwards. */
async function decide(s: S, who: As, stepId: Id<"chatActionSteps">, approve = true) {
  const decided = await who.mutation(api.chat.decideStep, { companyId: s.companyId, stepId, approve });
  await settle(s.t);
  return decided;
}
const serviceView = (s: S, serviceId: Id<"services">) => s.as.query(api.services.service, { companyId: s.companyId, serviceId });
const resultOf = (s: S, stepId: Id<"chatActionSteps">) => s.t.run(async (ctx) => JSON.parse((await ctx.db.get(stepId))!.result ?? "null") as Record<string, unknown> | null);

const RULES = {
  handle: "alpha-clean",
  profile: { displayName: "Alpha Cleaning", phone: "(512) 555-0100", email: "hello@alpha.example", website: "alpha.example", brandColor: "#1f6feb", accentColor: "#8e5bff" },
  scheduling: { mode: "capacity" as const, noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 },
  paymentPolicies: [PAY_LATER],
  agreements: [],
};

async function bookingReady(s: S) {
  await dispatchCleaner(s.as, s.companyId, "Cleaner 1");
  const current = await s.as.query(api.bookingExperiences.rules, { companyId: s.companyId });
  await s.as.mutation(api.bookingExperiences.saveRules, { companyId: s.companyId, expectedRevision: current.revision, ...RULES } as never);
  const experienceId = await s.as.mutation(api.bookingExperiences.create, { companyId: s.companyId, kind: "residential", name: "Home cleaning" });
  await choosePayLater(s.t, experienceId);
  return experienceId;
}

describe("publishing from Company Chat", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    process.env.LINK_ORIGIN = "https://link.selestial.test";
    mockChat.script = [];
    mockChat.seen = [];
    mockChat.onRespond = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.CHAT_MODEL;
    delete process.env.LINK_ORIGIN;
  });

  it("publishes a service only after the Owner approves its exact preview, and records it as done in chat", async () => {
    const s = await setup();
    const serviceId = await drafted(s);
    const { step } = await callTool(s, s.as, "publish_service", { service: "Standard clean", reason: "Launching our standard clean." });
    expect(step.status).toBe("awaiting_approval");
    expect(step.preview!.summary).toBe("Publish Standard clean");
    const lines = step.preview!.lines.join("\n");
    expect(lines).toMatch(/Nothing is live for this service yet/);
    expect(lines).toMatch(/Publishing a service never publishes a booking form/);
    expect(lines).toMatch(/Reason: Launching our standard clean/);
    // Preparing the preview changed nothing.
    expect((await serviceView(s, serviceId)).live).toBeNull();

    await decide(s, s.as, step.stepId);
    const view = await serviceView(s, serviceId);
    expect(view.live).toMatchObject({ version: 1 });
    expect(view.service.publishedVersion).toBe(1);
    expect(view.draft).toBeNull();
    const result = await resultOf(s, step.stepId);
    expect(result).toMatchObject({ version: 1, state: "published" });
    const events = await s.t.run((ctx) => ctx.db.query("events").collect());
    expect(events.find((row) => row.type === "service.approved")?.data).toMatchObject({ inChat: true });
  });

  it("lets the approval apply only to what was shown: a later edit expires it", async () => {
    const s = await setup();
    const serviceId = await drafted(s);
    const { step } = await callTool(s, s.as, "publish_service", { service: "Standard clean", reason: "Launch." });
    const saved = await s.as.mutation(api.services.saveDraft, { companyId: s.companyId, serviceId, expectedRevision: 1, spec: homeSpec({ summary: "Changed after the preview." }), step: "review" });
    expect(saved.ok).toBe(true);
    const decided = await decide(s, s.as, step.stepId);
    expect(decided).toMatchObject({ status: "expired" });
    expect((await serviceView(s, serviceId)).live).toBeNull();
  });

  it("refuses illustrative template amounts and a draft that is the same as live", async () => {
    const s = await setup();
    await drafted(s, homeSpec({ name: "From a template", illustrative: true }));
    const { step } = await callTool(s, s.as, "publish_service", { service: "From a template", reason: "Use the template." });
    expect(step.status).toBe("refused");
    expect(step.summary).toMatch(/illustrative/i);

    const live = await published(s, homeSpec({ name: "Deep clean" }));
    await s.as.mutation(api.services.editLive, { companyId: s.companyId, serviceId: live });
    const same = await callTool(s, s.as, "publish_service", { service: "Deep clean", reason: "Again." });
    expect(same.step.status).toBe("refused");
    expect(same.step.summary).toMatch(/same as the live version/);
  });

  it("lets a Manager submit and the Owner approve that exact change from chat; Managers can't publish or approve", async () => {
    const s = await setup();
    const serviceId = await drafted(s, homeSpec(), s.manager);
    const managerTools = toolsFor("manager", { plan: "operate" }).map((tool) => tool.name);
    expect(managerTools).not.toContain("publish_service");
    expect(managerTools).not.toContain("approve_service_change");
    const ownerTools = toolsFor("owner", { plan: "operate" }).map((tool) => tool.name);
    expect(ownerTools).toEqual(expect.arrayContaining(["publish_service", "approve_service_change", "list_service_changes", "publish_booking_experience"]));

    const submitted = await callTool(s, s.manager, "submit_service_for_review", { service: "Standard clean", reason: "Our new standard clean." });
    await decide(s, s.manager, submitted.step.stepId);
    const { changes } = await s.as.query(api.services.changes, { companyId: s.companyId, open: true });
    expect(changes).toMatchObject([{ state: "in_review", version: 1 }]);
    const changeId = changes[0].id;

    // Called anyway by a Manager, it is refused before any preview.
    const byManager = await callTool(s, s.manager, "approve_service_change", { change: changeId });
    expect(byManager.step.status).toBe("refused");

    const listed = await callTool(s, s.as, "list_service_changes", {});
    expect(listed.step.status).toBe("done");
    const { step } = await callTool(s, s.as, "approve_service_change", { change: changeId, note: "Looks right." });
    expect(step.status).toBe("awaiting_approval");
    expect(step.preview!.summary).toBe("Approve and publish: Add Standard clean (version 1)");
    expect(step.preview!.lines.join("\n")).toMatch(/Reason: Our new standard clean/);
    expect((await serviceView(s, serviceId)).live).toBeNull();
    await decide(s, s.as, step.stepId);
    expect((await serviceView(s, serviceId)).live).toMatchObject({ version: 1 });
    const change = await s.as.query(api.services.change, { companyId: s.companyId, changeId });
    expect(change).toMatchObject({ state: "published", approval: { note: "Looks right." } });
  });

  it("refuses publishing on the Recruiter-only plan, as the workspace does, and keeps it out of the hiring setup chat", async () => {
    const s = await setup();
    await drafted(s);
    await s.t.run(async (ctx) => ctx.db.patch(s.companyId, { plan: "recruiter" }));
    // The rule every adapter asks: a full plan, as the workspace's own publish requires.
    const why = await s.t.run(async (ctx) => {
      const companyRow = (await ctx.db.get(s.companyId))!;
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId && row.role === "owner")!;
      return authorize({ company: companyRow, member, role: "owner", origin: { kind: "controls" } }, PUBLISH_SERVICE);
    });
    expect(why).toMatch(/part of Operate/);
    // The hiring setup conversation offers the plan tool, but not Services' own tools, and its plans hold Recruiter's setup only.
    const setupTools = toolsFor("owner", { plan: "recruiter" }, "recruiter").map((tool) => tool.name);
    expect(setupTools).toContain("prepare_configuration_plan");
    expect(setupTools).not.toContain("publish_service");
    const { setupId } = await s.as.mutation(api.recruiterSetup.open, { companyId: s.companyId });
    mockChat.script = [{ toolCalls: [{ name: "prepare_configuration_plan", input: { goal: "Publish", steps: [{ key: "service", publish_service: { service: "Standard clean", reason: "Launch." } }] } }] }, { text: "I can't." }];
    const sent = await s.as.mutation(api.chat.send, { companyId: s.companyId, text: "Publish the standard clean.", clientKey: `pub-${(keys += 1)}`, origin: { kind: "recruiter_setup", setupId } });
    await settle(s.t);
    const thread = await s.as.query(api.chat.thread, { companyId: s.companyId, conversationId: sent.conversationId });
    const step = (Object.values(thread.steps) as { tool: string; status: string; summary: string | null }[]).find((row) => row.tool === "prepare_configuration_plan")!;
    expect(step.status).toBe("refused");
    expect(step.summary).toMatch(/outside this conversation/);
    expect(await s.t.run((ctx) => ctx.db.query("configurationPlans").collect())).toHaveLength(0);
  });

  it("publishes a booking form from its exact preview, with its public address, and refuses one the checklist blocks", async () => {
    const s = await setup();
    await published(s);
    // Without the booking rules (no handle, nobody to schedule), the checklist blocks it.
    const early = await s.as.mutation(api.bookingExperiences.create, { companyId: s.companyId, kind: "residential", name: "Early form" });
    const blocked = await callTool(s, s.as, "publish_booking_experience", { experience: "Early form" });
    expect(blocked.step.status).toBe("refused");
    expect(blocked.step.summary).toMatch(/can't be published yet/);
    expect((await s.as.query(api.bookingExperiences.get, { companyId: s.companyId, experienceId: early })).experience.publishedVersion ?? null).toBeNull();

    const experienceId = await bookingReady(s);
    const { step } = await callTool(s, s.as, "publish_booking_experience", { experience: "Home cleaning" });
    expect(step.status).toBe("awaiting_approval");
    const lines = step.preview!.lines.join("\n");
    expect(lines).toMatch(/Address: .*\/b\/alpha-clean\//);
    expect(lines).toMatch(/Services offered: Standard clean/);
    expect((await s.as.query(api.bookingExperiences.get, { companyId: s.companyId, experienceId })).experience.publishedVersion ?? null).toBeNull();

    // A Manager can't publish it.
    const byManager = await callTool(s, s.manager, "publish_booking_experience", { experience: "Home cleaning" });
    expect(byManager.step.status).toBe("refused");

    await decide(s, s.as, step.stepId);
    const after = await s.as.query(api.bookingExperiences.get, { companyId: s.companyId, experienceId });
    expect(after.experience).toMatchObject({ status: "published", publishedVersion: 1 });
    expect(await resultOf(s, step.stepId)).toMatchObject({ version: 1 });
  });
});

describe("publishing inside a configuration plan", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    process.env.LINK_ORIGIN = "https://link.selestial.test";
    mockChat.script = [];
    mockChat.seen = [];
    mockChat.onRespond = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.CHAT_MODEL;
    delete process.env.LINK_ORIGIN;
  });

  it("publishes a service, then previews and publishes the booking form that waited for it", async () => {
    const s = await setup();
    // The form offers a service that is only a draft, so it can't be previewed exactly until the service is live.
    const serviceId = await drafted(s, homeSpec({ name: "Move-out clean" }));
    await published(s);
    const experienceId = await bookingReady(s);
    const steps = [
      { key: "service", publish_service: { service: "Move-out clean", reason: "Launching move-out cleans." } },
      { key: "form", dependsOn: ["service"], publish_booking_experience: { experience: "Home cleaning", note: "With move-out cleans." } },
    ];
    mockChat.script = [{ toolCalls: [{ name: "prepare_configuration_plan", input: { goal: "Launch move-out cleans", steps } }] }, { text: "Review the plan beside the chat." }];
    const sent = await s.as.mutation(api.chat.send, { companyId: s.companyId, text: "Launch move-out cleans and put them on the booking form.", clientKey: `pub-${(keys += 1)}` });
    await settle(s.t);
    const thread = await s.as.query(api.chat.thread, { companyId: s.companyId, conversationId: sent.conversationId });
    const part = thread.messages.flatMap((message) => message.parts).find((row) => row.kind === "plan") as { planId: Id<"configurationPlans"> };
    const planId = part.planId;
    let plan = (await s.as.query(api.configurationPlans.get, { companyId: s.companyId, planId }))!;
    expect(plan.steps.map((step) => [step.key, step.preview.kind, step.approverRole])).toEqual([
      ["service", "exact", "owner"],
      ["form", "after_dependencies", "owner"],
    ]);
    expect(plan.steps[0].preview.effects).toMatchObject({ becomesPublic: true, sendsMessages: false, spendsMoney: false });
    expect((await serviceView(s, serviceId)).live).toBeNull();

    // A Manager may look but not approve an Owner's step.
    const manager = (await s.manager.query(api.configurationPlans.get, { companyId: s.companyId, planId }))!;
    expect(manager.steps.every((step) => step.mayApprove === false)).toBe(true);
    await expect(s.manager.mutation(api.configurationPlans.approve, { companyId: s.companyId, planId, version: 1, stepKeys: ["service"] })).rejects.toThrow();

    await s.as.mutation(api.configurationPlans.approve, { companyId: s.companyId, planId, version: 1, stepKeys: ["service"] });
    await settle(s.t);
    plan = (await s.as.query(api.configurationPlans.get, { companyId: s.companyId, planId }))!;
    expect(plan.steps[0]).toMatchObject({ state: "done", result: { verified: { ok: true } } });
    expect((await serviceView(s, serviceId)).live).toMatchObject({ version: 1 });
    expect(plan).toMatchObject({ state: "ready_for_review", version: 2 });
    expect(plan.steps[1].preview.kind).toBe("exact");
    expect(plan.steps[1].preview.lines.join("\n")).toMatch(/Address: .*\/b\/alpha-clean\//);
    expect((await s.as.query(api.bookingExperiences.get, { companyId: s.companyId, experienceId })).experience.publishedVersion ?? null).toBeNull();

    await s.as.mutation(api.configurationPlans.approve, { companyId: s.companyId, planId, version: 2, stepKeys: ["form"] });
    await settle(s.t);
    plan = (await s.as.query(api.configurationPlans.get, { companyId: s.companyId, planId }))!;
    expect(plan.state).toBe("completed");
    expect((await s.as.query(api.bookingExperiences.get, { companyId: s.companyId, experienceId })).experience).toMatchObject({ status: "published", publishedVersion: 1 });
    // Publishing is deterministic: no AI credits for the plan's steps.
    expect(plan.usage.credits).toBe(0);
  });

  it("doesn't publish over a draft edited after the plan's approval", async () => {
    const s = await setup();
    const serviceId = await drafted(s);
    mockChat.script = [{ toolCalls: [{ name: "prepare_configuration_plan", input: { goal: "Launch", steps: [{ key: "service", publish_service: { service: "Standard clean", reason: "Launch." } }] } }] }, { text: "Review it." }];
    const sent = await s.as.mutation(api.chat.send, { companyId: s.companyId, text: "Publish the standard clean.", clientKey: `pub-${(keys += 1)}` });
    await settle(s.t);
    const thread = await s.as.query(api.chat.thread, { companyId: s.companyId, conversationId: sent.conversationId });
    const { planId } = thread.messages.flatMap((message) => message.parts).find((row) => row.kind === "plan") as { planId: Id<"configurationPlans"> };
    await s.as.mutation(api.configurationPlans.approve, { companyId: s.companyId, planId, version: 1, stepKeys: ["service"] });
    // Someone edits the draft before the step runs.
    await s.as.mutation(api.services.saveDraft, { companyId: s.companyId, serviceId, expectedRevision: 1, spec: homeSpec({ summary: "Edited in the tab." }), step: "review" });
    await settle(s.t);
    const plan = (await s.as.query(api.configurationPlans.get, { companyId: s.companyId, planId }))!;
    expect(plan.steps[0].state).toBe("blocked");
    expect(plan.steps[0].why).toMatch(/changed this setup|different from the preview/);
    expect((await serviceView(s, serviceId)).live).toBeNull();
  });
});

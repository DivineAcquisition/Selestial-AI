/**
 * The Recruiter setup workspace (docs/recruiter/10-setup-workspace.md): the owner's controls and the chat beside
 * them change the same hiring role, application and wording; drafts are version-checked; publishing is a
 * separate, deliberate step; Gmail is optional; and nothing here escapes the company, the role or the plan.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockChat } from "./lib/chat/model";
import { followUpEmail, partsFor } from "./lib/recruiter/words";

let keys = 0;
const key = () => `setup-key-${(keys += 1)}`;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function owner(plan: "recruiter" | null = "recruiter", subject = "owner-a", name = "Alpha Cleaning") {
  const t = start();
  const { as, companyId } = await company(t, subject, name);
  if (plan) await t.run(async (ctx) => ctx.db.patch(companyId, { plan }));
  return { t, as, companyId };
}
type World = Awaited<ReturnType<typeof owner>>;

const workspace = async (w: World) => (await w.as.query(api.recruiterSetup.workspace, { companyId: w.companyId })).setup!;
const saveRole = (w: World, args: Record<string, unknown> = {}) => w.as.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, ...args });

/** A role with everything the owner must say, so it can be published. */
async function filledRole(w: World, extra: Record<string, unknown> = {}) {
  await saveRole(w, { kind: "residential" });
  await saveRole(w, { openings: 2, engagement: "contractor", location: "Austin, TX", coverageAreas: ["78701"], requiredAvailability: "Weekdays, some Saturdays", responsibilities: "Clean homes to our checklist.", ...extra });
}

describe("Recruiter setup workspace", () => {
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

  it("starts from a blank account: a real draft role with missing parts named, nothing chosen silently", async () => {
    const w = await owner();
    expect((await w.as.query(api.recruiterSetup.workspace, { companyId: w.companyId })).setup).toBeNull();
    await w.as.mutation(api.recruiterSetup.open, { companyId: w.companyId });
    const first = await saveRole(w, { kind: "residential" });
    expect(first).toMatchObject({ ok: true, created: true });
    const setup = await workspace(w);
    expect(setup.role).toMatchObject({ title: "Residential Cleaner", status: "draft" });
    const part = (k: string) => setup.role!.parts.find((row) => row.key === k)!;
    // What Recruiter did not hear is missing, not defaulted.
    expect(part("engagement")).toMatchObject({ state: "missing" });
    expect(part("compensation")).toMatchObject({ state: "missing", note: expect.stringContaining("Needs your input") });
    expect(part("openings")).toMatchObject({ state: "missing" });
    // The role's wording is a suggestion awaiting acceptance, not saved text.
    expect(part("responsibilities")).toMatchObject({ state: "suggested" });
    expect(setup.role!.parts.find((row) => row.key === "title")).toMatchObject({ state: "supplied" });
    // It is the real record: the Playbook's own list shows the draft.
    const list = await w.as.query(api.hiringNeeds.list, { companyId: w.companyId, status: "draft" });
    expect(list.map((row) => row.title)).toEqual(["Residential Cleaner"]);
    expect(list[0].compensation).toBeUndefined();
    expect(setup.readiness.canPublish).toBe(false);
  });

  it("opening the workspace twice, or sending the same role twice, makes one role", async () => {
    const w = await owner();
    const a = await w.as.mutation(api.recruiterSetup.open, { companyId: w.companyId });
    const b = await w.as.mutation(api.recruiterSetup.open, { companyId: w.companyId });
    expect(a.setupId).toBe(b.setupId);
    await saveRole(w, { kind: "residential" });
    await saveRole(w, { title: "Residential Cleaner" });
    expect(await w.as.query(api.hiringNeeds.list, { companyId: w.companyId })).toHaveLength(1);
  });

  it("accepting a suggestion is the owner's act; a pasted description is marked as imported", async () => {
    const w = await owner();
    await saveRole(w, { kind: "str_turnover" });
    const before = await workspace(w);
    expect(before.role!.suggestions.map((row) => row.field)).toContain("responsibilities");
    expect(before.role!.parts.find((row) => row.key === "responsibilities")!.value).toContain("short-term rentals");
    await saveRole(w, { acceptSuggestions: ["responsibilities"] });
    const after = await workspace(w);
    const resp = after.role!.parts.find((row) => row.key === "responsibilities")!;
    expect(resp).toMatchObject({ state: "suggested", note: expect.stringContaining("accepted") });
    expect(after.role!.suggestions.map((row) => row.field)).not.toContain("responsibilities");

    await saveRole(w, { location: "Round Rock, TX", requiredAvailability: "Weekends only", source: "imported", sourceNote: "Uploaded job description" });
    const imported = (await workspace(w)).role!.parts.find((row) => row.key === "location")!;
    expect(imported).toMatchObject({ state: "imported", note: "Uploaded job description" });
  });

  it("refuses to overwrite a newer manual edit and says so, keeping the newer work", async () => {
    const w = await owner();
    await filledRole(w);
    const open = (await workspace(w)).role!;
    // The owner edits in Recruiter's Playbook (revision moves).
    const need = await w.as.query(api.hiringNeeds.get, { companyId: w.companyId, needId: open.needId });
    await w.as.mutation(api.hiringNeeds.update, { companyId: w.companyId, needId: open.needId, title: "House Cleaner (edited)", responsibilities: need.responsibilities, location: need.location, requiredAvailability: need.requiredAvailability, engagement: need.engagement, openings: need.openings, coverageAreas: need.coverageAreas, serviceTypes: need.serviceTypes, requiredSkills: need.requiredSkills, questions: need.questions, criteria: need.criteria, titleAliases: need.titleAliases });
    // A stale screen tries to save.
    const stale = await saveRole(w, { title: "Stale title", baseRev: open.rev });
    expect(stale).toMatchObject({ ok: false, conflict: true });
    expect((await workspace(w)).role!.title).toBe("House Cleaner (edited)");
    // The workspace shows the edit made in the normal screen.
    expect((await workspace(w)).role!.rev).toBe(open.rev + 1);
  });

  it("builds the application from the role, applies requests, and surfaces a requirement it can no longer check", async () => {
    const w = await owner();
    await filledRole(w, { preferredExperienceYears: 1, availableDays: ["Saturday"] });
    const created = await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "add_question", label: "Can you work Saturdays?", kind: "yes_no", required: true }] });
    expect(created).toMatchObject({ ok: true, done: ['Added "Can you work Saturdays?"'] });
    const setup = await workspace(w);
    expect(setup.application!.sections.flatMap((s) => s.fields).map((f) => f.label)).toContain("Can you work Saturdays?");
    // Requirements stay preferred, never fixed, when set here.
    const need = await w.as.query(api.hiringNeeds.get, { companyId: w.companyId, needId: setup.role!.needId });
    expect(need.criteria.every((row) => row.fixed === false)).toBe(true);

    // Locked questions are refused with a reason.
    const locked = await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "remove_question", match: "Email address" }, { op: "set_required", match: "Full name", required: false }] });
    expect(locked).toMatchObject({ ok: true, done: [] });
    expect((locked as { refused: string[] }).refused.join(" ")).toContain("every application needs it");

    // Removing the days question leaves "Can work Saturdays" unable to be checked: said plainly, and publishing is blocked.
    const removed = await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "remove_question", match: "Days you can usually work" }] });
    expect((removed as { conflicts: string[] }).conflicts[0]).toContain("can't be checked");
    const after = await workspace(w);
    expect(after.readiness.canPublish).toBe(false);
    expect(after.application!.conflicts.length).toBe(1);
  });

  it("a stale application edit is refused without overwriting", async () => {
    const w = await owner();
    await filledRole(w);
    await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "shorten" }] });
    const revision = (await workspace(w)).application!.draftRevision;
    await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "add_question", label: "Do you have a car?", kind: "yes_no" }] });
    const stale = await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, expectedRevision: revision, ops: [{ op: "add_question", label: "Another?", kind: "yes_no" }] });
    expect(stale).toMatchObject({ ok: false, conflict: true });
    const labels = (await workspace(w)).application!.sections.flatMap((s) => s.fields).map((f) => f.label);
    expect(labels).toContain("Do you have a car?");
    expect(labels).not.toContain("Another?");
  });

  it("message wording uses variable names, is checked, and is what Recruiter really sends", async () => {
    const w = await owner();
    await filledRole(w);
    const bad = await w.as.mutation(api.recruiterSetup.saveMessage, { companyId: w.companyId, key: "followUp", subject: "Hi", body: "Please finish soon" });
    expect(bad).toMatchObject({ ok: false, why: expect.stringContaining("link") });
    const unknown = await w.as.mutation(api.recruiterSetup.saveMessage, { companyId: w.companyId, key: "followUp", subject: "Hi", body: "Finish: [Application link] {secret}" });
    expect(unknown).toMatchObject({ ok: false });
    const ok = await w.as.mutation(api.recruiterSetup.saveMessage, { companyId: w.companyId, key: "followUp", subject: "Still interested, [Applicant first name]?", body: "Hi [Applicant first name], finish your [Role] application with [Company name]: [Application link]" });
    expect(ok).toMatchObject({ ok: true });
    const shown = (await workspace(w)).messages.previews.find((p) => p.key === "followUp")!;
    expect(shown.own).toBe(true);
    expect(shown.template.body).toContain("[Applicant first name]");
    expect(shown.template.body).toContain("[Application link]");
    expect(shown.template.body).not.toContain("{first_name}");
    expect(shown.template.body).not.toContain("automated system");
    // The standard wording is editable in the same plain terms.
    const standard = (await workspace(w)).messages.previews.find((p) => p.key === "interviewInvite")!;
    expect(standard.own).toBe(false);
    expect(standard.template.body).toContain("[Role]");
    expect(standard.template.body).toContain("[Company name]");
    // The stored wording is what the sender uses.
    const stored = await w.t.run(async (ctx) => (await ctx.db.get(w.companyId))!);
    const email = followUpEmail(partsFor(stored, "Alpha Hiring", { name: "Maria Lopez" } as never, "House Cleaner"));
    expect(email.subject).toBe("Still interested, Maria?");
    expect(email.body).toContain("{link}");
    // The sample is labeled and the message says nothing was sent.
    expect(shown.sender).toContain("Alpha Cleaning");
    // Timing is a number the engine reads.
    const timing = await w.as.mutation(api.recruiterSetup.saveTiming, { companyId: w.companyId, followUpHours: [96], maxFollowUps: 1 });
    expect(timing).toMatchObject({ ok: true });
    const bounds = await w.as.mutation(api.recruiterSetup.saveTiming, { companyId: w.companyId, followUpHours: [96], maxFollowUps: 3 });
    expect(bounds).toMatchObject({ ok: false });
  });

  it("sending hours and days are editable and checked", async () => {
    const w = await owner();
    await filledRole(w);
    expect(await w.as.mutation(api.recruiterSetup.saveTiming, { companyId: w.companyId, sendFromMinute: 600, sendUntilMinute: 1020, sendDays: [6, 0] })).toMatchObject({ ok: true });
    const s = (await workspace(w)).messages.settings;
    expect([s.sendFromMinute, s.sendUntilMinute, s.sendDays]).toEqual([600, 1020, [0, 6]]);
    expect(await w.as.mutation(api.recruiterSetup.saveTiming, { companyId: w.companyId, sendFromMinute: 1000, sendUntilMinute: 900 })).toMatchObject({ ok: false });
    expect(await w.as.mutation(api.recruiterSetup.saveTiming, { companyId: w.companyId, sendDays: [] })).toMatchObject({ ok: false });
  });

  it("changing to weekends-only names what else is affected", async () => {
    const w = await owner();
    await filledRole(w);
    await w.as.mutation(api.recruiterSetup.saveMessage, { companyId: w.companyId, key: "followUp", subject: "Reminder", body: "Our weekday schedule is easy. Finish here: [Application link]" });
    const changed = await saveRole(w, { requiredAvailability: "Weekends only" });
    expect((changed as { impact: string[] }).impact.join(" ")).toContain("reminder mentions weekdays");
    expect((changed as { impact: string[] }).impact.join(" ")).toContain("sending days");
  });

  it("publishes deliberately: not before it is ready, not on a stale review, not requiring Gmail, keeping old versions", async () => {
    const w = await owner();
    await saveRole(w, { kind: "residential" });
    await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "shorten" }] });
    const early = await workspace(w);
    expect(await w.as.mutation(api.recruiterSetup.publish, { companyId: w.companyId, expectedRevision: early.revision })).toMatchObject({ ok: false, why: expect.stringContaining("Not ready") });
    expect((await w.as.query(api.hiringNeeds.list, { companyId: w.companyId, status: "draft" })).length).toBe(1);

    await saveRole(w, { openings: 1, engagement: "employee", location: "Austin, TX", requiredAvailability: "Weekdays", responsibilities: "Clean homes." });
    const ready = await workspace(w);
    expect(ready.readiness.canPublish).toBe(true);
    expect(ready.readiness.items.find((i) => i.key === "inbox")).toMatchObject({ status: "optional" });
    expect(ready.readiness.open.join(" ")).toContain("Gmail isn't connected");
    expect(ready.readiness.open.join(" ")).toContain("Pay isn't set");

    expect(await w.as.mutation(api.recruiterSetup.publish, { companyId: w.companyId, expectedRevision: ready.revision - 1 })).toMatchObject({ ok: false, conflict: true });
    const done = await w.as.mutation(api.recruiterSetup.publish, { companyId: w.companyId, expectedRevision: ready.revision });
    expect(done).toEqual(expect.objectContaining({ ok: true, version: 1 }));
    const live = await workspace(w);
    expect(live.role).toMatchObject({ status: "open" });
    expect(live.application).toMatchObject({ publishedVersion: 1, hasUnpublished: false });
    expect(live.link.why).toContain("Booking rules");

    // A later edit is a draft; the published version is kept and applicants on it are unaffected.
    await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "add_question", label: "Do you have a car?", kind: "yes_no" }] });
    const form = await w.t.run(async (ctx) => (await ctx.db.query("applicationForms").first())!);
    expect(form.publishedVersion).toBe(1);
    expect(form.draftDiffers).toBe(true);
    const versions = await w.t.run(async (ctx) => ctx.db.query("applicationFormVersions").collect());
    expect(versions.map((v) => v.version)).toEqual([1]);
    expect(JSON.stringify(versions[0].definition)).not.toContain("Do you have a car?");
  });

  it("undo puts a draft back honestly, and refuses once newer work exists", async () => {
    const w = await owner();
    await filledRole(w);
    await saveRole(w, { requiredAvailability: "Weekends only" });
    const first = (await workspace(w)).changes[0];
    expect(first).toMatchObject({ kind: "role", canUndo: true });
    const undone = await w.as.mutation(api.recruiterSetup.undo, { companyId: w.companyId, changeId: first.changeId });
    expect(undone.ok).toBe(true);
    expect((await workspace(w)).role!.parts.find((p) => p.key === "requiredAvailability")!.value).toBe("Weekdays, some Saturdays");
    // Newer work blocks an older undo.
    await saveRole(w, { requiredAvailability: "Mornings" });
    await saveRole(w, { location: "Dallas, TX" });
    const older = (await workspace(w)).changes.find((c) => c.summary.join().includes("Availability") && !c.undone)!;
    const refused = await w.as.mutation(api.recruiterSetup.undo, { companyId: w.companyId, changeId: older.changeId });
    expect(refused).toMatchObject({ ok: false, why: expect.stringContaining("erase newer work") });
  });

  it("controls offer only the modes each action supports, with fixed-requirement declines separate", async () => {
    const w = await owner();
    await filledRole(w);
    const controls = (await workspace(w)).controls;
    const offer = controls.find((c) => c.action === "recruiter.send_offer")!;
    expect(offer.modes.map((m) => m.label)).toEqual(["Off", "Ask me first"]);
    const invite = controls.find((c) => c.action === "recruiter.send_invitation")!;
    expect(invite.modes.map((m) => m.label)).toEqual(["Off", "Ask me first", "Act and notify me", "Act automatically"]);
    expect(invite.level).toBe("propose");
    expect(controls.find((c) => c.fixedRequirementDecline)).toMatchObject({ action: "recruiter.decline_fixed_requirement", level: "propose" });
  });

  it("Managers draft, the Owner publishes; office members can't use it, other companies can't see it, and the plan gates it", async () => {
    const w = await owner();
    await filledRole(w);
    // A Manager prepares drafts in their own workspace (the Owner's decision of December 10, 2026); publishing stays the Owner's.
    const manager = await addMember(w.t, w.as, w.companyId, "manager-a", "manager");
    expect(await manager.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, kind: "commercial" })).toMatchObject({ ok: true, created: true });
    await refusal(manager.mutation(api.recruiterSetup.publish, { companyId: w.companyId, expectedRevision: 0 }));
    const office = await addMember(w.t, w.as, w.companyId, "office-a", "office");
    await refusal(office.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, title: "x" }));
    const beta = await company(w.t, "owner-b", "Beta Cleaning");
    await w.t.run(async (ctx) => ctx.db.patch(beta.companyId, { plan: "recruiter" }));
    const other = { ...w, as: beta.as, companyId: beta.companyId };
    expect((await other.as.query(api.recruiterSetup.workspace, { companyId: other.companyId })).setup).toBeNull();
    await refusal(other.as.query(api.recruiterSetup.workspace, { companyId: w.companyId }));
    const change = (await workspace(w)).changes[0];
    await other.as.mutation(api.recruiterSetup.open, { companyId: other.companyId });
    expect(await other.as.mutation(api.recruiterSetup.undo, { companyId: other.companyId, changeId: change.changeId })).toMatchObject({ ok: false });
    // No plan: nothing is saved.
    const free = { ...w, ...(await company(w.t, "owner-c", "Gamma Cleaning")) };
    await refusal(free.as.mutation(api.recruiterSetup.saveRoleDraft, { companyId: free.companyId, kind: "residential" }));
    expect((await free.as.query(api.recruiterSetup.workspace, { companyId: free.companyId })).access).toMatchObject({ ok: false });
  });

  it("pay is never set by the workspace's drafts; only the Owner's explicit approval sets it", async () => {
    const w = await owner();
    await filledRole(w);
    expect((await workspace(w)).role!.payApproved).toBe(false);
    await expect(w.as.mutation(api.recruiterSetup.setPay, { companyId: w.companyId, pay: { kind: "hourly", hourlyCents: 2000 } })).rejects.toThrow(/contractor role is paid a share/);
    await w.as.mutation(api.recruiterSetup.setPay, { companyId: w.companyId, pay: { kind: "share", shareBps: 5500 } });
    expect((await workspace(w)).role).toMatchObject({ payApproved: true, payWords: "55% of each job" });
  });

  describe("with the chat beside it", () => {
    const ask = async (w: World, text: string, conversationId?: string, revision?: number) => {
      const { setupId } = await w.as.mutation(api.recruiterSetup.open, { companyId: w.companyId });
      const sent = await w.as.mutation(api.chat.send, { companyId: w.companyId, text, clientKey: key(), conversationId, origin: { kind: "recruiter_setup", setupId }, draftRevision: revision });
      await settle(w.t);
      return sent.conversationId as string;
    };
    const thread = (w: World, id: string) => w.as.query(api.chat.thread, { companyId: w.companyId, conversationId: id });

    it("saves the same records the controls show, and says exactly what it did", async () => {
      const w = await owner();
      mockChat.script = [
        { toolCalls: [{ name: "save_role_draft", input: { kind: "residential", openings: 2, location: "Austin, TX" } }] },
        { toolCalls: [{ name: "edit_application", input: { ops: [{ op: "add_question", label: "Can you work Saturdays?", kind: "yes_no", required: true }] } }] },
        { text: "I started the residential cleaner role and an application draft." },
      ];
      const id = await ask(w, "I need two residential cleaners in Austin");
      const view = await thread(w, id);
      const steps = Object.values(view.steps) as { tool: string; status: string; summary: string | null }[];
      expect(steps.map((s) => [s.tool, s.status])).toEqual([["save_role_draft", "done"], ["edit_application", "done"]]);
      expect(steps[0].summary).toContain("Saved the role draft");
      const setup = await workspace(w);
      expect(setup.role).toMatchObject({ title: "Residential Cleaner", status: "draft" });
      expect(setup.conversationId).toBe(id);
      expect(setup.application!.sections.flatMap((s) => s.fields).map((f) => f.label)).toContain("Can you work Saturdays?");
      expect(setup.changes.map((c) => c.via)).toEqual(["chat", "chat"]);
      // The model is told this is the setup workspace and is offered the setup tools, and nothing outside Recruiter.
      expect(mockChat.seen[0].system).toContain("You are Recruiter, talking with the Owner in the hiring setup workspace");
      expect(mockChat.seen[0].tools).toEqual(expect.arrayContaining(["save_role_draft", "edit_application", "publish_application"]));
      expect(mockChat.seen[0].tools).not.toContain("list_sales_opportunities");
      expect(mockChat.seen[0].tools).not.toContain("request_dispatch_offer");
    });

    it("opens like a conversation: Recruiter asks one question with tappable answers, and the owner answers in the chat", async () => {
      const w = await owner();
      mockChat.script = [
        { toolCalls: [{ name: "recruiter_setup_state", input: {} }] },
        { toolCalls: [{ name: "ask_followup", input: { question: "What kind of cleaner do you need?", options: ["Residential cleaner", "Commercial or office cleaner", "STR turnover cleaner", "Another role"] } }] },
        { toolCalls: [{ name: "save_role_draft", input: { kind: "residential" } }] },
        { text: "Saved a Residential Cleaner draft. How many people do you need?" },
      ];
      const id = await ask(w, "I'd like to start a new hiring role.");
      const first = await thread(w, id);
      const choices = first.messages.flatMap((m) => m.parts).find((part) => part.kind === "choices");
      expect(choices).toMatchObject({ question: "What kind of cleaner do you need?", options: expect.arrayContaining(["Residential cleaner", "Another role"]) });
      expect(mockChat.seen[0].system).toContain("one short question at a time");
      expect(mockChat.seen[0].system).toContain("Do not choose contractor or employee");
      // Tapping a choice is just the next message in the same conversation.
      await ask(w, "Residential cleaner", id);
      expect((await workspace(w)).role).toMatchObject({ title: "Residential Cleaner", status: "draft" });
      expect((await workspace(w)).conversationId).toBe(id);
    });

    it("never overwrites a manual edit made after the request, and a retry is not a duplicate", async () => {
      const w = await owner();
      await filledRole(w);
      const revisionAsked = (await workspace(w)).revision;
      mockChat.onRespond = async () => {
        // The owner edits while Recruiter is thinking.
        const role = (await workspace(w)).role!;
        await saveRole(w, { location: "Dallas, TX", baseRev: role.rev });
        mockChat.onRespond = null;
      };
      mockChat.script = [{ toolCalls: [{ name: "save_role_draft", input: { location: "Houston, TX" } }] }, { text: "I couldn't change it." }];
      const id = await ask(w, "Move it to Houston", undefined, revisionAsked);
      const steps = Object.values((await thread(w, id)).steps) as { tool: string; status: string; summary: string | null }[];
      expect(steps[0]).toMatchObject({ tool: "save_role_draft", status: "refused" });
      expect((await workspace(w)).role!.parts.find((p) => p.key === "location")!.value).toContain("Dallas");
    });

    it("changing an open role from chat shows the effect and waits for approval", async () => {
      const w = await owner();
      await filledRole(w);
      await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "shorten" }] });
      const ready = await workspace(w);
      await w.as.mutation(api.recruiterSetup.publish, { companyId: w.companyId, expectedRevision: ready.revision });
      mockChat.script = [{ toolCalls: [{ name: "save_role_draft", input: { title: "x" } }] }, { toolCalls: [{ name: "update_published_role", input: { requiredAvailability: "Weekends only" } }] }, { text: "Waiting for you." }];
      const id = await ask(w, "Make it weekends only");
      const steps = Object.values((await thread(w, id)).steps) as { tool: string; status: string; stepId: string; preview: { lines: string[] } | null }[];
      expect(steps[0]).toMatchObject({ tool: "save_role_draft", status: "refused" });
      expect(steps[1].status).toBe("awaiting_approval");
      expect(steps[1].preview!.lines.join(" ")).toContain("Weekends only");
      expect((await workspace(w)).role!.parts.find((p) => p.key === "requiredAvailability")!.value).toBe("Weekdays, some Saturdays");
      await w.as.mutation(api.chat.decideStep, { companyId: w.companyId, stepId: steps[1].stepId, approve: true });
      await settle(w.t);
      expect((await workspace(w)).role!.parts.find((p) => p.key === "requiredAvailability")!.value).toBe("Weekends only");
    });

    it("publishing from chat waits for the owner's approval of the exact preview", async () => {
      const w = await owner();
      await filledRole(w);
      await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "shorten" }] });
      mockChat.script = [{ toolCalls: [{ name: "publish_application", input: {} }] }, { text: "Ready when you are." }];
      const id = await ask(w, "Publish the application");
      const view = await thread(w, id);
      const step = (Object.values(view.steps) as { stepId: string; status: string; preview: { lines: string[] } | null }[])[0];
      expect(step.status).toBe("awaiting_approval");
      expect(step.preview!.lines.join(" ")).toContain("Nothing is emailed");
      expect((await workspace(w)).role!.status).toBe("draft");
      await w.as.mutation(api.chat.decideStep, { companyId: w.companyId, stepId: step.stepId, approve: true });
      await settle(w.t);
      expect((await workspace(w)).role!.status).toBe("open");
    });
  });
});

void (null as unknown as Id<"companies">);

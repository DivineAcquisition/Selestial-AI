/**
 * @vitest-environment edge-runtime
 *
 * The one onboarding editor (docs/cleaners/02-onboarding-and-release.md): content and rules saved together as a
 * draft, nothing live until one publication, refusals for stale writes and for anyone without configuration
 * rights, changes that stay with the relationship type they were made for, and people already added keeping
 * the version they follow until the Owner applies the new one on purpose.
 */
import { describe, expect, it } from "vitest";

import { addMember, company, refusal, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NOT_ALLOWED } from "./lib/errors";

type Owner = ReturnType<T["withIdentity"]>;

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  let phone = 1000;
  const add = (name: string, engagement: "contractor" | "employee") => as.mutation(api.workforce.add, { companyId, person: { name, engagement, phone: `+1512555${String(phone++).padStart(4, "0")}`, serviceAreas: ["78701"] } }).then((r) => r.cleanerId);
  return { t, as, companyId, add };
}

async function effectOf(as: Owner, companyId: Id<"companies">, cleanerId: Id<"cleaners">, key: string) {
  const profile = await as.query(api.cleanerProfile.profile, { companyId, cleanerId, asOf: Date.now() });
  return profile.requirements.find((row) => row.key === key);
}

describe("the onboarding editor", () => {
  it("keeps content and rules in one draft, changes nothing live until it is published, and keeps a contractor-only change away from employees", async () => {
    const s = await setup();
    const rosa = await s.add("Rosa Diaz", "contractor");
    const eve = await s.add("Eve Park", "employee");
    const before = await s.as.query(api.onboardingSetup.get, { companyId: s.companyId });
    expect(before.draft).toBeNull();
    const training = before.rules.find((rule) => rule.key === "training")!;
    expect(training).toMatchObject({ effect: "informational", appliesTo: ["employee", "contractor"] });

    // Contractors must finish training before they are paid. Employees are untouched: an override, not an edit of the shared row.
    const rules = before.rules.map((rule) => (rule.key === "training" ? { ...rule, overrides: { contractor: { effect: "blocks_payment" as const } } } : rule));
    const content = { ...before.published.content, supplies: { ...before.published.content.supplies, items: before.published.content.supplies.items.map((item) => (item.id === "vacuum" ? { ...item, label: "Vacuum (we can lend one)" } : item)) } };
    const saved = await s.as.mutation(api.onboardingSetup.saveDraft, { companyId: s.companyId, content, rules, revision: null });
    expect(saved).toMatchObject({ revision: 1, problems: [] });

    // Nothing live changed: the checklist everyone reads, and Rosa's own step, are as they were.
    expect((await s.as.query(api.requirements.template, { companyId: s.companyId })).definitions.find((d) => d.key === "training")).toMatchObject({ effect: "informational" });
    expect(await effectOf(s.as, s.companyId, rosa, "training")).toMatchObject({ effect: "informational" });

    // The review lists the change for contractors only, in words with its consequence.
    const draft = await s.as.query(api.onboardingSetup.get, { companyId: s.companyId });
    expect(draft.draft).toMatchObject({ revision: 1, mine: true, stale: false, problems: [] });
    expect(draft.ruleChanges).toEqual([expect.objectContaining({ key: "training", role: "contractor", change: "changed", impact: { work: false, payment: true } })]);
    expect(draft.ruleChanges[0].details[0]).toContain("isn't paid until it's done");

    // A second tab, or another owner, that loaded before this save cannot overwrite it unseen.
    expect(await refusal(s.as.mutation(api.onboardingSetup.saveDraft, { companyId: s.companyId, content, rules: before.rules, revision: null }))).toContain("Another owner changed this draft");
    expect(await refusal(s.as.mutation(api.onboardingSetup.publish, { companyId: s.companyId, again: [], revision: 0 }))).toContain("Another owner changed this draft");

    // A manager can neither save, publish, discard nor apply, whatever screen or call they use.
    const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    expect(await refusal(manager.mutation(api.onboardingSetup.saveDraft, { companyId: s.companyId, content, rules, revision: 1 }))).toBe(NOT_ALLOWED);
    expect(await refusal(manager.mutation(api.onboardingSetup.publish, { companyId: s.companyId, again: [], revision: 1 }))).toBe(NOT_ALLOWED);
    expect(await refusal(manager.mutation(api.onboardingSetup.discardDraft, { companyId: s.companyId, revision: 1 }))).toBe(NOT_ALLOWED);
    expect(await refusal(manager.query(api.onboardingSetup.applyPreview, { companyId: s.companyId }))).toBe(NOT_ALLOWED);
    expect(await refusal(manager.mutation(api.requirements.saveDefinition, { companyId: s.companyId, label: "Sneaky", kind: "custom", effect: "blocks_assignments", appliesTo: ["contractor"], reviewer: "manager", cleanerCompletes: false }))).toBe(NOT_ALLOWED);

    // One publication, content and rules together.
    const published = await s.as.mutation(api.onboardingSetup.publish, { companyId: s.companyId, again: [], revision: 1 });
    expect(published.version).toBe(1);
    expect(published.ruleChanges).toEqual([expect.objectContaining({ key: "training", roles: ["contractor"] })]);
    expect((await s.as.query(api.onboardingSetup.get, { companyId: s.companyId })).published.content.supplies.items.find((i) => i.id === "vacuum")?.label).toBe("Vacuum (we can lend one)");

    // A contractor who joins now has the new rule; an employee who joins now does not.
    const nia = await s.add("Nia Cole", "contractor");
    const ed = await s.add("Ed Moss", "employee");
    expect(await effectOf(s.as, s.companyId, nia, "training")).toMatchObject({ effect: "blocks_payment" });
    expect(await effectOf(s.as, s.companyId, ed, "training")).toMatchObject({ effect: "informational" });
    // People already onboarding keep the version they follow.
    expect(await effectOf(s.as, s.companyId, rosa, "training")).toMatchObject({ effect: "informational" });
    expect(await effectOf(s.as, s.companyId, eve, "training")).toMatchObject({ effect: "informational" });

    // Applying it to existing people is its own step: who, and what changes for each, before anything moves.
    const preview = await s.as.query(api.onboardingSetup.applyPreview, { companyId: s.companyId });
    expect(preview.people.map((p) => p.name)).toEqual(["Eve Park", "Rosa Diaz"]);
    expect(preview.counts).toMatchObject({ people: 2, losesWork: 0 });
    // Anything that changes after the preview refuses the move.
    await s.add("Late Arrival", "contractor");
    await s.t.run(async (ctx) => ctx.db.patch(rosa, { onboardingVersion: undefined, status: "paused" }));
    expect(await refusal(s.as.mutation(api.onboardingSetup.applyToExisting, { companyId: s.companyId, cleanerIds: [rosa, eve], bindsTo: "stale" }))).toContain("Something changed");
    const fresh = await s.as.query(api.onboardingSetup.applyPreview, { companyId: s.companyId, cleanerIds: [rosa] });
    expect(await s.as.mutation(api.onboardingSetup.applyToExisting, { companyId: s.companyId, cleanerIds: [rosa], bindsTo: fresh.bindsTo })).toMatchObject({ moved: 1 });
    expect(await effectOf(s.as, s.companyId, rosa, "training")).toMatchObject({ effect: "blocks_payment" });
    // Eve was excluded and keeps her version.
    expect(await effectOf(s.as, s.companyId, eve, "training")).toMatchObject({ effect: "informational" });
    // The move is on her history, with the versions.
    const moved = await s.t.run((ctx) => ctx.db.query("events").filter((q) => q.eq(q.field("type"), "cleaner.onboarding_version_applied")).collect());
    expect(moved.map((e) => [e.subject?.id, e.data])).toEqual([[rosa, expect.objectContaining({ from: 0, to: 1 })]]);
  });

  it("refuses an invalid draft, a draft overtaken by a change made outside it, and a stale discard; a rollback is a new version", async () => {
    const s = await setup();
    const setup1 = await s.as.query(api.onboardingSetup.get, { companyId: s.companyId });
    // The contractor tax document can never be put into employee onboarding.
    const badRules = setup1.rules.map((rule) => (rule.key === "tax_form" ? { ...rule, appliesTo: ["contractor" as const, "employee" as const] } : rule));
    const saved = await s.as.mutation(api.onboardingSetup.saveDraft, { companyId: s.companyId, content: setup1.published.content, rules: badRules, revision: null });
    // The draft is kept (nothing typed is lost), with the problem in words; publishing it is refused.
    expect(saved.problems.join(" ")).toContain("only for independent contractors");
    expect(await refusal(s.as.mutation(api.onboardingSetup.publish, { companyId: s.companyId, again: [], revision: saved.revision }))).toContain("only for independent contractors");

    // Fixed, then overtaken: someone changed the checklist outside the draft. Publishing would undo it, so it is refused.
    const fixed = await s.as.mutation(api.onboardingSetup.saveDraft, { companyId: s.companyId, content: setup1.published.content, rules: setup1.rules.map((rule) => (rule.key === "contact" ? { ...rule, validForDays: 365 } : rule)), revision: saved.revision });
    await s.as.mutation(api.requirements.saveDefinition, { companyId: s.companyId, label: "Insurance certificate", kind: "document", effect: "blocks_assignments", appliesTo: ["contractor"], reviewer: "owner", cleanerCompletes: true, forServices: ["commercial"] });
    expect((await s.as.query(api.onboardingSetup.get, { companyId: s.companyId })).draft?.stale).toBe(true);
    expect(await refusal(s.as.mutation(api.onboardingSetup.publish, { companyId: s.companyId, again: [], revision: fixed.revision }))).toContain("changed outside this draft");

    // Discarding needs the revision you are looking at, and confirmation in the editor.
    expect(await refusal(s.as.mutation(api.onboardingSetup.discardDraft, { companyId: s.companyId, revision: 1 }))).toContain("Another owner changed this draft");
    await s.as.mutation(api.onboardingSetup.discardDraft, { companyId: s.companyId, revision: fixed.revision });
    expect((await s.as.query(api.onboardingSetup.get, { companyId: s.companyId })).draft).toBeNull();

    // Version 1: contact details must be reconfirmed every year. A hire joins on it.
    const live = (await s.as.query(api.onboardingSetup.get, { companyId: s.companyId })).rules;
    expect(live.find((rule) => rule.key === "insurance_certificate")).toMatchObject({ forServices: ["commercial"] });
    const v1 = await s.as.mutation(api.onboardingSetup.saveDraft, { companyId: s.companyId, content: setup1.published.content, rules: live.map((rule) => (rule.key === "contact" ? { ...rule, validForDays: 365 } : rule)), revision: null });
    await s.as.mutation(api.onboardingSetup.publish, { companyId: s.companyId, again: [], revision: v1.revision });
    const hire = await s.add("Ana Ruiz", "contractor");
    // Rolled back as version 2: the earlier rule again, and version 1 kept as it was.
    const v2 = await s.as.mutation(api.onboardingSetup.saveDraft, { companyId: s.companyId, content: setup1.published.content, rules: live, revision: null });
    const result = await s.as.mutation(api.onboardingSetup.publish, { companyId: s.companyId, again: [], note: "Back to no expiry", revision: v2.revision });
    expect(result.version).toBe(2);
    const after = await s.as.query(api.onboardingSetup.get, { companyId: s.companyId });
    expect(after.history.map((h) => h.version)).toEqual([2, 1]);
    expect(after.history[0].ruleChanges[0].words).toContain("no expiry");
    expect(after.rules.find((rule) => rule.key === "contact")?.validForDays).toBeUndefined();
    // The hire who joined on version 1 keeps its rule until the Owner applies version 2 to her.
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("workerRequirements").withIndex("by_company_cleaner", (q) => q.eq("companyId", s.companyId).eq("cleanerId", hire).eq("key", "contact")).first())!;
      await ctx.db.patch(row._id, { status: "awaiting_review" });
    });
    await s.as.mutation(api.requirements.review, { companyId: s.companyId, cleanerId: hire, key: "contact", decision: "accept" });
    const accepted = await effectOf(s.as, s.companyId, hire, "contact");
    expect(accepted?.expiresAt).toBeGreaterThan(Date.now() + 364 * 86_400_000);
  });

  it("previews a role's journey from unsaved rules with the portal's own logic, and changes nothing", async () => {
    const { t, as, companyId } = await setup();
    const setupData = await as.query(api.onboardingSetup.get, { companyId });
    const asOf = Date.now();
    const contractor = await as.query(api.onboardingSetup.previewJourney, { companyId, engagement: "contractor", requiredModules: 1, asOf });
    const employee = await as.query(api.onboardingSetup.previewJourney, { companyId, engagement: "employee", requiredModules: 1, asOf });
    // Contractor tax lives inside pay for contractors and never reaches an employee.
    expect(contractor.effects.some((e) => e.kind === "tax")).toBe(true);
    expect(employee.effects.some((e) => e.kind === "tax")).toBe(false);
    expect(contractor.journey.steps.length).toBeGreaterThan(0);
    // An unsaved draft rule: insurance for contractors only, needed before work.
    const rules = [...setupData.rules, { key: "insurance", label: "Insurance certificate", kind: "document" as const, effect: "blocks_assignments" as const, appliesTo: ["contractor" as const], reviewer: "manager" as const, forServices: [], cleanerCompletes: true, officeReview: true, order: 99, status: "active" as const }];
    const withDraft = await as.query(api.onboardingSetup.previewJourney, { companyId, engagement: "contractor", rules, requiredModules: 1, asOf });
    expect(withDraft.effects.find((e) => e.key === "insurance")).toMatchObject({ words: "Isn't offered any work until it's done." });
    expect((await as.query(api.onboardingSetup.previewJourney, { companyId, engagement: "employee", rules, requiredModules: 1, asOf })).effects.some((e) => e.key === "insurance")).toBe(false);
    // Nothing was written.
    expect(await t.run(async (ctx) => (await ctx.db.query("onboardingConfigs").collect()).filter((row) => row.status === "draft"))).toEqual([]);
  });
});

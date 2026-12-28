/**
 * @vitest-environment edge-runtime
 *
 * Cleaners › Onboarding progress and inviting: the queue by who acts next, issues kept apart by what they hold
 * up, an invitation that shows exactly the published journey (never a draft), and nothing about pay in either.
 */
import { describe, expect, it } from "vitest";

import { addMember, company, refusal, start, withLinkSecret } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NOT_ALLOWED } from "./lib/errors";

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  let n = 0;
  const add = (name: string, engagement: "contractor" | "employee" = "contractor") => as.mutation(api.workforce.add, { companyId, person: { name, engagement, phone: `+151255501${String(10 + n++)}`, email: `${name.split(" ")[0].toLowerCase()}@example.com`, serviceAreas: ["78701"] } }).then((r) => r.cleanerId);
  const setRow = (cleanerId: Id<"cleaners">, key: string, patch: Record<string, unknown>) =>
    t.run(async (ctx) => {
      const row = (await ctx.db.query("workerRequirements").withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId).eq("key", key)).first())!;
      await ctx.db.patch(row._id, { ...patch, updatedAt: Date.now() });
    });
  return { t, as, companyId, add, setRow };
}

describe("onboarding progress", () => {
  it("offers no reminder for someone a migration brought in until the team is released, and says why if one is asked for", async () => {
    const s = await setup();
    const rosa = await s.add("Rosa Diaz");
    const seen = async () => ({
      queue: (await s.as.query(api.onboardingQueue.queue, { companyId: s.companyId, asOf: Date.now() })).rows[0].remindable,
      people: (await s.as.query(api.workforce.directory, { companyId: s.companyId, asOf: Date.now() })).rows[0].remindable,
    });
    expect(await seen()).toEqual({ queue: true, people: true });
    await s.t.run(async (ctx) => {
      const migrationId = await ctx.db.insert("migrations", { companyId: s.companyId, status: "imported", step: "review", source: null, wants: [], timezone: "America/Chicago", timezoneConfirmed: true, dateOrder: null, serviceMap: [], groups: [], notes: [], dirty: false, revision: 1, createdBy: { kind: "system" }, createdAt: Date.now(), updatedAt: Date.now() } as never);
      await ctx.db.patch(rosa, { migration: { migrationId, held: true } });
    });
    expect(await seen()).toEqual({ queue: false, people: false });
    expect(await refusal(s.as.mutation(api.cleanerFollowUps.sendNow, { companyId: s.companyId, cleanerId: rosa, topic: "onboarding" }))).toContain("brought in from your old system");
  });

  it("groups people by who acts next, and keeps all-work, service-specific and pay-only issues apart", async () => {
    const s = await setup();
    const rosa = await s.add("Rosa Diaz");
    const ben = await s.add("Ben Ortiz");
    const cam = await s.add("Cam Lee");
    const dee = await s.add("Dee Hall");
    // Ben sent his supplies checklist and it waits for a person; Cam's agreement step was sent back.
    await s.setRow(ben, "equipment", { status: "awaiting_review", submittedAt: Date.now() });
    await s.setRow(cam, "job_day", { status: "needs_changes", reviewNote: "Please read the section on keys again." });
    // Dee finished everything that holds up work and is active; only the pay step is open.
    const rows = await s.t.run((ctx) => ctx.db.query("workerRequirements").withIndex("by_company_cleaner", (q) => q.eq("companyId", s.companyId).eq("cleanerId", dee)).collect());
    for (const row of rows) if (!["payment_setup", "tax_form", "availability", "service_areas"].includes(row.key)) await s.setRow(dee, row.key, { status: "accepted", acceptedAt: Date.now(), acknowledged: { words: "x", at: Date.now(), version: 0 } });
    await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId: dee, windows: [{ weekday: 2, startMinute: 480, endMinute: 1020 }] });
    await s.t.run((ctx) => ctx.db.patch(dee, { status: "ready" }));
    // A commercial-only insurance certificate, given to Dee: it holds up commercial work and nothing else.
    const key = await s.as.mutation(api.requirements.saveDefinition, { companyId: s.companyId, label: "Insurance certificate", kind: "document", effect: "blocks_assignments", appliesTo: ["contractor"], reviewer: "owner", cleanerCompletes: true, forServices: ["commercial"] });
    await s.as.mutation(api.workforce.applyTemplateTo, { companyId: s.companyId, cleanerIds: [dee], keys: [key] });

    const q = await s.as.query(api.onboardingQueue.queue, { companyId: s.companyId, asOf: Date.now() });
    const byName = Object.fromEntries(q.rows.map((row) => [row.name, row]));
    expect(byName["Ben Ortiz"]).toMatchObject({ group: "office_review", reason: expect.stringContaining("a person checks it") });
    expect(byName["Cam Lee"]).toMatchObject({ group: "changes_requested", reason: "Please read the section on keys again.", remindable: true });
    expect(byName["Rosa Diaz"]).toMatchObject({ group: "cleaner_action", remindable: true, officeTasks: ["Review and sign your agreement"] });
    expect(byName["Rosa Diaz"].progress.total).toBeGreaterThan(0);
    // The track draws every step, in the order and state their own page shows.
    expect(byName["Rosa Diaz"].steps).toHaveLength(byName["Rosa Diaz"].progress.total);
    expect(byName["Cam Lee"].steps.find((step) => step.title === byName["Cam Lee"].nextStep)?.state).toBe("needs_changes");
    expect(byName["Ben Ortiz"].steps.some((step) => step.state === "office_review")).toBe(true);
    // Pay-only: Dee can be offered standard work; payment and commercial work are listed apart.
    expect(byName["Dee Hall"]).toMatchObject({ eligibleForWork: true, issues: { allWork: [], service: [{ label: "Insurance certificate", services: ["commercial"] }] } });
    expect(byName["Dee Hall"].issues.payOnly).toContain("How you get paid");
    expect(q.groups.map((g) => [g.group, g.count])).toEqual([
      ["office_review", 1],
      ["changes_requested", 1],
      ["cleaner_action", 2],
      ["complete", 0],
    ]);
    expect(q.active).toBe(4);
    void rosa;
    void cam;

    // Office reads progress but is not offered reminders.
    const office = await addMember(s.t, s.as, s.companyId, "office-a", "office");
    const seen = await office.query(api.onboardingQueue.queue, { companyId: s.companyId, asOf: Date.now() });
    expect(seen.mayRemind).toBe(false);
    expect(seen.rows.every((row) => !row.remindable)).toBe(true);
  });

  it("lets an owner invite an existing contractor from the directory with the published journey, untouched by a draft, and shows no pay to a manager", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const rosa = await s.add("Rosa Diaz");
      await s.as.mutation(api.cleaners.setPay, { companyId: s.companyId, cleanerId: rosa, pay: { kind: "share", shareBps: 4500 } });
      const before = await s.as.query(api.onboardingQueue.invitePreview, { companyId: s.companyId, cleanerId: rosa, asOf: Date.now() });
      // Her agreement isn't prepared yet: the review says so before anything is sent, and she can still start.
      expect(before).toMatchObject({ name: "Rosa Diaz", version: 0, channel: "sms" });
      expect(before.missing).toEqual([expect.stringContaining("agreement isn't sent for signature yet")]);
      expect(before.to).toBe("•••0110");
      expect(before.to).not.toContain("512555");
      const titles = before.steps.map((step) => step.title);
      expect(titles.length).toBeGreaterThan(3);

      // An owner's unpublished draft (a new step, a renamed one) changes nothing an invitation sends.
      const setup1 = await s.as.query(api.onboardingSetup.get, { companyId: s.companyId });
      const rules = [...setup1.rules.map((rule) => (rule.key === "job_day" ? { ...rule, label: "Renamed in a draft" } : rule)), { ...setup1.rules[0], key: "draft_only", label: "Draft only step", kind: "custom" as const, order: 999 }];
      await s.as.mutation(api.onboardingSetup.saveDraft, { companyId: s.companyId, content: setup1.published.content, rules, revision: null });
      const during = await s.as.query(api.onboardingQueue.invitePreview, { companyId: s.companyId, cleanerId: rosa, asOf: Date.now() });
      expect(during.steps.map((step) => step.title)).toEqual(titles);
      expect(JSON.stringify(during)).not.toContain("Draft only step");
      const sent = await s.as.mutation(api.portalAccess.invite, { companyId: s.companyId, cleanerId: rosa });
      expect(sent.status === "sent" || sent.status === "not_sent").toBe(true);
      // Inviting again at once finds the first invitation, and the old link is revocable.
      const again = await s.as.query(api.onboardingQueue.invitePreview, { companyId: s.companyId, cleanerId: rosa, asOf: Date.now() });
      expect(again.replaces).not.toBeNull();

      // A manager can preview and send invitations, but nothing here or in the queue says anything about pay.
      const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
      const asManager = JSON.stringify([await manager.query(api.onboardingQueue.invitePreview, { companyId: s.companyId, cleanerId: rosa, asOf: Date.now() }), await manager.query(api.onboardingQueue.queue, { companyId: s.companyId, asOf: Date.now() })]);
      expect(asManager).not.toMatch(/4500|45%|shareBps|Zelle|Venmo|hourly/i);
      // And the pay summary itself is refused to them.
      expect(await refusal(manager.query(api.cleanerPay.summary, { companyId: s.companyId, cleanerId: rosa, asOf: Date.now() }))).toBe(NOT_ALLOWED);
      // For a person not added yet: what an employee would be asked, without the contractor tax document.
      const employee = await s.as.query(api.onboardingQueue.invitePreview, { companyId: s.companyId, engagement: "employee", asOf: Date.now() });
      expect(employee.steps.map((step) => step.id)).not.toContain("tax_form");
      expect(employee.steps.find((step) => step.id === "payment_setup")).toMatchObject({ effect: "Can accept work, but isn't paid until it's done." });
    });
  });
});

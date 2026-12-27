/**
 * The first questions on a new chat (convex/lib/chat/openers.ts): written from this company's records, gone once the
 * record is settled, and never from something this person may not open.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, dispatchJob, dispatchPlace, HOUR, NOW, start } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { Recipient } from "./lib/chat/links";
import type { Topic } from "./lib/chat/openers";

const DAY = 24 * HOUR;

async function setup(name = "Alpha Cleaning", subject = "owner-a", t = start()) {
  const { as, companyId } = await company(t, subject, name);
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
  const place = await dispatchPlace(as, companyId);
  const ask = (who: Recipient = "selestial", topic?: Topic, person = as) => person.query(api.chat.openers, { companyId, who, topic, asOf: NOW });
  return { t, as, companyId, place, ask };
}
type S = Awaited<ReturnType<typeof setup>>;

const insert = (s: S, table: string, row: object) => s.t.run((ctx) => ctx.db.insert(table as never, { companyId: s.companyId, createdAt: NOW, updatedAt: NOW, ...row } as never)) as Promise<string>;
const inquiry = (s: S, title: string, stage = "new") => insert(s, "salesOpportunities", { title, segment: "residential", stage, followUps: "on" });
const invoice = (s: S, dueAt: number, customerId: Id<"customers"> = s.place.customerId) =>
  insert(s, "invoices", { customerId, status: "open", lines: [], taxRateBps: 0, totals: { subtotalCents: 9900, discountCents: 0, taxCents: 0, totalCents: 9900, paidCents: 0, refundedCents: 0, creditedCents: 0, balanceCents: 9900, processingCents: 0 }, dueAt, issuedAt: dueAt - DAY, revision: 1 });
const applicant = async (s: S, name: string, stage: string) => {
  const applicantId = await s.t.run((ctx) => ctx.db.insert("applicants", { companyId: s.companyId, name, createdAt: NOW }));
  return s.t.run((ctx) => ctx.db.insert("applications", { companyId: s.companyId, applicantId, source: "website", appliedAt: NOW, stage, contact: { status: "direct", evidence: [] }, facts: [], followUpsSent: 0, createdAt: NOW } as never));
};
const service = (s: S, name: string) => insert(s, "services", { key: name.toLowerCase().replace(/ /g, "-"), name, category: "residential", status: "active", publishedVersion: 1, publishedAt: NOW, latestVersion: 1, origin: "template", createdBy: { kind: "system" } });

describe("first questions", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("come from what the company has on, and differ between two companies", async () => {
    const a = await setup();
    await dispatchJob(a.as, a.companyId, a.place);
    await inquiry(a, "Move-out clean, Pat Lee");
    await invoice(a, NOW - 3 * DAY);
    const asked = await a.ask();
    expect(asked).toHaveLength(4);
    expect(asked).toContain("Who can cover Dana Whitfield's visit tomorrow at 10:00 AM?");
    expect(asked).toContain("What's happening with Dana Whitfield's overdue invoice?");
    expect(asked).toContain("What's the next step with Move-out clean, Pat Lee?");

    const b = await setup("Bravo Cleaning", "owner-b", a.t);
    const other = await b.ask();
    expect(other.join(" ")).not.toMatch(/Dana|Pat Lee|overdue|visit/);
    expect(other).toContain("Draft our first service from what you know about the business.");
  });

  it("go away once the record is settled", async () => {
    const s = await setup();
    const id = await invoice(s, NOW - 3 * DAY);
    expect((await s.ask()).join(" ")).toMatch(/overdue invoice/);
    await s.t.run((ctx) => ctx.db.patch(id as Id<"invoices">, { status: "paid" }));
    expect((await s.ask()).join(" ")).not.toMatch(/overdue/);
    // One that isn't due yet was never late.
    await invoice(s, NOW + 3 * DAY);
    expect((await s.ask()).join(" ")).not.toMatch(/overdue/);
  });

  it("put the page someone came from first, and an agent is asked only about its own work", async () => {
    const s = await setup();
    await invoice(s, NOW - DAY);
    await applicant(s, "Maria Lopez", "interview");
    await inquiry(s, "Weekly clean, Jo Park");
    await inquiry(s, "Deep clean, Ann Kay");
    expect((await s.ask("selestial", "recruiter"))[0]).toBe("Prepare interview questions for Maria Lopez.");
    const sales = await s.ask("sales");
    expect(sales[0]).toBe("Which of the 2 new inquiries should I answer first?");
    expect(sales.join(" ")).not.toMatch(/invoice|Maria/);
  });

  it("with nothing on, name the company's own service rather than a stock example", async () => {
    const s = await setup();
    await service(s, "Lake house turnover");
    expect(await s.ask("sales")).toContain("Help me price Lake house turnover for a new client.");
    expect(await s.ask("marketing")).toEqual(["Draft three ad headlines for Lake house turnover."]);
    expect((await s.ask()).join(" ")).toContain("Lake house turnover");
  });

  it("never name what a person's access leaves out", async () => {
    const s = await setup();
    await invoice(s, NOW - DAY);
    await applicant(s, "Maria Lopez", "interview");
    await insert(s, "approvals", { agent: "sales", action: "send_quote", summary: "Send a quote", reason: "Over the limit", about: { table: "customers", id: s.place.customerId }, status: "pending", decideBy: NOW + DAY, updatedAt: undefined });
    expect(await s.ask()).toContain("Explain the approval waiting on me.");
    const person = await addMember(s.t, s.as, s.companyId, "office-a", "office");
    // Money owed is the Owner's and approvals are a manager's.
    expect((await s.ask("selestial", undefined, person)).join(" ")).not.toMatch(/invoice|approval/);
    await s.t.run(async (ctx) => {
      const rows = await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).collect();
      await ctx.db.patch(rows.find((row) => row.role === "office")!._id, { areas: ["operations"] });
    });
    expect((await s.ask("selestial", "recruiter", person)).join(" ")).not.toMatch(/Maria/);
    expect(await s.ask("recruiter", undefined, person)).toEqual([]);
  });
});

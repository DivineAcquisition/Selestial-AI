/** Sets one company on the development deployment up for the card hold pilot, with a Stripe TEST account. Run by hand, one part at a time. */
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { Definition } from "../../convex/lib/booking/definition";
import { HOLD, QUARTER } from "../protectionHarness";
import { append, OWNER, owner, publish, read, ready, rules, until, words, type Shop } from "./development";
import { takesCards, type TestAccount } from "./provider";


const companyId = process.env.PILOT_COMPANY as Id<"companies">;
const said = (e: unknown): never => { throw new Error(words(e)); };

describe.runIf(ready && Boolean(companyId))("the pilot", () => {
  it("member: a made-up second Owner, so the company's history says who did what", async () => {
    const there = await read<boolean>(`return !!(await ctx.db.query("members").withIndex("by_company_user", q => q.eq("companyId", "${companyId}").eq("userId", "${OWNER}")).first());`);
    if (!there) await append("members", [{ companyId, userId: OWNER, userIssuer: "https://holds-test.example", email: `${OWNER}@example.com`, name: "Pilot setup (made up)", role: "owner", status: "active", createdAt: Date.now() }]);
    expect((await owner().query(api.companies.mine, {})).length).toBeGreaterThan(0);
  });

  it("rules: a booking address, today's 25%, the rest held 48 hours ahead, and the ZIP codes its cleaners work in", async () => {
    await rules({ companyId }, {
      handle: "test-cleaning", profile: { displayName: "Test Cleaning", phone: "(410) 555-0100", email: "hello@test-cleaning.example", brandColor: "#1f5fbf", accentColor: "#1f5fbf" },
      scheduling: { mode: "capacity", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 }, paymentPolicies: [{ ...QUARTER, hold: HOLD }],
    }).catch(said);
    const now = await owner().query(api.coverage.view, { companyId });
    await owner().mutation(api.coverage.save, { companyId, expectedRevision: now.revision, serviceAreas: ["21201", "21202", "21209", "21211", "21212", "21218", "21224", "21230", "21231"], excludedAreas: [], radii: [] }).catch(said);
    const experienceId = await read<Id<"bookingExperiences">>(`return (await ctx.db.query("bookingExperiences").withIndex("by_company_updated", q => q.eq("companyId", "${companyId}")).collect()).find(e => e.kind === "residential")._id;`);
    const got = await owner().query(api.bookingExperiences.get, { companyId, experienceId });
    const definition = structuredClone(got.draft) as Definition;
    definition.behavior.mode = "instant";
    definition.behavior.paymentPolicyId = QUARTER.id;
    await owner().mutation(api.bookingExperiences.saveDraft, { companyId, experienceId, expectedRevision: got.experience.draftRevision, definition }).catch(said);
    console.log("form:", JSON.stringify({ mode: definition.behavior.mode, timing: definition.behavior.detailsTiming, offered: definition.services.offered.map((o: { serviceKey: string }) => o.serviceKey), slug: got.experience.slug }));
    writeFileSync(process.env.HOLDS_STATE!, JSON.stringify({ ...JSON.parse(readFileSync(process.env.HOLDS_STATE!, "utf8")), stripe: { companyId, experienceId, serviceKey: definition.services.offered[0]!.serviceKey, handle: "test-cleaning", slug: got.experience.slug, cleaners: [] } satisfies Shop }));
  });

  it("on: takes cards through the Stripe TEST account, the form is published and holds are on", async () => {
    const state = JSON.parse(readFileSync(process.env.HOLDS_STATE!, "utf8")) as { stripe: Shop };
    const c = state.stripe;
    const accounts = (await (await fetch("https://api.stripe.com/v1/accounts?limit=50", { headers: { Authorization: "Bearer sk_test_added_by_the_proxy" } })).json()) as { data: TestAccount[] };
    const account = accounts.data.find(takesCards)!.id;
    const there = await read<boolean>(`return !!(await ctx.db.query("stripeAccounts").withIndex("by_company", q => q.eq("companyId", "${companyId}")).first());`);
    const now = Date.now();
    if (!there) {
      const me = await read<string>(`return (await ctx.db.query("members").withIndex("by_company_user", q => q.eq("companyId", "${companyId}").eq("userId", "${OWNER}")).first())._id;`);
      await append("stripeAccounts", [{ companyId, accountId: account, livemode: false, status: "active", chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: 0, createAttempt: 1, connectedBy: me, createdAt: now, updatedAt: now }]);
    }
    await owner().mutation(api.financeStripe.refreshAccount, { companyId });
    await until("Stripe's word on the account", () => read<boolean>(`const r = await ctx.db.query("stripeAccounts").withIndex("by_company", q => q.eq("companyId", "${companyId}")).first(); return !!r?.checkedAt && r.status === "active" && r.livemode === false;`));
    // Only what its Services page sells: a service that is still a draft can't be booked.
    const got = await owner().query(api.bookingExperiences.get, { companyId, experienceId: c.experienceId });
    const sold = new Set((await owner().query(api.services.catalog, { companyId })).services.filter((s: { status: string }) => s.status === "active").map((s: { key: string }) => s.key));
    const definition = structuredClone(got.draft) as Definition;
    definition.services.offered = definition.services.offered.filter((o: { serviceKey: string }) => sold.has(o.serviceKey));
    await owner().mutation(api.bookingExperiences.saveDraft, { companyId, experienceId: c.experienceId, expectedRevision: got.experience.draftRevision, definition }).catch(said);
    await publish(c).catch(said);
    await rules({ companyId }, { capabilities: { holds: true } }).catch(said);
    const now_ = await owner().query(api.bookingExperiences.rules, { companyId });
    console.log("pilot:", JSON.stringify({ holds: now_.holds, offered: definition.services.offered.map((o: { serviceKey: string }) => o.serviceKey), page: `https://sandbox.selestial.io/b/${c.handle}/${c.slug}` }));
    expect(now_.holds).toMatchObject({ ready: true });
    writeFileSync(process.env.HOLDS_STATE!, JSON.stringify({ ...state, account }));
  });
});

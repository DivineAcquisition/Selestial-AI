/**
 * @vitest-environment edge-runtime
 *
 * Agent autonomy, workstream 7: one customer, one conversation, across agents. A customer texts a complaint. Care takes
 * it in the same thread and opens the recovery case that Quality investigates. While the concern is open, no agent's
 * promotion goes to that customer: the send policy holds it with a daily recheck, while Care's own replies still go.
 * Once Care resolves the complaint and Retention closes its case, the promotion can go. Two agents never promote to the
 * same person within 48 hours. Every message to the customer is sent once, in one thread.
 *
 * Builds on docs/workflows/09-cross-agent.md (a complaint holds Retention's return offer) by enforcing the same rule in
 * the one send policy every agent's message passes through (lib/messaging/policy.ts checkSend).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup, TUESDAY_10 } from "../tests/careHarness";
import { CUSTOMER_PHONE, DAY, HOUR } from "../tests/retentionHarness";
import { dispatchTestEnv, flush } from "../tests/dispatchHarness";
import { api } from "./_generated/api";
import type { Agent } from "./lib/statuses";
import { checkSend, OVERLAP_MS } from "./lib/messaging/policy";

type S = Awaited<ReturnType<typeof careSetup>>;

function promotion(s: S, agent: Agent, now = Date.now()) {
  return s.t.run((ctx) =>
    checkSend(ctx, { companyId: s.companyId, channel: "sms", to: CUSTOMER_PHONE, recipient: { kind: "customer", id: s.place.customerId }, category: "marketing", origin: "agent", agent, now }),
  );
}

function careNotice(s: S) {
  return s.t.run((ctx) =>
    checkSend(ctx, { companyId: s.companyId, channel: "sms", to: CUSTOMER_PHONE, recipient: { kind: "customer", id: s.place.customerId }, category: "operational", origin: "agent", agent: "customer-care", now: Date.now() }),
  );
}

async function marketingConsent(s: S) {
  const wording = await s.as.mutation(api.compliance.addDisclosure, { companyId: s.companyId, channel: "sms", category: "marketing", text: "Yes, text me offers from Alpha Cleaning. Up to 2 a week. Reply STOP to stop." });
  await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel: "sms", category: "marketing", status: "granted", source: "web_form", disclosureId: wording.disclosureId });
}

describe("A complaint across Care, Quality, Retention and every promoting agent", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("holds every agent's promotion while the concern is open, keeps one thread, and lets promotions go after resolution", async () => {
    const s = await careSetup();
    const { companyId, as } = s;
    // Quality works on the Expand plan.
    await s.t.run(async (ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    await s.completed({ scope: "A full clean." });
    await marketingConsent(s);

    // Before any concern, a promotion may go.
    expect(await promotion(s, "marketing")).toEqual({ ok: true });

    // 1. The customer texts a complaint. Care takes it in the same thread and opens the recovery case.
    await s.text("The bathroom still looks dirty from the last visit");
    const [request] = await s.requests();
    expect(request).toMatchObject({ category: "complaint", conversation: { channel: "sms" } });
    expect(request.retentionCaseId).toBeTruthy();

    // 2. Quality's investigation is linked to the same recovery case, and the remedy visit waits for a person.
    const qualityCases = await s.t.run(async (ctx) => (await ctx.db.query("qualityCases").collect()).filter((row) => row.companyId === companyId && row.retentionCaseId === request.retentionCaseId));
    expect(qualityCases).toHaveLength(1);
    const kinds = await s.t.run(async (ctx) => (await ctx.db.query("retentionActions").collect()).filter((row) => row.caseId === request.retentionCaseId).map((row) => `${row.kind}:${row.status}`));
    // Retention prepares one remedy visit for a person to approve; Dispatch books it once approved. A single reported
    // miss never gets two visits (reviewQualityRetention.test.ts, C).
    expect(kinds).toEqual(["inspection:proposed"]);

    // 3. Promotions from Marketing, Retention or Sales are held with a daily recheck. Care can still answer.
    for (const agent of ["marketing", "retention", "sales"] as const) {
      const answer = await promotion(s, agent);
      expect(answer).toMatchObject({ ok: false, code: "open_case", words: expect.stringContaining("1 open issue must be resolved first") });
      expect(answer.ok === false && answer.retryAt! - Date.now()).toBeGreaterThan(DAY - HOUR);
    }
    expect(await careNotice(s)).toEqual({ ok: true });

    // 4. Retention closes its recovery case; Care is still settling the complaint with the customer: still held.
    await as.mutation(api.retentionAgent.close, { companyId, caseId: request.retentionCaseId!, outcome: "handled_by_person", note: "Re-cleaned the bathroom on Thursday." });
    expect(await promotion(s, "marketing")).toMatchObject({ ok: false, code: "open_case", words: expect.stringContaining("a complaint Care is handling") });

    // 5. Care resolves the complaint. Promotions can go again.
    await as.mutation(api.clientCare.resolve, { companyId, requestId: request._id, note: "The customer confirmed the bathroom is fine now." });
    await flush(s.t);
    expect(await promotion(s, "marketing")).toEqual({ ok: true });

    // One thread, no duplicates: every message to the customer went out once.
    const replies = s.replies();
    expect(replies.length).toBeGreaterThan(0);
    expect(new Set(replies).size).toBe(replies.length);
    const requests = await s.requests();
    expect(requests).toHaveLength(1);
  }, 20_000);

  it("holds a second agent's promotion for 48 hours after another agent's, and never holds an agent on its own", async () => {
    const s = await careSetup();
    await marketingConsent(s);
    // 10:00 in the company's time zone, outside quiet hours.
    vi.setSystemTime(TUESDAY_10);
    const now = Date.now();
    await s.t.run(async (ctx) => {
      const customer = (await ctx.db.get(s.place.customerId))!;
      const messageId = await ctx.db.insert("messages", { companyId: s.companyId, purpose: "return_offer", customerId: customer._id, to: CUSTOMER_PHONE, body: "Spring offer from Alpha Cleaning.", status: "sent", dedupeKey: "spring-offer", attempts: 1, queuedAt: now - HOUR, channel: "sms" } as never);
      const address = CUSTOMER_PHONE.replace(/[^\d+]/g, "");
      await ctx.db.insert("sendIntents", { companyId: s.companyId, messageId, channel: "sms", address, category: "marketing", origin: "agent", agent: "retention", recipient: { kind: "customer", id: customer._id }, at: now - HOUR });
    });

    const held = await promotion(s, "marketing", now);
    expect(held).toMatchObject({ ok: false, code: "agent_overlap", retryAt: now - HOUR + OVERLAP_MS, words: expect.stringContaining("Retention") });
    // The same agent is governed by the weekly limit, not by the overlap rule.
    expect(await promotion(s, "retention", now)).toMatchObject({ ok: true });
    // After 48 hours the other agent may send.
    expect(await promotion(s, "marketing", now - HOUR + OVERLAP_MS + 1)).toMatchObject({ ok: true });
  });
});

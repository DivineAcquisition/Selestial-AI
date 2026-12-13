/**
 * @vitest-environment edge-runtime
 *
 * Every function the reliability work added (docs/reliability/00-tracker.md) answers another company's id
 * exactly like a missing one, and a key or record from one company is never found from another. Extends
 * convex/isolation.test.ts.
 */
import { describe, expect, it } from "vitest";

import { company, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import { NOT_FOUND } from "./lib/errors";

describe("company isolation: reliability functions", () => {
  it("refuses another company's id like a missing one", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const b = await company(t, "owner-b", "Beta Cleaning");
    const storageB = await t.run((ctx) => ctx.storage.store(new Blob(["x"], { type: "text/plain" })));
    const paymentB = await t.run((ctx) => ctx.db.insert("billingRequests", { companyId: b.companyId, env: "sandbox", kind: "pay_invoice", target: "in_123", status: "unconfirmed", createdAt: 1, updatedAt: 1 }));
    const calls = [
      () => a.as.query(api.drafts.mine, { companyId: b.companyId, scope: "setup", recordKey: "setup" }),
      () => a.as.mutation(api.drafts.save, { companyId: b.companyId, scope: "setup", recordKey: "setup", base: 1, patch: "{}" }),
      () => a.as.mutation(api.drafts.clear, { companyId: b.companyId, scope: "setup", recordKey: "setup" }),
      () => a.as.mutation(api.fileChecks.retry, { companyId: b.companyId, storageId: storageB }),
      () => a.as.mutation(api.clientFailures.report, { companyId: b.companyId, area: "inbox.read", kind: "server", route: "/app/inbox" }),
      () => a.as.mutation(api.agentChat.send, { companyId: b.companyId, agent: "recruiter", text: "Hello", clientKey: "agent-chat-key-0001" }),
      () => a.as.mutation(api.billingWorkspace.checkPayment, { companyId: b.companyId, requestId: paymentB }),
    ];
    for (const call of calls) expect(await refusal(call())).toBe(NOT_FOUND);
  });

  it("never finds a file check, draft or message key that belongs to another company", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const b = await company(t, "owner-b", "Beta Cleaning");
    // Beta's held upload: Alpha, inside its own company, can't ask for a new check of it.
    const storageB = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["x"], { type: "text/plain" }));
      await ctx.db.insert("fileChecks", { storageId, companyId: b.companyId, source: "knowledge.upload", policy: "knowledge", fromLink: false, declaredType: "text/plain", size: 1, sha256: "x", status: "scan_failed", attempts: 3, createdAt: 1, updatedAt: 1 });
      return storageId;
    });
    expect(await refusal(a.as.mutation(api.fileChecks.retry, { companyId: a.companyId, storageId: storageB }))).toBe(NOT_FOUND);

    // Beta's payment, named from inside Alpha.
    const paymentB = await t.run((ctx) => ctx.db.insert("billingRequests", { companyId: b.companyId, env: "sandbox", kind: "pay_invoice", target: "in_123", status: "unconfirmed", createdAt: 1, updatedAt: 1 }));
    expect(await refusal(a.as.mutation(api.billingWorkspace.checkPayment, { companyId: a.companyId, requestId: paymentB }))).toBe("That payment wasn't found.");

    // Beta's draft is not Alpha's.
    await b.as.mutation(api.drafts.save, { companyId: b.companyId, scope: "setup", recordKey: "setup", base: 1, patch: JSON.stringify({ priority: "sales" }) });
    expect(await a.as.query(api.drafts.mine, { companyId: a.companyId, scope: "setup", recordKey: "setup" })).toBeNull();
  });
});

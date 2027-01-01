#!/usr/bin/env node
/**
 * A card payment the customer's bank took back, on a real Convex backend: Stripe's own signed webhooks arrive at the real
 * route, and the invoice, the customer's pay page and what needs the Owner are read as the app reads them.
 *
 * Part of the backend journeys (journeys.mjs). By itself, on a throwaway backend on this machine with this code deployed:
 *   CONVEX_SELF_HOSTED_URL=http://127.0.0.1:3210 CONVEX_SELF_HOSTED_ADMIN_KEY=… node tests/backend/lost-dispute.mjs
 *
 * Only the connected Stripe account and the started payment are put in as rows, since no Stripe is asked here.
 */
import { execFileSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { ConvexHttpClient } from "convex/browser";

const URL_ = process.env.CONVEX_SELF_HOSTED_URL?.trim() ?? "";
const SITE = process.env.CONVEX_SELF_HOSTED_SITE_URL?.trim() || URL_.replace(/:3210\b/, ":3211");
const TOTAL = 24_000;

/** The Convex tool, on the throwaway backend only: a deploy key in the environment is never passed on. */
function tool(args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("CONVEX_") || name.startsWith("CONVEX_SELF_HOSTED_")));
  return execFileSync("npx", ["convex", ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
function append(table, row) {
  const folder = mkdtempSync(path.join(tmpdir(), "dispute-"));
  try {
    const file = path.join(folder, `${table}.jsonl`);
    writeFileSync(file, JSON.stringify(row));
    tool(["import", "--append", "--table", table, "-y", file]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
function same(actual, wanted, what) {
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) throw new Error(`${what}: expected ${JSON.stringify(wanted)}, got ${JSON.stringify(actual)}`);
}

/** `owner` and `admin` have `query` and `mutation`: the company's Owner, and the backend's own console. */
export async function lostDispute({ owner, admin, companyId }) {
  const run = randomBytes(6).toString("hex");
  const [accountId, intentId, secret, now] = [`acct_${run}`, `pi_${run}`, `whsec_${run}`, Date.now()];
  tool(["env", "set", "STRIPE_CONNECT_WEBHOOK_SECRET", secret]);

  const customerId = await owner.mutation("customers:create", { companyId, name: "Dana Whitfield", kind: "home" });
  const { invoiceId } = await owner.mutation("finance:createInvoice", { companyId, customerId });
  const line = { id: "line-1", kind: "service", description: "Standard clean", quantity: 1, unitCents: TOTAL, amountCents: TOTAL, taxable: false };
  const { revision } = await owner.mutation("finance:saveDraft", { companyId, invoiceId, revision: 0, lines: [line], depositCents: null, memo: null });
  await owner.mutation("finance:issueInvoice", { companyId, invoiceId, revision, dueDate: null });

  const members = tool(["data", "members", "--limit", "1000", "--format", "jsonLines"]).trim().split("\n").map((row) => JSON.parse(row));
  append("stripeAccounts", { companyId, accountId, livemode: false, status: "active", chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: 0, createAttempt: 1, connectedBy: members.find((row) => row.companyId === companyId && row.role === "owner")._id, createdAt: now, updatedAt: now });
  append("payments", { companyId, invoiceId, customerId, amountCents: TOTAL, method: "card", source: "stripe", refundedCents: 0, status: "processing", clientKey: `dispute-${run}`, stripe: { accountId, livemode: false, createTries: 1, paymentIntentId: intentId }, createdAt: now, updatedAt: now });

  const read = async () => {
    const [invoice, overview, statement] = await Promise.all([
      owner.query("finance:invoice", { companyId, invoiceId }),
      owner.query("finance:overview", { companyId, period: "this_month" }),
      owner.query("finance:statement", { companyId, customerId }),
    ]);
    return {
      status: invoice.status,
      paid: invoice.totals.paidCents,
      owed: invoice.totals.balanceCents,
      statement: statement.balanceCents,
      collected: overview.metrics.collected.cents,
      asked: overview.findings.filter((row) => row.id.startsWith("disputes")).map((row) => row.id),
    };
  };
  const start = (await read()).collected;
  const { id: paymentId } = (await owner.query("finance:invoice", { companyId, invoiceId })).payments[0];
  await admin.mutation("financeStripe:paymentRead", { paymentId, facts: { status: "succeeded", receivedCents: TOTAL, method: "card", disputed: false } });
  const paid = { status: "paid", paid: TOTAL, owed: 0, statement: 0, collected: start + TOTAL, asked: [] };
  same(await read(), paid, "after the customer paid");

  const webhook = async (type, status) => {
    const body = JSON.stringify({ id: `evt_${randomBytes(8).toString("hex")}`, type, account: accountId, livemode: false, data: { object: { id: `dp_${run}`, object: "dispute", payment_intent: intentId, status, amount: TOTAL } } });
    const at = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", secret).update(`${at}.${body}`).digest("hex");
    const response = await fetch(`${SITE}/webhooks/stripe`, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": `t=${at},v1=${signature}` }, body });
    if (!response.ok) throw new Error(`the ${status} webhook was answered ${response.status}`);
  };
  await webhook("charge.dispute.created", "needs_response");
  same(await read(), { ...paid, asked: ["disputes"] }, "while the bank decides");

  await webhook("charge.dispute.closed", "lost");
  const lost = { status: "open", paid: 0, owed: TOTAL, statement: TOTAL, collected: start, asked: ["disputes_lost"] };
  same(await read(), lost, "after the dispute was lost");
  // Stripe delivers late and more than once: nothing is taken off twice, and the outcome stands.
  await webhook("charge.dispute.closed", "lost");
  await webhook("charge.dispute.updated", "under_review");
  same(await read(), lost, "after late and repeated webhooks");

  const { bindsTo } = await owner.query("finance:creditPreview", { companyId, invoiceId, amountCents: TOTAL });
  await owner.mutation("finance:addCredit", { companyId, invoiceId, amountCents: TOTAL, reason: "Written off: lost to the bank.", bindsTo });
  same(await read(), { ...lost, status: "paid", owed: 0, statement: 0, asked: [] }, "after the Owner wrote it off");
  return { invoiceId };
}

// By itself: a made-up Owner, vouched for by the backend's own key instead of a sign-in service.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!["127.0.0.1", "localhost"].includes(new URL(URL_ || "http://invalid").hostname)) throw new Error("Set CONVEX_SELF_HOSTED_URL to a throwaway backend on this machine.");
  const key = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  const client = (who) => {
    const made = new ConvexHttpClient(URL_, { logger: false });
    made.setAdminAuth(key, who);
    return made;
  };
  const subject = `dispute-${randomBytes(4).toString("hex")}`;
  const owner = client({ subject, issuer: "https://dispute.example", tokenIdentifier: `https://dispute.example|${subject}`, email: `${subject}@example.com`, emailVerified: true, name: "Olive Owner" });
  const companyId = await owner.mutation("companies:create", { acceptTerms: (await owner.query("agreements:currentTerms", {})).documentId, name: "Dispute Cleaning", timezone: "America/Chicago", setupKey: subject });
  await lostDispute({ owner, admin: client(), companyId });
  console.log("ok    a lost dispute reopens the invoice and stays in front of the Owner");
}

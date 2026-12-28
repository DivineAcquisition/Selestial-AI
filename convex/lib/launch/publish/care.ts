/**
 * The company's support address: made once, tried for real, and only then announced. The check is one email from Selestial
 * to that address (convex/launch.ts sendCheck); no customer is involved.
 */
import { careSettings } from "../../clientCare/settings";
import { emailProvider } from "../../email/provider";
import { ensureSupportAddress, supportAddressOf, supportDomain } from "../../email/support";
import { purposesOf } from "../../inbox/mailboxes";
import { ensureEmailFrom } from "./channels";
import { notOnPlan, waitingOn, type Env, type Outcome } from "./env";
import { sendNotice } from "./quality";

const MINUTE = 60_000;
export const CHECK_LIMIT = 3;
export const CHECK_WAIT = 15 * MINUTE;

export async function publishSupport(env: Env): Promise<Outcome> {
  const { ctx, company, item, d, now } = env;
  if (!env.f.included["customer-care"]) return notOnPlan("Care isn't on your plan.");

  // Who Care brings in, when the Owner named someone and Care has nobody yet. Their own later choice stands.
  if (d.escalationMemberId && !careSettings(company).escalationMemberIds.length) {
    const member = await ctx.db.get(d.escalationMemberId);
    if (member?.companyId === ctx.companyId && member.status === "active") await ctx.db.patch(ctx.companyId, { clientCare: { ...(company.clientCare ?? {}), escalationMemberIds: [member._id], revision: (company.clientCare?.revision ?? 0) + 1 } });
  }

  const inbox = (await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(20)).find((row) => row.status === "connected" && purposesOf(row).includes("care"));
  if (inbox && careSettings(company).readInbox && inbox.careSyncAt !== undefined && now - inbox.careSyncAt < 60 * MINUTE)
    return { state: "done", how: "reused", words: "Customers already reach Care at your own connected address.", ref: { table: "mailboxConnections", id: inbox._id }, links: supportLinks(inbox.address), facts: [{ label: "Address", value: inbox.address }, { label: "Care last read it", value: "In the past hour" }], live: { published: true, running: !company.pausedAgents.includes("customer-care") }, log: { what: "verified", words: `Care reads ${inbox.address}.` } };

  if (!supportDomain()) return waitingOn("selestial", "This deployment doesn't receive email yet, so no address could be made. Selestial sets up the receiving domain.");
  if (!emailProvider()) return waitingOn("selestial", "Selestial's email service isn't connected on this deployment, so an address couldn't be checked.");
  // So a person's answer, and Care's, can go out from the first day.
  await ensureEmailFrom(env);
  const { row, made } = (await ensureSupportAddress(ctx, company))!;
  const base: Partial<Outcome> = { ref: { table: "emailSenders", id: row._id }, how: made || item.how === "created" ? "created" : "reused", ...(made ? { undo: [{ how: "made" as const, table: "emailSenders", id: row._id }] } : {}) };
  // "Test support" writes to it again. An address already proven stays shown while the new check travels.
  if (!env.retrying && row.verifiedAt !== undefined && (row.check === undefined || row.check.receivedAt !== undefined)) return supportReady(env, row.address, base);
  const check = row.check;
  if (check && check.receivedAt === undefined && check.problem) return { state: "failed", words: check.problem, ...base, facts: [{ label: "Address", value: `${row.address} (not working yet)` }] } as Outcome;
  if (check && check.receivedAt === undefined && now - check.sentAt > CHECK_WAIT && check.tries >= CHECK_LIMIT)
    return waitingOn("selestial", "Selestial wrote to the new address and the email didn't come back, so it isn't announced. Its receiving setup needs a look; try again after.", { ...base, facts: [{ label: "Checks sent", value: String(check.tries) }] });
  // The runner sends the check once this step is saved, and looks again after a wait.
  return { state: "working", words: row.verifiedAt === undefined ? "Made. Selestial is writing to it to be sure it works." : "Selestial is writing to it again to be sure it still works.", ...base, watch: { kind: "support_check", id: row._id, until: now + CHECK_WAIT * CHECK_LIMIT }, againMs: CHECK_WAIT } as Outcome;
}

const supportLinks = (address: string) => [{ label: "Copy address", href: `mailto:${address}`, public: true }, { label: "Open inbox", href: "/app/inbox" }];

function supportReady(env: Env, address: string, base: Partial<Outcome>): Outcome {
  const paused = env.company.pausedAgents.includes("customer-care");
  return { state: "done", words: "Works. A test email came back to your Inbox.", ...base, links: supportLinks(address), facts: [{ label: "Address", value: address }, { label: "Check", value: "Arrived in this company" }, { label: "Answers", value: paused ? "A person, while Care is paused" : "Care answers clients it knows. Anyone else waits for a person" }], live: { published: true, running: !paused }, log: { what: "verified", words: `${address} works.` } } as Outcome;
}

export async function noticeCare(env: Env): Promise<Outcome> {
  if (!env.f.included["customer-care"]) return notOnPlan("Care isn't on your plan, so there is no address to tell you about.");
  const row = await supportAddressOf(env.ctx, env.ctx.companyId);
  const parent = await env.other("care:address");
  if (parent?.state !== "done" || !row?.verifiedAt) return waitingOn("selestial", "Written once the address works. Nothing is announced before then.");
  return sendNotice(env, "launch_care", row.address, "The email about your support address was sent.");
}

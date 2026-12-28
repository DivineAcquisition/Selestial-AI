/**
 * The company's support address: made once, tried for real, and only then announced. The check is one email from Selestial
 * to that address (convex/launch.ts sendCheck); no customer is involved.
 */
import { internal } from "../../../_generated/api";
import { careSettings } from "../../clientCare/settings";
import { emailProvider } from "../../email/provider";
import { ensureSupportAddress, supportDomain, workingSupportAddress } from "../../email/support";
import { byMember, recordEvent } from "../../events";
import { purposesOf } from "../../inbox/mailboxes";
import { ensureEmailFrom } from "./channels";
import { needsYou, notOnPlan, waitingOn, type Env, type Outcome } from "./env";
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

  if (d.support === "own_inbox") {
    const own = await ownInbox(env);
    if (own) return own;
    // No inbox is connected, so nobody is left without an address: Selestial's own is made below.
  }

  if (!supportDomain()) return waitingOn("selestial", "This deployment doesn't receive email yet, so no address could be made. Connecting your Gmail works today.");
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
    return waitingOn("selestial", "Selestial wrote to the new address and the email didn't come back, so it isn't announced. Selestial is looking at it. Connecting your Gmail works today.", { ...base, facts: [{ label: "Checks sent", value: String(check.tries) }] });
  // The runner sends the check once this step is saved, and looks again after a wait.
  return { state: "working", words: row.verifiedAt === undefined ? "Made. Selestial is writing to it to be sure it works." : "Selestial is writing to it again to be sure it still works.", ...base, watch: { kind: "support_check", id: row._id, until: now + CHECK_WAIT * CHECK_LIMIT }, againMs: CHECK_WAIT } as Outcome;
}

/** The company's connected Gmail as its support address. Null when none is connected. */
async function ownInbox(env: Env): Promise<Outcome | null> {
  const { ctx, item, now } = env;
  const rows = (await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(20)).filter((row) => row.status !== "disconnected");
  const inbox = rows.find((row) => row.status === "connected" && purposesOf(row).includes("care")) ?? rows.find((row) => row.status === "connected") ?? null;
  if (!inbox) {
    const lost = rows[0];
    return lost ? needsYou(`${lost.address} needs to be connected again before Care can read it.`, "Reconnect Gmail", "/app/settings/integrations", { facts: [{ label: "Address", value: `${lost.address} (not connected)` }] }) : null;
  }
  // They chose this inbox for customers, and allowed it. Care reads from now on: nothing already in the inbox.
  let changed = false;
  if (!purposesOf(inbox).includes("care")) { await ctx.db.patch(inbox._id, { purposes: [...purposesOf(inbox), "care"] }); changed = true; }
  if (!careSettings(env.company).readInbox) { await ctx.db.patch(ctx.companyId, { clientCare: { ...((await ctx.db.get(ctx.companyId))!.clientCare ?? {}), readInbox: true, revision: (careSettings((await ctx.db.get(ctx.companyId))!).revision ?? 0) + 1 } }); changed = true; }
  if (changed) await recordEvent(ctx, { companyId: ctx.companyId, type: "mailbox.updated", actor: byMember(ctx), subject: { table: "mailboxConnections", id: inbox._id }, data: { purposes: [...new Set([...purposesOf(inbox), "care"])].join(","), via: "launch" } });
  await ensureEmailFrom(env);
  const base = { ref: { table: "mailboxConnections", id: inbox._id }, how: "reused" as const };
  const paused = env.company.pausedAgents.includes("customer-care");
  const read = inbox.careSyncAt !== undefined && now - inbox.careSyncAt < 60 * MINUTE;
  if (read && !(env.retrying && now - inbox.careSyncAt! > MINUTE)) return { state: "done", words: "Works. Care reads this inbox and answers in the same conversation.", ...base, links: supportLinks(inbox.address), facts: [{ label: "Address", value: inbox.address }, { label: "Check", value: "Care has read it" }, { label: "Answers", value: "Care answers clients it knows. Anyone else waits for a person" }], log: { what: "verified", words: `${inbox.address} is connected, and Care reads it.` } };
  if (paused) return { state: "held", words: "Care is paused, so this inbox isn't being read.", ...base, facts: [{ label: "Address", value: inbox.address }], blocker: { words: "Care is paused.", who: "owner", action: { label: "Resume Care", href: "/app/settings/agents" } } };
  if (item.watch?.kind === "inbox" && now > item.watch.until) return waitingOn("provider", "Google hasn't let Care read this inbox yet. Connect it again, or use an address from Selestial.", { ...base, facts: [{ label: "Address", value: `${inbox.address} (not read yet)` }] });
  await ctx.scheduler.runAfter(0, internal.retentionInbox.sync, { connectionId: inbox._id });
  return { state: "working", words: "Connected. Care is reading it for the first time.", ...base, facts: [{ label: "Address", value: `${inbox.address} (being checked)` }], watch: { kind: "inbox", id: inbox._id, until: item.watch?.kind === "inbox" ? item.watch.until : now + 30 * MINUTE }, againMs: MINUTE };
}

const supportLinks = (address: string) => [{ label: "Copy address", href: `mailto:${address}`, public: true }, { label: "Open inbox", href: "/app/inbox" }];

function supportReady(env: Env, address: string, base: Partial<Outcome>): Outcome {
  const paused = env.company.pausedAgents.includes("customer-care");
  return { state: "done", words: "Works. A test email came back to your Inbox.", ...base, links: supportLinks(address), facts: [{ label: "Address", value: address }, { label: "Check", value: "Arrived in this company" }, { label: "Answers", value: paused ? "A person, while Care is paused" : "Care answers clients it knows. Anyone else waits for a person" }], live: { published: true, running: !paused }, log: { what: "verified", words: `${address} works.` } } as Outcome;
}

export async function noticeCare(env: Env): Promise<Outcome> {
  if (!env.f.included["customer-care"]) return notOnPlan("Care isn't on your plan, so there is no address to tell you about.");
  const parent = await env.other("care:address");
  const address = parent?.state === "done" ? await workingSupportAddress(env.ctx, env.company, env.d.support ?? "selestial") : null;
  if (!address) return waitingOn("selestial", "Written once the address works. Nothing is announced before then.");
  return sendNotice(env, "launch_care", address, "The email about your support address was sent.");
}

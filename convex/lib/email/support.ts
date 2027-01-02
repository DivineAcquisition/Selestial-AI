/**
 * Where a company's customers write for help (docs/setup/launch.md): the company's own connected inbox, or an address made
 * from its name on Selestial's domain (harbor-cleaning@mail.selestial.io). An address made here is the company's alone:
 * one row says whose it is, so email to it can only ever be filed in that company.
 *
 * It is never shown as working until email really arrived: Selestial writes to its own address and waits for it to come
 * back, and a connected inbox has to have been read.
 *
 * What arrives goes to Care. When the sender is exactly one client on record and their email proved where it came from,
 * Care works it under its own permissions. Anyone else's is a person's to read: it waits in Care's queue and nothing
 * answers it, so an address someone typed into a From line never opens a client's record.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { receive } from "../clientCare/intake";
import { writersAt } from "../clientCare/context";
import { careSettings } from "../clientCare/settings";
import { currentPermission, setPermission } from "../compliance/permissions";
import { normalAddress } from "../compliance/recipients";
import { purposesOf } from "../inbox/mailboxes";
import { replyDomain } from "../sales/replyAddress";
import { liveTaskByKey, openTask } from "../taskState";
import { managedDomain, nameSlug, suffix } from "./managed";
import { addressOf, domainOf, platformSender, ownAddresses } from "./senders";

const HOUR = 60 * 60_000;

/**
 * The domain of support addresses: the one companies' email already goes from (mail.selestial.io), so an answer comes from
 * the address the customer wrote to. It must also receive (docs/setup/launch.md). SUPPORT_EMAIL_DOMAIN names another.
 */
export function supportDomain(): string | null {
  const own = process.env.SUPPORT_EMAIL_DOMAIN?.trim().toLowerCase();
  if (own && /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(own)) return own;
  return managedDomain() ?? replyDomain();
}

export async function supportAddressOf(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"emailSenders"> | null> {
  const rows = await ctx.db
    .query("emailSenders")
    .withIndex("by_company", (q) => q.eq("companyId", companyId).eq("team", "team"))
    .take(40);
  return rows.find((row) => row.purpose === "support" && row.status === "active") ?? null;
}

/** The company's support address, made once. Null when this deployment can't receive email. */
export async function ensureSupportAddress(ctx: MutationCtx, company: Doc<"companies">): Promise<{ row: Doc<"emailSenders">; made: boolean } | null> {
  const existing = await supportAddressOf(ctx, company._id);
  if (existing) return { row: existing, made: false };
  const domain = supportDomain();
  if (!domain) return null;
  // The company's name, as it is said out loud. A second company with the same name gets a number.
  const base = nameSlug(company.name, 40);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const localPart = attempt === 0 ? base : attempt < 50 ? `${base}-${attempt + 1}` : `${base}-${suffix(6)}`;
    const address = `${localPart}@${domain}`;
    const taken = await ctx.db
      .query("emailSenders")
      .withIndex("by_address", (q) => q.eq("address", address))
      .first();
    // Nor one Selestial itself writes from: its mail would be filed as this company's.
    if (taken || ownAddresses().includes(address)) continue;
    const id = await ctx.db.insert("emailSenders", { companyId: company._id, address, localPart, domain, team: "team", source: "managed", purpose: "support", status: "active", createdAt: Date.now() });
    return { row: (await ctx.db.get(id))!, made: true };
  }
  throw new Error("Could not find a free support address for this company.");
}

/** The company's own connected inbox, when Care reads it and has read it lately. Null otherwise. */
export async function ownSupportInbox(ctx: QueryCtx | MutationCtx, company: Doc<"companies">): Promise<Doc<"mailboxConnections"> | null> {
  if (!careSettings(company).readInbox) return null;
  const rows = await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", company._id)).take(20);
  return rows.find((row) => row.status === "connected" && purposesOf(row).includes("care") && row.careSyncAt !== undefined && Date.now() - row.careSyncAt < HOUR) ?? null;
}

/** The address to give customers, only once it works. The one the Owner chose comes first. */
export async function workingSupportAddress(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, prefer: "own_inbox" | "selestial"): Promise<string | null> {
  const made = await supportAddressOf(ctx, company._id);
  const own = await ownSupportInbox(ctx, company);
  const first = prefer === "own_inbox" ? own?.address : made?.verifiedAt !== undefined ? made.address : undefined;
  return first ?? (made?.verifiedAt !== undefined ? made.address : own?.address) ?? null;
}

export const checkSubject = (token: string) => `Selestial address check ${token}`;

/** True when this email is the check Selestial is waiting for at this address. Its token is random and used once. */
export async function supportCheckArrived(ctx: MutationCtx, sender: Doc<"emailSenders">, email: { from: string; subject: string }): Promise<boolean> {
  const check = sender.check;
  if (!check || email.subject.trim() !== checkSubject(check.token)) return false;
  const from = addressOf(email.from);
  const own = platformSender();
  const ours = own.ok ? addressOf(own.from) : null;
  if (!from || !ours || domainOf(from) !== domainOf(ours)) return false;
  const now = Date.now();
  if (check.receivedAt === undefined) await ctx.db.patch(sender._id, { check: { ...check, receivedAt: now, problem: undefined }, verifiedAt: sender.verifiedAt ?? now });
  await ctx.scheduler.runAfter(0, internal.launch.wake, { companyId: sender.companyId, key: "care:address" });
  return true;
}

/** An email to the support address from someone. Care takes it, or it waits for a person in Care's queue. */
export async function receiveAtSupport(
  ctx: MutationCtx,
  input: { thread: Doc<"emailThreads">; sender: string | null; proven: boolean; flooded: boolean; text: string; receivedAt: number; providerKey: string },
): Promise<{ taken: true } | { taken: false; why: string }> {
  const { thread } = input;
  const companyId = thread.companyId;
  const from = input.sender ? normalAddress("email", input.sender) : null;
  const queue = async (why: string) => {
    const key = `care.support_email:${thread._id}`;
    if (!(await liveTaskByKey(ctx, companyId, key)))
      await openTask(ctx, { companyId, agent: "customer-care", key, title: `${thread.counterpartName ?? thread.counterpart} wrote to your support address`.slice(0, 200), nextAction: `${why} Read it in the Inbox and answer them.`, dueAt: Date.now() + 24 * HOUR, completionCondition: "Someone answered, or decided it needs no answer.", actor: { kind: "agent", agent: "customer-care" } });
    return { taken: false as const, why };
  };
  if (!from) return queue("The sender's address couldn't be read.");
  if (input.flooded) return queue("Many emails arrived from this address in an hour.");
  const writers = await writersAt(ctx, companyId, "email", from);
  if (!writers.length) return queue(`${from} isn't on any client's record. Add them as a client to answer from here.`);
  if (!input.proven) return queue(`This says it is from ${from}, but the email doesn't prove it.`);
  if (writers.length > 1) return queue(`${from} is on more than one client's record.`);
  const care = await receive(ctx, { companyId, channel: "email", from, text: input.text, receivedAt: input.receivedAt, providerKey: input.providerKey });
  if (!care.taken) return queue(care.why);
  // They wrote asking for an answer, so an answer about their own service may go back. Never marketing, and never over an earlier no.
  const recipient = { kind: "customer" as const, id: care.customerId };
  if (!(await currentPermission(ctx, companyId, recipient, "email", "operational")))
    await setPermission(ctx, { companyId, recipient, channel: "email", category: "operational", status: "granted", source: "email_reply", evidence: "Wrote to your customer support address.", recordedBy: { kind: "recipient" }, at: input.receivedAt, actor: { kind: "system" } });
  // From here it is an ordinary conversation with this client: Care may answer on it, and a person can take it over.
  if (thread.owner.kind === "review" && thread.ownerChangedBy === undefined) await ctx.db.patch(thread._id, { customerId: care.customerId, owner: { kind: "agents" }, ownerReason: "Care answers what clients write to your support address.", ownerChangedAt: Date.now() });
  else if (!thread.customerId) await ctx.db.patch(thread._id, { customerId: care.customerId });
  return { taken: true };
}

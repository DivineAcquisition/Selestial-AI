/**
 * Managed business email (docs/email/06-managed-email.md §4): a company's own sending identity on a
 * Selestial-verified domain, and the conversations its email belongs to.
 *
 * Addresses: <name>-<team>-<4 characters>@<MANAGED_EMAIL_DOMAIN>, for example novara-hiring-k7m2@mail.selestial.io.
 *  - The name part is taken from the company's name once, when the address is made. Renaming the company
 *    never changes it: the company owns the address through the registry row, not through its name.
 *  - The four random characters mean nobody can claim another business's obvious address first, and an
 *    address can't be guessed from a name.
 *  - An address is never deleted or given to anyone else. Retiring one keeps the row.
 *
 * The From name is "{Company} · {Team}", for example "Novara Cleaning · Hiring Team". The Owner may change the
 * team part within limits; the company part is always the company's own name.
 *
 * Replies come back to an opaque per-conversation address, e-<32 hex>@<reply domain>, on the receiving domain
 * Sales already uses. The address says which conversation; who sent it is checked when it arrives.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { RECRUITING_PURPOSES } from "../messagingBilling/classify";
import { replyDomain } from "../sales/replyAddress";
import { emailProvider } from "./provider";
import { audienceOf, publicName } from "../messaging/identity";
import { addressOf, displayName, domainOf, isVerifiedFrom, mockSending, verifiedDomains } from "./senders";
import type { EmailTeam, EmailWorkflow } from "./managedSchema";

type Ctx = QueryCtx | MutationCtx;
type Message = Doc<"messages">;

const DAY = 24 * 60 * 60 * 1000;
/** A company sends at most this many managed emails a day unless Selestial staff set its own limit. */
export const DEFAULT_DAILY_LIMIT = 500;
/** Characters that can't be confused with each other when read aloud or in a small font. */
const SUFFIX_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
/** Words no company's address may start with: they would read as Selestial, a mail system, or a role. */
const RESERVED = new Set(["selestial", "hello", "contact", "admin", "administrator", "support", "help", "billing", "security", "abuse", "postmaster", "hostmaster", "webmaster", "noreply", "no-reply", "mailer-daemon", "root", "info", "notify", "notifications", "team", "hiring", "sales", "mail", "test", "staff", "legal", "privacy"]);

export const TEAM_DEFAULT_LABEL: Record<EmailTeam, string> = { hiring: "Hiring Team", team: "Team" };

/** The domain managed company addresses are on, or null when this deployment hasn't set one up. */
export function managedDomain(): string | null {
  const named = process.env.MANAGED_EMAIL_DOMAIN?.trim().toLowerCase();
  const fallback = [process.env.COMPANY_EMAIL_FROM, process.env.RECRUITER_EMAIL_FROM].map((value) => addressOf(value)).find(Boolean);
  const domain = named && /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(named) ? named : fallback ? domainOf(fallback) : null;
  const mock = mockSending();
  if (domain && verifiedDomains().includes(domain)) return domain;
  if (domain && mock) return domain;
  return mock ? "mail.selestial.test" : null;
}

/** The first part of an address, from a company's name: lower case, letters, digits and single hyphens, at most `max` characters. */
export function nameSlug(name: string, max = 20): string {
  const ascii = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  let slug = ascii.replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  slug = slug.replace(/-(llc|inc|co|corp|ltd)$/g, "");
  if (slug.length > max) slug = slug.slice(0, max).replace(/-[^-]*$/, "") || slug.slice(0, max);
  slug = slug.replace(/-+$/g, "");
  const first = slug.split("-")[0];
  if (!slug || RESERVED.has(slug) || RESERVED.has(first)) slug = `co-${slug || "company"}`.slice(0, max).replace(/-+$/g, "");
  return slug;
}

export function suffix(length = 4): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => SUFFIX_ALPHABET[byte % SUFFIX_ALPHABET.length]).join("");
}

/** A random 128-bit key, hex. */
export function randomKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The words after the company's name, as the Owner may write them: a short, plain label. Null when it can't be used. */
export function cleanLabel(value: string): string | null {
  const label = displayName(value).replace(/[·|]/g, " ").replace(/\s+/g, " ").trim();
  if (label.length < 2 || label.length > 30) return null;
  if (!/^[\p{L}\p{N} &'.,-]+$/u.test(label)) return null;
  if (/selestial|https?|www\.|@|\.(com|io|net|org)\b/i.test(label)) return null;
  return label;
}

/** The From name: "{Company} · {Team}". */
export function fromNameFor(companyName: string, label: string | undefined, team: EmailTeam): string {
  const company = displayName(companyName).replace(/\s+via selestial$/i, "");
  const words = (label && cleanLabel(label)) ?? TEAM_DEFAULT_LABEL[team];
  return displayName(`${company} · ${words}`);
}

/** Whose work an email is: hiring mail goes as the Hiring Team; everything else as the company's Team. */
export function teamOf(message: Pick<Message, "purpose" | "applicationId" | "applicantId">): EmailTeam {
  return message.applicationId || message.applicantId || RECRUITING_PURPOSES.has(message.purpose) ? "hiring" : "team";
}

/** The workflow a message belongs to, from the record it is about. Decides who may answer a reply. */
export function workflowOf(message: Message): EmailWorkflow {
  if (message.applicationId || message.applicantId || RECRUITING_PURPOSES.has(message.purpose)) return "hiring";
  if (message.opportunityId || message.salesLinks) return "sales";
  if (message.careRequestId || message.purpose === "client_care_reply") return "care";
  if (message.retentionActionId) return "retention";
  if (message.qualityRequestId) return "quality";
  if (message.invoiceId || message.purpose === "earnings_statement") return "finance";
  if (message.bookingSessionId) return "booking";
  if (message.assignmentId || message.jobId || message.cleanerId) return "dispatch";
  if (message.customerId) return "care";
  return "general";
}

export async function settingsOf(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"emailSettings"> | null> {
  return ctx.db
    .query("emailSettings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .unique();
}

/** The company's active managed address for a team, or null. */
export async function managedSenderOf(ctx: Ctx, companyId: Id<"companies">, team: EmailTeam): Promise<Doc<"emailSenders"> | null> {
  const rows = await ctx.db
    .query("emailSenders")
    .withIndex("by_company", (q) => q.eq("companyId", companyId).eq("team", team))
    .take(20);
  return rows.find((row) => row.source === "managed" && row.status === "active" && row.purpose === undefined) ?? null;
}

/**
 * The company's managed address for a team, made the first time it's needed. Null when this deployment has no
 * managed domain. The address is checked against every address ever made, so it is unique forever.
 */
export async function ensureManagedSender(ctx: MutationCtx, company: Doc<"companies">, team: EmailTeam): Promise<Doc<"emailSenders"> | null> {
  const existing = await managedSenderOf(ctx, company._id, team);
  if (existing) return existing;
  const domain = managedDomain();
  if (!domain) return null;
  const base = `${nameSlug(company.name)}-${team}`;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const localPart = `${base}-${suffix(attempt < 4 ? 4 : 6)}`;
    const address = `${localPart}@${domain}`;
    const taken = await ctx.db
      .query("emailSenders")
      .withIndex("by_address", (q) => q.eq("address", address))
      .first();
    if (taken) continue;
    const id = await ctx.db.insert("emailSenders", { companyId: company._id, address, localPart, domain, team, source: "managed", status: "active", createdAt: Date.now() });
    return (await ctx.db.get(id))!;
  }
  throw new Error("Could not find a free address for this company.");
}

/**
 * Turns managed email on for a company: its settings, and its two addresses when the domain is set up. Safe to
 * call again. A company made before this existed keeps the older shared sender until its Owner turns this on.
 */
export async function prepareManagedEmail(ctx: MutationCtx, company: Doc<"companies">, by?: Id<"members">): Promise<Doc<"emailSettings">> {
  let settings = await settingsOf(ctx, company._id);
  if (!settings) {
    const id = await ctx.db.insert("emailSettings", {
      companyId: company._id,
      enabledAt: Date.now(),
      replies: "selestial",
      senders: { hiring: { kind: "managed" }, team: { kind: "managed" } },
      fallbackToManaged: false,
      updatedAt: Date.now(),
      ...(by ? { updatedBy: by } : {}),
    });
    settings = (await ctx.db.get(id))!;
  }
  await ensureManagedSender(ctx, company, "hiring");
  await ensureManagedSender(ctx, company, "team");
  return settings;
}

/** The reply address of a conversation, or null when this deployment doesn't receive email. */
export function threadReplyAddress(thread: Pick<Doc<"emailThreads">, "replyKey">): string | null {
  const domain = replyDomain();
  return domain ? `e-${thread.replyKey}@${domain}` : null;
}

/** The conversation one of these recipient addresses names, or null. An unknown key and a malformed address look the same. */
export async function threadForRecipients(ctx: Ctx, recipients: string[]): Promise<Doc<"emailThreads"> | null> {
  const domain = replyDomain();
  if (!domain) return null;
  for (const raw of recipients.slice(0, 30)) {
    const address = addressOf(raw);
    if (!address || !address.endsWith(`@${domain}`)) continue;
    const match = /^e-([0-9a-f]{32})$/.exec(address.slice(0, address.lastIndexOf("@")));
    if (!match) continue;
    const row = await ctx.db
      .query("emailThreads")
      .withIndex("by_replyKey", (q) => q.eq("replyKey", match[1]))
      .unique();
    if (row) return row;
  }
  return null;
}

/** A company's own address in these recipients (mail sent straight to its From address), or null. */
export async function senderForRecipients(ctx: Ctx, recipients: string[]): Promise<Doc<"emailSenders"> | null> {
  for (const raw of recipients.slice(0, 30)) {
    const address = addressOf(raw);
    if (!address) continue;
    const row = await ctx.db
      .query("emailSenders")
      .withIndex("by_address", (q) => q.eq("address", address))
      .first();
    if (row) return row;
  }
  return null;
}

/** The conversation a message belongs to, if there is one already. Reads only. */
export async function existingThread(ctx: Ctx, message: Message, to: string): Promise<Doc<"emailThreads"> | null> {
  if (message.emailThreadId) return ctx.db.get(message.emailThreadId);
  const counterpart = to.trim().toLowerCase();
  const workflow = workflowOf(message);
  let found: Doc<"emailThreads"> | null = null;
  if (message.applicationId) {
    found = (
      await ctx.db
        .query("emailThreads")
        .withIndex("by_company_application", (q) => q.eq("companyId", message.companyId).eq("applicationId", message.applicationId))
        .take(10)
    ).find((row) => row.counterpart === counterpart) ?? null;
  } else if (message.customerId) {
    found = (
      await ctx.db
        .query("emailThreads")
        .withIndex("by_company_customer", (q) => q.eq("companyId", message.companyId).eq("customerId", message.customerId).eq("workflow", workflow))
        .take(10)
    ).find((row) => row.counterpart === counterpart) ?? null;
  } else if (message.cleanerId) {
    found = (
      await ctx.db
        .query("emailThreads")
        .withIndex("by_company_cleaner", (q) => q.eq("companyId", message.companyId).eq("cleanerId", message.cleanerId))
        .take(10)
    ).find((row) => row.counterpart === counterpart) ?? null;
  } else {
    found = await ctx.db
      .query("emailThreads")
      .withIndex("by_company_counterpart", (q) => q.eq("companyId", message.companyId).eq("counterpart", counterpart).eq("workflow", workflow))
      .first();
  }
  return found;
}

/**
 * Whether this message continues a conversation that has already gone from the company's Selestial address (or its
 * own verified domain). Such a conversation stays on that address: a Gmail inbox connected later doesn't take it over.
 */
export async function continuesManaged(ctx: Ctx, message: Message): Promise<boolean> {
  if ((message.channel ?? "sms") !== "email" || !message.to) return false;
  if (!(await settingsOf(ctx, message.companyId))) return false;
  const thread = await existingThread(ctx, message, message.to);
  if (!thread?.sentFrom) return false;
  const sender = await ctx.db
    .query("emailSenders")
    .withIndex("by_address", (q) => q.eq("address", thread.sentFrom!))
    .first();
  return sender?.companyId === message.companyId;
}

/**
 * The conversation a message belongs to: one per application, one per customer and workflow, one per cleaner,
 * otherwise one per person and workflow. Made the first time.
 */
export async function ensureThread(ctx: MutationCtx, message: Message, to: string): Promise<Doc<"emailThreads">> {
  const found = await existingThread(ctx, message, to);
  if (found) return found;
  const counterpart = to.trim().toLowerCase();
  const workflow = workflowOf(message);
  const team = teamOf(message);
  const application = message.applicationId ? await ctx.db.get(message.applicationId) : null;
  const applicant = application ? await ctx.db.get(application.applicantId) : null;
  const customer = message.customerId ? await ctx.db.get(message.customerId) : null;
  const cleaner = message.cleanerId ? await ctx.db.get(message.cleanerId) : null;
  const now = Date.now();
  const id = await ctx.db.insert("emailThreads", {
    companyId: message.companyId,
    replyKey: randomKey(),
    workflow,
    team,
    counterpart,
    counterpartName: applicant?.name ?? customer?.name ?? cleaner?.name ?? undefined,
    subject: message.subject?.slice(0, 200),
    ...(message.applicationId ? { applicationId: message.applicationId, applicantId: application?.applicantId } : {}),
    ...(message.customerId ? { customerId: message.customerId } : {}),
    ...(message.cleanerId ? { cleanerId: message.cleanerId } : {}),
    ...(message.careRequestId ? { careRequestId: message.careRequestId } : {}),
    ...(message.about ? { about: message.about } : {}),
    owner: { kind: "agents" },
    ownerReason: "Agents answer in their own workflow.",
    ownerChangedAt: now,
    activityAt: now,
    createdAt: now,
  });
  return (await ctx.db.get(id))!;
}

/**
 * Whether an email sent through the company's Selestial business email gets its replies somewhere: back into
 * Selestial on the conversation's own address, or to the business address the Owner chose.
 */
export async function managedRepliesReady(ctx: Ctx, companyId: Id<"companies">): Promise<boolean> {
  const settings = await settingsOf(ctx, companyId);
  if (!settings) return false;
  return settings.replies === "selestial" ? Boolean(replyDomain()) : Boolean(addressOf(settings.businessReplyTo));
}

/** "YYYY-MM-DD" in the company's time zone. */
export function companyDay(at: number, timezone: string | undefined): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}

export type ManagedFrom =
  /** Send from this address, with this From and Reply-To. */
  | { kind: "send"; from: string; address: string; replyTo: string | null; thread: Doc<"emailThreads"> | null; customDomain: string | null; senderId: Id<"emailSenders"> }
  /** Don't send now: the reason, in words the Owner can act on. `until` when it can be tried again by itself. */
  | { kind: "wait"; words: string; until?: number; code: "restricted" | "daily_limit" | "domain_unavailable" | "taken_over" | "in_review" | "not_ready" }
  /** The company hasn't turned managed email on: the older shared sender, as before. */
  | { kind: "legacy" };

/** Purposes that are never a company's business email: Selestial's own notices and sign-in codes go from Selestial's own sender. */
const NOT_BUSINESS = new Set<Message["purpose"]>(["member_notice", "verification_code", "operator_alert", "compliance_reply", "texting_test"]);

/**
 * Who a company email goes from, decided at the moment it goes (convex/messaging.ts). Only business email of
 * the company's own workflows comes here. It never picks another identity because the chosen one isn't
 * available: it waits with the reason, unless the Owner allowed the managed address as a fallback and this
 * conversation hasn't been written from the custom address yet.
 */
export async function resolveManagedFrom(ctx: MutationCtx, message: Message, input: { to: string; agentWritten: boolean }): Promise<ManagedFrom> {
  if (NOT_BUSINESS.has(message.purpose)) return { kind: "legacy" };
  const settings = await settingsOf(ctx, message.companyId);
  if (!settings) return { kind: "legacy" };
  const company = await ctx.db.get(message.companyId);
  if (!company) return { kind: "wait", code: "not_ready", words: "The company no longer exists." };
  if (settings.restriction) {
    return { kind: "wait", code: "restricted", words: settings.restriction.kind === "suspended" ? `Email from your business is paused by Selestial: ${settings.restriction.reason}` : `Email from your business is paused to protect delivery: ${settings.restriction.reason}` };
  }
  // The test goes to the Owner and back; it never needs a conversation's agents.
  const thread = message.emailThreadId ? await ctx.db.get(message.emailThreadId) : message.purpose === "email_test" ? null : await ensureThread(ctx, message, input.to);
  // A conversation keeps its team; otherwise the record the message is about decides.
  const team = thread?.team ?? teamOf(message);
  // Waiting for a person to read it (a reply the agents don't take, or mail from someone else): the agent's email
  // waits, and goes when the conversation is returned to the agents (docs/email/06-managed-email.md §4.3).
  if (thread && input.agentWritten && thread.owner.kind === "review" && thread.agentsPausedAt === undefined) {
    return { kind: "wait", code: "in_review", words: "A person needs to read this conversation first. The agent's email waits, and goes once the conversation is returned to the agents." };
  }
  if (thread && input.agentWritten && (thread.owner.kind !== "agents" || thread.agentsPausedAt !== undefined)) {
    return { kind: "wait", code: "taken_over", words: "Someone on your team took over this conversation, so the agent's email wasn't sent. Return the conversation to the agents, or reply yourself." };
  }
  const limit = settings.dailyLimit ?? DEFAULT_DAILY_LIMIT;
  const day = companyDay(Date.now(), company.timezone);
  if (settings.today?.day === day && settings.today.sent >= limit) {
    return { kind: "wait", code: "daily_limit", until: Date.now() + DAY / 4, words: `Your business reached today's email limit (${limit}). The rest go tomorrow. Selestial support can raise the limit.` };
  }

  const choice = settings.senders[team];
  let sender: Doc<"emailSenders"> | null = null;
  let customDomain: string | null = null;
  if (choice.kind === "custom" && choice.senderId) {
    const custom = await ctx.db.get(choice.senderId);
    const domainRow = custom?.customDomainId ? await ctx.db.get(custom.customDomainId) : null;
    if (custom && custom.status === "active" && domainRow && domainRow.status === "verified") {
      sender = custom;
      customDomain = domainRow.domain;
    } else {
      const wroteFromCustom = thread?.sentFrom !== undefined && thread.sentFrom === custom?.address;
      if (!settings.fallbackToManaged || wroteFromCustom) {
        return { kind: "wait", code: "domain_unavailable", words: `Your domain ${domainRow?.domain ?? custom?.domain ?? ""} isn't verified right now, so this email is waiting. Check it in Settings › Email & texting. It won't be sent from another address${wroteFromCustom ? " in a conversation that started there" : ""}.` };
      }
    }
  }
  sender ??= await ensureManagedSender(ctx, company, team);
  if (!sender) return { kind: "wait", code: "not_ready", words: "Selestial's business email domain isn't set up on this deployment, so this email is waiting." };
  // A conversation keeps the address it started from (a custom domain added later only applies to new conversations).
  if (thread?.sentFrom && thread.sentFrom !== sender.address) {
    const earlier = await ctx.db
      .query("emailSenders")
      .withIndex("by_address", (q) => q.eq("address", thread.sentFrom!))
      .first();
    const earlierDomain = earlier?.customDomainId ? await ctx.db.get(earlier.customDomainId) : null;
    const usable = earlier && earlier.companyId === message.companyId && earlier.status === "active" && (earlier.source === "managed" || earlierDomain?.status === "verified");
    if (usable) {
      sender = earlier;
      customDomain = earlier.source === "custom" ? (earlierDomain?.domain ?? null) : null;
    }
  }
  const label = settings.labels?.[team];
  // A customer sees the business's public name here too, as in the words beneath it (lib/messaging/identity.ts).
  const known = audienceOf(message) === "customer" ? await publicName(ctx, company) : company.name;
  const from = `"${fromNameFor(known, label, team)}" <${sender.address}>`;
  // The managed domain must be one this deployment really sends from; a custom domain was checked as verified above.
  if (!customDomain && !isVerifiedFrom(from)) return { kind: "wait", code: "not_ready", words: "Selestial's business email domain isn't verified on this deployment, so this email is waiting." };
  // Replies come back into Selestial through the conversation's own address, unless the Owner chose their own
  // address, or the message already carries a reply address of its own (Sales, Prospector).
  const existingReply = message.replyTo ? addressOf(message.replyTo) : null;
  const domain = replyDomain();
  const ownReplyRoute = existingReply && domain && existingReply.endsWith(`@${domain}`) ? existingReply : null;
  const threadRoute = settings.replies === "selestial" && thread ? threadReplyAddress(thread) : null;
  // Without a receiving domain on this deployment, the reply address the message was written with is kept.
  const replyTo = ownReplyRoute ?? threadRoute ?? (settings.replies === "business" ? addressOf(settings.businessReplyTo) : null) ?? existingReply;
  return { kind: "send", from, address: sender.address, replyTo, thread, customDomain, senderId: sender._id };
}

/** Counts one managed send against today's limit and the delivery-health window. */
export async function countSend(ctx: MutationCtx, companyId: Id<"companies">, timezone: string | undefined) {
  const settings = await settingsOf(ctx, companyId);
  if (!settings) return;
  const now = Date.now();
  const day = companyDay(now, timezone);
  const today = settings.today?.day === day ? { day, sent: settings.today.sent + 1 } : { day, sent: 1 };
  const health = settings.health && now - settings.health.windowStart < 30 * DAY ? { ...settings.health, sent: settings.health.sent + 1 } : { windowStart: now, sent: 1, delivered: 0, bounced: 0, complained: 0 };
  await ctx.db.patch(settings._id, { today, health });
}

export type TeamIdentity = { team: EmailTeam; address: string; fromName: string; from: string; source: "managed" | "custom"; customDomain: string | null };
export type EmailStatus = {
  /** off: the company hasn't turned it on. ready: it really sends and replies come back. waiting: on, but something isn't ready. paused: Selestial or delivery health stopped it. */
  state: "off" | "ready" | "waiting" | "paused";
  /** Why it isn't ready, in words the Owner can act on. Null when ready. */
  why: string | null;
  hiring: TeamIdentity | null;
  team: TeamIdentity | null;
  replies: "selestial" | "business";
  replyTo: string | null;
  signature: string | null;
  test: Doc<"emailSettings">["test"] | null;
};

/** The identity each team sends as right now, and whether the company's business email is really working. Reads only. */
export async function emailStatus(ctx: Ctx, company: Doc<"companies">): Promise<EmailStatus> {
  const settings = await settingsOf(ctx, company._id);
  const base = { replies: settings?.replies ?? ("selestial" as const), replyTo: settings?.businessReplyTo ?? null, signature: settings?.signature ?? null, test: settings?.test ?? null };
  if (!settings) return { state: "off", why: "Selestial business email isn't turned on for this company.", hiring: null, team: null, ...base };
  const identity = async (team: EmailTeam): Promise<TeamIdentity | null> => {
    const choice = settings.senders[team];
    let sender = choice.kind === "custom" && choice.senderId ? await ctx.db.get(choice.senderId) : null;
    const domain = sender?.customDomainId ? await ctx.db.get(sender.customDomainId) : null;
    if (sender && (sender.status !== "active" || domain?.status !== "verified")) sender = null;
    sender ??= await managedSenderOf(ctx, company._id, team);
    if (!sender) return null;
    const fromName = fromNameFor(team === "team" ? await publicName(ctx, company) : company.name, settings.labels?.[team], team);
    return { team, address: sender.address, fromName, from: `"${fromName}" <${sender.address}>`, source: sender.source, customDomain: sender.source === "custom" ? (domain?.domain ?? null) : null };
  };
  const hiring = await identity("hiring");
  const team = await identity("team");
  const out = { hiring, team, ...base };
  if (settings.restriction) return { state: "paused", why: settings.restriction.kind === "suspended" ? `Paused by Selestial: ${settings.restriction.reason}` : `Paused to protect delivery: ${settings.restriction.reason}`, ...out };
  if (!emailProvider()) return { state: "waiting", why: "Selestial's email service isn't connected on this deployment yet.", ...out };
  if (!managedDomain() || !hiring || !team) return { state: "waiting", why: "Selestial's business email domain isn't set up on this deployment yet.", ...out };
  if (hiring.source === "managed" && !isVerifiedFrom(hiring.from)) return { state: "waiting", why: "Selestial's business email domain isn't verified yet.", ...out };
  if (settings.replies === "selestial" ? !replyDomain() : !addressOf(settings.businessReplyTo)) return { state: "waiting", why: settings.replies === "selestial" ? "Replies can't come back into Selestial on this deployment yet." : "Choose the address replies should go to.", ...out };
  return { state: "ready", why: null, ...out };
}

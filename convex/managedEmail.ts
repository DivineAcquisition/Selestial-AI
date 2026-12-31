/**
 * Selestial business email for the company (docs/email/06-managed-email.md): its addresses, how they look, where
 * replies go, the Owner's test, and the email conversations in the Inbox.
 *
 * Nothing here sends on its own. Turning it on sends nothing; the test goes only to the Owner's own address, when
 * they ask. Every email still goes through the one outbox (convex/messaging.ts): the sending policy, billing, and
 * the identity decided at the moment it goes.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { companyMutation, companyQuery, managerQuery, ownerMutation, type MemberAccess } from "./lib/builders";
import { cleanLabel, DEFAULT_DAILY_LIMIT, emailStatus, fromNameFor, prepareManagedEmail, randomKey, settingsOf, TEAM_DEFAULT_LABEL } from "./lib/email/managed";
import { EMAIL_TEAMS, type EmailTeam } from "./lib/email/managedSchema";
import { healthOf, MANAGED_WAITING, queueThreadEmail, resumeManagedWaiting } from "./lib/email/managedSend";
import { FIX_LINKS } from "./lib/booking/readiness";
import { readProfile } from "./lib/compliance/profile";
import { recipientRecord } from "./lib/compliance/recipients";
import { siteOrigin } from "./lib/dispatch/links";
import { addressOf } from "./lib/email/senders";
import { companyLetter, type CompanyBrand } from "./lib/email/templates/company";
import { notAllowed, notFound, userError } from "./lib/errors";
import { fileGate, fileView, type FileGate } from "./lib/files/intake";
import { recordEvent, byMember } from "./lib/events";
import { appOrigin } from "./lib/invitations";
import { companyBrand, reasonFor } from "./lib/messaging/companyMail";
import { addressLine } from "./lib/prospector/settings";
import { allow } from "./lib/rateLimit";
import { isManager } from "./lib/roles";
import { replyDomain } from "./lib/sales/replyAddress";
import { dueIn } from "./lib/messaging/planning";
import { isEmail } from "./lib/text";

const HOUR = 60 * 60 * 1000;
const teamValidator = v.union(...EMAIL_TEAMS.map((team) => v.literal(team)));
const SIGNATURE_MAX = 400;

type Ctx = (QueryCtx | MutationCtx) & MemberAccess;

// ── Setup and settings ──────────────────────────────────────────────────────────────────────────

/** Everything Settings › Email & texting shows about the company's business email. Owners and Managers. */
export const overview = managerQuery({
  args: {},
  handler: async (ctx) => {
    const status = await emailStatus(ctx, ctx.company);
    const settings = await settingsOf(ctx, ctx.companyId);
    const mailboxes = (await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(20)).filter((row) => row.provider === "gmail" && row.status !== "disconnected");
    const domains = await ctx.db
      .query("emailDomains")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(10);
    const health = healthOf(settings);
    return {
      ...status,
      enabled: settings !== null,
      labels: { hiring: settings?.labels?.hiring ?? TEAM_DEFAULT_LABEL.hiring, team: settings?.labels?.team ?? TEAM_DEFAULT_LABEL.team },
      senders: settings?.senders ?? null,
      fallbackToManaged: settings?.fallbackToManaged ?? false,
      dailyLimit: settings?.dailyLimit ?? DEFAULT_DAILY_LIMIT,
      sentToday: settings?.today && settings.today.day === new Date().toISOString().slice(0, 10) ? settings.today.sent : (settings?.today?.sent ?? 0),
      health,
      restriction: settings?.restriction ? { kind: settings.restriction.kind, reason: settings.restriction.reason, at: settings.restriction.at } : null,
      gmail: mailboxes.map((row) => ({ address: row.address, status: row.status, purposes: row.purposes ?? [] })),
      domains: domains.map((row) => ({ id: row._id, domain: row.domain, status: row.status, records: row.status === "pending" || row.status === "needs_attention" || row.status === "verified" ? (row.records ?? []) : [], problem: row.problem ?? null, requestedAt: row.requestedAt, verifiedAt: row.verifiedAt ?? null, declineReason: row.declineReason ?? null })),
      customSenders: await customSendersOf(ctx),
      receivingReady: replyDomain() !== null,
      isOwner: ctx.role === "owner",
    };
  },
});

async function customSendersOf(ctx: Ctx) {
  const rows = await ctx.db
    .query("emailSenders")
    .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
    .take(20);
  return rows.filter((row) => row.source === "custom" && row.status === "active").map((row) => ({ id: row._id, address: row.address, team: row.team }));
}

/**
 * The onboarding card ("Your hiring email is ready"): shown only when it really works. Any member may read it;
 * the actions are the Owner's.
 */
export const card = companyQuery({
  args: {},
  handler: async (ctx) => {
    const status = await emailStatus(ctx, ctx.company);
    if (status.state !== "ready" || !status.hiring) return null;
    const gmailSends = (await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(20)).some((row) => row.provider === "gmail" && row.canSend && row.status === "connected" && (row.purposes ?? ["hiring"]).includes("hiring"));
    return { fromName: status.hiring.fromName, address: status.hiring.address, replies: status.replies, tested: Boolean(status.test?.sentAt), testReplied: Boolean(status.test?.replyAt), gmailSends, isOwner: ctx.role === "owner" };
  },
});

/** Turns Selestial business email on for a company made before it existed. Sends nothing. */
export const enable = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const settings = await prepareManagedEmail(ctx, ctx.company, ctx.member._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "email.enabled", actor: byMember(ctx), subject: { table: "emailSettings", id: settings._id } });
    return null;
  },
});

/**
 * The team names and the signature, checked. Shared by `update` and Company Chat (lib/actions/communications.ts):
 * a blank name goes back to the default; the signature is plain text.
 */
export function emailIdentityPatch(settings: Doc<"emailSettings">, args: { labels?: { hiring?: string; team?: string }; signature?: string }): { patch: Partial<Doc<"emailSettings">>; changed: string[] } {
  const patch: Partial<Doc<"emailSettings">> = {};
  const changed: string[] = [];
  if (args.labels) {
    const labels = { ...(settings.labels ?? {}) };
    for (const team of EMAIL_TEAMS) {
      const value = args.labels[team];
      if (value === undefined) continue;
      if (!value.trim()) {
        delete labels[team];
        continue;
      }
      const clean = cleanLabel(value);
      if (!clean) throw userError("A team name is 2 to 30 letters and can't be a web address, an email address or say Selestial.");
      labels[team] = clean;
    }
    patch.labels = labels;
    changed.push("names");
  }
  if (args.signature !== undefined) {
    const signature = args.signature.replace(/\r/g, "").trim();
    if (signature.length > SIGNATURE_MAX) throw userError(`Keep the signature under ${SIGNATURE_MAX} characters.`);
    if (/<[a-z!/]/i.test(signature)) throw userError("The signature is plain text: no HTML.");
    patch.signature = signature || undefined;
    changed.push("signature");
  }
  return { patch, changed };
}

/** The Owner's choices: how each team's name reads, the signature, where replies go, and the sending limit. */
export const update = ownerMutation({
  args: {
    labels: v.optional(v.object({ hiring: v.optional(v.string()), team: v.optional(v.string()) })),
    signature: v.optional(v.string()),
    replies: v.optional(v.union(v.literal("selestial"), v.literal("business"))),
    businessReplyTo: v.optional(v.string()),
    fallbackToManaged: v.optional(v.boolean()),
    dailyLimit: v.optional(v.number()),
    sender: v.optional(v.object({ team: teamValidator, kind: v.union(v.literal("managed"), v.literal("custom")), senderId: v.optional(v.id("emailSenders")) })),
  },
  handler: async (ctx, args) => {
    const settings = await settingsOf(ctx, ctx.companyId);
    if (!settings) throw userError("Turn on Selestial business email first.");
    const identity = emailIdentityPatch(settings, { labels: args.labels, signature: args.signature });
    const patch: Partial<Doc<"emailSettings">> = { updatedAt: Date.now(), updatedBy: ctx.member._id, ...identity.patch };
    const changed: string[] = [...identity.changed];
    if (args.replies !== undefined || args.businessReplyTo !== undefined) {
      const replies = args.replies ?? settings.replies;
      let businessReplyTo = args.businessReplyTo !== undefined ? args.businessReplyTo.trim().toLowerCase() : settings.businessReplyTo;
      if (replies === "business") {
        if (!businessReplyTo || !isEmail(businessReplyTo)) throw userError("Enter the address replies should go to.");
        const domain = replyDomain();
        // An address on Selestial's receiving domain would route someone else's replies: never allowed.
        if (domain && businessReplyTo.endsWith(`@${domain}`)) throw userError("Choose your own business address, not a Selestial one.");
      } else businessReplyTo = businessReplyTo || undefined;
      patch.replies = replies;
      patch.businessReplyTo = businessReplyTo;
      changed.push("replies");
    }
    if (args.fallbackToManaged !== undefined) {
      patch.fallbackToManaged = args.fallbackToManaged;
      changed.push("fallback");
    }
    if (args.dailyLimit !== undefined) {
      // The Owner can only lower their own limit. Raising it above Selestial's limit is a staff decision.
      // A limit staff set (raised or lowered) is the ceiling; before any, the default or a limit staff raised earlier.
      const ceiling = settings.staffLimit ?? Math.max(DEFAULT_DAILY_LIMIT, settings.dailyLimit ?? 0);
      const limit = Math.round(args.dailyLimit);
      if (!Number.isFinite(limit) || limit < 10 || limit > ceiling) throw userError(`Choose a daily limit between 10 and ${ceiling}.`);
      patch.dailyLimit = limit;
      changed.push("limit");
    }
    if (args.sender) {
      const senders = { ...settings.senders };
      if (args.sender.kind === "custom") {
        const sender = args.sender.senderId ? await ctx.db.get(args.sender.senderId) : null;
        const domain = sender?.customDomainId ? await ctx.db.get(sender.customDomainId) : null;
        if (!sender || sender.companyId !== ctx.companyId || sender.source !== "custom" || sender.status !== "active") throw userError("Choose one of your own addresses.");
        if (!domain || domain.status !== "verified") throw userError("That domain isn't verified yet, so it can't be chosen.");
        senders[args.sender.team] = { kind: "custom", senderId: sender._id };
      } else senders[args.sender.team] = { kind: "managed" };
      patch.senders = senders;
      changed.push(`sender:${args.sender.team}`);
    }
    await ctx.db.patch(settings._id, patch);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "email.settings_changed", actor: byMember(ctx), subject: { table: "emailSettings", id: settings._id }, data: { changed: changed.join(",") } });
    // A choice that makes waiting email sendable again (a verified domain chosen, the fallback allowed) lets it go.
    if (args.sender || args.fallbackToManaged) await resumeManagedWaiting(ctx, ctx.companyId);
    return null;
  },
});

/**
 * What the footer still needs, from the company's own profile, and where to add it. Only the mailing address stops
 * anything, and only marketing email: everything else is a suggestion. Nothing is ever filled in from elsewhere.
 */
function missingDetails(brand: CompanyBrand, onFile: { address: string | null; email: string | null }): { key: "mailing_address" | "support_email"; words: string; required: boolean; href: string }[] {
  const out: ReturnType<typeof missingDetails> = [];
  if (!brand.address) out.push({ key: "mailing_address", words: "Add your business mailing address. Marketing email, like return offers and booking reminders, can't be sent without it." + (onFile.address ? ` You already gave this one for your business: ${onFile.address}. Use it only if you're happy for customers to see it.` : ""), required: true, href: FIX_LINKS.booking_rules.href });
  if (!brand.email) out.push({ key: "support_email", words: "Add a public email so people know where to ask for help. Email still goes without it." + (onFile.email ? ` You already gave ${onFile.email} for your business.` : ""), required: false, href: FIX_LINKS.booking_rules.href });
  return out;
}

/** A sample letter as an applicant or customer would see it. Marked as a sample; nothing is sent. */
export const preview = managerQuery({
  args: { team: teamValidator, kind: v.optional(v.union(v.literal("service"), v.literal("marketing"))) },
  handler: async (ctx, args) => {
    const status = await emailStatus(ctx, ctx.company);
    const marketing = args.kind === "marketing";
    const identity = status[args.team as EmailTeam];
    const brand = await companyBrand(ctx, ctx.company);
    const hiring = args.team === "hiring" && !marketing;
    const text = marketing
      ? `Hi Sam,\n\nIt's been a while since your last standard cleaning. If you'd like us back, reply here and we'll find a time that works for you.`
      : hiring
      ? `Hi Maria,\n\nThank you for applying for the House Cleaner position at ${brand.name}. The next step is a short application; it takes about five minutes.\n\nReply to this email if you have any questions.`
      : `Hi Sam,\n\nThis is a reminder that your cleaning is booked for Thursday at 9:00 AM. Reply to this email if you need to change anything.`;
    // The reason and footer are the ones real email gets, for a made-up person. The sample link opens nothing.
    const reason = reasonFor(marketing ? { purpose: "return_offer" } : hiring ? { purpose: "email_test", applicationId: "sample" as Id<"applications"> } : { purpose: "customer_message", customerId: "sample" as Id<"customers"> }, brand.name);
    const letter = companyLetter({ brand, text, reason, signature: status.signature, ...(marketing ? { unsubscribeUrl: `${siteOrigin()}/b/unsubscribe` } : {}) });
    const fromName = identity?.fromName ?? fromNameFor(args.team === "team" ? brand.name : ctx.company.name, undefined, args.team as EmailTeam);
    const known = (await readProfile(ctx, ctx.companyId)).identity;
    const missing = missingDetails(brand, { address: addressLine(known.address), email: known.supportEmail ?? null });
    return {
      sample: true,
      missing,
      from: identity ? identity.from : `"${fromName}" <your-address@${replyDomain() ?? "mail.selestial.io"}>`,
      fromName,
      replyTo: status.replies === "business" ? status.replyTo : "A private reply address for each conversation, so replies come back to Selestial",
      subject: marketing ? `We'd love to have you back` : hiring ? `Next step for your House Cleaner application at ${brand.name}` : `Your cleaning on Thursday`,
      html: letter.html,
      text: letter.text,
    };
  },
});

/**
 * The Owner's test: an email from the hiring address to their own sign-in address. Replying to it proves replies
 * come back into Selestial. Free, and only ever to the Owner. `show: "branding"` is the same test with a
 * button in it, to see how Email branding looks in a real inbox (convex/emailBranding.ts).
 */
export const sendTest = ownerMutation({
  args: { clientKey: v.string(), show: v.optional(v.literal("branding")) },
  handler: async (ctx, args) => {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(args.clientKey)) throw userError("Something went wrong preparing the test. Reload and try again.");
    const settings = await settingsOf(ctx, ctx.companyId);
    if (!settings) throw userError("Turn on Selestial business email first.");
    const status = await emailStatus(ctx, ctx.company);
    if (status.state !== "ready" || !status.hiring) throw userError(status.why ?? "Business email isn't ready yet.");
    const to = (ctx.identity.email ?? "").trim().toLowerCase();
    if (!to || !isEmail(to) || ctx.identity.emailVerified === false) throw userError("Your sign-in email isn't confirmed, so the test has nowhere safe to go.");
    if (!(await allow(ctx, `email-test:${ctx.companyId}`, 5, HOUR))) throw userError("That's several tests in the last hour. Try again later.");
    const thread = await ownTestThread(ctx, to);
    if (args.show === "branding") {
      const page = appOrigin();
      const message = await queueThreadEmail(ctx, {
        thread,
        purpose: "email_test",
        subject: "[Test] Your email branding",
        body: `This is a test of how your email looks. Customers and applicants see your own words here, in this same frame.${page ? `\n\nChange it any time:\n${page}/app/settings/email-branding` : ""}\n\nReply to this email if you want to check where replies go.`,
        action: "Open Email branding",
        memberId: ctx.member._id,
        dedupeKey: `email-test:${args.clientKey}`,
      });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "email.test_sent", actor: byMember(ctx), subject: { table: "emailThreads", id: thread._id }, data: { show: "branding" } });
      return { messageId: message._id, status: message.status, problem: message.problem ?? null, to };
    }
    const message = await queueThreadEmail(ctx, {
      thread,
      purpose: "email_test",
      subject: `Test from ${status.hiring.fromName}`,
      body: `This is a test from your Selestial hiring email.\n\nApplicants see it from ${status.hiring.fromName} <${status.hiring.address}>.\n\nReply to this email with a few words: your reply will show up in your Selestial Inbox, which proves replies reach you.`,
      memberId: ctx.member._id,
      dedupeKey: `email-test:${args.clientKey}`,
    });
    await ctx.db.patch(settings._id, { test: { messageId: message._id, threadId: thread._id, sentAt: Date.now() } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "email.test_sent", actor: byMember(ctx), subject: { table: "emailThreads", id: thread._id } });
    return { messageId: message._id, status: message.status, problem: message.problem ?? null, to };
  },
});

async function ownTestThread(ctx: MutationCtx & MemberAccess, to: string): Promise<Doc<"emailThreads">> {
  const existing = await ctx.db
    .query("emailThreads")
    .withIndex("by_company_counterpart", (q) => q.eq("companyId", ctx.companyId).eq("counterpart", to).eq("workflow", "general"))
    .first();
  if (existing) return existing;
  const now = Date.now();
  const id = await ctx.db.insert("emailThreads", {
    companyId: ctx.companyId,
    replyKey: randomKey(),
    workflow: "general",
    team: "hiring",
    counterpart: to,
    counterpartName: ctx.member.name,
    subject: "Test email",
    owner: { kind: "member", memberId: ctx.member._id },
    ownerReason: "Your own test email.",
    ownerChangedAt: now,
    ownerChangedBy: ctx.member._id,
    activityAt: now,
    createdAt: now,
  });
  return (await ctx.db.get(id))!;
}

// ── Inbox: email conversations ──────────────────────────────────────────────────────────────────

/** Hiring conversations are for the people who decide on hiring; every other conversation is the whole team's. */
function canSee(ctx: Ctx, thread: Doc<"emailThreads">): boolean {
  return thread.workflow !== "hiring" || isManager(ctx.role);
}

async function threadOf(ctx: Ctx, threadId: Id<"emailThreads">): Promise<Doc<"emailThreads">> {
  const thread = await ctx.db.get(threadId);
  if (!thread || thread.companyId !== ctx.companyId) notFound();
  if (!canSee(ctx, thread)) notAllowed();
  return thread;
}

const OWNER_WORDS = { agents: "Agents", member: "A person", review: "Needs you" } as const;

/** Who answers the conversation, in words: "Agents", "Needs you", or the teammate's name. */
async function ownerNameOf(ctx: Ctx, row: Doc<"emailThreads">): Promise<string> {
  if (row.owner.kind !== "member") return OWNER_WORDS[row.owner.kind];
  return (await ctx.db.get(row.owner.memberId))?.name ?? OWNER_WORDS.member;
}

export type ReplyRecipient = { address: string; label: string };

/**
 * The addresses a person may reply to: the one the conversation is with, and the address on the linked record when
 * it differs (someone who wrote from a work address). Nothing typed: an address is only ever one already known here,
 * and the reply goes to exactly one of them, through the same sending policy.
 */
async function replyRecipients(ctx: Ctx, row: Doc<"emailThreads">): Promise<ReplyRecipient[]> {
  const out: ReplyRecipient[] = [];
  const counterpart = addressOf(row.counterpart);
  if (counterpart) out.push({ address: counterpart, label: "The address they wrote from" });
  const recipient = row.applicantId ? ({ kind: "applicant", id: row.applicantId } as const) : row.customerId ? ({ kind: "customer", id: row.customerId } as const) : row.cleanerId ? ({ kind: "cleaner", id: row.cleanerId } as const) : null;
  const record = recipient ? await recipientRecord(ctx, ctx.companyId, recipient) : null;
  const onRecord = addressOf(record?.email);
  if (onRecord && onRecord !== counterpart) out.push({ address: onRecord, label: `On ${record!.kind === "applicant" ? "the application" : record!.kind === "customer" ? "the client record" : "the cleaner record"}` });
  return out;
}

/** The company's email conversations, newest first. "needs_you": waiting for a person, or unread. */
export const threads = companyQuery({
  args: { filter: v.optional(v.union(v.literal("all"), v.literal("needs_you"))) },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("emailThreads")
      .withIndex("by_company_activity", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(200);
    const visible = rows.filter((row) => canSee(ctx, row)).filter((row) => args.filter !== "needs_you" || row.owner.kind === "review" || row.unread);
    const members = new Map<string, string>();
    const out = [];
    for (const row of visible.slice(0, 100)) {
      let ownerName: string = OWNER_WORDS[row.owner.kind];
      if (row.owner.kind === "member") {
        const id = row.owner.memberId;
        if (!members.has(id)) members.set(id, (await ctx.db.get(id))?.name ?? "A person");
        ownerName = members.get(id)!;
      }
      out.push({ id: row._id, counterpart: row.counterpart, counterpartName: row.counterpartName ?? null, subject: row.subject ?? null, workflow: row.workflow, team: row.team, owner: row.owner.kind, ownerName, ownerReason: row.ownerReason, agentsPaused: row.agentsPausedAt !== undefined, unread: row.unread ?? false, activityAt: row.activityAt, lastInboundAt: row.lastInboundAt ?? null, lastOutboundAt: row.lastOutboundAt ?? null, applicationId: row.applicationId ?? null, customerId: row.customerId ?? null });
    }
    return out;
  },
});

/** One conversation: every email sent and received on it, oldest first, with what each is linked to. */
export const thread = companyQuery({
  args: { threadId: v.id("emailThreads") },
  handler: async (ctx, args) => {
    const row = await threadOf(ctx, args.threadId);
    const ownerName = await ownerNameOf(ctx, row);
    const recipients = await replyRecipients(ctx, row);
    const sent = await ctx.db
      .query("messages")
      .withIndex("by_email_thread", (q) => q.eq("emailThreadId", row._id))
      .order("desc")
      .take(100);
    const received = await ctx.db
      .query("emailInbound")
      .withIndex("by_thread", (q) => q.eq("threadId", row._id))
      .order("desc")
      .take(100);
    // Whether each kept attachment can be opened yet: held while its check runs, refused if the check didn't accept it.
    const gates = new Map<string, FileGate>();
    for (const email of received) for (const file of email.attachments ?? []) if (file.state === "stored" && file.storageId) gates.set(file.storageId, await fileGate(ctx, file.storageId));
    const items = [
      ...sent.map((message) => ({ kind: "sent" as const, id: message._id as string, at: message.sentAt ?? message.queuedAt, from: message.sentFrom ?? null, subject: message.subject ?? null, text: message.body, html: null, status: message.status, problem: message.problem ?? null, byAgent: message.agent ?? null, byPerson: message.authorId ? true : false, attachments: [] as { name: string; type: string; state: string; why: string | null; index: number; gate: FileGate | null; retryId: string | null }[], automatic: false, verified: true, handledBy: null as string | null })),
      ...received.map((email) => ({ kind: "received" as const, id: email._id as string, at: email.receivedAt, from: email.fromName ? `${email.fromName} <${email.from}>` : email.from, subject: email.subject ?? null, text: email.purgedAt ? "[Removed after the retention period]" : (email.replyText || email.text || ""), html: email.purgedAt ? null : (email.html ?? null), status: email.status, problem: null, byAgent: null, byPerson: false, attachments: (email.attachments ?? []).map((file, index) => ({ name: file.filename, type: file.contentType, state: file.state, why: file.why ?? null, index, gate: file.storageId ? (gates.get(file.storageId) ?? null) : null, retryId: file.storageId && gates.get(file.storageId) === "unfinished" ? (file.storageId as string) : null })), automatic: email.automatic ?? false, verified: email.verifiedSender ?? false, handledBy: email.handledBy ?? null })),
    ].sort((a, b) => a.at - b.at);
    const application = row.applicationId ? await ctx.db.get(row.applicationId) : null;
    return {
      id: row._id,
      counterpart: row.counterpart,
      counterpartName: row.counterpartName ?? null,
      subject: row.subject ?? null,
      workflow: row.workflow,
      owner: row.owner.kind,
      ownerName,
      ownerReason: row.ownerReason,
      /** Times in this conversation are read on the company's clock, wherever the person reading is. */
      timezone: ctx.company.timezone,
      recipients,
      mine: row.owner.kind === "member" && row.owner.memberId === ctx.member._id,
      agentsPaused: row.agentsPausedAt !== undefined,
      unread: row.unread ?? false,
      sentFrom: row.sentFrom ?? null,
      linked: { applicationId: row.applicationId ?? null, applicantId: row.applicantId ?? null, applicationStage: application?.stage ?? null, customerId: row.customerId ?? null, cleanerId: row.cleanerId ?? null },
      items,
    };
  },
});

export const markRead = companyMutation({
  anyArea: true,
  args: { threadId: v.id("emailThreads") },
  handler: async (ctx, args) => {
    const row = await threadOf(ctx, args.threadId);
    if (row.unread) await ctx.db.patch(row._id, { unread: false });
    return null;
  },
});

/** A person takes the conversation: agents don't write in it until it's returned. Hiring decisions stay the Owner's either way. */
export const takeOver = companyMutation({
  args: { threadId: v.id("emailThreads") },
  handler: async (ctx, args) => {
    const row = await threadOf(ctx, args.threadId);
    await ctx.db.patch(row._id, { owner: { kind: "member", memberId: ctx.member._id }, ownerReason: `${ctx.member.name} took over the conversation.`, ownerChangedAt: Date.now(), ownerChangedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "email.taken_over", actor: byMember(ctx), subject: { table: "emailThreads", id: row._id } });
    return null;
  },
});

/** Pause or resume agent emails on this conversation, whoever owns it. Replies are still received and filed. */
export const pauseAgents = companyMutation({
  args: { threadId: v.id("emailThreads"), paused: v.boolean() },
  handler: async (ctx, args) => {
    const row = await threadOf(ctx, args.threadId);
    await ctx.db.patch(row._id, { agentsPausedAt: args.paused ? Date.now() : undefined, ownerChangedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.paused ? "email.agents_paused" : "email.agents_resumed", actor: byMember(ctx), subject: { table: "emailThreads", id: row._id } });
    return null;
  },
});

/** Back to the agents, each in its own workflow. A conversation with someone who isn't a known contact stays with people. */
/** An agent email held while a person read the conversation goes when it's returned, unless it waited longer than this. */
const STALE_AFTER_REVIEW_MS = 3 * 24 * 60 * 60 * 1000;

export const returnToAgents = companyMutation({
  args: { threadId: v.id("emailThreads") },
  handler: async (ctx, args) => {
    const row = await threadOf(ctx, args.threadId);
    if (row.workflow === "general") throw userError("No agent answers this conversation: it isn't about an applicant, customer or cleaner. Keep it, or mark it read.");
    await ctx.db.patch(row._id, { owner: { kind: "agents" }, agentsPausedAt: undefined, ownerReason: `${ctx.member.name} returned it to the agents.`, ownerChangedAt: Date.now(), ownerChangedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "email.returned_to_agents", actor: byMember(ctx), subject: { table: "emailThreads", id: row._id } });
    // Agent emails that waited while a person read the conversation go now; ones that waited too long don't.
    const now = Date.now();
    const waiting = (await ctx.db.query("messages").withIndex("by_email_thread", (q) => q.eq("emailThreadId", row._id)).order("desc").take(100)).filter((m) => m.status === "held" && m.refusal === MANAGED_WAITING);
    for (const [i, message] of waiting.entries()) {
      if (now - message.queuedAt > STALE_AFTER_REVIEW_MS) {
        await ctx.db.patch(message._id, { status: "not_sent", problem: "It waited more than 3 days for a person to read the conversation, so it wasn't sent." });
        continue;
      }
      await ctx.db.patch(message._id, { status: "queued", refusal: undefined, problem: undefined, ...dueIn(i * 1000) });
      await ctx.scheduler.runAfter(i * 1000, internal.messaging.deliver, { messageId: message._id });
    }
    return null;
  },
});

/**
 * A person replies from the Inbox, from the conversation's own address. They take the conversation. It goes through
 * the same sending policy and billing as every business email; anything that stops it is said on the message.
 */
export const reply = companyMutation({
  args: { threadId: v.id("emailThreads"), body: v.string(), clientKey: v.string(), to: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await threadOf(ctx, args.threadId);
    // The reply goes to one address this conversation already knows; one typed or from elsewhere is refused.
    const recipients = await replyRecipients(ctx, row);
    const to = args.to === undefined ? recipients[0]?.address : recipients.find((r) => r.address === addressOf(args.to))?.address;
    if (args.to !== undefined && !to) throw userError("That address isn't one this conversation can reply to. Choose one from the list.");
    const body = args.body.replace(/\r/g, "").trim();
    if (!body) throw userError("Write a message first.");
    if (body.length > 10_000) throw userError("That email is too long. Keep it under 10,000 characters.");
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(args.clientKey)) throw userError("Something went wrong preparing that email. Reload and try again.");
    if (!to) throw userError("This conversation has no address to write to.");
    if (row.owner.kind !== "member" || row.owner.memberId !== ctx.member._id) {
      await ctx.db.patch(row._id, { owner: { kind: "member", memberId: ctx.member._id }, ownerReason: `${ctx.member.name} replied from the Inbox.`, ownerChangedAt: Date.now(), ownerChangedBy: ctx.member._id });
    }
    const subject = row.subject ? (/^re:/i.test(row.subject) ? row.subject : `Re: ${row.subject}`) : `A message from ${ctx.company.name}`;
    const message = await queueThreadEmail(ctx, { thread: row, purpose: "conversation_reply", subject, body, memberId: ctx.member._id, dedupeKey: `email-inbox:${row._id}:${args.clientKey}`, ...(to === addressOf(row.counterpart) ? {} : { to }) });
    if (row.unread) await ctx.db.patch(row._id, { unread: false });
    return { messageId: message._id, status: message.status, problem: message.problem ?? null };
  },
});

/** Opens an attachment someone sent: a short-lived link for members who can see the conversation. Recorded. */
export const openAttachment = companyMutation({
  anyArea: true,
  args: { inboundId: v.id("emailInbound"), index: v.number() },
  handler: async (ctx, args) => {
    const email = await ctx.db.get(args.inboundId);
    if (!email || email.companyId !== ctx.companyId || !email.threadId) notFound();
    await threadOf(ctx, email.threadId);
    const file = (email.attachments ?? [])[args.index];
    if (!file || file.state !== "stored" || !file.storageId) throw userError(file?.why ?? "This file isn't available.");
    const view = await fileView(ctx, file.storageId);
    if (view.gate !== "ready") throw userError(`${view.words ?? "This file isn't available."}.`);
    const url = view.url;
    if (!url) throw userError("This file isn't available any more.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "email.attachment_opened", actor: byMember(ctx), subject: { table: "emailInbound", id: email._id }, data: { index: args.index } });
    return { url, name: file.filename, type: file.contentType };
  },
});

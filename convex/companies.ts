import { v } from "convex/values";

import type { Area } from "./lib/areas";
import { prepareManagedEmail } from "./lib/email/managed";

import { recordRegistration } from "./acquisition";
import { journeyArg } from "./lib/acquisition/journey";
import { lockReferral } from "./partners";

import { internal } from "./_generated/api";

import { companyQuery, ownerMutation, signedInMutation, signedInQuery } from "./lib/builders";
import { AGENTS } from "./lib/statuses";
import { isTimezone } from "./lib/availability";
import { acceptTerms, NOT_CURRENT } from "./lib/compliance/agreements";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isOn } from "./lib/prospector/release";
import { roleOf } from "./lib/roles";
import { agentValidator } from "./lib/statuses";
import { applyPolicy } from "./lib/controls/policy";
import { text } from "./lib/text";
import { startSetup } from "./setup";
import { currentVersion } from "./lib/trust/documents";
import { reconnectAfterSignInMove } from "./lib/reconnect";
import { presenterEnvironment } from "./lib/presenter/identity";
import { queueSignupAlert } from "./signupAlerts";
import { dueIn } from "./lib/messaging/planning";
import { powersOf, type WorkflowPower } from "./lib/workflows/powers";

function timezone(value: string): string {
  const zone = value.trim();
  if (!isTimezone(zone)) throw userError("That is not a time zone. Enter the IANA name of your zone.");
  return zone;
}

/** A setup key is chosen by the browser, once for one setup. It only has to be hard to repeat by accident. */
function setupKey(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (value.length < 8 || value.length > 80) throw userError("The setup key must be 8 to 80 characters.");
  return value;
}

/**
 * Whoever creates a company is its Owner. This is the only way an Owner comes to exist.
 *
 * With a setup key, the same person sending the same key again (a double click, a retry on a bad
 * connection) gets the company they already made and nothing new is created.
 */
const DAY = 24 * 60 * 60 * 1000;
/** New companies one person may create in a day. More are added through support (support@selestial.io). */
export const COMPANIES_PER_DAY = 5;
export const UNVERIFIED_WORDS = "Confirm your email address before creating a company. Check your inbox for the code, then try again.";
export const TERMS_NEEDED_WORDS = "Agree to Selestial's Terms to create your company. If you don't see the box, refresh this page.";
export const TOO_MANY_WORDS = `You've created ${COMPANIES_PER_DAY} companies today. To add another, write to support@selestial.io.`;

export const create = signedInMutation({
  args: { name: v.string(), timezone: v.string(), setupKey: v.optional(v.string()), acceptTerms: v.optional(v.string()), /** Campaign attribution and the advertising choice from the browser (src/lib/attribution/browser.ts). */ journey: v.optional(journeyArg), /** Selestial Partners: the referral cookie's click tokens and a typed partner code (convex/partners.ts). */ referral: v.optional(v.object({ tokens: v.optional(v.array(v.string())), code: v.optional(v.string()) })) },
  handler: async (ctx, args) => {
    const key = setupKey(args.setupKey);
    if (key !== undefined) {
      const made = await ctx.db
        .query("companies")
        .withIndex("by_creator_setupKey", (q) => q.eq("createdBy", ctx.userId).eq("setupKey", key))
        .first();
      if (made) return made._id;
    }
    // A new workspace needs a confirmed email and the Owner's own agreement to the Terms in force now, checked here
    // and recorded below in the same transaction (an older tab that sends no agreement is refused, never let through).
    if (!ctx.emailVerified) throw userError(UNVERIFIED_WORDS, "not_allowed");
    if (args.acceptTerms === undefined) throw userError(TERMS_NEEDED_WORDS);
    if (args.acceptTerms !== currentVersion("terms").id) throw userError(NOT_CURRENT);
    const now = Date.now();
    // Creation throttle: a few companies a day per person is the legitimate multi-company path; more goes through support.
    // A retry with the same setup key was answered above and never counts. The presenter demo rebuilds its own company freely.
    if (presenterEnvironment().state !== "demo") {
      const recent = (
        await ctx.db
          .query("companies")
          .withIndex("by_creator_setupKey", (q) => q.eq("createdBy", ctx.userId))
          .take(200)
      ).filter((row) => row.createdAt > now - DAY);
      if (recent.length >= COMPANIES_PER_DAY) throw userError(TOO_MANY_WORDS, "limit");
    }
    // Someone's next workspace shares the monthly AI room of their first (lib/aiBudget/ledger.ts budgetRoot).
    const first = await ctx.db
      .query("companies")
      .withIndex("by_creator_setupKey", (q) => q.eq("createdBy", ctx.userId))
      .order("asc")
      .take(200);
    const root = first.reduce<(typeof first)[number] | null>((earliest, row) => (!earliest || row.createdAt < earliest.createdAt ? row : earliest), null);
    const companyId = await ctx.db.insert("companies", {
      ...(root ? { budgetRootId: root.budgetRootId ?? root._id } : {}),
      name: text(args.name, "Company name", 160),
      timezone: timezone(args.timezone),
      pausedAgents: [],
      // A new company starts on the guided cleaner onboarding (lib/cleaners/settings.ts).
      cleaners: { startingTemplate: "guided" },
      createdBy: ctx.userId,
      ...(key !== undefined ? { setupKey: key } : {}),
      createdAt: now,
    });
    const memberId = await ctx.db.insert("members", { companyId, userId: ctx.userId, userIssuer: ctx.issuer, email: ctx.email, name: ctx.name, role: "owner", status: "active", createdAt: now });
    await recordEvent(ctx, { companyId, type: "company.created", actor: { kind: "member", memberId }, subject: { table: "companies", id: companyId } });
    // Selestial's own acquisition record, and CompleteRegistration for a person's first company (convex/acquisition.ts).
    await recordRegistration(ctx, { companyId, memberId, userId: ctx.userId, journey: args.journey, now, emailVerified: ctx.emailVerified });
    // Partner referral: decided and locked now, with the company (convex/partners.ts). Never blocks sign-up.
    if (args.referral) await lockReferral(ctx, { companyId, userId: ctx.userId, companyName: text(args.name, "Company name", 160), tokens: args.referral.tokens?.slice(0, 5), code: args.referral.code?.slice(0, 40), now });
    // In the same transaction as the company, so a company never exists without the acceptance it was made with.
    await acceptTerms(ctx, { companyId, documentId: args.acceptTerms, memberId, userId: ctx.userId });
    // A new company starts in setup. Companies made before setup existed have no row and are never sent through it.
    await startSetup(ctx, companyId);
    // A new company gets its own business email identity now, so agents can write without a connected inbox
    // (docs/email/06-managed-email.md). Nothing is sent by this. Companies made before it keep their sender until the Owner chooses.
    await prepareManagedEmail(ctx, (await ctx.db.get(companyId))!, memberId);
    // Selestial's own people hear about the new account by email, if SIGNUP_ALERT_EMAILS is set (convex/signupAlerts.ts).
    await queueSignupAlert(ctx, companyId);
    return companyId;
  },
});

/**
 * After the sign-in service changes, a person's memberships still point at their old sign-in id. The app
 * calls this when someone signed in has no company, before offering to create one.
 */
export const reconnect = signedInMutation({
  args: {},
  handler: async (ctx) => ({ reconnected: await reconnectAfterSignInMove(ctx) }),
});

/** The companies the signed-in person belongs to. */
export const mine = signedInQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("members")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .take(50);
    const out: { companyId: string; name: string; role: string; locked: boolean; closing?: true; limited?: true; areas?: Area[]; workflowPowers: WorkflowPower[] }[] = [];
    for (const row of rows) {
      if (row.status !== "active") continue;
      const company = await ctx.db.get(row.companyId);
      // `locked`: the plan is unpaid 7 days after the first failed payment (convex/billingLock.ts); the app shows the payment screen instead.
      // `closing`: Selestial is deleting the company (convex/companyDeletion.ts); the app shows its status instead.
      if (company) out.push({ companyId: company._id, name: company.name, role: roleOf(row.role), locked: company.billingLockedAt !== undefined, ...(row.scope ? { limited: true as const } : {}), ...(row.areas && roleOf(row.role) !== "owner" ? { areas: row.areas } : {}), workflowPowers: [...powersOf(row, roleOf(row.role))], ...(company.closingAt !== undefined || company.deletedAt !== undefined ? { closing: true as const } : {}) });
    }
    return out;
  },
});

export const get = companyQuery({
  args: {},
  handler: async (ctx) => ({
    id: ctx.company._id,
    name: ctx.company.name,
    timezone: ctx.company.timezone,
    pausedAgents: ctx.company.pausedAgents,
    role: ctx.role,
    // Whether Prospector's five views are on for this company (docs/prospector/08-five-views.md). Every function behind them checks again.
    ...(isOn("views", ctx.companyId) ? { prospectorViews: true as const } : {}),
  }),
});

export const update = ownerMutation({
  args: { name: v.optional(v.string()), timezone: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await ctx.db.patch(ctx.companyId, {
      ...(args.name !== undefined ? { name: text(args.name, "Company name", 160) } : {}),
      ...(args.timezone !== undefined ? { timezone: timezone(args.timezone) } : {}),
      // A change here is a change to the business settings, so a stale tab must not save over it.
      settingsRevision: (ctx.company.settingsRevision ?? 0) + 1,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "company.updated", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

/**
 * The owner can pause one agent or all of them (brief, section 7). The whole list form is kept for older
 * callers, but it now refuses to overwrite a newer change: pass `expectedRevision`, or use pauseAgent /
 * resumeAgent, which change one agent on the server's current list and can't undo someone else's change.
 */
export const setPausedAgents = ownerMutation({
  args: { agents: v.array(agentValidator), expectedRevision: v.optional(v.number()) },
  support: { capability: "agents.recover", summary: "paused agents" },
  handler: async (ctx, args) => {
    const pausedAgents = [...new Set(args.agents)];
    // Selestial Support may pause an agent to stop a problem spreading. Only the company resumes one.
    if (ctx.support && ctx.company.pausedAgents.some((agent) => !pausedAgents.includes(agent))) {
      throw userError("Only the company can resume an agent. Selestial Support can pause one.", "not_allowed");
    }
    const resuming = ctx.company.pausedAgents.some((agent) => !pausedAgents.includes(agent));
    await applyPolicy(ctx, ctx.company, { kind: resuming ? "resume" : "pause", summary: pausedAgents.length ? `Paused: ${pausedAgents.join(", ")}` : "Every agent resumed", paused: pausedAgents, expectedRevision: args.expectedRevision, by: ctx.member._id, actor: byMember(ctx) });
    return null;
  },
});

/**
 * Pauses one agent, at once, on the list as it stands on the server. It stops new work the agent would do
 * on its own; inbound texts, delivery reports, opt-outs and billing reconciliation keep working. Work a
 * provider already accepted can't be recalled. Pausing twice is harmless.
 */
export const pauseAgent = ownerMutation({
  args: { agent: agentValidator },
  support: { capability: "agents.recover", summary: "paused an agent" },
  handler: async (ctx, args) => {
    if (ctx.company.pausedAgents.includes(args.agent)) return { changed: false };
    await applyPolicy(ctx, ctx.company, { kind: "pause", summary: `Paused ${args.agent}`, paused: [...ctx.company.pausedAgents, args.agent], by: ctx.member._id, actor: byMember(ctx) });
    return { changed: true };
  },
});

/**
 * Resumes one agent. Nothing that was refused while it was paused is sent now (refusals are final), and
 * every piece of new work is checked again against the current settings as it runs.
 */
export const resumeAgent = ownerMutation({
  args: { agent: agentValidator },
  handler: async (ctx, args) => {
    if (!ctx.company.pausedAgents.includes(args.agent)) return { changed: false };
    await applyPolicy(ctx, ctx.company, { kind: "resume", summary: `Resumed ${args.agent}`, paused: ctx.company.pausedAgents.filter((agent) => agent !== args.agent), by: ctx.member._id, actor: byMember(ctx) });
    return { changed: true };
  },
});

/**
 * Pauses every outgoing text and email to the company's contacts, whoever prepared it: people, agents,
 * reminders. Nothing is refused or lost: each message waits, held with its words kept, and goes when the
 * Owner resumes. A person's own STOP, HELP or START is still answered, and incoming texts keep arriving.
 */
export const pauseMessaging = ownerMutation({
  args: { reason: v.optional(v.string()) },
  support: { capability: "agents.recover", summary: "paused the company's texting" },
  handler: async (ctx, args) => {
    if (ctx.company.messagingPause) return { changed: false };
    const reason = args.reason?.trim().slice(0, 300) || undefined;
    await ctx.db.patch(ctx.companyId, { messagingPause: { at: Date.now(), by: ctx.member._id, ...(reason ? { reason } : {}) } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "messaging.paused", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: reason ? { reason } : {} });
    return { changed: true };
  },
});

/** Resumes texting. What waited for the pause is checked again and sent now, a few at a time. */
export const resumeMessaging = ownerMutation({
  args: {},
  handler: async (ctx) => {
    if (!ctx.company.messagingPause) return { changed: false, released: 0 };
    await ctx.db.patch(ctx.companyId, { messagingPause: undefined });
    const held = await ctx.db
      .query("messages")
      .withIndex("by_company_hold", (q) => q.eq("companyId", ctx.companyId).eq("holdReason", "messaging_paused"))
      .take(1000);
    let released = 0;
    for (const message of held) {
      if (message.status !== "held") continue;
      await ctx.db.patch(message._id, { status: "queued", holdReason: undefined, ...dueIn(released * 200) });
      // Every message passes the whole sending policy again as it goes (quiet hours, STOP, funds).
      await ctx.scheduler.runAfter(released * 200, internal.messaging.deliver, { messageId: message._id });
      released += 1;
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "messaging.resumed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { released } });
    return { changed: true, released };
  },
});

/** Pauses every agent at once: the emergency stop. */
export const pauseAll = ownerMutation({
  args: {},
  support: { capability: "agents.recover", summary: "paused every agent" },
  handler: async (ctx) => {
    // Every agent there is, Quality included: the emergency stop must leave nothing sending on its own.
    const all = AGENTS;
    if (all.every((agent) => ctx.company.pausedAgents.includes(agent))) return { changed: false };
    await applyPolicy(ctx, ctx.company, { kind: "pause", summary: "Paused every agent", paused: [...new Set([...ctx.company.pausedAgents, ...all])], by: ctx.member._id, actor: byMember(ctx) });
    return { changed: true };
  },
});

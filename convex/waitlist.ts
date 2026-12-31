/**
 * The Expand and Enterprise waitlists (the Owner's brief, section 09; docs/billing/12-subscription-architecture-ledger.md).
 *
 *   join             a visitor, through the Selestial web server (it holds PUBLIC_FORM_SECRET). Checked, rate-limited,
 *                    one entry per plan and address: a repeat updates the entry and says so.
 *   joinFromApp      a signed-in Owner or Manager, with what Selestial already knows filled in (name, email, company,
 *                    team size, current plan). Kept across devices: `mine` reads it back.
 *   sendConfirmation the confirmation email, once per entry and plan, through Selestial's own email provider.
 *   entries / review / invite / withdrawInvitation   Selestial staff: search, notes, follow-up owner, contacted,
 *                    qualified, invitations. Follow-up itself happens in Growth: each entry is filed under its prospect.
 *
 * Joining is consent to news about that plan's availability only. Marketing email and texts are separate choices.
 * A waitlist entry never buys anything: an invitation lets the company START Expand through the usual checkout, at a
 * price it sees and confirms there (lib/subscriptions/release.ts).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { verifiedPlan } from "./lib/billing/access";
import { companyQuery, managerMutation, serverMutation, staffMutation, staffQuery } from "./lib/builders";
import { emailProvider } from "./lib/email/provider";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { appOrigin } from "./lib/invitations";
import { activity, upsertProspect } from "./lib/prospects/records";
import { allow, allowShared } from "./lib/rateLimit";
import { usageOf } from "./lib/subscriptions/limits";
import { INVITATION_STATES, QUALIFICATION_STATES, WAITLIST_PLANS, WAITLIST_REASONS, waitlistPlanValidator, type WaitlistPlan } from "./lib/subscriptions/schema";
import { checkAnswers, consentWording, MARKETING_CONSENT_WORDS, SMS_CONSENT_WORDS, teamSizeFor, WAITLIST_WORDS, type WaitlistAnswers } from "./lib/subscriptions/waitlist";
import { waitlistConfirmationEmail } from "./lib/subscriptions/waitlistEmail";
import { literals } from "./lib/statuses";
import { isControlledTest } from "./lib/formVerification/words";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** One visitor (the web server passes a hash of their address, never the address). */
export const PER_VISITOR_PER_HOUR = 5;
/** Everyone together, so a flood from many addresses still stops. */
export const TOTAL_PER_HOUR = 300;
/** One address, across both waitlists. */
export const PER_EMAIL_PER_DAY = 6;

export type JoinResult = { status: "saved"; already: boolean } | { status: "invalid"; problem: string } | { status: "limited" };

type Extra = {
  source: string;
  attribution?: { source?: string; medium?: string; campaign?: string; landingPage?: string };
  marketing: boolean;
  sms: boolean;
  companyId?: Id<"companies">;
  memberId?: Id<"members">;
  userId?: string;
  currentPlan?: string;
};

/** Saves one entry (or updates the address's entry for that plan) and files it under its Growth prospect. */
async function save(ctx: MutationCtx, answers: WaitlistAnswers, extra: Extra): Promise<{ entryId: Id<"waitlistEntries">; already: boolean }> {
  const now = Date.now();
  const existing = await ctx.db
    .query("waitlistEntries")
    .withIndex("by_plan_email", (q) => q.eq("plan", answers.plan).eq("email", answers.email))
    .unique();
  const consent = {
    waitlistAt: existing?.consent.waitlistAt ?? now,
    // Marketing and texts are what the person chose this time: a later request without the box drops it.
    ...(extra.marketing ? { marketingAt: existing?.consent.marketingAt ?? now } : {}),
    ...(extra.sms && answers.phone ? { smsAt: existing?.consent.smsAt ?? now } : {}),
    wording: [consentWording(answers.plan), extra.marketing ? MARKETING_CONSENT_WORDS : null, extra.sms && answers.phone ? SMS_CONSENT_WORDS : null].filter(Boolean).join(" "),
  };
  const fields = {
    name: answers.name,
    companyName: answers.companyName,
    phone: answers.phone,
    teamSize: answers.teamSize,
    locations: answers.locations,
    revenue: answers.revenue,
    platform: answers.platform,
    reasons: answers.reasons,
    otherReason: answers.otherReason,
    source: extra.source.slice(0, 80),
    ...(extra.attribution ? { attribution: extra.attribution } : {}),
    consent,
    ...(extra.companyId ? { companyId: extra.companyId, memberId: extra.memberId, userId: extra.userId, currentPlan: extra.currentPlan } : {}),
    updatedAt: now,
  };
  let entryId: Id<"waitlistEntries">;
  if (existing) {
    await ctx.db.patch(existing._id, { ...fields, submissions: existing.submissions + 1 });
    entryId = existing._id;
  } else {
    entryId = await ctx.db.insert("waitlistEntries", { plan: answers.plan, email: answers.email, ...fields, qualification: "new", notes: [], invitation: { state: "none" }, submissions: 1, createdAt: now });
  }
  // Selestial's own labelled test of the live form: a real entry staff can see, with no prospect, email or follow-up.
  if (isControlledTest(answers.email)) return { entryId, already: existing !== null };
  // Filed under Selestial's own Growth prospect, so follow-up happens there and not in a second CRM. No journey starts:
  // joining a waitlist is not consent to sales sequences.
  const { prospect } = await upsertProspect(ctx, { email: answers.email, name: answers.name, phone: answers.phone ?? null, company: answers.companyName }, { kind: "system" }, { journeys: false });
  const tag = `waitlist:${answers.plan}`;
  if (!(prospect.tags ?? []).includes(tag)) await ctx.db.patch(prospect._id, { tags: [...(prospect.tags ?? []), tag].slice(0, 50) });
  if (!existing) await activity(ctx, prospect._id, "waitlist", `Joined the ${WAITLIST_WORDS.plans[answers.plan]} waitlist (${extra.source}).`);
  if (existing?.prospectId !== prospect._id) await ctx.db.patch(entryId, { prospectId: prospect._id });
  if (!existing) await ctx.scheduler.runAfter(0, internal.waitlist.sendConfirmation, { entryId });
  return { entryId, already: existing !== null };
}

export const join = serverMutation({
  args: {
    plan: v.string(),
    name: v.string(),
    email: v.string(),
    companyName: v.string(),
    phone: v.optional(v.string()),
    teamSize: v.string(),
    locations: v.string(),
    revenue: v.optional(v.string()),
    platform: v.string(),
    reasons: v.array(v.string()),
    otherReason: v.optional(v.string()),
    marketing: v.optional(v.boolean()),
    sms: v.optional(v.boolean()),
    source: v.optional(v.string()),
    attribution: v.optional(v.object({ source: v.optional(v.string()), medium: v.optional(v.string()), campaign: v.optional(v.string()), landingPage: v.optional(v.string()) })),
    visitorKey: v.string(),
  },
  handler: async (ctx, args): Promise<JoinResult> => {
    if (args.reasons.length > 20) return { status: "invalid", problem: "Choose your reasons from the list." };
    const checked = checkAnswers(args);
    if (!checked.ok) return { status: "invalid", problem: checked.problem };
    const visitorKey = args.visitorKey.trim().slice(0, 128) || "unknown";
    if (!(await allow(ctx, `waitlist:visitor:${visitorKey}`, PER_VISITOR_PER_HOUR, HOUR))) return { status: "limited" };
    if (!(await allow(ctx, `waitlist:email:${checked.answers.email}`, PER_EMAIL_PER_DAY, DAY))) return { status: "limited" };
    if (!(await allowShared(ctx, "waitlist:all", TOTAL_PER_HOUR, HOUR))) return { status: "limited" };
    const clean = (value: string | undefined) => (value ? value.trim().slice(0, 120) : undefined);
    const attribution = args.attribution ? { source: clean(args.attribution.source), medium: clean(args.attribution.medium), campaign: clean(args.attribution.campaign), landingPage: clean(args.attribution.landingPage) } : undefined;
    const saved = await save(ctx, checked.answers, { source: args.source?.trim() || "pricing", attribution, marketing: args.marketing === true, sms: args.sms === true });
    return { status: "saved", already: saved.already };
  },
});

/**
 * Deletes the entries Selestial's own labelled tests left (lib/formVerification/words.ts isControlledTest), and only
 * those. Run by hand after a controlled test: `npx convex run waitlist:removeControlledTests`.
 */
export const removeControlledTests = internalMutation({
  args: {},
  handler: async (ctx) => {
    const recent = await ctx.db.query("waitlistEntries").withIndex("by_created").order("desc").take(1000);
    const tests = recent.filter((entry) => isControlledTest(entry.email) && !entry.companyId && !entry.prospectId);
    for (const entry of tests) await ctx.db.delete(entry._id);
    return { removed: tests.length };
  },
});

/** A signed-in Owner or Manager joins with what Selestial already knows; they only say why. */
export const joinFromApp = managerMutation({
  anyArea: true,
  args: {
    plan: waitlistPlanValidator,
    reasons: v.array(literals(WAITLIST_REASONS)),
    otherReason: v.optional(v.string()),
    locations: v.optional(v.string()),
    phone: v.optional(v.string()),
    marketing: v.optional(v.boolean()),
    /** Where in the app they joined: "plan_tab", "agent:quality", "limits"… */
    source: v.optional(v.string()),
  },
  whileLocked: true,
  handler: async (ctx, args) => {
    if (!(await allow(ctx, `waitlist:company:${ctx.companyId}`, 10, HOUR))) throw userError("That's a lot of requests in an hour. Try again later.", "limit");
    const usage = await usageOf(ctx, ctx.companyId);
    const checked = checkAnswers({
      plan: args.plan,
      name: ctx.member.name,
      email: ctx.member.email,
      companyName: ctx.company.name,
      phone: args.phone,
      teamSize: teamSizeFor(usage.active_cleaners),
      locations: args.locations ?? "1",
      platform: "selestial",
      reasons: args.reasons.length ? args.reasons : ["other"],
      otherReason: args.reasons.length ? args.otherReason : (args.otherReason ?? `Interested in ${WAITLIST_WORDS.plans[args.plan]}.`),
    });
    if (!checked.ok) throw userError(checked.problem);
    const plan = verifiedPlan(ctx.company);
    const saved = await save(ctx, checked.answers, { source: `app:${(args.source ?? "plan_tab").slice(0, 60)}`, marketing: args.marketing === true, sms: false, companyId: ctx.companyId, memberId: ctx.member._id, userId: ctx.member.userId, ...(plan ? { currentPlan: plan } : {}) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "waitlist.joined", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { plan: args.plan, entryId: saved.entryId } });
    return { already: saved.already };
  },
});

/** The company's waitlist places, for every member's screens: which plans, since when, and any invitation. */
export const mine = companyQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const out: { plan: WaitlistPlan; joinedAt: number; invited: boolean; converted: boolean }[] = [];
    for (const plan of WAITLIST_PLANS) {
      const rows = await ctx.db
        .query("waitlistEntries")
        .withIndex("by_company_plan", (q) => q.eq("companyId", ctx.companyId).eq("plan", plan))
        .take(5);
      const row = rows[0];
      if (row) out.push({ plan, joinedAt: row.createdAt, invited: row.invitation.state === "invited", converted: row.conversion !== undefined });
    }
    return out;
  },
});

// ── The confirmation email ───────────────────────────────────────────────────────────────────────

export const confirmationFor = internalQuery({
  args: { entryId: v.id("waitlistEntries") },
  handler: async (ctx, args) => ctx.db.get(args.entryId),
});

export const confirmationDone = internalMutation({
  args: { entryId: v.id("waitlistEntries"), state: v.union(v.literal("sent"), v.literal("failed"), v.literal("skipped")) },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.entryId, { confirmation: { state: args.state, at: Date.now() } });
    return null;
  },
});

export const sendConfirmation = internalAction({
  args: { entryId: v.id("waitlistEntries") },
  handler: async (ctx, args): Promise<void> => {
    const entry: Doc<"waitlistEntries"> | null = await ctx.runQuery(internal.waitlist.confirmationFor, { entryId: args.entryId });
    if (!entry || entry.confirmation?.state === "sent") return;
    const provider = emailProvider();
    if (!provider) {
      await ctx.runMutation(internal.waitlist.confirmationDone, { entryId: args.entryId, state: "skipped" });
      return;
    }
    const mail = waitlistConfirmationEmail({ origin: appOrigin(), plan: entry.plan, name: entry.name, companyName: entry.companyName, reasons: entry.reasons, marketing: entry.consent.marketingAt !== undefined });
    let state: "sent" | "failed" = "failed";
    try {
      // Keyed to the entry and plan: the provider drops a repeat instead of sending it twice.
      const result = await provider.send({ to: entry.email, subject: mail.subject, html: mail.html, text: mail.text, idempotencyKey: `waitlist-${args.entryId}-${entry.plan}` });
      state = result.ok ? "sent" : "failed";
    } catch {
      state = "failed";
    }
    await ctx.runMutation(internal.waitlist.confirmationDone, { entryId: args.entryId, state });
  },
});

// ── Selestial staff ──────────────────────────────────────────────────────────────────────────────

const SIZE_ORDER = ["1_4", "5_14", "15_29", "30_74", "75_plus"] as const;

/** Staff › Subscriptions › Waitlist: search and filter, with what each person asked for and who follows up. */
export const entries = staffQuery({
  args: {
    plan: v.optional(waitlistPlanValidator),
    qualification: v.optional(literals(QUALIFICATION_STATES)),
    minTeamSize: v.optional(v.string()),
    customersOnly: v.optional(v.boolean()),
    search: v.optional(v.string()),
  },
  capability: "growth.read",
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("waitlistEntries").withIndex("by_created").order("desc").take(1000);
    const search = args.search?.trim().toLowerCase() ?? "";
    const min = args.minTeamSize ? SIZE_ORDER.indexOf(args.minTeamSize as (typeof SIZE_ORDER)[number]) : -1;
    const owners = new Map<string, string>();
    const out = [];
    for (const row of rows) {
      if (args.plan && row.plan !== args.plan) continue;
      if (args.qualification && row.qualification !== args.qualification) continue;
      if (args.customersOnly && !row.companyId) continue;
      if (min > 0 && SIZE_ORDER.indexOf(row.teamSize as (typeof SIZE_ORDER)[number]) < min) continue;
      if (search && ![row.name, row.email, row.companyName, row.otherReason ?? ""].some((text) => text.toLowerCase().includes(search))) continue;
      if (row.ownerStaffId && !owners.has(row.ownerStaffId)) owners.set(row.ownerStaffId, (await ctx.db.get(row.ownerStaffId))?.name ?? "A staff member");
      out.push({
        id: row._id,
        plan: row.plan,
        name: row.name,
        email: row.email,
        phone: row.phone ?? null,
        companyName: row.companyName,
        customer: row.companyId ? { companyId: row.companyId, plan: row.currentPlan ?? null } : null,
        teamSize: WAITLIST_WORDS.teamSize[row.teamSize],
        locations: WAITLIST_WORDS.locations[row.locations],
        revenue: row.revenue ? WAITLIST_WORDS.revenue[row.revenue] : null,
        platform: WAITLIST_WORDS.platform[row.platform],
        reasons: row.reasons.map((reason) => WAITLIST_WORDS.reasons[reason]),
        otherReason: row.otherReason ?? null,
        source: row.source,
        attribution: row.attribution ?? null,
        consent: { marketing: row.consent.marketingAt !== undefined, sms: row.consent.smsAt !== undefined },
        qualification: row.qualification,
        owner: row.ownerStaffId ? { id: row.ownerStaffId, name: owners.get(row.ownerStaffId)! } : null,
        contactedAt: row.contactedAt ?? null,
        notes: row.notes.slice(-10),
        invitation: row.invitation,
        conversion: row.conversion ?? null,
        prospectId: row.prospectId ?? null,
        confirmation: row.confirmation?.state ?? null,
        submissions: row.submissions,
        createdAt: row.createdAt,
      });
      if (out.length >= 300) break;
    }
    const all = await ctx.db.query("waitlistEntries").withIndex("by_created").take(5000);
    return {
      entries: out,
      counts: {
        expand: all.filter((row) => row.plan === "expand").length,
        enterprise: all.filter((row) => row.plan === "enterprise").length,
        customers: all.filter((row) => row.companyId).length,
        qualified: all.filter((row) => row.qualification === "qualified").length,
        invited: all.filter((row) => row.invitation.state === "invited" || row.invitation.state === "accepted").length,
        converted: all.filter((row) => row.conversion).length,
      },
    };
  },
});

/** Staff record what they learned: qualification, who follows up, that the person was contacted, and a note. */
export const review = staffMutation({
  args: {
    entryId: v.id("waitlistEntries"),
    qualification: v.optional(literals(QUALIFICATION_STATES)),
    ownerStaffId: v.optional(v.union(v.id("staff"), v.null())),
    contacted: v.optional(v.boolean()),
    note: v.optional(v.string()),
  },
  capability: "growth.edit",
  handler: async (ctx, args) => {
    const entry = await ctx.db.get(args.entryId);
    if (!entry) throw userError("That waitlist entry wasn't found.", "not_found");
    const now = Date.now();
    const note = args.note?.trim();
    if (note !== undefined && (note.length === 0 || note.length > 2000)) throw userError("A note is 1 to 2,000 characters.");
    if (args.ownerStaffId) {
      const owner = await ctx.db.get(args.ownerStaffId);
      if (!owner || owner.status !== "active") throw userError("Choose an active staff member to follow up.");
    }
    await ctx.db.patch(entry._id, {
      ...(args.qualification ? { qualification: args.qualification } : {}),
      ...(args.ownerStaffId !== undefined ? { ownerStaffId: args.ownerStaffId ?? undefined } : {}),
      ...(args.contacted === true ? { contactedAt: entry.contactedAt ?? now, ...(entry.qualification === "new" && !args.qualification ? { qualification: "contacted" as const } : {}) } : {}),
      ...(note ? { notes: [...entry.notes, { at: now, by: ctx.staff._id, text: note }].slice(-50) } : {}),
      updatedAt: now,
    });
    return null;
  },
});

/**
 * Invites the entry's company to start Expand while Expand is invitation only. The invitation opens the usual checkout for
 * that company alone (lib/subscriptions/release.ts invitedTo); it changes no price and buys nothing. An entry from a visitor
 * is matched to the company whose Owner signed up with the same address.
 */
export const invite = staffMutation({
  args: { entryId: v.id("waitlistEntries") },
  capability: "billing.adjust",
  handler: async (ctx, args) => {
    const entry = await ctx.db.get(args.entryId);
    if (!entry) throw userError("That waitlist entry wasn't found.", "not_found");
    if (entry.plan !== "expand") throw userError("Enterprise is arranged with the organization directly; record the conversation as a note instead.");
    if (entry.invitation.state === "invited" || entry.invitation.state === "accepted") return { companyId: entry.invitation.companyId ?? null };
    let companyId = entry.companyId ?? null;
    if (!companyId) {
      const members = await ctx.db
        .query("members")
        .withIndex("by_email_status", (q) => q.eq("email", entry.email).eq("status", "active"))
        .take(5);
      const owners = members.filter((member) => member.role === "owner");
      if (owners.length !== 1) throw userError(owners.length ? "This address is the Owner of more than one company. Ask which company to invite, then invite from that company's own entry." : "This person has no Selestial company yet. Ask them to sign up, then invite them.");
      companyId = owners[0].companyId;
    }
    const now = Date.now();
    await ctx.db.patch(entry._id, { companyId, invitation: { state: "invited", at: now, by: ctx.staff._id, companyId }, qualification: "qualified", updatedAt: now });
    await recordEvent(ctx, { companyId, type: "waitlist.invited", actor: { kind: "system" }, subject: { table: "companies", id: companyId }, data: { plan: entry.plan, entryId: entry._id } });
    return { companyId };
  },
});

export const withdrawInvitation = staffMutation({
  args: { entryId: v.id("waitlistEntries"), reason: v.string() },
  capability: "billing.adjust",
  handler: async (ctx, args) => {
    const entry = await ctx.db.get(args.entryId);
    if (!entry) throw userError("That waitlist entry wasn't found.", "not_found");
    const reason = args.reason.trim();
    if (reason.length < 5) throw userError("Say why the invitation is withdrawn.");
    if (entry.invitation.state !== "invited") throw userError("There is no open invitation to withdraw.");
    const now = Date.now();
    await ctx.db.patch(entry._id, { invitation: { ...entry.invitation, state: "withdrawn" }, notes: [...entry.notes, { at: now, by: ctx.staff._id, text: `Invitation withdrawn: ${reason}` }].slice(-50), updatedAt: now });
    return null;
  },
});

export const STATES = { invitation: INVITATION_STATES, qualification: QUALIFICATION_STATES } as const;

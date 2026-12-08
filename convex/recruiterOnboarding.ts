/**
 * Recruiter's guided setup, from a verified Recruiter subscription to a live application
 * (docs/recruiter/13-purchase-onboarding.md).
 *
 *   Stage A  company     name, where it works, contact, time zone
 *   Stage B  role        the next hire; anything unknown can be left for later, nothing is invented
 *   Stage C  inbox       connect the hiring inbox now, or later (later never blocks the link)
 *   Stage D  review      everything prepared, then "Publish application & start Recruiter"
 *
 * While the Owner answers, the work is prepared in the background (the application, the workforce agreement,
 * the hiring messages), each piece queued, run, retried and recorded on its own, so a closed tab loses
 * nothing and one failure never holds back the others. It is built from Selestial's templates, so it works
 * with no AI credits and spends none.
 *
 * Nothing here sends anything to an applicant, approves or signs an agreement, or sends an offer. Publishing
 * is the Owner's explicit act. The role, the application and the agreement are the ordinary records, edited
 * in their usual screens too.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { accessFor } from "./lib/activation/work";
import { verifiedPlan } from "./lib/billing/access";
import { noticeInApp } from "./lib/activation/notices";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { normalizeHandle, RESERVED, settingsRow, slugify, defaultSettings } from "./lib/booking/settings";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { notifyMembers } from "./lib/notify/route";
import { agreementGaps, appliesTo, beginOnboarding, claim, noticeFacts, effectiveStatus, fail, finish, nextAtOf, onboardingOf, ownerFor, prepareAgreement, prepareApplication, prepareMessages, queueAll, queueOne, readyWords, recruiterVerified, settled, type Outcome } from "./lib/recruiter/onboarding";
import { ONBOARDING_STAGES, PREP_KEYS, type OnboardingStage, type PrepKey } from "./lib/recruiter/onboardingSchema";
import { fieldsFor, sectionsFor } from "./lib/recruiter/form";
import { fill } from "./lib/recruiter/formDefinition";
import { payWords, roleBlockers, ROLE_KIND_KEYS } from "./lib/recruiter/setup";
import { activeOf, ensureSetup, messagePreviews, publicLink, publishSetup, readiness, saveRole as saveRoleDraft, type SetupCtx } from "./lib/recruiter/setupWork";
import { readiness as agreementReadiness } from "./lib/agreements/store";
import { literals } from "./lib/statuses";

const { companyQuery, ownerMutation } = areaBuilders("recruiting");

const asSetup = (ctx: MemberAccess): SetupCtx => ctx as unknown as SetupCtx;
const VIA = { via: "controls" as const };
const STAGE_ORDER: Record<OnboardingStage, number> = { company: 0, role: 1, inbox: 2, review: 3 };

/** A company whose plan billing has not verified yet is never prepared for: a checkout return proves nothing. */
function assertVerified(company: Doc<"companies">) {
  if (!recruiterVerified(company)) throw userError("Your Recruiter subscription isn't confirmed yet. As soon as the payment is confirmed, setup continues here. You won't be asked to pay again.", "plan");
}

function assertFresh(row: Doc<"recruiterOnboardings">, revision: number | undefined) {
  if (revision !== undefined && revision !== row.revision) throw userError("This setup was changed in another tab or on another device. Your screen now shows the latest; check it and save again.");
}

async function mustRow(ctx: QueryCtx & { companyId: Id<"companies"> }): Promise<Doc<"recruiterOnboardings">> {
  const row = await onboardingOf(ctx, ctx.companyId);
  if (!row) throw userError("Recruiter setup hasn't started. Open it from Recruiter.");
  return row;
}

/** Moves to a stage, never past one the Owner hasn't reached. */
function stagePatch(row: Doc<"recruiterOnboardings">, to: OnboardingStage) {
  return STAGE_ORDER[to] > STAGE_ORDER[row.stage] ? { stage: to } : {};
}

/** Queues the prepared work for the record's current version and starts what is due. */
async function queueWork(ctx: MutationCtx, row: Doc<"recruiterOnboardings">, now: number, only?: PrepKey) {
  const tasks = only ? queueOne(row.tasks, only, row.version, now) : queueAll(row.tasks, row.version, now);
  await ctx.db.patch(row._id, { tasks, nextAt: nextAtOf(tasks), updatedAt: now });
  for (const task of tasks) if (task.state === "queued" && (!only || task.key === only)) await ctx.scheduler.runAfter(0, internal.recruiterOnboarding.execute, { onboardingId: row._id, key: task.key, version: task.version });
}

// ── What the screens show ───────────────────────────────────────────────────────────────────────

/** Everything the guided setup, the completion screen and the Recruiter home checklist show, from the real records. */
export const state = companyQuery({
  args: {},
  handler: async (ctx) => {
    const found = await onboardingOf(ctx, ctx.companyId);
    const row = found && appliesTo(found, ctx.company) ? found : null;
    const owner = ctx.role === "owner";
    const verified = recruiterVerified(ctx.company);
    if (!row) return { exists: false as const, verified, owner };
    const status = effectiveStatus(row, ctx.company);
    const setup = row.setupId ? await ctx.db.get(row.setupId) : null;
    const { need, form } = setup ? await activeOf(ctx, setup) : { need: null, form: null };
    const booking = await settingsRow(ctx, ctx.companyId);
    const handle = booking?.handle ?? null;
    const link = await publicLink(ctx, ctx.company, need);
    const inboxes = await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(20);
    const live = inboxes.find((row) => row.status === "connected");
    const broken = inboxes.find((row) => row.status !== "connected" && row.status !== "disconnected");
    const inbox = { connected: Boolean(live), address: live?.address ?? broken?.address ?? null, attention: !live && Boolean(broken), status: live?.status ?? broken?.status ?? null };
    const agreement = row.agreementId ? await ctx.db.get(row.agreementId) : null;
    const agreementCheck = agreement && agreement.companyId === ctx.companyId && owner ? await agreementReadiness(ctx, agreement) : null;
    const gaps = agreementCheck ? agreementGaps(agreementCheck.missing) : { perHire: [], decisions: [] };
    const tasks = PREP_KEYS.map((key) => {
      const task = row.tasks.find((t) => t.key === key);
      return { key, state: task?.state ?? ("not_started" as const), words: task?.words ?? "Starts when you describe the role", missing: task?.missing ?? [], problem: task?.problem ?? null, attempts: task?.attempts ?? 0 };
    });
    const roleMissing = need ? roleBlockers(need) : ["Tell us about the role you're hiring for."];
    const blockers = [
      ...(status === "purchase" ? ["Your Recruiter subscription isn't confirmed yet."] : []),
      ...(need ? roleMissing : ["Describe the role you're hiring for."]),
      ...(form ? [] : ["The application is still being prepared."]),
      ...(handle ? [] : ["Choose your application address."]),
      ...(need && need.status !== "draft" && need.status !== "open" ? [`"${need.title}" is ${need.status}. Reopen it in Recruiter first.`] : []),
    ];
    const live_ = need?.status === "open" && Boolean(link.url);
    const decisions = [
      ...(need && !need.compensation && !row.answers.payWords ? ["Set the pay for this role. Applicants can apply first; no offer goes out until you approve pay."] : []),
      ...(gaps.decisions.length ? [`Agreement terms to decide: ${gaps.decisions.join(", ")}.`] : []),
      ...(row.answers.later.length ? [`Left for later: ${row.answers.later.join(", ")}.`] : []),
    ];
    const ready = setup ? await readiness(ctx, ctx.company, setup) : null;
    const base = {
      exists: true as const,
      verified,
      owner,
      status,
      stage: row.stage,
      revision: row.revision,
      version: row.version,
      tasks,
      settled: settled(row.tasks, row.version),
      checklist: {
        application: { live: live_, url: link.url, words: live_ ? "Application live" : form ? "Draft prepared" : "Not prepared yet", formId: form?._id ?? null },
        agreement: agreement && agreement.companyId === ctx.companyId ? { agreementId: agreement._id, title: agreement.title, workflow: agreement.workflow, words: tasks.find((t) => t.key === "agreement")!.words, perHire: gaps.perHire, decisions: gaps.decisions } : null,
        messages: { words: tasks.find((t) => t.key === "messages")!.words, ready: tasks.find((t) => t.key === "messages")!.state === "ready" },
        inbox,
        decisions,
      },
      milestones: row.milestones,
    };
    if (!owner) return { ...base, details: null };

    const previews = need ? await messagePreviews(ctx, ctx.company, need, form) : [];
    const sections = form && need ? sectionsFor(form.draft, need) : [];
    const fields = form && need ? fieldsFor(form.draft, need, ctx.company.name) : [];
    const suggestion = await suggestHandle(ctx, ctx.company);
    return {
      ...base,
      details: {
        company: { name: ctx.company.name, timezone: ctx.company.timezone, city: row.answers.city ?? null, state: row.answers.state ?? null, contactEmail: row.answers.contactEmail ?? null, contactPhone: row.answers.contactPhone ?? null },
        role: need
          ? {
              needId: need._id,
              rev: need.rev ?? 0,
              status: need.status,
              title: need.title,
              engagement: need.engagement,
              openings: need.openings,
              location: need.location,
              requiredAvailability: need.requiredAvailability,
              responsibilities: need.responsibilities,
              experience: need.experience ?? "",
              equipment: need.equipment ?? "",
              pay: need.compensation?.pay ?? null,
              payWords: payWords(need, true),
              missing: roleMissing,
            }
          : null,
        answers: { payWords: row.answers.payWords ?? null, payFrequency: row.answers.payFrequency ?? null, later: row.answers.later },
        handle: { current: handle, suggestion },
        application: form && need ? { formId: form._id, title: fill(form.draft.copy.title, { role: need.title, company: ctx.company.name }), intro: fill(form.draft.copy.intro, { role: need.title, company: ctx.company.name }), publishedVersion: form.publishedVersion ?? null, sections: sections.map((section) => ({ ...section, fields: fields.filter((field) => field.section === section.id) })) } : null,
        agreement: agreementCheck && agreement ? { missing: agreementCheck.missing, unresolved: agreementCheck.unresolved.length, warnings: agreementCheck.warnings } : null,
        messages: previews.map((p) => ({ key: p.key, title: p.title, subject: p.subject, body: p.body, timing: p.timing, trigger: p.trigger })),
        autonomy: ready?.items.find((item) => item.key === "permissions") ?? null,
        inbox: { choice: row.inbox ?? null },
        blockers,
        canPublish: status === "in_progress" && blockers.length === 0,
      },
    };
  },
});

/** A free address from the company's name: the name itself, or with -jobs or -hiring after it. */
async function suggestHandle(ctx: QueryCtx, company: Doc<"companies">): Promise<string | null> {
  const base = slugify(company.name).slice(0, 32).replace(/-+$/g, "");
  for (const candidate of [base, `${base}-jobs`, `${base}-hiring`, `${base}-team`]) {
    if (RESERVED.has(candidate) || !/^[a-z0-9]/.test(candidate)) continue;
    const taken = await ctx.db.query("bookingSettings").withIndex("by_handle", (q) => q.eq("handle", candidate)).first();
    if (!taken || taken.companyId === company._id) return candidate;
  }
  return null;
}

/** Whether an address is free, for the screen to say so before saving. */
export const handleAvailable = companyQuery({
  args: { handle: v.string() },
  handler: async (ctx, args) => {
    let handle: string;
    try {
      handle = normalizeHandle(args.handle);
    } catch (error) {
      return { ok: false as const, why: (error as { data?: { message?: string } }).data?.message ?? "That address can't be used." };
    }
    const taken = await ctx.db.query("bookingSettings").withIndex("by_handle", (q) => q.eq("handle", handle)).first();
    if (taken && taken.companyId !== ctx.companyId) return { ok: false as const, why: "That address is taken. Try another." };
    return { ok: true as const, handle };
  },
});

// ── The Owner's answers ─────────────────────────────────────────────────────────────────────────

/** Opens the guided setup. Called on every visit to /app/recruiter-start; it never prepares anything unpaid. */
export const begin = ownerMutation({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const row = await beginOnboarding(ctx, "purchase");
    return row ? { status: row.status, stage: row.stage } : null;
  },
});

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const clean = (value: string | undefined, max: number, label: string) => {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length > max) throw userError(`${label} is too long.`);
  return trimmed || undefined;
};

/** Stage A: the company. The name and time zone are saved on the company itself; nothing about pricing or booking is asked. */
export const saveCompany = ownerMutation({
  args: { revision: v.optional(v.number()), name: v.string(), timezone: v.string(), city: v.optional(v.string()), state: v.optional(v.string()), contactEmail: v.optional(v.string()), contactPhone: v.optional(v.string()) },
  handler: async (ctx, args) => {
    assertVerified(ctx.company);
    const row = await mustRow(ctx);
    assertFresh(row, args.revision);
    const name = clean(args.name, 120, "The company name");
    if (!name) throw userError("Enter your company's name.");
    if (!isTimeZone(args.timezone)) throw userError("Choose a time zone from the list.");
    const state = clean(args.state, 2, "The state")?.toUpperCase();
    if (state && !/^[A-Z]{2}$/.test(state)) throw userError("Use the two-letter state code, like TX.");
    const contactEmail = clean(args.contactEmail, 200, "The email");
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) throw userError("Enter a valid email address, or leave it empty.");
    const contactPhone = clean(args.contactPhone, 40, "The phone number");
    const now = Date.now();
    if (name !== ctx.company.name || args.timezone !== ctx.company.timezone) await ctx.db.patch(ctx.companyId, { name, timezone: args.timezone });
    const answers = { ...row.answers, city: clean(args.city, 120, "The city"), state, contactEmail, contactPhone };
    const feeds = answers.state !== row.answers.state || name !== ctx.company.name;
    await ctx.db.patch(row._id, { answers, ...stagePatch(row, "role"), version: row.version + (feeds && row.tasks.length ? 1 : 0), revision: row.revision + 1, milestones: { ...row.milestones, companyAt: row.milestones.companyAt ?? now }, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recruiter_onboarding.company_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    const fresh = (await ctx.db.get(row._id))!;
    if (feeds && fresh.tasks.length) await queueWork(ctx, fresh, now);
    return { revision: fresh.revision };
  },
});

const payArg = v.union(v.object({ kind: v.literal("hourly"), hourlyCents: v.number() }), v.object({ kind: v.literal("share"), shareBps: v.number() }));

/**
 * Stage B: the next hire. Saved as a draft role (nobody is matched or contacted until it's published). Pay is
 * saved only as the Owner states it; "later" leaves it unset and nothing is invented in its place.
 */
export const saveRole = ownerMutation({
  args: {
    revision: v.optional(v.number()),
    kind: v.optional(literals(ROLE_KIND_KEYS)),
    title: v.optional(v.string()),
    engagement: v.optional(v.union(v.literal("contractor"), v.literal("employee"))),
    openings: v.optional(v.number()),
    location: v.optional(v.string()),
    requiredAvailability: v.optional(v.string()),
    responsibilities: v.optional(v.string()),
    experience: v.optional(v.string()),
    equipment: v.optional(v.string()),
    pay: v.optional(payArg),
    payWords: v.optional(v.string()),
    payFrequency: v.optional(v.string()),
    later: v.optional(v.array(v.string())),
    /** Keep a role that is already open as it is, and continue. */
    keep: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    assertVerified(ctx.company);
    let row = await mustRow(ctx);
    assertFresh(row, args.revision);
    const now = Date.now();
    const setup = row.setupId ? ((await ctx.db.get(row.setupId)) ?? (await ensureSetup(asSetup(ctx)))) : await ensureSetup(asSetup(ctx));
    if (setup._id !== row.setupId) await ctx.db.patch(row._id, { setupId: setup._id });
    let need = (await activeOf(ctx, setup)).need;
    if (!(args.keep && need && need.status !== "draft")) {
      const input = { kind: args.kind, title: args.title, engagement: args.engagement, openings: args.openings, location: args.location, requiredAvailability: args.requiredAvailability, responsibilities: args.responsibilities, experience: args.experience, equipment: args.equipment };
      const pay = args.pay;
      const result = await saveRoleDraft(asSetup(ctx), (await ctx.db.get(setup._id))!, input, VIA);
      if (!result.ok) throw userError(result.why);
      const saved = result.need;
      need = saved;
      if (pay) {
        if (pay.kind === "share" && (!Number.isInteger(pay.shareBps) || pay.shareBps <= 0 || pay.shareBps > 10_000)) throw userError("The share must be between 0 and 100 percent.");
        if (pay.kind === "hourly" && (!Number.isSafeInteger(pay.hourlyCents) || pay.hourlyCents <= 0)) throw userError("Enter the hourly rate.");
        if ((pay.kind === "share") !== (saved.engagement === "contractor")) throw userError(saved.engagement === "contractor" ? "A contractor role is paid a share of the job. Describe other arrangements in your own words." : "An employee role is paid by the hour. Describe other arrangements in your own words.");
        await ctx.db.patch(saved._id, { compensation: { pay, approvedBy: ctx.member._id, approvedAt: now }, rev: (saved.rev ?? 0) + 1 });
      }
    }
    row = (await ctx.db.get(row._id))!;
    const answers = {
      ...row.answers,
      payWords: args.payWords !== undefined ? clean(args.payWords, 300, "The pay description") : row.answers.payWords,
      payFrequency: args.payFrequency !== undefined ? clean(args.payFrequency, 120, "The pay schedule") : row.answers.payFrequency,
      later: args.later ? [...new Set(args.later.map((x) => x.trim().slice(0, 60)).filter(Boolean))].slice(0, 10) : row.answers.later,
    };
    await ctx.db.patch(row._id, { answers, ...stagePatch(row, "inbox"), version: row.version + 1, revision: row.revision + 1, milestones: { ...row.milestones, roleAt: row.milestones.roleAt ?? now }, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recruiter_onboarding.role_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    const fresh = (await ctx.db.get(row._id))!;
    await queueWork(ctx, fresh, now);
    return { revision: fresh.revision, needId: need?._id ?? null };
  },
});

/**
 * The application's public address, chosen here instead of in Booking rules. It is the same company address
 * booking pages use, so it is written to the same record, checked the same way, and never changed once set
 * unless the Owner sets it again.
 */
export const setHandle = ownerMutation({
  args: { handle: v.string() },
  handler: async (ctx, args) => {
    assertVerified(ctx.company);
    const handle = normalizeHandle(args.handle);
    const taken = await ctx.db.query("bookingSettings").withIndex("by_handle", (q) => q.eq("handle", handle)).first();
    if (taken && taken.companyId !== ctx.companyId) throw userError("That address is taken. Try another.");
    const row = await settingsRow(ctx, ctx.companyId);
    const now = Date.now();
    if (row) {
      if (row.handle === handle) return { handle };
      await ctx.db.patch(row._id, { handle, revision: row.revision + 1, updatedBy: ctx.member._id, updatedAt: now });
    } else {
      await ctx.db.insert("bookingSettings", { ...defaultSettings(ctx.company), handle, revision: 1, updatedBy: ctx.member._id, updatedAt: now });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recruiter_onboarding.handle_set", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { handle } });
    return { handle };
  },
});

/** Stage C: connect the hiring inbox now (the Gmail screens do it) or later. Later never blocks the link. */
export const chooseInbox = ownerMutation({
  args: { revision: v.optional(v.number()), choice: v.union(v.literal("connect"), v.literal("later")) },
  handler: async (ctx, args) => {
    assertVerified(ctx.company);
    const row = await mustRow(ctx);
    assertFresh(row, args.revision);
    const now = Date.now();
    // "connect" moves on once an inbox is really connected; until then it only records the choice (Google's screens do the rest).
    const connected = args.choice === "connect" ? (await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(20)).some((m) => m.status === "connected") : false;
    const moves = args.choice === "later" || connected;
    await ctx.db.patch(row._id, { inbox: args.choice, ...(moves ? { ...stagePatch(row, "review"), milestones: { ...row.milestones, inboxAt: row.milestones.inboxAt ?? now } } : {}), revision: row.revision + 1, updatedAt: now });
    return { revision: row.revision + 1 };
  },
});

/** Moves between stages already reached: back to change an answer, or on once a stage is done. */
export const goTo = ownerMutation({
  args: { stage: literals(ONBOARDING_STAGES) },
  handler: async (ctx, args) => {
    const row = await mustRow(ctx);
    const reached = row.milestones.inboxAt ? 3 : row.milestones.roleAt ? 2 : row.milestones.companyAt ? 1 : 0;
    if (STAGE_ORDER[args.stage] > reached) throw userError("Finish this step first.");
    await ctx.db.patch(row._id, { stage: args.stage, revision: row.revision + 1, updatedAt: Date.now() });
    return { revision: row.revision + 1 };
  },
});

/** Runs one prepared piece again, by the Owner's choice. */
export const retry = ownerMutation({
  args: { key: literals(PREP_KEYS) },
  handler: async (ctx, args) => {
    assertVerified(ctx.company);
    const row = await mustRow(ctx);
    const task = row.tasks.find((t) => t.key === args.key);
    if (!task) throw userError("Describe the role first; then this is prepared.");
    // A task still being worked on is left alone. One whose run died (its lease has passed) is queued again.
    if (task.state === "queued" || (task.state === "working" && (task.leaseUntil ?? 0) > Date.now())) return { already: true };
    await queueWork(ctx, row, Date.now(), args.key);
    return { already: false };
  },
});

/**
 * Stage D's one action: "Publish application & start Recruiter". Only with everything it needs, and only with
 * the Owner's explicit confirmation. It publishes the application, opens the role for applicants, and moves
 * the company into its Recruiter workspace. Nothing is emailed to anyone, no agreement is approved or signed,
 * and Recruiter's permissions stay as they are (it asks first unless the Owner chose otherwise).
 */
export const publish = ownerMutation({
  args: { confirm: v.literal(true), revision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    assertVerified(ctx.company);
    const row = await mustRow(ctx);
    assertFresh(row, args.revision);
    if (row.status === "complete") return { already: true as const, status: "complete" as const };
    const setup = row.setupId ? await ctx.db.get(row.setupId) : null;
    if (!setup) throw userError("Describe the role first.");
    const booking = await settingsRow(ctx, ctx.companyId);
    if (!booking?.handle) throw userError("Choose your application address first.");
    const { need, form } = await activeOf(ctx, setup);
    if (!need) throw userError("Describe the role first.");
    if (!form) throw userError("Your application is still being prepared. Try again in a moment.");
    const missing = roleBlockers(need);
    if (need.status === "draft" && missing.length) throw userError(`Not ready yet: ${missing.join(" ")}`);
    const now = Date.now();
    if (need.status !== "open" || form.publishedVersion === undefined || form.draftDiffers) {
      const result = await publishSetup(asSetup(ctx), setup, VIA);
      if (!result.ok) throw userError(result.why);
    }
    await ctx.db.patch(row._id, { status: "complete", stage: "review", revision: row.revision + 1, milestones: { ...row.milestones, publishedAt: row.milestones.publishedAt ?? now, completedAt: now }, updatedAt: now });
    // The general setup is not forced on a company that came for Recruiter; it counts as entered from here.
    const general = await ctx.db.query("companySetups").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).first();
    if (general && general.status === "in_progress") {
      await ctx.db.patch(general._id, { status: "entered", milestones: { ...general.milestones, enteredAt: now, firstPublishedAt: general.milestones.firstPublishedAt ?? now }, revision: general.revision + 1, updatedAt: now });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.workspace_entered", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { via: "recruiter_onboarding" } });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recruiter_onboarding.completed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    // The application can change on publish (it is now live): its words are refreshed, then the notice goes once everything has settled.
    const fresh = (await ctx.db.get(row._id))!;
    await queueWork(ctx, fresh, now, "application");
    return { already: false as const, status: "complete" as const };
  },
});

// ── The background work ─────────────────────────────────────────────────────────────────────────

const taskArgs = { onboardingId: v.id("recruiterOnboardings"), key: literals(PREP_KEYS), version: v.number() };

/** Holds one task for one run. False when it's done, running elsewhere or was asked for an older version. */
export const claimTask = internalMutation({
  args: taskArgs,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.onboardingId);
    if (!row) return false;
    const company = await ctx.db.get(row.companyId);
    if (!company || company.deletedAt !== undefined || company.closingAt !== undefined || !recruiterVerified(company)) return false;
    const tasks = claim(row.tasks, args.key, args.version, Date.now());
    if (!tasks) return false;
    await ctx.db.patch(row._id, { tasks, nextAt: nextAtOf(tasks), updatedAt: Date.now() });
    return true;
  },
});

/** Does one task's work, in one transaction: it is all made, or nothing is. */
export const runTask = internalMutation({
  args: taskArgs,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.onboardingId);
    if (!row) return null;
    const company = (await ctx.db.get(row.companyId))!;
    const owner = await ownerFor(ctx, row);
    if (!owner) throw new Error("The company has no active Owner to prepare this for.");
    const access = accessFor(ctx, company, owner);
    let outcome: Outcome & { agreementId?: Id<"agreements"> };
    if (args.key === "application") outcome = await prepareApplication(access, row);
    else if (args.key === "agreement") outcome = await prepareAgreement(access, row);
    else outcome = await prepareMessages(access, row);
    const now = Date.now();
    const latest = (await ctx.db.get(row._id))!;
    const tasks = finish(latest.tasks, args.key, args.version, latest.version, outcome, now);
    const done = settled(tasks, latest.version);
    await ctx.db.patch(row._id, {
      tasks,
      nextAt: nextAtOf(tasks),
      ...(outcome.agreementId ? { agreementId: outcome.agreementId } : {}),
      milestones: { ...latest.milestones, ...(done && !latest.milestones.preparedAt ? { preparedAt: now } : {}) },
      updatedAt: now,
    });
    const requeued = tasks.find((t) => t.key === args.key)!;
    if (requeued.state === "queued") await ctx.scheduler.runAfter(0, internal.recruiterOnboarding.execute, { onboardingId: row._id, key: args.key, version: requeued.version });
    await maybeNotify(ctx, row._id);
    return null;
  },
});

/** Records a failed run: tried again by itself, then left for the Owner to retry. Never a stack trace on screen. */
export const taskFailed = internalMutation({
  args: { ...taskArgs, problem: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.onboardingId);
    if (!row) return null;
    // Only the run holding this task records its failure: one for an older version changes nothing.
    const held = row.tasks.find((t) => t.key === args.key);
    if (!held || held.version !== args.version || held.state !== "working") return null;
    const now = Date.now();
    const { tasks, retryIn } = fail(row.tasks, args.key, args.problem.slice(0, 300), now);
    await ctx.db.patch(row._id, { tasks, nextAt: nextAtOf(tasks), updatedAt: now });
    if (retryIn !== null) await ctx.scheduler.runAfter(retryIn, internal.recruiterOnboarding.execute, args);
    await maybeNotify(ctx, row._id);
    return null;
  },
});

/** One task, start to end. A failure is caught and recorded so the others carry on. */
export const execute = internalAction({
  args: taskArgs,
  handler: async (ctx, args) => {
    const claimed = await ctx.runMutation(internal.recruiterOnboarding.claimTask, args);
    if (!claimed) return null;
    try {
      await ctx.runMutation(internal.recruiterOnboarding.runTask, args);
    } catch (error) {
      const words = (error as { data?: { message?: string } }).data?.message ?? (error instanceof Error ? error.message : "Something went wrong.");
      await ctx.runMutation(internal.recruiterOnboarding.taskFailed, { ...args, problem: words });
    }
    return null;
  },
});

/** Picks up work that is due or whose run died (the browser never needs to stay open). Every five minutes. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let started = 0;
    for (const status of ["in_progress", "complete"] as const) {
      const due = await ctx.db
        .query("recruiterOnboardings")
        // Settled records have no nextAt, and missing values sort before every number: start the range at 0
        // so they never fill the page ahead of work that is due.
        .withIndex("by_status_next", (q) => q.eq("status", status).gte("nextAt", 0).lte("nextAt", now))
        .take(50);
      for (const row of due) {
        if (row.nextAt === undefined) continue;
        for (const task of row.tasks) {
          const ready = ((task.state === "queued" || task.state === "retrying") && (task.nextAt ?? 0) <= now) || (task.state === "working" && (task.leaseUntil ?? 0) <= now);
          if (!ready) continue;
          await ctx.scheduler.runAfter(0, internal.recruiterOnboarding.execute, { onboardingId: row._id, key: task.key, version: task.version });
          started += 1;
        }
      }
    }
    return { started };
  },
});

/**
 * The one notice when the work has settled and the application is published: in the app for Owners and
 * Managers, and a branded email to the Owner. Sent once (`noticedVersion`); a retry or a duplicate run sends
 * nothing more. It is a Selestial service message: free, never charged as outreach.
 */
async function maybeNotify(ctx: MutationCtx, onboardingId: Id<"recruiterOnboardings">) {
  const row = await ctx.db.get(onboardingId);
  if (!row || row.status !== "complete" || row.noticedVersion !== undefined || !settled(row.tasks, row.version)) return;
  const facts = await noticeFacts(ctx, row);
  const words = readyWords(facts);
  await ctx.db.patch(row._id, { noticedVersion: row.version });
  await noticeInApp(ctx, { companyId: row.companyId, kind: "batch_finished", agent: "recruiter", headline: words.headline, summary: words.body, target: { table: "companies", id: row.companyId, label: "Recruiter", href: "/app/agents/recruiter" }, key: `recruiter_ready:${row._id}` });
  await notifyMembers(ctx, { companyId: row.companyId, event: "recruiter_ready", ref: row._id, key: "ready", also: [row.startedBy] });
}

/** The notice's facts at the moment it is written (convex/lib/notify/compose.ts). */
export const noticeContext = internalQuery({
  args: { onboardingId: v.id("recruiterOnboardings") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.onboardingId);
    return row ? noticeFacts(ctx, row) : null;
  },
});

// ── Repairing older subscribers ─────────────────────────────────────────────────────────────────

type RepairPlan = { companyId: Id<"companies">; recruiterOnly: boolean; hasRecord: boolean; roles: number; openRoles: number; forms: number; publishedForms: number; workforceAgreements: number; inboxConnected: boolean; handleSet: boolean; proposed: string[] };

/** What a repair would do for one company, from counts only: no applicant information is read or returned. */
async function repairPlanFor(ctx: QueryCtx, company: Doc<"companies">): Promise<RepairPlan | null> {
  // Older Recruiter-only subscribers: a full-platform company has Recruiter inside its own setup.
  if (verifiedPlan(company) !== "recruiter" || company.deletedAt !== undefined || company.closingAt !== undefined) return null;
  const row = await onboardingOf(ctx, company._id);
  const needs = await ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", company._id)).take(200);
  const forms = await ctx.db.query("applicationForms").withIndex("by_company_updated", (q) => q.eq("companyId", company._id)).take(100);
  const agreements = await ctx.db.query("agreements").withIndex("by_company_updated", (q) => q.eq("companyId", company._id)).take(200);
  const inboxes = await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", company._id)).take(20);
  const booking = await settingsRow(ctx, company._id);
  const openRoles = needs.filter((n) => n.status === "open" && n.publicApply).length;
  const plan: RepairPlan = {
    companyId: company._id,
    recruiterOnly: company.plan === "recruiter",
    hasRecord: Boolean(row),
    roles: needs.length,
    openRoles,
    forms: forms.filter((f) => f.archivedAt === undefined).length,
    publishedForms: forms.filter((f) => f.publishedVersion !== undefined).length,
    workforceAgreements: agreements.filter((a) => a.category === "workforce").length,
    inboxConnected: inboxes.some((i) => i.status === "connected"),
    handleSet: Boolean(booking?.handle),
    proposed: [],
  };
  if (row) return plan;
  if (openRoles && booking?.handle) plan.proposed.push("Record setup as complete: an application is already live. Nothing is asked again.");
  else {
    plan.proposed.push("Start the guided setup where it left off, with a \"Finish setting up Recruiter\" entry.");
    if (needs.length) plan.proposed.push("Use the existing role; it is not changed or republished.");
    if (!booking?.handle) plan.proposed.push("Ask for the application address in setup.");
  }
  if (!plan.workforceAgreements) plan.proposed.push("Prepare a workforce agreement draft, free.");
  else plan.proposed.push("Keep the existing workforce agreements; none is replaced.");
  return plan;
}

/** Dry run: what a repair would change, page by page. Read-only. */
export const repairReport = internalQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())), pageSize: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: Math.min(args.pageSize ?? 100, 200) });
    const plans: RepairPlan[] = [];
    for (const company of page.page) {
      const plan = await repairPlanFor(ctx, company);
      if (plan && !plan.hasRecord) plans.push(plan);
    }
    return {
      counts: { scanned: page.page.length, needRepair: plans.length, alreadyLive: plans.filter((p) => p.openRoles > 0 && p.handleSet).length, withRoles: plans.filter((p) => p.roles > 0).length, withAgreements: plans.filter((p) => p.workforceAgreements > 0).length, inboxConnected: plans.filter((p) => p.inboxConnected).length },
      plans,
      cursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/**
 * The repair itself, for the companies named, after the dry run was read. Each gets an onboarding record that
 * adopts what it already has. Published forms, open roles and existing agreements are never changed.
 * Idempotent: a company that already has a record is skipped.
 */
export const repair = internalMutation({
  args: { companyIds: v.array(v.id("companies")), apply: v.boolean() },
  handler: async (ctx, args) => {
    const results: { companyId: Id<"companies">; result: "skipped" | "would_repair" | "repaired"; complete: boolean }[] = [];
    for (const companyId of args.companyIds.slice(0, 100)) {
      const company = await ctx.db.get(companyId);
      if (!company) continue;
      const plan = await repairPlanFor(ctx, company);
      if (!plan || plan.hasRecord) {
        results.push({ companyId, result: "skipped", complete: false });
        continue;
      }
      const complete = plan.openRoles > 0 && plan.handleSet;
      if (!args.apply) {
        results.push({ companyId, result: "would_repair", complete });
        continue;
      }
      const owner = await ownerFor(ctx, { companyId, startedBy: null });
      if (!owner) {
        results.push({ companyId, result: "skipped", complete: false });
        continue;
      }
      const access = accessFor(ctx, company, owner);
      const row = await beginOnboarding(access, "repair");
      if (!row) {
        results.push({ companyId, result: "skipped", complete: false });
        continue;
      }
      const now = Date.now();
      const reached = { companyAt: now, ...(plan.roles ? { roleAt: now } : {}), ...(complete ? { inboxAt: now, publishedAt: now, completedAt: now } : {}) };
      await ctx.db.patch(row._id, { status: complete ? "complete" : "in_progress", stage: complete ? "review" : plan.roles ? "inbox" : "company", milestones: { ...row.milestones, ...reached }, noticedVersion: complete ? row.version : undefined, updatedAt: now });
      if (plan.roles) {
        await queueWork(ctx, (await ctx.db.get(row._id))!, now);
        // A company that already has workforce agreements keeps them: no extra draft is prepared (the dry run says so).
        if (plan.workforceAgreements) {
          const queued = (await ctx.db.get(row._id))!;
          const tasks = queued.tasks.map((t) => (t.key === "agreement" ? { ...t, state: "ready" as const, nextAt: undefined, leaseUntil: undefined, words: "Your existing agreements are kept", missing: [], updatedAt: now } : t));
          await ctx.db.patch(row._id, { tasks, nextAt: nextAtOf(tasks) });
        }
      }
      results.push({ companyId, result: "repaired", complete });
    }
    return results;
  },
});

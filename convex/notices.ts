/**
 * Settings › Notifications for the company, the visit's own notices, and the steps the notices schedule
 * (docs/notifications/00-architecture.md). What each notice is lives in lib/notices/catalog.ts; how it is planned, sent and
 * followed is lib/notices/engine.ts. This file is the doors.
 *
 *   Owners and Managers read and change the company's notices. Nobody changes another person's own settings here.
 *   Anyone who works a visit can see what its client and crew were told, and act on what needs a person.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { levelRow } from "./lib/notices/levels";
import { acknowledges } from "./lib/booking/definition";
import { remindUnfinished } from "./lib/booking/recovery";
import { companyMutation, managerMutation, managerQuery, ownerMutation, type MemberAccess } from "./lib/builders";
import { companySender } from "./lib/email/senders";
import { companyLetter } from "./lib/email/templates/company";
import { userError } from "./lib/errors";
import { workflowsOn } from "./lib/dispatch/coverRule";
import { byMember, recordEvent } from "./lib/events";
import { companyBrand, companyEmail, reasonFor } from "./lib/messaging/companyMail";
import { emailProvider } from "./lib/messaging/email";
import { publicIdentity, sameName, usableName } from "./lib/messaging/identity";
import { dueIn } from "./lib/messaging/planning";
import { emailGapsOf, senderGaps } from "./lib/messaging/policy";
import { rateCardAt } from "./lib/messagingBilling/rates";
import { readProfile } from "./lib/compliance/profile";
import { newConversationGaps, textingProvider } from "./lib/quo/route";
import { MANAGED, NOTICE_AUDIENCES, RULE_KEYS, RULES, ruleKeyValidator, VARIABLES, type NoticeChannel, type RuleKey, type Words } from "./lib/notices/catalog";
import { payoutsConnected } from "./lib/notices/crew";
import { EARLY_FROM_MS, EARLY_TO_MS, remindClient, reviewOverdue } from "./lib/notices/dayOf";
import { approveDraft, markTold, NOTICES_PAUSED, tryAgain } from "./lib/notices/engine";
import { raiseUnclaimed, tellOfficeOfNotice } from "./lib/notices/office";
import { noticeStateValidator, ruleChoiceValidator, wordsValidator, type RuleChoice } from "./lib/notices/schema";
import { noticeSettingsOf, noticesReleased, ruleOf, stateOf, wordsOf } from "./lib/notices/settings";
import { checkedWords, compose, estimateSms, LINK, problemsIn, SAMPLE_VARS, type Vars } from "./lib/notices/words";
import { ruleWords } from "./lib/notices/describe";
import { numberRequest } from "./lib/texting/offboarding";

const MINUTE = 60_000;
const NO_PAYOUTS = "No payout provider is connected for this company, so Selestial can't know that a payment didn't arrive.";
const STALE = "Someone else saved these notices after you opened them. Reload to see the latest, then make your change again.";

type Member = (QueryCtx | MutationCtx) & MemberAccess;

// ── The company's notices ────────────────────────────────────────────────────────────────────────

/** Published workflows of the company's own that already message clients about a visit. A visit one of them has is left to it. */
async function clientWorkflows(ctx: Member): Promise<{ id: Id<"customWorkflows">; name: string }[]> {
  if (!workflowsOn(ctx.company)) return [];
  const live = await ctx.db
    .query("customWorkflows")
    .withIndex("by_company_live_trigger", (q) => q.eq("companyId", ctx.companyId).eq("liveTrigger", "visit_booked").eq("state", "live"))
    .take(50);
  const out: { id: Id<"customWorkflows">; name: string }[] = [];
  for (const workflow of live) {
    const revision = await ctx.db
      .query("customWorkflowRevisions")
      .withIndex("by_workflow_revision", (q) => q.eq("workflowId", workflow._id).eq("revision", workflow.liveRevision ?? 0))
      .first();
    if (revision?.definition.steps.some((step) => step.kind === "action" && step.action === "care.message_client")) out.push({ id: workflow._id, name: workflow.name });
  }
  return out;
}

/** What still stops each channel, in words, before anything is turned on. Empty: it can send. */
async function channelGaps(ctx: Member): Promise<Record<NoticeChannel, string | null>> {
  const { messaging } = await readProfile(ctx, ctx.companyId);
  const sms = (await textingProvider(ctx, ctx.companyId, null)) ? (await newConversationGaps(ctx, ctx.companyId, senderGaps(messaging, "sms"))).map((gap) => gap.words) : ["Texting isn't connected."];
  const email = emailProvider() ? (await emailGapsOf(ctx, ctx.companyId, messaging)).map((gap) => gap.words) : ["Email isn't connected."];
  return { sms: sms[0] ?? null, email: email[0] ?? null };
}

/** Everything Settings › Notifications shows about the company: each notice, who sends it, when, how, and what stops it. */
export const overview = managerQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await noticeSettingsOf(ctx, ctx.companyId);
    const released = noticesReleased();
    const gaps = await channelGaps(ctx);
    const workflows = await clientWorkflows(ctx);
    const identity = await publicIdentity(ctx, ctx.company);
    // What the carriers have on file. Saving another sender name in Settings doesn't change it, so it is read from what was filed.
    const filed = usableName((await numberRequest(ctx, ctx.companyId))?.brand.displayName);
    const registeredName = filed && identity.name && !sameName(filed, identity.name) ? filed : null;
    const members = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(500)).filter((row) => row.status === "active");
    const templates = await ctx.db.query("noticeTemplates").withIndex("by_company_rule", (q) => q.eq("companyId", ctx.companyId)).take(500);
    const connected = await payoutsConnected(ctx, ctx.companyId);
    const rules = await Promise.all(
      RULE_KEYS.map(async (key) => {
        const info = RULES[key];
        const rule = ruleOf(settings, key);
        const own = templates.filter((row) => row.rule === key);
        const published = own.filter((row) => row.status === "published").sort((a, b) => b.version - a.version)[0];
        const draft = own.filter((row) => row.status === "draft").sort((a, b) => b.version - a.version)[0];
        const chosen = info.channels.filter((channel) => rule[channel]);
        const blocked = info.audience === "office" || !rule.enabled ? [] : chosen.map((channel) => gaps[channel]).filter((gap): gap is string => gap !== null);
        // Selestial never learns that a payment to a cleaner failed until a payout provider carries this company's payments.
        const unsupported = key === "pay_problem" && !connected ? NO_PAYOUTS : null;
        const state = unsupported ? "unsupported" : !rule.enabled ? "off" : !chosen.length ? "no_channel" : blocked.length === chosen.length && chosen.length ? "blocked" : "ready";
        return {
          key,
          audience: info.audience,
          label: info.label,
          trigger: info.trigger,
          channels: info.channels,
          critical: info.critical,
          marketing: info.marketing === true,
          timing: info.timing ? { ...info.timing, minutes: rule.minutes ?? info.timing.minutes, standard: info.timing.minutes } : null,
          choice: { enabled: rule.enabled, sms: rule.sms, email: rule.email, mode: rule.mode, backupId: rule.backupId },
          inherited: rule.inherited,
          notes: info.notes,
          state: state as "unsupported" | "off" | "no_channel" | "blocked" | "ready",
          blocked: unsupported ? [unsupported] : [...new Set(blocked)],
          summary: ruleWords(rule),
          approval: info.permission ? await levelRow(ctx, info.permission) : null,
          words: info.words !== undefined,
          version: published?.version ?? 0,
          draft: draft ? { version: draft.version } : null,
          overlap: info.claim === "visit.client_updates" ? workflows : [],
        };
      }),
    );
    const forms = await ctx.db.query("bookingExperiences").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(50);
    return {
      /** Whether this deployment lets companies turn them on. */
      released,
      state: settings?.state ?? "off",
      inForce: stateOf(settings),
      paused: settings?.paused ? { at: settings.paused.at, by: (await ctx.db.get(settings.paused.by))?.name ?? "Someone", reason: settings.paused.reason ?? null } : null,
      revision: settings?.revision ?? 0,
      canTurnOn: ctx.role === "owner",
      identity: { name: identity.name, source: identity.source, textingName: identity.textingName, registeredName, from: identity.name ? ((sender) => (sender.ok ? sender.from.replace(/<[^>]*>/, "").replace(/"/g, "").trim() : null))(companySender(identity.name)) : null },
      channels: gaps,
      audiences: NOTICE_AUDIENCES,
      rules,
      managed: MANAGED,
      members: members.map((row) => ({ id: row._id, name: row.name, role: row.role })),
      /** Booking forms: what each now does about its two switches, and whether that is its own choice or how it always worked. */
      forms: forms.filter((form) => form.status !== "archived").map((form) => ({ id: form._id, name: form.name, office: form.draft.behavior.notifyOfficeOnRequest, acknowledges: acknowledges(form.draft.behavior), inherited: form.draft.behavior.acknowledgeCustomer === undefined })),
    };
  },
});

async function saved(ctx: MutationCtx & MemberAccess, expectedRevision: number, change: (now: Doc<"noticeSettings"> | null) => Partial<Pick<Doc<"noticeSettings">, "state" | "paused" | "rules">>) {
  const now = await noticeSettingsOf(ctx, ctx.companyId);
  if ((now?.revision ?? 0) !== expectedRevision) throw userError(STALE, "conflict");
  const fields = { ...change(now), revision: expectedRevision + 1, updatedAt: Date.now(), updatedBy: ctx.member._id };
  if (now) await ctx.db.patch(now._id, fields);
  else await ctx.db.insert("noticeSettings", { companyId: ctx.companyId, state: "off", rules: {}, ...fields });
  return { revision: expectedRevision + 1 };
}

/** Turns the company's notices on, off, or to a preview that records who would be told and sends nothing. The Owner's alone. */
export const setState = ownerMutation({
  fullPlan: true,
  wholeCompany: true,
  args: { state: noticeStateValidator, expectedRevision: v.number() },
  handler: async (ctx, args) => {
    if (args.state === "on" && !noticesReleased()) throw userError("These notices aren't available on this account yet. You can preview who they would reach.");
    const result = await saved(ctx, args.expectedRevision, () => ({ state: args.state }));
    await recordEvent(ctx, { companyId: ctx.companyId, type: "notices.state_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { state: args.state } });
    return result;
  },
});

/** Stops everything of this kind at once. What waits keeps its place and is checked again when it is lifted. */
export const pause = managerMutation({
  wholeCompany: true,
  args: { reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = await noticeSettingsOf(ctx, ctx.companyId);
    if (now?.paused) return { revision: now.revision };
    const result = await saved(ctx, now?.revision ?? 0, () => ({ paused: { at: Date.now(), by: ctx.member._id, ...(args.reason?.trim() ? { reason: args.reason.trim().slice(0, 300) } : {}) } }));
    await recordEvent(ctx, { companyId: ctx.companyId, type: "notices.paused", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return result;
  },
});

export const resume = managerMutation({
  wholeCompany: true,
  args: {},
  handler: async (ctx) => {
    const now = await noticeSettingsOf(ctx, ctx.companyId);
    if (!now?.paused) return { revision: now?.revision ?? 0, checked: 0 };
    const result = await saved(ctx, now.revision, () => ({ paused: undefined }));
    await recordEvent(ctx, { companyId: ctx.companyId, type: "notices.resumed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    // Each waiting message is asked again whether it is still true and still wanted before it goes: nothing is replayed.
    const waiting = (await ctx.db.query("messages").withIndex("by_company_hold", (q) => q.eq("companyId", ctx.companyId).eq("holdReason", NOTICES_PAUSED)).take(1000)).filter((row) => row.status === "held");
    for (const message of waiting) {
      await ctx.db.patch(message._id, dueIn(0));
      await ctx.scheduler.runAfter(0, internal.messaging.deliver, { messageId: message._id });
    }
    return { ...result, checked: waiting.length };
  },
});

/** The company's choices for one notice. A channel this notice can't use, or a time outside its range, is refused by name. */
export const saveRule = managerMutation({
  fullPlan: true,
  wholeCompany: true,
  args: { rule: ruleKeyValidator, choice: ruleChoiceValidator, expectedRevision: v.number() },
  handler: async (ctx, args) => {
    const info = RULES[args.rule];
    const { choice } = args;
    if (choice.sms && !info.channels.includes("sms")) throw userError("This notice doesn't go by text.");
    if (choice.email && !info.channels.includes("email")) throw userError("This notice doesn't go by email.");
    if (choice.minutes !== undefined && (!info.timing || !Number.isInteger(choice.minutes) || choice.minutes < info.timing.min || choice.minutes > info.timing.max)) throw userError(info.timing ? `Choose a time from ${info.timing.min} to ${info.timing.max} minutes.` : "This notice has no time to set.");
    if (choice.backupId) {
      const member = await owned(ctx, choice.backupId);
      if (member.status !== "active") throw userError("Choose someone who is on the team.");
    }
    if (choice.enabled && args.rule === "pay_problem" && !(await payoutsConnected(ctx, ctx.companyId))) throw userError(NO_PAYOUTS);
    const clean = Object.fromEntries(Object.entries(choice).filter(([, value]) => value !== undefined)) as RuleChoice;
    const result = await saved(ctx, args.expectedRevision, (now) => ({ rules: { ...now?.rules, [args.rule]: clean } }));
    await recordEvent(ctx, { companyId: ctx.companyId, type: "notices.rule_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { rule: args.rule, enabled: clean.enabled ?? null, minutes: clean.minutes ?? null } });
    return result;
  },
});

// ── Words ────────────────────────────────────────────────────────────────────────────────────────

const SAMPLE_LINK = "https://example.com/your-private-link";

/** One notice in the company's own words, as each reader would see it. The same functions make the real one. */
async function render(ctx: Member, rule: RuleKey, words: Words) {
  const info = RULES[rule];
  const identity = await publicIdentity(ctx, ctx.company);
  const vars: Vars = { ...SAMPLE_VARS, company: identity.name ?? ctx.company.name };
  const problems = problemsIn(rule, words);
  const broken = (channel: NoticeChannel) => problems.some((problem) => (channel === "sms" ? problem.part === "sms" : problem.part !== "sms"));
  const sms = info.channels.includes("sms") && !broken("sms") ? compose(words, "sms", vars).body : null;
  let email: { subject: string; html: string; text: string } | null = null;
  if (info.channels.includes("email") && !broken("email")) {
    const filled = compose(words, "email", vars);
    const customer = info.audience === "customer";
    const brand = customer ? await companyBrand(ctx, ctx.company) : await companyBrand(ctx, ctx.company, ctx.company.name);
    const sample = customer ? { purpose: "visit_notice" as const, customerId: "sample" as Id<"customers"> } : { purpose: "crew_notice" as const, cleanerId: "sample" as Id<"cleaners"> };
    const letter = companyLetter({ brand, text: filled.body.replaceAll(LINK, SAMPLE_LINK), reason: reasonFor(sample, brand.name), action: filled.frame?.action ?? null, ...(filled.frame?.preheader ? { preheader: filled.frame.preheader } : {}), attribution: customer ? "powered" : "via" });
    email = { subject: filled.subject ?? "", html: letter.html, text: letter.text };
  }
  const card = rateCardAt(Date.now());
  return { sms: sms === null ? null : { body: sms.replaceAll(LINK, "[their private link]"), ...estimateSms(sms, card.rates.sms_out) }, email, problems };
}

/** A notice's words: what is published, a draft being written, every earlier version, and what may be named in them. */
export const template = managerQuery({
  args: { rule: ruleKeyValidator },
  handler: async (ctx, args) => {
    const info = RULES[args.rule];
    if (!info.words) return null;
    const rows = await ctx.db.query("noticeTemplates").withIndex("by_company_rule", (q) => q.eq("companyId", ctx.companyId).eq("rule", args.rule)).order("desc").take(50);
    const current = (await wordsOf(ctx, ctx.companyId, args.rule))!;
    const draft = rows.find((row) => row.status === "draft") ?? null;
    const names = new Map<string, string>();
    for (const row of rows) for (const id of [row.createdBy, row.publishedBy]) if (id && !names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "Someone");
    return {
      rule: args.rule,
      label: info.label,
      channels: info.channels,
      standard: info.words,
      current,
      draft: draft ? { version: draft.version, words: draft.words } : null,
      variables: info.variables.map((name) => ({ name, about: VARIABLES[name], required: info.required.includes(name) })),
      preview: await render(ctx, args.rule, draft?.words ?? current.words),
      versions: rows.filter((row) => row.status !== "draft").map((row) => ({ version: row.version, status: row.status, publishedAt: row.publishedAt ?? null, by: row.publishedBy ? (names.get(row.publishedBy) ?? null) : null, restoredFrom: row.restoredFrom ?? null, words: row.words })),
    };
  },
});

/** What unsaved words would look like, with everything wrong with them. Changes nothing. */
export const previewWords = managerQuery({
  args: { rule: ruleKeyValidator, words: wordsValidator },
  handler: async (ctx, args) => render(ctx, args.rule, args.words),
});

async function versionsOf(ctx: Member, rule: RuleKey) {
  return ctx.db.query("noticeTemplates").withIndex("by_company_rule", (q) => q.eq("companyId", ctx.companyId).eq("rule", rule)).order("desc").take(100);
}

/** Keeps words being written. They are used for nothing until they are published. */
export const saveWords = managerMutation({
  fullPlan: true,
  wholeCompany: true,
  args: { rule: ruleKeyValidator, words: wordsValidator, expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const words = checkedWords(args.rule, args.words);
    const rows = await versionsOf(ctx, args.rule);
    const published = rows.find((row) => row.status === "published")?.version ?? 0;
    if (published !== args.expectedVersion) throw userError("These words were published again after you opened them. Reload to see them first.", "conflict");
    const draft = rows.find((row) => row.status === "draft");
    if (draft) {
      await ctx.db.patch(draft._id, { words, createdBy: ctx.member._id, createdAt: Date.now() });
      return { version: draft.version };
    }
    const version = (rows[0]?.version ?? 0) + 1;
    await ctx.db.insert("noticeTemplates", { companyId: ctx.companyId, rule: args.rule, version, status: "draft", words, createdBy: ctx.member._id, createdAt: Date.now() });
    return { version };
  },
});

/** Publishes a draft for messages planned from now on. Messages already planned keep the words they were planned with. */
export const publishWords = ownerMutation({
  fullPlan: true,
  wholeCompany: true,
  args: { rule: ruleKeyValidator, version: v.number() },
  handler: async (ctx, args) => {
    const rows = await versionsOf(ctx, args.rule);
    const draft = rows.find((row) => row.version === args.version);
    if (!draft || draft.status !== "draft") throw userError("That draft was already published or replaced. Reload to see the latest.", "conflict");
    checkedWords(args.rule, draft.words);
    const now = Date.now();
    for (const row of rows) if (row.status === "published") await ctx.db.patch(row._id, { status: "retired" });
    await ctx.db.patch(draft._id, { status: "published", publishedAt: now, publishedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "notices.words_published", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { rule: args.rule, version: draft.version } });
    return { version: draft.version };
  },
});

/** Brings back an earlier version, or Selestial's own words (version 0), as a new version. */
export const restoreWords = ownerMutation({
  fullPlan: true,
  wholeCompany: true,
  args: { rule: ruleKeyValidator, version: v.number() },
  handler: async (ctx, args) => {
    const rows = await versionsOf(ctx, args.rule);
    const earlier = args.version === 0 ? RULES[args.rule].words : rows.find((row) => row.version === args.version && row.status !== "draft")?.words;
    if (!earlier) throw userError("That version is no longer kept.");
    const now = Date.now();
    for (const row of rows) {
      if (row.status === "published") await ctx.db.patch(row._id, { status: "retired" });
      if (row.status === "draft") await ctx.db.delete(row._id);
    }
    const version = Math.max(0, ...rows.filter((row) => row.status !== "draft").map((row) => row.version)) + 1;
    await ctx.db.insert("noticeTemplates", { companyId: ctx.companyId, rule: args.rule, version, status: "published", words: earlier, restoredFrom: args.version, createdBy: ctx.member._id, createdAt: now, publishedAt: now, publishedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "notices.words_published", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { rule: args.rule, version, restoredFrom: args.version } });
    return { version };
  },
});

/**
 * What the sender itself would hand the email or text provider for these words, taken at its last step before the provider
 * and shown back. Nothing is planned, queued, charged or sent, and nobody's address is used.
 *
 * The email is made by the sender's own function (lib/messaging/companyMail.ts), not by the preview, so the two can be
 * compared: `agrees` is whether they are the same letter.
 */
export const captureTest = managerMutation({
  wholeCompany: true,
  args: { rule: ruleKeyValidator },
  handler: async (ctx, args) => {
    const info = RULES[args.rule];
    if (!info.words) throw userError("These words are set somewhere else.");
    const row = (await versionsOf(ctx, args.rule)).find((one) => one.status === "draft");
    const words = row?.words ?? (await wordsOf(ctx, ctx.companyId, args.rule))!.words;
    const shown = await render(ctx, args.rule, words);
    if (shown.problems.length) throw userError(shown.problems[0].words);
    const identity = await publicIdentity(ctx, ctx.company);
    const vars: Vars = { ...SAMPLE_VARS, company: identity.name ?? ctx.company.name };
    let email: { from: string; to: string; subject: string; html: string; text: string } | null = null;
    let problem: string | null = null;
    if (info.channels.includes("email")) {
      const filled = compose(words, "email", vars);
      const customer = info.audience === "customer";
      const message = { companyId: ctx.companyId, purpose: customer ? "visit_notice" : "crew_notice", ...(customer ? { customerId: "sample" } : { cleanerId: "sample" }), ...(filled.frame ? { frame: filled.frame } : {}) } as unknown as Doc<"messages">;
      const made = await companyEmail(ctx, message, { fromName: identity.name ?? ctx.company.name, text: filled.body.replaceAll(LINK, SAMPLE_LINK) });
      if (made.ok) email = { from: made.from, to: "Nobody: captured before the provider", subject: filled.subject ?? "", html: made.html, text: made.text };
      else problem = made.problem;
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "notices.test_captured", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { rule: args.rule, version: row?.version ?? null } });
    return { at: Date.now(), sms: shown.sms, email, problem, agrees: (email?.html ?? null) === (shown.email?.html ?? null) && (email?.text ?? null) === (shown.email?.text ?? null) };
  },
});

// ── One visit's notices ──────────────────────────────────────────────────────────────────────────

async function actionable(ctx: MutationCtx & MemberAccess, obligationId: Id<"noticeObligations">): Promise<Doc<"noticeObligations">> {
  const row = await owned(ctx, obligationId);
  // Reached only through a record this person may open: a visit, a client or a cleaner within their branches.
  if (row.jobId) await owned(ctx, row.jobId);
  else if (row.customerId) await owned(ctx, row.customerId);
  else if (row.cleanerId) await owned(ctx, row.cleanerId);
  return row;
}

/**
 * Sends the words a person has just read. `seen` is the version on their screen: changed since, nothing goes. Like every
 * other thing an agent asks to do (convex/approvals.ts), an Owner or a Manager decides it; the office can still call and
 * mark the client as told.
 */
export const approve = managerMutation({
  fullPlan: true,
  args: { obligationId: v.id("noticeObligations"), seen: v.number() },
  handler: async (ctx, args) => {
    const result = await approveDraft(ctx, await actionable(ctx, args.obligationId), ctx.member, args.seen);
    if (!result.ok) throw userError(result.why, "conflict");
    return { state: result.obligation.state, why: result.obligation.why ?? null };
  },
});

/** They were told another way. Closes the to-do, and drops anything still waiting to go. */
export const markContacted = companyMutation({
  fullPlan: true,
  args: { obligationId: v.id("noticeObligations"), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await actionable(ctx, args.obligationId);
    if (row.state === "met" && row.override) return { state: "met" as const };
    if (row.state === "superseded") throw userError("Something newer took this one's place. Look at the visit's latest notice.");
    await markTold(ctx, row, ctx.member, args.note?.trim().slice(0, 300) || undefined);
    return { state: "met" as const };
  },
});

/** Tries again after a definite failure. While nobody knows whether the last one went, it is refused. */
export const retry = companyMutation({
  fullPlan: true,
  args: { obligationId: v.id("noticeObligations") },
  handler: async (ctx, args) => {
    const result = await tryAgain(ctx, await actionable(ctx, args.obligationId), ctx.member);
    if (!result.ok) throw userError(result.why);
    return { state: result.obligation.state };
  },
});

/** What this company's notices did lately, by outcome and reason: counts, never people. For the rollout's dry run and its monitoring. */
export const outcomes = managerQuery({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const since = Date.now() - Math.min(Math.max(args.days ?? 7, 1), 31) * 24 * 60 * MINUTE;
    const out: Record<string, Record<string, number>> = {};
    let more = false;
    for (const state of ["awaiting_approval", "pending", "sent", "delivered", "unknown", "blocked", "failed", "met", "superseded", "preview"] as const) {
      const rows = await ctx.db.query("noticeObligations").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", state).gte("updatedAt", since)).take(1000);
      if (rows.length === 1000) more = true;
      for (const row of rows) {
        const counts = (out[row.rule] ??= {});
        counts[state] = (counts[state] ?? 0) + 1;
      }
    }
    return { since, more, rules: out };
  },
});

// ── Steps the notices schedule ───────────────────────────────────────────────────────────────────

/** A draft's time to be decided has come. */
export const reviewDue = internalMutation({
  args: { obligationId: v.id("noticeObligations") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.obligationId);
    return row ? reviewOverdue(ctx, row) : null;
  },
});

/** An urgent request's time to be picked up has come. */
export const requestCheck = internalMutation({
  args: { sessionId: v.id("bookingSessions") },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    return session ? raiseUnclaimed(ctx, session) : false;
  },
});

/** Tells the office that a client may not know about a change, if that is still so. */
export const tellOffice = internalMutation({
  args: { obligationId: v.id("noticeObligations") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.obligationId);
    if (!row || (row.state !== "blocked" && row.state !== "failed" && row.state !== "unknown") || row.code === "not_chosen") return null;
    await tellOfficeOfNotice(ctx, row, "customer_notice_attention", row.rule, "unmet");
    return null;
  },
});

/** One visit's early reminder, in its own step. */
export const remind = internalMutation({
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    const company = job ? await ctx.db.get(job.companyId) : null;
    if (job && company) await remindClient(ctx, company, job, Date.now());
    return null;
  },
});

/** Visits two to four days ahead, a page at a time, for the companies that remind clients early. */
export const early = internalMutation({
  args: { now: v.number(), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!noticesReleased()) return 0;
    const running = new Set<string>();
    for (const state of ["on", "preview"] as const) for (const row of await ctx.db.query("noticeSettings").withIndex("by_state", (q) => q.eq("state", state)).take(2000)) if (!row.paused && ruleOf(row, "reminder_early").enabled) running.add(row.companyId);
    if (!running.size) return 0;
    const page = await ctx.db
      .query("jobs")
      .withIndex("by_status_start", (q) => q.eq("status", "scheduled").gt("startsAt", args.now + EARLY_FROM_MS).lt("startsAt", args.now + EARLY_TO_MS))
      .paginate({ numItems: 200, cursor: args.cursor ?? null });
    let looked = 0;
    for (const job of page.page) {
      if (!running.has(job.companyId)) continue;
      await ctx.scheduler.runAfter(0, internal.notices.remind, { jobId: job._id });
      looked += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.notices.early, { now: args.now, cursor: page.continueCursor });
    return looked;
  },
});

/** Companies that let Selestial remind people to finish a booking: one step each. */
export const remindUnfinishedBookings = internalMutation({
  args: { now: v.number() },
  handler: async (ctx, args) => {
    if (!noticesReleased()) return 0;
    const rows = await ctx.db.query("noticeSettings").withIndex("by_state", (q) => q.eq("state", "on")).take(2000);
    let companies = 0;
    for (const row of rows) {
      if (row.paused || !ruleOf(row, "booking_recovery").enabled) continue;
      await ctx.scheduler.runAfter(0, internal.notices.remindCompanyUnfinished, { companyId: row.companyId, now: args.now });
      companies += 1;
    }
    return companies;
  },
});

export const remindCompanyUnfinished = internalMutation({
  args: { companyId: v.id("companies"), now: v.number() },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    const settings = await noticeSettingsOf(ctx, args.companyId);
    const rule = ruleOf(settings, "booking_recovery");
    if (!company || company.suspendedAt || company.closingAt !== undefined || stateOf(settings) !== "on" || settings?.paused || !rule.enabled) return 0;
    return remindUnfinished(ctx, company, rule.minutes ?? 240, args.now);
  },
});

/**
 * Gives every booking form's working copy the two switches it always had in effect, a page at a time. Published versions are
 * never edited: they are read the same way whether or not this has run. Running it again changes nothing.
 *
 *   npx convex run notices:migrateForms '{"dryRun":true}'
 */
export const migrateForms = internalMutation({
  args: { dryRun: v.boolean(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("bookingExperiences").paginate({ cursor: args.cursor ?? null, numItems: 200 });
    let changed = 0;
    let silent = 0;
    for (const form of page.page) {
      if (form.draft.behavior.acknowledgeCustomer !== undefined) continue;
      changed += 1;
      const value = acknowledges(form.draft.behavior);
      if (!value) silent += 1;
      if (!args.dryRun) await ctx.db.patch(form._id, { draft: { ...form.draft, behavior: { ...form.draft.behavior, acknowledgeCustomer: value } } });
    }
    if (!page.isDone && !args.dryRun) await ctx.scheduler.runAfter(0, internal.notices.migrateForms, { dryRun: false, cursor: page.continueCursor });
    return { read: page.page.length, changed, staySilent: silent, done: page.isDone, cursor: page.isDone ? null : page.continueCursor };
  },
});

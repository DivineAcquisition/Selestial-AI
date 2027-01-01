/**
 * Communications, Dispatch and Knowledge settings as shared actions (lib/actions/contract.ts; docs/chat/configuration-actions.md,
 * Phase 5). Each takes effect for real people as soon as it is saved, so each is live: the person approves its exact
 * preview (before → after, who it reaches) in chat or in a plan, and the save is checked again at that moment.
 *
 * Each calls the function the workspace's own screen calls, so its checks and its history apply unchanged:
 *   - messaging rules (quiet hours, weekly limits, sender name): lib/compliance/profile.ts, as compliance.updateMessaging;
 *   - business email team names and signature: managedEmail.ts emailIdentityPatch, as managedEmail.update;
 *   - Dispatch timing, reminders and escalation: dispatchOps.ts saveDispatchRules, as dispatchOps.setRules (with its history);
 *   - approving company knowledge: lib/knowledge/store.ts approveVersion, as knowledgeBase.approve.
 *
 * Left out on purpose: the texting number and from address (they reset carrier registration and verification), reply
 * routing and senders (verified domains), the sending limit (a staff ceiling), and crew pay (pay is never set from chat).
 * Each is also offered to the agent whose lane it is (Customer Care: messaging rules, email names and signature, and
 * knowledge; Dispatch: its rules), only when a person asks in that agent's chat, as that person, and always held for
 * approval of the exact preview (agents/tools/configuration.ts).
 */
import type { Doc } from "../../_generated/dataModel";
import { saveDispatchRules } from "../../dispatchOps";
import { emailIdentityPatch } from "../../managedEmail";
import { stableHash, type Field } from "../chat/fields";
import { frequency as checkedFrequency, quietHours as checkedQuietHours, readProfile, writeProfile } from "../compliance/profile";
import { checkedPolicy, dispatchPolicy, POLICY_LIMITS, type DispatchPolicy } from "../dispatch/policy";
import { checkedSettings, dispatchSettings, type DispatchSettings } from "../dispatch/settings";
import { settingsOf as emailSettingsOf } from "../email/managed";
import { byMember, recordEvent } from "../events";
import { approveVersion, canApprove, canRead, versionOf } from "../knowledge/store";
import { optionalText } from "../text";
import { asMemberAccess, defineAction, errorWords, type ActionCtx, type AppAction, type Effects } from "./contract";

const settingsEffects = (affects: string[], becomesPublic = false): Effects => ({ becomesPublic, sendsMessages: false, spendsMoney: false, affects, irreversible: [] });

/** A business error's words, for a preview that runs the same checks as the save. */
function check<T>(run: () => T): { ok: true; value: T } | { ok: false; why: string } {
  try {
    return { ok: true, value: run() };
  } catch (error) {
    return { ok: false, why: errorWords(error, "That value isn't allowed.") };
  }
}

const shown = (value: unknown) => (value === undefined || value === null || value === "" ? "not set" : String(value));
const changeLine = (label: string, before: unknown, after: unknown) => `${label}: ${shown(before)} → ${shown(after)}`;

// ── Messaging rules ─────────────────────────────────────────────────────────────────────────────────

type Messaging = Awaited<ReturnType<typeof readProfile>>["messaging"];

function nextMessaging(current: Messaging, input: Record<string, unknown>): Messaging {
  const next = { ...current };
  if (input.senderName !== undefined) next.senderName = optionalText(String(input.senderName), "The sender name", 60);
  if (input.quietHoursOff === true) next.quietHours = null;
  else if (input.quietHours !== undefined) next.quietHours = checkedQuietHours(input.quietHours as { start: string; end: string; appliesToOperational: boolean });
  if (input.marketingPerWeek !== undefined || input.recruitingPerWeek !== undefined) {
    next.frequency = checkedFrequency({
      marketingPerWeek: input.marketingPerWeek === undefined ? current.frequency.marketingPerWeek : Number(input.marketingPerWeek),
      recruitingPerWeek: input.recruitingPerWeek === undefined ? current.frequency.recruitingPerWeek : Number(input.recruitingPerWeek),
    });
  }
  return next;
}

const quietWords = (quiet: Messaging["quietHours"]) => (quiet ? `${quiet.start} to ${quiet.end}${quiet.appliesToOperational ? ", visit and job messages too" : ", marketing and recruiting only"}` : "off");

export const SET_MESSAGING_RULES = defineAction({
  id: "communications.messaging_rules",
  tool: "set_messaging_rules",
  domain: "communications",
  label: "Saving the messaging rules",
  description:
    "Change the company's messaging rules: quiet hours (no texts or emails in that window, on the company's clock), the most marketing and recruiting messages one person gets a week, and the sender name. Only the Owner; it applies to every message from the moment it is approved, so the Owner approves the exact before → after first. Use only values the Owner gave. The texting number and from address are changed in Settings › Email & texting, not here.",
  input: {
    type: "object",
    properties: {
      quietHours: {
        type: "object",
        optional: true,
        description: "Quiet hours as HH:MM on the company's clock; the window may run past midnight (21:00 to 08:00).",
        properties: {
          start: { type: "string", max: 5 },
          end: { type: "string", max: 5 },
          appliesToOperational: { type: "boolean", description: "Also hold visit and job messages (reminders, arrival texts) in quiet hours." },
        },
      },
      quietHoursOff: { type: "boolean", optional: true, description: "Turn quiet hours off." },
      marketingPerWeek: { type: "number", integer: true, optional: true, min: 0, max: 50 },
      recruitingPerWeek: { type: "number", integer: true, optional: true, min: 0, max: 50 },
      senderName: { type: "string", optional: true, max: 60, description: "The name messages are sent as." },
    },
  },
  minimumRole: "owner",
  entitlement: null,
  agents: ["customer-care"],
  catalogAction: "care.configure",
  companyChat: true,
  connections: [],
  risk: "live",
  approval: "exact_preview",
  idempotency: "request_and_input",
  reversal: "Change them back in Settings › Email & texting or ask again; messages already sent stay sent.",
  scope: () => "messaging",
  revision: async (ctx) => {
    const { messaging } = await readProfile(ctx, ctx.company._id);
    return stableHash({ quiet: messaging.quietHours, frequency: messaging.frequency, sender: messaging.senderName ?? null });
  },
  preview: async (ctx, input) => {
    const { messaging } = await readProfile(ctx, ctx.company._id);
    const next = check(() => nextMessaging(messaging, input));
    if (!next.ok) return next;
    const after = next.value;
    const lines = [
      ...(quietWords(after.quietHours) !== quietWords(messaging.quietHours) ? [changeLine("Quiet hours", quietWords(messaging.quietHours), quietWords(after.quietHours))] : []),
      ...(after.frequency.marketingPerWeek !== messaging.frequency.marketingPerWeek ? [changeLine("Marketing messages a week, at most", messaging.frequency.marketingPerWeek, after.frequency.marketingPerWeek)] : []),
      ...(after.frequency.recruitingPerWeek !== messaging.frequency.recruitingPerWeek ? [changeLine("Recruiting messages a week, at most", messaging.frequency.recruitingPerWeek, after.frequency.recruitingPerWeek)] : []),
      ...(input.senderName !== undefined && after.senderName !== messaging.senderName ? [changeLine("Sender name", messaging.senderName, after.senderName)] : []),
    ];
    if (!lines.length) return { ok: false, why: "That is how the messaging rules are already set. Nothing would change." };
    return {
      ok: true,
      preview: {
        summary: "Change the messaging rules",
        lines: [...lines, "It applies to every text and email Selestial sends for the company from the moment you approve; messages already sent stay sent."],
        effects: settingsEffects(["Texts and emails to customers, cleaners and applicants"]),
        bindsTo: stableHash({ before: messaging, after }),
      },
    };
  },
  execute: async (ctx, input) => {
    const { messaging } = await readProfile(ctx, ctx.company._id);
    const next = check(() => nextMessaging(messaging, input));
    if (!next.ok) return { ok: false, why: next.why };
    const id = await writeProfile(ctx, ctx.company._id, { messaging: next.value });
    await recordEvent(ctx, { companyId: ctx.company._id, type: "compliance.messaging_updated", actor: byMember(asMemberAccess(ctx)), subject: { table: "complianceProfiles", id }, data: { via: "chat" } });
    return { ok: true, summary: "Saved the messaging rules", data: { quietHours: next.value.quietHours, frequency: next.value.frequency, senderName: next.value.senderName ?? null }, link: { href: "/app/settings/compliance", label: "Open compliance settings" } };
  },
  verify: async (ctx, _input, result) => {
    const { messaging } = await readProfile(ctx, ctx.company._id);
    const same = stableHash({ q: messaging.quietHours, f: messaging.frequency, s: messaging.senderName ?? null }) === stableHash({ q: result.data.quietHours, f: result.data.frequency, s: result.data.senderName });
    return same ? { ok: true, detail: "The saved rules match." } : { ok: false, detail: "The saved rules differ from what was approved." };
  },
});

// ── Business email names and signature ──────────────────────────────────────────────────────────────

export const SET_EMAIL_IDENTITY = defineAction({
  id: "communications.email_identity",
  tool: "set_email_names_and_signature",
  domain: "communications",
  label: "Saving the email names and signature",
  description:
    "Change how the company's business email reads: the hiring team's and the main team's display names, and the plain-text signature under every email. Only the Owner, from the exact before → after. A blank name goes back to the default. Never invent a title, a license number or a claim for the signature: use the Owner's words.",
  input: {
    type: "object",
    properties: {
      hiringName: { type: "string", optional: true, max: 30, description: "How the hiring team's emails are signed off as sender, for example 'Alpha Cleaning Careers'." },
      teamName: { type: "string", optional: true, max: 30, description: "How the main team's emails read as sender." },
      signature: { type: "string", optional: true, max: 400, description: "Plain text, no HTML." },
    },
  },
  minimumRole: "owner",
  entitlement: null,
  agents: ["customer-care"],
  catalogAction: "care.configure",
  companyChat: true,
  connections: [],
  risk: "live",
  approval: "exact_preview",
  idempotency: "request_and_input",
  reversal: "Change them back in Settings › Email & texting or ask again; emails already sent keep what they said.",
  scope: () => "email",
  revision: async (ctx) => {
    const settings = await emailSettingsOf(ctx, ctx.company._id);
    return settings ? stableHash({ labels: settings.labels ?? {}, signature: settings.signature ?? null, at: settings.updatedAt ?? null }) : null;
  },
  preview: async (ctx, input) => {
    const settings = await emailSettingsOf(ctx, ctx.company._id);
    if (!settings) return { ok: false, why: "Business email isn't turned on yet. The Owner can turn it on here with turn_on_business_email." };
    const next = check(() => emailIdentityPatch(settings, identityArgs(input)));
    if (!next.ok) return next;
    const labels = next.value.patch.labels ?? settings.labels ?? {};
    const signature = "signature" in next.value.patch ? next.value.patch.signature : settings.signature;
    const lines = [
      ...(input.hiringName !== undefined && labels.hiring !== settings.labels?.hiring ? [changeLine("Hiring team name", settings.labels?.hiring ?? "the default", labels.hiring ?? "the default")] : []),
      ...(input.teamName !== undefined && labels.team !== settings.labels?.team ? [changeLine("Main team name", settings.labels?.team ?? "the default", labels.team ?? "the default")] : []),
      ...(input.signature !== undefined && signature !== settings.signature ? [`Signature before: ${shown(settings.signature)}`, `Signature after: ${shown(signature)}`] : []),
    ];
    if (!lines.length) return { ok: false, why: "That is how email already reads. Nothing would change." };
    return {
      ok: true,
      preview: {
        summary: "Change the business email names and signature",
        lines: [...lines, "Every email sent after you approve uses it; emails already sent keep what they said."],
        effects: settingsEffects(["Business emails to customers and applicants"], true),
        bindsTo: stableHash({ settings: settings._id, before: { labels: settings.labels ?? {}, signature: settings.signature ?? null }, after: { labels, signature: signature ?? null } }),
      },
    };
  },
  execute: async (ctx, input) => {
    const settings = await emailSettingsOf(ctx, ctx.company._id);
    if (!settings) return { ok: false, why: "Business email isn't turned on yet." };
    const next = check(() => emailIdentityPatch(settings, identityArgs(input)));
    if (!next.ok) return { ok: false, why: next.why };
    await ctx.db.patch(settings._id, { ...next.value.patch, updatedAt: Date.now(), updatedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.company._id, type: "email.settings_changed", actor: byMember(asMemberAccess(ctx)), subject: { table: "emailSettings", id: settings._id }, data: { changed: next.value.changed.join(","), via: "chat" } });
    const saved = (await ctx.db.get(settings._id))!;
    return { ok: true, summary: "Saved the email names and signature", data: { labels: saved.labels ?? {}, signature: saved.signature ?? null }, link: { href: "/app/settings/messaging", label: "Open messaging settings" } };
  },
  verify: async (ctx, _input, result) => {
    const settings = await emailSettingsOf(ctx, ctx.company._id);
    return settings && stableHash({ l: settings.labels ?? {}, s: settings.signature ?? null }) === stableHash({ l: result.data.labels, s: result.data.signature }) ? { ok: true, detail: "Saved as approved." } : { ok: false, detail: "The saved names or signature differ." };
  },
});

function identityArgs(input: Record<string, unknown>): { labels?: { hiring?: string; team?: string }; signature?: string } {
  const labels = {
    ...(input.hiringName !== undefined ? { hiring: String(input.hiringName) } : {}),
    ...(input.teamName !== undefined ? { team: String(input.teamName) } : {}),
  };
  return { ...(Object.keys(labels).length ? { labels } : {}), ...(input.signature !== undefined ? { signature: String(input.signature) } : {}) };
}

// ── Dispatch rules ──────────────────────────────────────────────────────────────────────────────────

const SETTING_WORDS: Record<keyof DispatchSettings, string> = {
  offerWindowMinutes: "Minutes a cleaner has to answer an offer",
  travelBufferMinutes: "Minutes kept between two jobs",
  lookAheadDays: "Days ahead Dispatch fills",
};

/** The policy fields chat may change: timing, reminders, escalation, photos. Never crew pay. */
const POLICY_KEYS = ["broadcastEnabled", "broadcastSize", "backupOfferWindowMinutes", "reminderLeadMinutes", "contactAfterMinutes", "alertAfterMinutes", "noShowAfterMinutes", "jobAccessGraceHours", "beforePhotosRequired", "afterPhotosRequired", "sendBeforePhotoLink"] as const;
type PolicyKey = (typeof POLICY_KEYS)[number];

const POLICY_WORDS: Record<PolicyKey, string> = {
  broadcastEnabled: "Offer an open slot to several cleaners at once",
  broadcastSize: POLICY_LIMITS.broadcastSize.label,
  backupOfferWindowMinutes: POLICY_LIMITS.backupOfferWindowMinutes.label,
  reminderLeadMinutes: POLICY_LIMITS.reminderLeadMinutes.label,
  contactAfterMinutes: POLICY_LIMITS.contactAfterMinutes.label,
  alertAfterMinutes: POLICY_LIMITS.alertAfterMinutes.label,
  noShowAfterMinutes: POLICY_LIMITS.noShowAfterMinutes.label,
  jobAccessGraceHours: POLICY_LIMITS.jobAccessGraceHours.label,
  beforePhotosRequired: POLICY_LIMITS.beforePhotosRequired.label,
  afterPhotosRequired: POLICY_LIMITS.afterPhotosRequired.label,
  sendBeforePhotoLink: "Text the before-photo link after check-in",
};

const whole = (description: string): Field => ({ type: "number", integer: true, optional: true, description });

function dispatchChange(company: Doc<"companies">, input: Record<string, unknown>) {
  const current = dispatchSettings(company);
  const settingsGiven = (Object.keys(SETTING_WORDS) as (keyof DispatchSettings)[]).some((key) => input[key] !== undefined);
  const settings = settingsGiven ? checkedSettings({ ...current, ...Object.fromEntries((Object.keys(SETTING_WORDS) as (keyof DispatchSettings)[]).filter((key) => input[key] !== undefined).map((key) => [key, Number(input[key])])) }) : undefined;
  const policyInput: Partial<DispatchPolicy> = Object.fromEntries(POLICY_KEYS.filter((key) => input[key] !== undefined).map((key) => [key, input[key]]));
  const policy = Object.keys(policyInput).length ? policyInput : undefined;
  if (policy) checkedPolicy(company.dispatchPolicy, policy);
  return { current, settings, policy };
}

function dispatchLines(company: Doc<"companies">, change: ReturnType<typeof dispatchChange>): string[] {
  const lines: string[] = [];
  if (change.settings) for (const key of Object.keys(SETTING_WORDS) as (keyof DispatchSettings)[]) if (change.settings[key] !== change.current[key]) lines.push(changeLine(SETTING_WORDS[key], change.current[key], change.settings[key]));
  const before = dispatchPolicy(company);
  if (change.policy) for (const key of POLICY_KEYS) if (change.policy[key] !== undefined && change.policy[key] !== before[key]) lines.push(changeLine(POLICY_WORDS[key], before[key] === true ? "on" : before[key] === false ? "off" : before[key], change.policy[key] === true ? "on" : change.policy[key] === false ? "off" : change.policy[key]));
  return lines;
}

export const SET_DISPATCH_RULES = defineAction({
  id: "dispatch.rules",
  tool: "set_dispatch_rules",
  domain: "dispatch",
  label: "Saving Dispatch's rules",
  description:
    "Change how Dispatch works: how long a cleaner has to answer an offer, the time kept between jobs, how far ahead it fills, backup offers to several cleaners at once, when the visit reminder goes out, and the check-in escalation (ask the cleaner, then alert the operator, then a no-show, each wait at least as long as the one before), plus required photos. Only the Owner, from the exact before → after. Crew pay is never changed here. Use only values the Owner gave.",
  input: {
    type: "object",
    properties: {
      offerWindowMinutes: whole("Minutes a cleaner has to answer an offer, 15 to 2880."),
      travelBufferMinutes: whole("Minutes kept between two jobs, 0 to 240."),
      lookAheadDays: whole("Days ahead Dispatch fills, 1 to 30."),
      broadcastEnabled: { type: "boolean", optional: true },
      broadcastSize: whole("Cleaners asked at once, 2 to 10."),
      backupOfferWindowMinutes: whole("Minutes to answer a backup offer, 5 to 240."),
      reminderLeadMinutes: whole("Minutes before the start that the cleaner's reminder goes out, 15 to 2880."),
      contactAfterMinutes: whole("Minutes after the arrival window with no check-in before the cleaner is asked, 0 to 240."),
      alertAfterMinutes: whole("Minutes before the operator is alerted, 0 to 240."),
      noShowAfterMinutes: whole("Minutes before a no-show can be declared, 5 to 480."),
      jobAccessGraceHours: whole("Hours the job link works after the job ends, 1 to 168."),
      beforePhotosRequired: whole("Before photos required, 0 to 20."),
      afterPhotosRequired: whole("After photos required, 0 to 20."),
      sendBeforePhotoLink: { type: "boolean", optional: true },
    },
  },
  minimumRole: "owner",
  entitlement: null,
  fullPlan: true,
  agents: ["dispatch"],
  catalogAction: "dispatch.configure",
  companyChat: true,
  connections: [],
  risk: "live",
  approval: "exact_preview",
  idempotency: "request_and_input",
  reversal: "Change them back in the Dispatch playbook; the earlier values are kept in its history. Offers and reminders already sent stay sent.",
  scope: () => "rules",
  revision: async (ctx) => {
    const company = (await ctx.db.get(ctx.company._id))!;
    return stableHash({ settings: company.dispatch ?? null, policy: company.dispatchPolicy ?? null });
  },
  preview: async (ctx, input) => {
    const company = (await ctx.db.get(ctx.company._id))!;
    const change = check(() => dispatchChange(company, input));
    if (!change.ok) return change;
    const lines = dispatchLines(company, change.value);
    if (!lines.length) return { ok: false, why: "That is how Dispatch is already set. Nothing would change." };
    return {
      ok: true,
      preview: {
        summary: "Change Dispatch's rules",
        lines: [...lines, ...(company.residentialPlaybook?.on ? ["Visits at homes follow your Residential playbook for anything it sets, so this changes only the rest."] : []), "It applies to offers, reminders and check-in follow-ups from the moment you approve; nothing already sent is changed."],
        effects: settingsEffects(["Offers and reminders to cleaners", "Check-in follow-ups and alerts"]),
        bindsTo: stableHash({ before: { settings: company.dispatch ?? null, policy: company.dispatchPolicy ?? null }, settings: change.value.settings ?? null, policy: change.value.policy ?? null }),
      },
    };
  },
  execute: async (ctx, input) => {
    const company = (await ctx.db.get(ctx.company._id))!;
    const change = check(() => dispatchChange(company, input));
    if (!change.ok) return { ok: false, why: change.why };
    try {
      await saveDispatchRules(asMemberAccess({ ...ctx, company } as ActionCtx), { ...(change.value.settings ? { settings: change.value.settings } : {}), ...(change.value.policy ? { policy: change.value.policy } : {}) });
    } catch (error) {
      return { ok: false, why: errorWords(error, "Dispatch's rules could not be saved.") };
    }
    const saved = (await ctx.db.get(ctx.company._id))!;
    return { ok: true, summary: "Saved Dispatch's rules", data: { settings: dispatchSettings(saved), policy: Object.fromEntries(POLICY_KEYS.map((key) => [key, dispatchPolicy(saved)[key]])) }, link: { href: "/app/agents/dispatch/playbook", label: "Open the Dispatch playbook" } };
  },
  verify: async (ctx, input) => {
    const saved = (await ctx.db.get(ctx.company._id))!;
    const settings = dispatchSettings(saved);
    const policy = dispatchPolicy(saved);
    const wrong = [
      ...(Object.keys(SETTING_WORDS) as (keyof DispatchSettings)[]).filter((key) => input[key] !== undefined && settings[key] !== Number(input[key])),
      ...POLICY_KEYS.filter((key) => input[key] !== undefined && policy[key] !== input[key]),
    ];
    return wrong.length ? { ok: false, detail: `Saved differently: ${wrong.join(", ")}.` } : { ok: true, detail: "Every value was saved as approved." };
  },
});

// ── Company knowledge ───────────────────────────────────────────────────────────────────────────────

async function entryOf(ctx: ActionCtx, ref: unknown): Promise<Doc<"knowledgeEntries"> | null> {
  const id = ctx.db.normalizeId("knowledgeEntries", String(ref ?? "").trim());
  const entry = id ? await ctx.db.get(id) : null;
  return entry && entry.companyId === ctx.company._id && canRead(ctx.role, entry.access) ? entry : null;
}

/** The version waiting for a decision: the one asked for, or the pending one. */
async function waitingVersion(ctx: ActionCtx, entry: Doc<"knowledgeEntries">, asked: unknown) {
  const number = asked !== undefined ? Number(asked) : (entry.pendingVersion ?? entry.latestVersion);
  return versionOf(ctx, entry, number);
}

const READER_WORDS: Record<string, string> = { chat: "Company Chat", sales: "Sales", recruiter: "Recruiter", dispatch: "Dispatch", retention: "Retention", quality: "Quality", "customer-care": "Customer Care", marketing: "Marketing" };

export const APPROVE_KNOWLEDGE = defineAction({
  id: "knowledge.approve",
  tool: "approve_company_knowledge",
  domain: "knowledge",
  label: "Approving company knowledge",
  description:
    "Approve a version of a company knowledge entry so Selestial's agents use it (and, for an entry marked for outside use, so it can shape words to customers, applicants or cleaners). Owners and Managers; Owner-only entries need the Owner. The person approves the exact words first. Use list_knowledge_reviews for the entry ids. Entries with [FILL IN] are refused.",
  input: {
    type: "object",
    properties: {
      entry: { type: "string", max: 64, description: "The entry's id, from list_knowledge_reviews." },
      version: { type: "number", integer: true, optional: true, description: "The version to approve. Leave out for the one waiting for review." },
      note: { type: "string", optional: true, max: 600 },
    },
  },
  minimumRole: "manager",
  entitlement: null,
  fullPlan: true,
  agents: ["customer-care"],
  catalogAction: "care.configure",
  companyChat: true,
  connections: [],
  risk: "live",
  approval: "exact_preview",
  idempotency: "request_and_input",
  reversal: "Archive it, or approve an earlier wording again, in Company Knowledge. Answers already given stay as they were.",
  scope: (input) => `entry:${String(input.entry ?? "").trim()}`,
  revision: async (ctx, input) => {
    const entry = await entryOf(ctx, input.entry);
    if (!entry) return null;
    const version = await waitingVersion(ctx, entry, input.version);
    return stableHash({ latest: entry.latestVersion, live: entry.liveVersion ?? null, status: entry.status, version: version?.version ?? null, revision: version?.revision ?? null, state: version?.state ?? null });
  },
  preview: async (ctx, input) => {
    const entry = await entryOf(ctx, input.entry);
    if (!entry) return { ok: false, why: "No knowledge entry with that id. Use list_knowledge_reviews." };
    if (!canApprove(ctx.role, entry.access)) return { ok: false, why: entry.access === "owner" ? "Only the Owner approves Owner-only knowledge." : "Owners and Managers approve knowledge." };
    if (entry.status === "archived") return { ok: false, why: "This entry is archived. Restore it in Company Knowledge first." };
    const version = await waitingVersion(ctx, entry, input.version);
    if (!version) return { ok: false, why: "That version doesn't exist." };
    if (version.state !== "draft" && version.state !== "in_review") return { ok: false, why: `Version ${version.version} was already ${version.state}.` };
    if (!version.body.trim()) return { ok: false, why: "This version has no text yet." };
    if (/\[FILL IN/i.test(`${version.title} ${version.summary} ${version.body}`)) return { ok: false, why: "Every [FILL IN] has to be replaced with the company's own details before it is approved. A template is a starting point, not your policy." };
    const live = entry.liveVersion ? await versionOf(ctx, entry, entry.liveVersion) : null;
    const readers = entry.agents.map((agent) => READER_WORDS[agent] ?? agent).join(", ") || "no agent";
    const body = version.body.length > 900 ? `${version.body.slice(0, 900)}…` : version.body;
    return {
      ok: true,
      preview: {
        summary: `Approve "${version.title}" (version ${version.version})`,
        lines: [
          live ? `Replaces version ${live.version}, which agents use now.` : "Nothing is approved for this entry yet.",
          ...(version.summary ? [`Summary: ${version.summary}`] : []),
          `Text: ${body}`,
          `Used by: ${readers}.`,
          entry.external ? "Marked for outside use: it may shape words sent to customers, applicants or cleaners." : "Internal: it guides agents and isn't quoted to people outside the company.",
          ...(version.notes?.conflicts.length ? version.notes.conflicts.map((conflict) => `Possible conflict: ${conflict}`) : []),
          ...(version.notes?.missing.length ? version.notes.missing.map((missing) => `Missing: ${missing}`) : []),
        ],
        effects: settingsEffects([`Answers from ${readers}`], entry.external),
        bindsTo: stableHash({ entry: entry._id, version: version.version, revision: version.revision, live: entry.liveVersion ?? null, note: input.note ?? "" }),
      },
    };
  },
  execute: async (ctx, input) => {
    const entry = await entryOf(ctx, input.entry);
    if (!entry) return { ok: false, why: "No knowledge entry with that id." };
    if (!canApprove(ctx.role, entry.access)) return { ok: false, why: entry.access === "owner" ? "Only the Owner approves Owner-only knowledge." : "Owners and Managers approve knowledge." };
    const version = await waitingVersion(ctx, entry, input.version);
    if (!version) return { ok: false, why: "That version doesn't exist." };
    try {
      await approveVersion(ctx, entry, version.version, { decidedBy: ctx.member._id, actor: byMember(asMemberAccess(ctx)), ...(input.note ? { note: String(input.note).slice(0, 600) } : {}) });
    } catch (error) {
      return { ok: false, why: errorWords(error, "It could not be approved.") };
    }
    return { ok: true, summary: `Approved "${version.title}"`, data: { entryId: entry._id, version: version.version }, link: { href: `/app/knowledge/${entry._id}`, label: "Open in Company Knowledge" } };
  },
  verify: async (ctx, _input, result) => {
    const entry = await ctx.db.get(result.data.entryId as Doc<"knowledgeEntries">["_id"]);
    return entry?.liveVersion === result.data.version ? { ok: true, detail: `Version ${String(result.data.version)} is what agents use now.` } : { ok: false, detail: "Another version is live." };
  },
});

export const LIST_KNOWLEDGE_REVIEWS = defineAction({
  id: "knowledge.list_reviews",
  tool: "list_knowledge_reviews",
  domain: "knowledge",
  label: "Reading knowledge waiting for review",
  description: "Company knowledge entries with a version waiting for review: ids, titles, versions, who may approve them. Read only.",
  input: { type: "object", properties: {} },
  minimumRole: "manager",
  entitlement: null,
  agents: ["customer-care"],
  companyChat: true,
  connections: [],
  risk: "read",
  approval: "none",
  idempotency: "request_and_input",
  reversal: "Nothing to undo: it only reads.",
  execute: async (ctx) => {
    const rows = [
      ...(await ctx.db
        .query("knowledgeEntries")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", "in_review"))
        .take(100)),
      ...(await ctx.db
        .query("knowledgeEntries")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", "approved"))
        .take(300)).filter((row) => row.pendingVersion !== undefined),
    ].filter((row) => canRead(ctx.role, row.access));
    const entries = rows.map((row) => ({ id: row._id, title: row.title, version: row.pendingVersion ?? row.latestVersion, liveVersion: row.liveVersion ?? null, external: row.external, approver: row.access === "owner" ? "Owner" : "Owner or Manager", youMayApprove: canApprove(ctx.role, row.access) }));
    return { ok: true, summary: entries.length ? `${entries.length} waiting for review` : "Nothing is waiting for review", data: { entries } };
  },
});

export const COMMUNICATION_ACTIONS: readonly AppAction[] = [SET_MESSAGING_RULES, SET_EMAIL_IDENTITY];
export const DISPATCH_ACTIONS: readonly AppAction[] = [SET_DISPATCH_RULES];
export const KNOWLEDGE_ACTIONS: readonly AppAction[] = [APPROVE_KNOWLEDGE, LIST_KNOWLEDGE_REVIEWS];

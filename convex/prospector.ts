/**
 * Prospector's workspace and its Owner's decisions (docs/prospector/02-architecture.md).
 *
 * Onboarding is Prospector's own: general Selestial onboarding never authorizes outreach. The Owner confirms the
 * targets, the permission to write and the monthly credit limit here, and that confirmation starts one bounded
 * research batch. Everything after it is adjusted under Adjust strategy, where a change that widens targeting,
 * spending or sending is previewed and confirmed by the Owner first.
 */
import { v, type ObjectType } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { companyQuery, managerMutation, ownerMutation } from "./lib/builders";
import { applyPolicy, LEVEL_WORDS, policyOf } from "./lib/controls/policy";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { agentState, outreachState, requireWorkspace, workspaceState } from "./lib/prospector/access";
import { allowanceOf, mailboxView, outreachMailboxOf } from "./lib/prospector/mailbox";
import { spendOf } from "./lib/prospector/credits";
import { enqueueRun, wakeBlocked } from "./lib/prospector/runs";
import {
  areaWords,
  cleanCustom,
  cleanLimits,
  cleanTargets,
  draftRow,
  settingsOf,
  strategyHash,
  strategySentence,
  suggestionsFor,
  targetLabel,
  widenings,
  type Scope,
} from "./lib/prospector/settings";
import { customSegmentValidator, MODE_WORDS, modeValidator, PROGRESS_WORDS, roleValidator, SEGMENT_DEFS, SEGMENTS, STAGE_WORDS, type Stage } from "./lib/prospector/spec";
import { businessSettingsOf, coverageConfig, hasCoverageConfig } from "./lib/prospector/area";
import { walkthroughsBooked } from "./lib/prospector/outcomes";
import { providerViews } from "./lib/prospector/providers/index";

type Ctx = QueryCtx | MutationCtx;

/** The actions whose level the Owner's confirmation sets (decision 7). Research, contact finding and the handoff start as the catalog says. */
const OUTREACH_ACTIONS = ["prospector.send_outreach", "prospector.send_follow_up", "prospector.reply_and_qualify"] as const;

const limitsValidator = v.object({
  monthlyCreditCap: v.number(),
  firstBatch: v.number(),
  dailyNew: v.number(),
  dailyNewAfterRamp: v.number(),
  followUps: v.number(),
  followUpDays: v.array(v.number()),
  coolDownDays: v.number(),
  sendStartHour: v.number(),
  sendEndHour: v.number(),
});

const strategyArgs = {
  mode: modeValidator,
  targets: v.array(v.string()),
  customSegments: v.array(customSegmentValidator),
  roles: v.array(roleValidator),
  serviceIds: v.array(v.id("services")),
  claims: v.array(v.string()),
  excludedPostalCodes: v.array(v.string()),
  minEmployees: v.optional(v.number()),
  maxEmployees: v.optional(v.number()),
  limits: limitsValidator,
  senderName: v.string(),
  postalAddress: v.string(),
  sources: v.object({ hunter: v.boolean(), apollo: v.boolean(), dataAxle: v.boolean() }),
};

const line = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);
const zip = (value: string) => value.replace(/[^0-9]/g, "").slice(0, 5);

async function serviceNames(ctx: Ctx, companyId: Id<"companies">, ids: readonly Id<"services">[]): Promise<string[]> {
  const out: string[] = [];
  for (const id of ids.slice(0, 20)) {
    const row = await ctx.db.get(id);
    if (row && row.companyId === companyId) out.push(row.name);
  }
  return out;
}

/** The parts of a strategy a person typed, cleaned: only this company's services, only confirmed claims. */
async function cleanStrategy(ctx: Ctx, company: Doc<"companies">, args: ObjectType<typeof strategyArgs>) {
  const customSegments = cleanCustom(args.customSegments);
  const targets = cleanTargets(args.targets, customSegments);
  const limits = cleanLimits(args.limits);
  const services: Id<"services">[] = [];
  for (const id of [...new Set(args.serviceIds)].slice(0, 20)) {
    const row = await ctx.db.get(id);
    if (row && row.companyId === company._id && row.status === "active") services.push(id);
  }
  const marketing = await ctx.db
    .query("marketingSetups")
    .withIndex("by_company", (q) => q.eq("companyId", company._id))
    .first();
  const confirmed = new Set((marketing?.claims ?? []).map((claim) => claim.id));
  const claims = [...new Set(args.claims)].filter((id) => confirmed.has(id));
  const excludedPostalCodes = [...new Set(args.excludedPostalCodes.map(zip).filter((z) => z.length === 5))].slice(0, 500);
  const min = args.minEmployees !== undefined && args.minEmployees > 0 ? Math.floor(args.minEmployees) : undefined;
  const max = args.maxEmployees !== undefined && args.maxEmployees > 0 ? Math.floor(args.maxEmployees) : undefined;
  if (min !== undefined && max !== undefined && max < min) throw userError("The largest account size must be at least the smallest.");
  return {
    mode: args.mode,
    targets,
    customSegments,
    roles: [...new Set(args.roles)].slice(0, 6),
    serviceIds: services,
    claims,
    excludedPostalCodes,
    ...(min !== undefined ? { minEmployees: min } : {}),
    ...(max !== undefined ? { maxEmployees: max } : {}),
    limits,
    senderName: line(args.senderName, 80),
    postalAddress: line(args.postalAddress, 200),
    sources: args.sources,
  };
}

/** What must be true before the Owner can confirm. Each says what is missing and where to fix it. */
async function essentials(ctx: Ctx, company: Doc<"companies">, row: Pick<Doc<"prospectorSettings">, "targets" | "serviceIds" | "senderName" | "postalAddress">) {
  const config = coverageConfig(businessSettingsOf(company));
  const out: { key: string; ok: boolean; words: string; href?: string }[] = [];
  out.push({ key: "area", ok: hasCoverageConfig(config), words: hasCoverageConfig(config) ? areaWords(config) : "Set your service area first. Prospector only approaches businesses inside it.", href: "/app/settings/business" });
  out.push({ key: "targets", ok: row.targets.length > 0, words: row.targets.length ? `${row.targets.length} industr${row.targets.length === 1 ? "y" : "ies"} chosen.` : "Choose at least one kind of business to approach." });
  out.push({ key: "services", ok: row.serviceIds.length > 0, words: row.serviceIds.length ? `${row.serviceIds.length} published service${row.serviceIds.length === 1 ? "" : "s"} to offer.` : "Choose at least one published service Prospector may offer. Nothing else is ever offered.", href: "/app/services" });
  const identity = Boolean(row.senderName?.trim() && (row.postalAddress?.trim().length ?? 0) >= 10);
  out.push({ key: "identity", ok: identity, words: identity ? `Emails are signed ${row.senderName} and carry ${row.postalAddress}.` : "Add your business name and a postal address. Every prospecting email must carry them." });
  void ctx;
  return out;
}

// ── Reading ───────────────────────────────────────────────────────────────────────────────────────────

/** The onboarding: what is saved, what the company's records suggest, and what is still missing. */
export const onboarding = companyQuery({
  args: {},
  handler: async (ctx) => {
    const [row, suggested] = await Promise.all([settingsOf(ctx, ctx.companyId), suggestionsFor(ctx, ctx.company)]);
    const outreachInbox = await outreachMailboxOf(ctx, ctx.companyId);
    const providers = await providerViews(ctx, ctx.companyId, row?.sources ?? null);
    const policy = await policyOf(ctx, ctx.company);
    const levels = Object.fromEntries(policy.permissions.filter((p) => p.action.startsWith("prospector.")).map((p) => [p.action, { level: p.level, words: LEVEL_WORDS[p.level] }]));
    const current = row ?? null;
    return {
      workspace: workspaceState(ctx.company),
      status: current?.status ?? "not_started",
      settings: current
        ? {
            mode: current.mode,
            targets: current.targets,
            customSegments: current.customSegments,
            roles: current.roles,
            serviceIds: current.serviceIds,
            claims: current.claims,
            excludedPostalCodes: current.excludedPostalCodes,
            minEmployees: current.minEmployees ?? null,
            maxEmployees: current.maxEmployees ?? null,
            limits: current.limits,
            senderName: current.senderName ?? "",
            postalAddress: current.postalAddress ?? "",
            sources: current.sources,
            prefilled: current.prefilled,
            confirmedAt: current.confirmedAt ?? null,
            outreachPausedUntil: current.outreachPausedUntil ?? null,
          }
        : null,
      suggestions: suggested,
      segments: SEGMENTS.map((key) => ({ key, label: SEGMENT_DEFS[key].label, blurb: SEGMENT_DEFS[key].blurb })),
      modes: (["focused", "broader"] as const).map((key) => ({ key, ...MODE_WORDS[key] })),
      sentence: current ? strategySentence({ targets: current.targets, customSegments: current.customSegments, mode: current.mode, serviceNames: await serviceNames(ctx, ctx.companyId, current.serviceIds) }) : null,
      essentials: current ? await essentials(ctx, ctx.company, current) : [],
      outreachInbox: outreachInbox ? { address: outreachInbox.address, working: mailboxView(outreachInbox).ok } : null,
      levels,
      providers: providers.map((view) => ({ provider: view.provider, name: view.name, funding: view.funding, capabilities: view.capabilities, state: view.state, stateWords: view.stateWords, words: view.words, enabled: view.enabled, usable: view.usable, account: view.account, connectable: view.connectable })),
      isOwner: ctx.role === "owner",
      canManage: ctx.role === "owner" || ctx.role === "manager",
    };
  },
});

const ACTIVE_STAGES: readonly Stage[] = ["suitable", "researched", "ready", "contacted", "replied"];

/** The Overview: the objective, what Prospector is doing, the outcomes that count, blockers and budget. */
export const overview = companyQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const row = await settingsOf(ctx, ctx.companyId);
    if (!row || row.status !== "active") return { started: false as const, status: row?.status ?? "not_started", workspace: workspaceState(ctx.company) };
    const agent = agentState(ctx.company, row);
    const outreach = outreachState(ctx.company, row, now);
    const runs = await ctx.db
      .query("prospectorRuns")
      .withIndex("by_company_queued", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(20);
    const batch = runs.find((run) => run.kind === "first_batch" || run.kind === "research_batch") ?? null;
    const orgs = await ctx.db
      .query("prospectorOrganizations")
      .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(1000);
    const count = (stages: readonly Stage[]) => orgs.filter((org) => stages.includes(org.stage)).length;
    const suitable = orgs.filter((org) => org.fit?.verdict === "suitable").length;
    const qualified = orgs.filter((org) => org.qualifiedAt !== undefined).length;
    const handedOff = orgs.filter((org) => org.handedOffAt !== undefined).length;
    // A walkthrough counts only once it is saved on Calendar with a time (decision 6), on an opportunity Prospector sourced.
    const walkthroughs = (await walkthroughsBooked(ctx, ctx.companyId, orgs)).count;
    const spend = await spendOf(ctx, ctx.company, row.limits.monthlyCreditCap, now);
    // Sending: the mailbox's health, today's limit and what is waiting to go (decision 9).
    const mailbox = await outreachMailboxOf(ctx, ctx.companyId);
    const inbox = mailboxView(mailbox);
    const allowance = mailbox && inbox.ok ? await allowanceOf(ctx, { companyId: ctx.companyId, address: mailbox.address, limits: row.limits, zone: ctx.company.timezone, now }) : null;
    const threads = async (state: "scheduled" | "awaiting_approval" | "active") =>
      (
        await ctx.db
          .query("prospectorSequences")
          .withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", state))
          .take(500)
      ).length;
    const [scheduled, awaitingApproval, following] = await Promise.all([threads("scheduled"), threads("awaiting_approval"), threads("active")]);
    const blockers: { key: string; words: string; href?: string }[] = [];
    if (!agent.ok) blockers.push({ key: agent.code, words: agent.reason });
    else if (!outreach.ok) blockers.push({ key: outreach.code, words: outreach.reason });
    if (batch?.status === "blocked" && batch.blockedReason) blockers.push({ key: "run", words: batch.blockedReason });
    if (!inbox.ok && scheduled + following + awaitingApproval > 0) blockers.push({ key: "mailbox", words: inbox.words, href: "/app/settings/integrations" });
    const names = await serviceNames(ctx, ctx.companyId, row.serviceIds);
    return {
      started: true as const,
      status: row.status,
      workspace: workspaceState(ctx.company),
      agent,
      outreach,
      mode: { key: row.mode, ...MODE_WORDS[row.mode] },
      objective: strategySentence({ targets: row.targets, customSegments: row.customSegments, mode: row.mode, serviceNames: names }),
      targets: row.targets.map((t) => ({ key: t, label: targetLabel(t, row.customSegments) })),
      run: batch
        ? {
            id: batch._id,
            kind: batch.kind,
            status: batch.status,
            steps: batch.steps.map((step) => ({ ...step, label: PROGRESS_WORDS[step.key] })),
            counts: batch.counts,
            blockedReason: batch.blockedReason ?? null,
            result: batch.result ?? null,
            queuedAt: batch.queuedAt,
            finishedAt: batch.finishedAt ?? null,
          }
        : null,
      outcomes: { discovered: orgs.length, suitable, active: count(ACTIVE_STAGES), qualifiedReplies: qualified, walkthroughs, handedOff, capped: orgs.length >= 1000 },
      stages: Object.fromEntries((Object.keys(STAGE_WORDS) as Stage[]).map((stage) => [stage, { label: STAGE_WORDS[stage], count: orgs.filter((org) => org.stage === stage).length }])),
      budget: spend,
      limits: row.limits,
      blockers,
      outreachPausedUntil: row.outreachPausedUntil ?? null,
      sending: {
        mailbox: inbox,
        today: allowance ? { sent: allowance.sentToday, limit: allowance.limit, ramped: allowance.ramped, words: allowance.words } : null,
        scheduled,
        awaitingApproval,
        following,
      },
    };
  },
});

// ── Onboarding ────────────────────────────────────────────────────────────────────────────────────────

/** Opens Prospector's onboarding with the company's records filled in. Authorizes nothing. Idempotent. */
export const start = ownerMutation({
  args: {},
  handler: async (ctx) => {
    requireWorkspace(ctx.company);
    const existing = await settingsOf(ctx, ctx.companyId);
    if (existing) return existing._id;
    const id = await ctx.db.insert("prospectorSettings", await draftRow(ctx, ctx.company, Date.now()));
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.onboarding_started", actor: byMember(ctx), subject: { table: "prospectorSettings", id } });
    return id;
  },
});

/** Saves onboarding answers. Nothing is authorized until `confirm`. */
export const saveDraft = ownerMutation({
  args: strategyArgs,
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await settingsOf(ctx, ctx.companyId);
    if (!row) throw userError("Open Prospector's onboarding first.");
    if (row.status === "active") throw userError("Prospector is already working. Change its strategy under Adjust strategy.");
    const clean = await cleanStrategy(ctx, ctx.company, args);
    await ctx.db.patch(row._id, { ...clean, minEmployees: clean.minEmployees, maxEmployees: clean.maxEmployees, status: "draft", updatedAt: Date.now() });
    return null;
  },
});

/**
 * The Owner's confirmation: targets, permission to write and the monthly credit limit, as the summary they read.
 * Sets the outreach permissions to the level the mode implies (Focused: Ask me first; Broader: Act and notify me),
 * then starts one bounded research batch. Asked twice, the second does nothing new.
 */
export const confirm = ownerMutation({
  args: { ...strategyArgs, acknowledged: v.literal(true) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await settingsOf(ctx, ctx.companyId);
    if (!row) throw userError("Open Prospector's onboarding first.");
    if (row.status === "active") return { runId: row.firstRunId ?? null, already: true };
    const { acknowledged, ...rest } = args;
    void acknowledged;
    const clean = await cleanStrategy(ctx, ctx.company, rest);
    const missing = (await essentials(ctx, ctx.company, clean)).filter((item) => !item.ok);
    if (missing.length) throw userError(missing.map((item) => item.words).join(" "));
    const now = Date.now();
    const outreachLevel = clean.mode === "focused" ? ("propose" as const) : ("execute_and_report" as const);
    const summary = strategySentence({ targets: clean.targets, customSegments: clean.customSegments, mode: clean.mode, serviceNames: await serviceNames(ctx, ctx.companyId, clean.serviceIds) });
    const scope: Scope = { mode: clean.mode, targets: clean.targets, limits: clean.limits, excludedPostalCodes: clean.excludedPostalCodes, serviceIds: clean.serviceIds, claims: clean.claims, minEmployees: clean.minEmployees, maxEmployees: clean.maxEmployees };
    await ctx.db.patch(row._id, {
      ...clean,
      status: "active",
      confirmedAt: now,
      confirmedBy: ctx.member._id,
      confirmation: { summary, outreachLevel, monthlyCreditCap: clean.limits.monthlyCreditCap, strategyHash: strategyHash(scope) },
      updatedAt: now,
    });
    // The permission to write, as the Owner just chose it, through Agent Controls so it shows and is recorded there.
    const policy = await policyOf(ctx, ctx.company);
    const permissions = OUTREACH_ACTIONS.map((key) => {
      const current = policy.permissions.find((p) => p.action === key)!;
      return { ...current, level: outreachLevel, until: undefined };
    });
    await applyPolicy(ctx, ctx.company, { kind: "permission", summary: `Prospector confirmed: first emails, follow-ups and answers set to ${LEVEL_WORDS[outreachLevel]}`, permissions, by: ctx.member._id, actor: byMember(ctx) });
    await recordEvent(ctx, {
      companyId: ctx.companyId,
      type: "prospector.confirmed",
      actor: byMember(ctx),
      subject: { table: "prospectorSettings", id: row._id },
      data: { mode: clean.mode, targets: clean.targets.join(","), monthlyCreditCap: clean.limits.monthlyCreditCap, outreachLevel, firstBatch: clean.limits.firstBatch },
    });
    const { runId } = await enqueueRun(ctx, { companyId: ctx.companyId, kind: "first_batch", key: `first:${ctx.companyId}`, startedBy: { kind: "member", memberId: ctx.member._id }, limit: clean.limits.firstBatch });
    await ctx.db.patch(row._id, { firstRunId: runId });
    return { runId, already: false };
  },
});

// ── Adjust strategy ───────────────────────────────────────────────────────────────────────────────────

/**
 * Changes the strategy. A change that only narrows or keeps applies at once, by an Owner or a manager. A change
 * that widens targeting, spending or sending is answered with a preview of what it widens, and applies only when
 * the Owner sends it again with `confirmWidening`.
 */
export const adjustStrategy = managerMutation({
  args: { ...strategyArgs, confirmWidening: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await settingsOf(ctx, ctx.companyId);
    if (!row || row.status !== "active") throw userError("Confirm Prospector's onboarding first.");
    const { confirmWidening, ...rest } = args;
    const clean = await cleanStrategy(ctx, ctx.company, rest);
    if (!clean.targets.length) throw userError("Keep at least one kind of business to approach, or pause Prospector instead.");
    if (!clean.senderName || clean.postalAddress.length < 10) throw userError("Every prospecting email must carry your business name and a postal address.");
    const before: Scope = { mode: row.mode, targets: row.targets, limits: row.limits, excludedPostalCodes: row.excludedPostalCodes, serviceIds: row.serviceIds, claims: row.claims, minEmployees: row.minEmployees, maxEmployees: row.maxEmployees };
    const after: Scope = { mode: clean.mode, targets: clean.targets, limits: clean.limits, excludedPostalCodes: clean.excludedPostalCodes, serviceIds: clean.serviceIds, claims: clean.claims, minEmployees: clean.minEmployees, maxEmployees: clean.maxEmployees };
    const wider = widenings(before, after, clean.customSegments);
    if (wider.length && ctx.role !== "owner") throw userError(`Only the Owner can widen Prospector's strategy: ${wider.join(" ")}`, "not_allowed");
    if (wider.length && !confirmWidening) return { applied: false as const, preview: wider };
    const now = Date.now();
    await ctx.db.patch(row._id, { ...clean, minEmployees: clean.minEmployees, maxEmployees: clean.maxEmployees, updatedAt: now });
    // A new mode changes the permission to write the same way onboarding set it; narrowing never raises a level.
    if (clean.mode !== row.mode) {
      const level = clean.mode === "focused" ? ("propose" as const) : ("execute_and_report" as const);
      const policy = await policyOf(ctx, ctx.company);
      const permissions = OUTREACH_ACTIONS.map((key) => ({ ...policy.permissions.find((p) => p.action === key)!, level, until: undefined }));
      await applyPolicy(ctx, ctx.company, { kind: "permission", summary: `Prospector switched to ${MODE_WORDS[clean.mode].label}`, permissions, by: ctx.member._id, actor: byMember(ctx) });
    }
    if (wider.length) {
      const summary = strategySentence({ targets: clean.targets, customSegments: clean.customSegments, mode: clean.mode, serviceNames: await serviceNames(ctx, ctx.companyId, clean.serviceIds) });
      await ctx.db.patch(row._id, { confirmation: { summary, outreachLevel: clean.mode === "focused" ? "propose" : "execute_and_report", monthlyCreditCap: clean.limits.monthlyCreditCap, strategyHash: strategyHash(after) }, confirmedAt: now, confirmedBy: ctx.member._id });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.strategy_changed", actor: byMember(ctx), subject: { table: "prospectorSettings", id: row._id }, data: { widened: wider.length > 0, changes: wider.join(" ").slice(0, 500) || "narrowed or kept" } });
    // A higher limit or a new source may unblock waiting work.
    await wakeBlocked(ctx, ctx.companyId);
    return { applied: true as const, preview: wider };
  },
});

/** Pauses first emails for a number of days. Research, replies and the handoff to Sales continue. */
export const pauseOutreach = managerMutation({
  args: { days: v.number() },
  handler: async (ctx, args) => {
    const row = await settingsOf(ctx, ctx.companyId);
    if (!row) throw userError("Prospector hasn't been set up.");
    const days = Math.max(1, Math.min(90, Math.floor(args.days)));
    const until = Date.now() + days * 24 * 60 * 60 * 1000;
    await ctx.db.patch(row._id, { outreachPausedUntil: until, outreachPausedBy: ctx.member._id, outreachPauseReason: undefined, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.outreach_paused", actor: byMember(ctx), subject: { table: "prospectorSettings", id: row._id }, data: { days, until } });
    return until;
  },
});

export const resumeOutreach = managerMutation({
  args: {},
  handler: async (ctx) => {
    const row = await settingsOf(ctx, ctx.companyId);
    if (!row) throw userError("Prospector hasn't been set up.");
    await ctx.db.patch(row._id, { outreachPausedUntil: undefined, outreachPausedBy: undefined, outreachPauseReason: undefined, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.outreach_resumed", actor: byMember(ctx), subject: { table: "prospectorSettings", id: row._id } });
    await wakeBlocked(ctx, ctx.companyId);
    return null;
  },
});

/** "Find more": one more bounded research batch, at most one a day per person's request. */
export const findMore = managerMutation({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await settingsOf(ctx, ctx.companyId);
    const state = agentState(ctx.company, row);
    if (!state.ok) throw userError(state.reason, "not_allowed");
    const limit = Math.max(5, Math.min(row!.limits.firstBatch, Math.floor(args.limit ?? row!.limits.firstBatch)));
    const day = new Date().toISOString().slice(0, 10);
    const { runId, created } = await enqueueRun(ctx, { companyId: ctx.companyId, kind: "research_batch", key: `batch:${day}:${ctx.member._id}`, startedBy: { kind: "member", memberId: ctx.member._id }, limit });
    if (created) await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.batch_requested", actor: byMember(ctx), subject: { table: "prospectorRuns", id: runId }, data: { limit } });
    return { runId, created };
  },
});

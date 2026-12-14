/**
 * Prospector's workspace and its Owner's decisions (docs/prospector/02-architecture.md).
 *
 * Onboarding is Prospector's own: general Selestial onboarding never authorizes outreach. The Owner confirms the
 * targets, the permission to write and the monthly credit limit here, and that confirmation starts one bounded
 * research batch. Everything after it is adjusted under Adjust strategy, where a change that widens targeting,
 * spending or sending is previewed and confirmed by the Owner first.
 *
 * The first-email review (decision 7): the first email Prospector prepares waits for the Owner, who may edit it here
 * (`reviseFirstEmail`) before approving it in the approvals queue. Once approved, the rest go within the limits.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { applyPolicy, LEVEL_WORDS, policyOf } from "./lib/controls/policy";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { agentState, outreachState, requireWorkspace, workspaceState } from "./lib/prospector/access";
import { allowanceOf, mailboxView, outreachMailboxOf } from "./lib/prospector/mailbox";
import { spendOf } from "./lib/prospector/credits";
import { enqueueRun, wakeBlocked } from "./lib/prospector/runs";
import {
  areaWords,
  draftRow,
  settingsOf,
  strategyHash,
  strategySentence,
  suggestionsFor,
  targetLabel,
  type Scope,
} from "./lib/prospector/settings";
import { MODE_WORDS, PROGRESS_WORDS, SEGMENT_DEFS, SEGMENTS, STAGE_WORDS, type Stage } from "./lib/prospector/spec";
import { missingEssentials } from "./lib/prospector/compose";
import { optOutUrl } from "./lib/prospector/optout";
import { stampOf } from "./lib/prospector/outreach";
import { businessSettingsOf, coverageConfig, hasCoverageConfig } from "./lib/prospector/area";
import { walkthroughsBooked } from "./lib/prospector/outcomes";
import { providerViews } from "./lib/prospector/providers/index";
import { reviewState } from "./lib/prospector/gate";
import { adjustStrategyAs, cleanStrategy, findMoreAs, OUTREACH_ACTIONS, serviceNames, strategyArgs } from "./lib/prospector/strategy";

const { companyQuery, managerMutation, ownerMutation } = entitledBuilders({ agent: "prospector" });

type Ctx = QueryCtx | MutationCtx;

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
    // The first-email review (decision 7): nothing goes until the Owner approves one of Prospector's first emails.
    const review = await reviewState(ctx, ctx.companyId);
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
        firstReview: review.state === "open" ? { state: "open" as const, approvalId: review.approvalId } : { state: review.state, approvalId: null },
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
 * Sets first emails, follow-ups and answers to Act and notify me in either mode: the Owner's one check is the
 * first-email review (decision 7), and nothing is sent before it. Then starts one bounded research batch. Asked
 * twice, the second does nothing new.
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
    const outreachLevel = "execute_and_report" as const;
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
    const { confirmWidening, ...rest } = args;
    return adjustStrategyAs(ctx, rest, confirmWidening === true);
  },
});

/**
 * The Owner edits Prospector's first email while reviewing it (decision 7). Only that email changes: Prospector writes
 * the later ones itself. The edit must still carry the business name and postal address, the business-offer line and
 * the opt-out link, and approving binds to exactly the edited words.
 */
export const reviseFirstEmail = ownerMutation({
  args: { approvalId: v.id("approvals"), subject: v.string(), body: v.string() },
  handler: async (ctx, args) => {
    const approval = await ctx.db.get(args.approvalId);
    const proposal = approval?.companyId === ctx.companyId ? approval.proposal : undefined;
    if (!approval || proposal?.kind !== "prospector_outreach" || !proposal.firstReview) throw userError("That isn't Prospector's first email waiting for your review.");
    if (approval.status !== "pending") throw userError(`This was already ${approval.status}.`);
    const sequence = await ctx.db.get(proposal.sequenceId);
    if (!sequence || sequence.companyId !== ctx.companyId || sequence.state !== "awaiting_approval" || sequence.approvalId !== approval._id) throw userError("This email isn't waiting for your review any more.");
    const message = (
      await ctx.db
        .query("prospectorMessages")
        .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
        .take(20)
    ).find((row) => row.direction === "out" && row.step === 1 && row.kind === "first" && row.state === "awaiting_approval");
    if (!message?.to) throw userError("This email isn't waiting for your review any more.");
    const settings = await settingsOf(ctx, ctx.companyId);
    if (!settings) throw userError("Prospector hasn't been set up.");

    const subject = args.subject.trim();
    if (!subject) throw userError("Write a subject line.");
    if (/[\r\n]/.test(subject)) throw userError("Keep the subject to one line.");
    if (subject.length > 150) throw userError("Keep the subject to 150 characters or fewer.");
    const body = args.body.replace(/\r\n?/g, "\n").trim();
    if (!body) throw userError("Write the email.");
    if (body.length > 5000) throw userError("Keep the email to 5,000 characters or fewer.");
    const missing = missingEssentials(body, { name: settings.senderName ?? "", postalAddress: settings.postalAddress ?? "" });
    if (missing.length) throw userError(`Every prospecting email must carry ${missing.join(" and ")}. Put it back before saving.`);
    const link = optOutUrl(sequence.replyKey);
    if (link && !body.includes(link)) throw userError("Keep the opt-out link exactly as written in the original draft.");
    if (subject === message.subject && body === message.body.replace(/\r\n?/g, "\n").trim()) return { changed: false };

    await ctx.db.patch(message._id, { subject, body, problem: undefined });
    // Approving authorizes exactly these words now.
    await ctx.db.patch(approval._id, { proposal: { ...proposal, stamp: stampOf(message.to, subject, body) } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.first_email_edited", actor: byMember(ctx), subject: { table: "prospectorSequences", id: sequence._id } });
    return { changed: true };
  },
});

/** Pauses first emails for a number of days. Research, replies and the handoff to Sales continue. */
export const pauseOutreach = managerMutation({
  windDown: true,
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
    const { runId, created } = await findMoreAs(ctx, args.limit);
    return { runId, created };
  },
});

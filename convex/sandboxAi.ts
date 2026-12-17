/**
 * The sandbox's live-AI limits and spend (docs/environments/04-live-ai.md). The network door that asks these is
 * lib/presenter/sandboxAi.ts; it reaches them through this deployment's own HTTP routes (/sandbox/ai/check and
 * /sandbox/ai/record, convex/http.ts), authenticated with SANDBOX_AI_SECRET.
 *
 * Off by default: with no settings row, or `enabled` false, every live call is refused. A Founder switches it on and
 * sets the caps; any Developer may press the emergency pause, only a Founder lifts it. Every change is audited.
 * The defaults are the caps the founder chose on December 17, 2026: $50 a month, $5 a day.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { httpAction, internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { audit } from "./internalAccess";
import { knownModel, estimateMicros } from "./lib/ai/registry";
import { internalEnvMutation, internalEnvQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { sandboxEnvironment } from "./lib/presenter/identity";
import { liveAiSwitch, UNMEASURED_CALL_CENTS } from "./lib/presenter/sandboxAi";

export const DEFAULT_LIMITS = { monthlyCents: 5_000, dailyCents: 500, maxOutputTokensPerCall: 8_000 } as const;
/** No Founder can set a cap above these without a code change. */
export const HARD_LIMITS = { monthlyCents: 100_000, dailyCents: 10_000, maxOutputTokensPerCall: 64_000 } as const;
/** Conservative rates for a model the registry does not know, dollars per million tokens. */
const UNKNOWN_RATES = { inputPerMTok: 15, outputPerMTok: 75 };

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const monthOf = (at: number) => new Date(at).toISOString().slice(0, 7);

type Settings = Pick<Doc<"sandboxAiSettings">, "enabled" | "paused" | "pauseReason" | "monthlyCents" | "dailyCents" | "maxOutputTokensPerCall" | "models" | "updatedBy" | "updatedAt">;

async function settingsRow(ctx: QueryCtx): Promise<Doc<"sandboxAiSettings"> | null> {
  return ctx.db
    .query("sandboxAiSettings")
    .withIndex("by_key", (q) => q.eq("key", "settings"))
    .unique();
}

async function settingsOf(ctx: QueryCtx): Promise<Settings> {
  return (await settingsRow(ctx)) ?? { enabled: false, paused: false, ...DEFAULT_LIMITS, models: [], updatedBy: "default", updatedAt: 0 };
}

async function spentCents(ctx: QueryCtx, by: "by_month" | "by_day", key: string): Promise<number> {
  const rows =
    by === "by_month"
      ? await ctx.db
          .query("sandboxAiSpend")
          .withIndex("by_month", (q) => q.eq("month", key))
          .take(20_000)
      : await ctx.db
          .query("sandboxAiSpend")
          .withIndex("by_day", (q) => q.eq("day", key))
          .take(20_000);
  return rows.reduce((sum, row) => sum + row.cents, 0);
}

/** Whether one live call may start now. Read-only; the answer's words never hold a secret. */
export async function verdict(ctx: QueryCtx, call: { model: string; maxTokens: number | null }, now = Date.now()): Promise<{ ok: true } | { ok: false; words: string }> {
  if (sandboxEnvironment().state !== "sandbox") return { ok: false, words: "This backend is not the sandbox." };
  if (!liveAiSwitch()) return { ok: false, words: "SANDBOX_LIVE_AI is not on." };
  const settings = await settingsOf(ctx);
  if (!settings.enabled) return { ok: false, words: "Live AI is switched off. A Founder can switch it on in Studio › Live AI." };
  if (settings.paused) return { ok: false, words: `Live AI is paused${settings.pauseReason ? `: ${settings.pauseReason}` : ""}.` };
  if (settings.models.length && !settings.models.includes(call.model)) return { ok: false, words: `${call.model} is not on the sandbox's model list.` };
  if (call.maxTokens !== null && call.maxTokens > settings.maxOutputTokensPerCall) return { ok: false, words: `The call asks for ${call.maxTokens} output tokens; the limit per call is ${settings.maxOutputTokensPerCall}.` };
  const today = await spentCents(ctx, "by_day", dayOf(now));
  if (today >= settings.dailyCents) return { ok: false, words: `Today's live-AI budget ($${(settings.dailyCents / 100).toFixed(2)}) is spent. It resets at midnight UTC.` };
  const month = await spentCents(ctx, "by_month", monthOf(now));
  if (month >= settings.monthlyCents) return { ok: false, words: `This month's live-AI budget ($${(settings.monthlyCents / 100).toFixed(2)}) is spent.` };
  return { ok: true };
}

/** What a call cost, in cents, rounded up: the registry's published rates, or conservative ones for an unknown model. */
export function callCents(host: string, model: string, measured: boolean, inputTokens: number, outputTokens: number): number {
  if (!measured) return UNMEASURED_CALL_CENTS;
  const provider = host === "openrouter.ai" ? "openrouter" : host === "api.openai.com" ? "openai" : "anthropic";
  const entry = knownModel(provider, model);
  const micros = entry ? estimateMicros(entry, { inputTokens, outputTokens }) : null;
  const value = micros ?? inputTokens * UNKNOWN_RATES.inputPerMTok + outputTokens * UNKNOWN_RATES.outputPerMTok;
  return Math.max(1, Math.ceil(value / 10_000));
}

export const check = internalMutation({
  args: { model: v.string(), maxTokens: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => verdict(ctx, args),
});

export const record = internalMutation({
  args: { host: v.string(), model: v.string(), measured: v.boolean(), inputTokens: v.number(), outputTokens: v.number() },
  handler: async (ctx, args) => {
    if (sandboxEnvironment().state !== "sandbox") return null;
    const now = Date.now();
    const cents = callCents(args.host, args.model, args.measured, args.inputTokens, args.outputTokens);
    await ctx.db.insert("sandboxAiSpend", { at: now, day: dayOf(now), month: monthOf(now), host: args.host.slice(0, 100), model: args.model.slice(0, 100), measured: args.measured, inputTokens: Math.max(0, Math.round(args.inputTokens)), outputTokens: Math.max(0, Math.round(args.outputTokens)), cents });
    // Reaching the month's cap pauses live AI outright, so a Founder decides before anything more is spent.
    const settings = await settingsRow(ctx);
    if (settings && !settings.paused && (await spentCents(ctx, "by_month", monthOf(now))) >= settings.monthlyCents) {
      await ctx.db.patch(settings._id, { paused: true, pauseReason: "the monthly budget was reached", updatedBy: "system", updatedAt: now });
      await audit(ctx, { actor: "system", action: "live_ai_paused", detail: "Monthly budget reached" });
    }
    return null;
  },
});

/** Constant-time comparison of the bearer secret. */
function authorized(request: Request): boolean {
  const secret = process.env.SANDBOX_AI_SECRET?.trim() ?? "";
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (secret.length < 32 || given.length !== secret.length) return false;
  let diff = 0;
  for (let i = 0; i < secret.length; i += 1) diff |= secret.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const checkRoute = httpAction(async (ctx, request) => {
  if (sandboxEnvironment().state !== "sandbox" || !authorized(request)) return json({ ok: false, words: "Not found." }, 404);
  const body = (await request.json().catch(() => null)) as { model?: unknown; maxTokens?: unknown } | null;
  const answer = await ctx.runMutation(internal.sandboxAi.check, { model: typeof body?.model === "string" ? body.model.slice(0, 100) : "unknown", maxTokens: typeof body?.maxTokens === "number" ? body.maxTokens : null });
  return json(answer);
});

export const recordRoute = httpAction(async (ctx, request) => {
  if (sandboxEnvironment().state !== "sandbox" || !authorized(request)) return json({ ok: false }, 404);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  await ctx.runMutation(internal.sandboxAi.record, { host: String(body?.host ?? "unknown"), model: String(body?.model ?? "unknown"), measured: body?.measured === true, inputTokens: number(body?.inputTokens), outputTokens: number(body?.outputTokens) });
  return json({ ok: true });
});

// ── Studio › Live AI ────────────────────────────────────────────────────────────────────────────

/** The switch, the caps, and what was spent: today, this month, by model, and the latest calls. */
export const overview = internalEnvQuery({
  args: {},
  capability: "live_ai",
  handler: async (ctx) => {
    if (ctx.kind !== "sandbox") return null;
    const now = Date.now();
    const settings = await settingsOf(ctx);
    const month = await ctx.db
      .query("sandboxAiSpend")
      .withIndex("by_month", (q) => q.eq("month", monthOf(now)))
      .take(20_000);
    const today = month.filter((row) => row.day === dayOf(now));
    const byModel = new Map<string, { calls: number; cents: number }>();
    for (const row of month) {
      const entry = byModel.get(row.model) ?? { calls: 0, cents: 0 };
      byModel.set(row.model, { calls: entry.calls + 1, cents: entry.cents + row.cents });
    }
    return {
      switchOn: liveAiSwitch(),
      secretSet: (process.env.SANDBOX_AI_SECRET?.trim().length ?? 0) >= 32,
      settings,
      hardLimits: HARD_LIMITS,
      todayCents: today.reduce((sum, row) => sum + row.cents, 0),
      monthCents: month.reduce((sum, row) => sum + row.cents, 0),
      calls: month.length,
      unmeasured: month.filter((row) => !row.measured).length,
      byModel: [...byModel.entries()].map(([model, row]) => ({ model, ...row })).sort((a, b) => b.cents - a.cents),
      recent: month.slice(-20).reverse().map((row) => ({ at: row.at, model: row.model, host: row.host, cents: row.cents, inputTokens: row.inputTokens, outputTokens: row.outputTokens, measured: row.measured })),
    };
  },
});

async function save(ctx: MutationCtx, by: string, change: Partial<Settings>) {
  const row = await settingsRow(ctx);
  const now = Date.now();
  if (row) await ctx.db.patch(row._id, { ...change, updatedBy: by, updatedAt: now });
  else await ctx.db.insert("sandboxAiSettings", { key: "settings", enabled: false, paused: false, ...DEFAULT_LIMITS, models: [], ...change, updatedBy: by, updatedAt: now });
}

/** Switch live AI on or off and set its caps. Founders only. */
export const configure = internalEnvMutation({
  args: { enabled: v.boolean(), monthlyCents: v.number(), dailyCents: v.number(), maxOutputTokensPerCall: v.number(), models: v.array(v.string()) },
  capability: "manage_ai",
  handler: async (ctx, args) => {
    if (ctx.kind !== "sandbox") throw userError("Live AI exists on the sandbox only.");
    const whole = (value: number, max: number, what: string) => {
      if (!Number.isInteger(value) || value < 0 || value > max) throw userError(`${what} must be a whole number from 0 to ${max}.`);
      return value;
    };
    const monthlyCents = whole(args.monthlyCents, HARD_LIMITS.monthlyCents, "The monthly cap");
    const dailyCents = whole(args.dailyCents, HARD_LIMITS.dailyCents, "The daily cap");
    if (dailyCents > monthlyCents) throw userError("The daily cap cannot be above the monthly cap.");
    const maxOutputTokensPerCall = whole(args.maxOutputTokensPerCall, HARD_LIMITS.maxOutputTokensPerCall, "The output limit per call");
    const models = [...new Set(args.models.map((model) => model.trim()).filter(Boolean))].slice(0, 20);
    await save(ctx, ctx.email, { enabled: args.enabled, monthlyCents, dailyCents, maxOutputTokensPerCall, models });
    await audit(ctx, { actor: ctx.email, action: args.enabled ? "live_ai_configured_on" : "live_ai_configured_off", detail: `$${(monthlyCents / 100).toFixed(2)}/month, $${(dailyCents / 100).toFixed(2)}/day, ${maxOutputTokensPerCall} output tokens/call${models.length ? `, models: ${models.join(", ")}` : ""}` });
    return null;
  },
});

/** The emergency pause: anyone allowed live AI may press it. */
export const pause = internalEnvMutation({
  args: { reason: v.optional(v.string()) },
  capability: "live_ai",
  handler: async (ctx, args) => {
    if (ctx.kind !== "sandbox") throw userError("Live AI exists on the sandbox only.");
    const reason = args.reason?.trim().slice(0, 200) || `paused by ${ctx.email}`;
    await save(ctx, ctx.email, { paused: true, pauseReason: reason });
    await audit(ctx, { actor: ctx.email, action: "live_ai_paused", detail: reason });
    return null;
  },
});

/** Lifting the pause is a Founder's decision. */
export const resume = internalEnvMutation({
  args: {},
  capability: "manage_ai",
  handler: async (ctx) => {
    if (ctx.kind !== "sandbox") throw userError("Live AI exists on the sandbox only.");
    await save(ctx, ctx.email, { paused: false, pauseReason: undefined });
    await audit(ctx, { actor: ctx.email, action: "live_ai_resumed" });
    return null;
  },
});

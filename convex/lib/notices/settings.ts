/**
 * Whether the new notices run for a company, and what it chose for each (docs/notifications/02-rollout.md).
 *
 * Three switches, and every one has to agree:
 *   VISIT_NOTICES=on      the deployment. Off unless Selestial sets it, so shipping the code sends nothing new
 *   noticeSettings.state  the company: off, previewing (what would go is recorded, nothing is sent) or on
 *   noticeSettings.paused the emergency pause: everything waiting waits, and nothing new is planned
 *
 * A message a person starts and sees first (moving a visit and choosing to tell the client) isn't part of the rollout: it
 * is their own message, and goes by the sending policy alone, as it always did from Calendar.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { RULES, type RuleKey, type Words } from "./catalog";
import type { NoticeState, RuleChoice } from "./schema";

type Ctx = QueryCtx | MutationCtx;

/** Whether this deployment lets companies run them at all. */
export const noticesReleased = (): boolean => process.env.VISIT_NOTICES?.trim().toLowerCase() === "on";

export async function noticeSettingsOf(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"noticeSettings"> | null> {
  return ctx.db
    .query("noticeSettings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
}

/** What is in force now: the company's own choice, or off while the deployment hasn't released it. */
export const stateOf = (settings: Pick<Doc<"noticeSettings">, "state"> | null): NoticeState => (noticesReleased() ? (settings?.state ?? "off") : "off");

export type Rule = {
  key: RuleKey;
  enabled: boolean;
  sms: boolean;
  email: boolean;
  mode: "first" | "both";
  minutes: number | null;
  backupId: Id<"members"> | null;
  /** The choices that are Selestial's defaults and not the company's own. */
  inherited: { enabled: boolean; channels: boolean; mode: boolean; minutes: boolean };
};

export function ruleOf(settings: Pick<Doc<"noticeSettings">, "rules"> | null, key: RuleKey): Rule {
  const info = RULES[key];
  const own: RuleChoice = settings?.rules[key] ?? {};
  const minutes = info.timing ? Math.min(info.timing.max, Math.max(info.timing.min, own.minutes ?? info.timing.minutes)) : null;
  return {
    key,
    enabled: own.enabled ?? info.defaults.enabled,
    sms: info.channels.includes("sms") && (own.sms ?? info.defaults.sms),
    email: info.channels.includes("email") && (own.email ?? info.defaults.email),
    mode: own.mode ?? info.defaults.mode,
    minutes,
    backupId: own.backupId ?? null,
    inherited: { enabled: own.enabled === undefined, channels: own.sms === undefined && own.email === undefined, mode: own.mode === undefined, minutes: own.minutes === undefined },
  };
}

/** Whether this rule runs by itself for the company now. */
export async function running(ctx: Ctx, companyId: Id<"companies">, key: RuleKey): Promise<{ rule: Rule; state: "preview" | "on" } | null> {
  if (!noticesReleased()) return null;
  const settings = await noticeSettingsOf(ctx, companyId);
  const state = stateOf(settings);
  if (state === "off" || settings?.paused) return null;
  const rule = ruleOf(settings, key);
  return rule.enabled ? { rule, state } : null;
}

/** The company's published words for a notice, or Selestial's. */
export async function wordsOf(ctx: Ctx, companyId: Id<"companies">, key: RuleKey): Promise<{ words: Words; version: number } | null> {
  const standard = RULES[key].words;
  if (!standard) return null;
  const rows = await ctx.db
    .query("noticeTemplates")
    .withIndex("by_company_rule", (q) => q.eq("companyId", companyId).eq("rule", key))
    .order("desc")
    .take(50);
  const published = rows.find((row) => row.status === "published");
  return published ? { words: published.words, version: published.version } : { words: standard, version: 0 };
}

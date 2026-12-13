/**
 * Team setup: Selestial's own team sets the company up with the Owner (the holiday offer, the Owner's decision of
 * December 11, 2026; lib/billing/catalog.ts HOLIDAY_OFFER).
 *
 *   1. Opened once per company and promotion, when Autumn shows a trial bought under the promotion running
 *      (convex/billing.ts storeAccount). Opening a payment page does not open one.
 *   2. Admin and support staff get one email for it, with a link to Operations. A send that fails is tried again a
 *      few times; the row says if it never went.
 *   3. Staff mark it done (or not needed, with a reason) in Operations › Billing.
 *
 * The Owner is told on Plan & usage that the team will reach out. Nothing here changes billing.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { billingState } from "./lib/billing/access";
import type { AutumnEnv } from "./lib/billing/autumn";
import { HOLIDAY_OFFER } from "./lib/billing/catalog";
import { isClosing, staffMutation, staffQuery } from "./lib/builders";
import { emailLayout, emailText, escapeHtml } from "./lib/email/layout";
import { emailProvider } from "./lib/email/provider";
import { notFound, userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { text } from "./lib/text";

const MINUTE = 60_000;
/** Waits between tries when the staff email didn't go. */
const RETRY = [5, 30, 180].map((minutes) => minutes * MINUTE);

/** The promotions that come with a team setup. */
const TEAM_SETUP_PROMOS: ReadonlySet<string> = new Set([HOLIDAY_OFFER.id]);

/**
 * Called from every billing sync. Opens the company's team setup once its trial, bought under a promotion that
 * includes one, shows running in Autumn. Returns true when one was opened.
 */
export async function openTeamSetup(ctx: MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; trialRunning: boolean; now: number }): Promise<boolean> {
  if (!input.trialRunning) return false;
  // A company being deleted gets nothing new (docs/operations/07-account-closure.md).
  const company = await ctx.db.get(input.companyId);
  if (!company || isClosing(company)) return false;
  const intents = await ctx.db
    .query("billingIntents")
    .withIndex("by_company_created", (q) => q.eq("companyId", input.companyId))
    .order("desc")
    .take(50);
  const bought = intents.find((row) => row.env === input.env && row.kind === "plan_change" && row.trialDays !== undefined && row.promo !== undefined && TEAM_SETUP_PROMOS.has(row.promo) && (row.stage === "done" || row.stage === "submitting" || row.stage === "payment_needed"));
  if (!bought?.promo) return false;
  const promo = bought.promo;
  const existing = await ctx.db
    .query("teamSetups")
    .withIndex("by_company_promo", (q) => q.eq("companyId", input.companyId).eq("promo", promo))
    .first();
  if (existing) return false;
  const id = await ctx.db.insert("teamSetups", { companyId: input.companyId, env: input.env, promo, intentId: bought._id, state: "waiting", requestedAt: input.now, staffToldAt: 0, updatedAt: input.now });
  await recordEvent(ctx, { companyId: input.companyId, type: "billing.team_setup_opened", actor: { kind: "system" }, subject: { table: "companies", id: input.companyId }, data: { promo, setupId: id } });
  await ctx.scheduler.runAfter(0, internal.teamSetup.tellStaff, { setupId: id, attempt: 0 });
  return true;
}

export const forEmail = internalQuery({
  args: { setupId: v.id("teamSetups") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.setupId);
    if (!row || row.state !== "waiting" || row.staffToldAt !== 0) return null;
    const company = await ctx.db.get(row.companyId);
    // Once the company is closing, an email still scheduled (or a retry) is never sent.
    if (!company || isClosing(company)) return null;
    const staff = (await ctx.db.query("staff").take(200)).filter((person) => person.status === "active" && (person.role === "admin" || person.role === "support"));
    const origin = process.env.ADMIN_ORIGIN?.trim() || process.env.APP_ORIGIN?.trim() || null;
    return { company: company.name, requestedAt: row.requestedAt, recipients: staff.map((person) => ({ email: person.email, name: person.name })), consoleUrl: origin ? `${origin.replace(/\/$/, "")}/staff/operations` : null };
  },
});

export const markTold = internalMutation({
  args: { setupId: v.id("teamSetups") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.setupId);
    if (row && row.staffToldAt === 0) await ctx.db.patch(row._id, { staffToldAt: Date.now(), updatedAt: Date.now() });
    return null;
  },
});

/** One email to admin and support staff about a new team setup. Marked told once anyone was reached. */
export const tellStaff = internalAction({
  args: { setupId: v.id("teamSetups"), attempt: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const facts = await ctx.runQuery(internal.teamSetup.forEmail, { setupId: args.setupId });
    if (!facts) return null;
    const provider = emailProvider();
    const heading = `Set up ${facts.company} with the Owner`;
    const lines = [`${facts.company} started the holiday trial of Operate, which includes setup by Selestial's team.`, "Reach out to the Owner to set up the company with them, then mark it done in Operations › Billing."];
    const action = facts.consoleUrl ? { label: "Open Operations", url: facts.consoleUrl } : undefined;
    let reached = 0;
    if (provider) {
      for (const person of facts.recipients) {
        try {
          const result = await provider.send({
            to: person.email,
            subject: heading,
            html: emailLayout({ preheader: lines[0], heading, bodyHtml: lines.map((line) => `<p style="margin:0 0 10px 0;">${escapeHtml(line)}</p>`).join(""), action }),
            text: emailText({ heading, lines, action }),
            idempotencyKey: `team-setup-${args.setupId}-${person.email}`,
          });
          if (result.ok) reached += 1;
        } catch {
          // Tried again below.
        }
      }
    }
    if (reached > 0) await ctx.runMutation(internal.teamSetup.markTold, { setupId: args.setupId });
    else if (args.attempt < RETRY.length) await ctx.scheduler.runAfter(RETRY[args.attempt], internal.teamSetup.tellStaff, { setupId: args.setupId, attempt: args.attempt + 1 });
    return null;
  },
});

/** Operations › Billing: team setups waiting, and the latest finished. */
export const list = staffQuery({
  args: {},
  handler: async (ctx) => {
    const state = billingState();
    const env = state.connected ? state.env : "sandbox";
    const rows: Doc<"teamSetups">[] = [];
    for (const s of ["waiting", "done", "not_needed"] as const) {
      rows.push(
        ...(await ctx.db
          .query("teamSetups")
          .withIndex("by_env_state", (q) => q.eq("env", env).eq("state", s))
          .order("desc")
          .take(s === "waiting" ? 200 : 20)),
      );
    }
    const out = [];
    for (const row of rows) {
      const company = await ctx.db.get(row.companyId);
      // A company being deleted is not waiting for anyone: its setup leaves the list (and is deleted with it).
      if (!company || isClosing(company)) continue;
      out.push({ id: row._id, companyId: row.companyId, company: company.name, promo: row.promo, state: row.state, requestedAt: row.requestedAt, staffTold: row.staffToldAt > 0, doneAt: row.doneAt ?? null, note: row.note ?? null });
    }
    return { rows: out };
  },
});

export const finish = staffMutation({
  args: { setupId: v.id("teamSetups"), outcome: v.union(v.literal("done"), v.literal("not_needed")), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.setupId);
    if (!row) notFound();
    if (row.state !== "waiting") throw userError("This setup was already closed.");
    const note = args.note ? text(args.note, "The note", 300) : undefined;
    if (args.outcome === "not_needed" && (!note || note.length < 5)) throw userError("Say why the setup isn't needed.");
    const now = Date.now();
    await ctx.db.patch(row._id, { state: args.outcome, doneAt: now, doneBy: ctx.staff._id, ...(note ? { note } : {}), updatedAt: now });
    await recordEvent(ctx, { companyId: row.companyId, type: `billing.team_setup_${args.outcome}`, actor: { kind: "system" }, subject: { table: "companies", id: row.companyId }, data: { staffId: ctx.staff._id, setupId: row._id } });
    return null;
  },
});

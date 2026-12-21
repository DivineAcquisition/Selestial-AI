/**
 * An email to Selestial's own people each time someone creates a Selestial account (a company, in
 * convex/companies.ts create). Who gets it is SIGNUP_ALERT_EMAILS on the deployment: comma-separated
 * addresses, set in the Convex dashboard and never in code. Unset or empty: nothing is scheduled.
 *
 * The email names the company, its Owner (name and sign-in email, so they can be reached), the time zone,
 * whether it is the person's first company, and the campaign the browser arrived with, if any. Nothing
 * else: no customer, message, payment or secret.
 *
 * It goes through the one email door (lib/email/provider.ts), so a non-production backend sends it only
 * to TEST_RECIPIENTS and the presenter demo never sends it. One key per company and address, so a retry
 * never sends twice. Sign-up never waits for it and never fails because of it.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalQuery, type MutationCtx } from "./_generated/server";
import { journeyOf } from "./lib/acquisition/journey";
import { emailLayout, emailText, escapeHtml } from "./lib/email/layout";
import { emailProvider } from "./lib/email/provider";

const MINUTE = 60_000;
/** Waits before trying again when the email service was busy or unreachable. */
const RETRY = [5, 30, 180].map((minutes) => minutes * MINUTE);
const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/** The addresses in SIGNUP_ALERT_EMAILS, checked and without repeats. At most 10. */
export function signupAlertRecipients(value = process.env.SIGNUP_ALERT_EMAILS): string[] {
  const out = new Set<string>();
  for (const part of (value ?? "").split(",")) {
    const address = part.trim().toLowerCase();
    if (ADDRESS.test(address) && address.length <= 254) out.add(address);
  }
  return [...out].slice(0, 10);
}

/** Called by companies.create, in its transaction, after the company and its Owner exist. */
export async function queueSignupAlert(ctx: MutationCtx, companyId: Id<"companies">): Promise<void> {
  if (signupAlertRecipients().length === 0) return;
  await ctx.scheduler.runAfter(0, internal.signupAlerts.send, { companyId, attempt: 0 });
}

export type SignupFacts = {
  company: string;
  owner: string;
  ownerEmail: string | null;
  timezone: string;
  createdAt: number;
  /** How many companies this person has created, this one included. */
  companiesByPerson: number;
  source: string | null;
  consoleUrl: string | null;
};

/** The email itself. Pure. */
export function signupAlertEmail(facts: SignupFacts): { subject: string; html: string; text: string } {
  const first = facts.companiesByPerson <= 1;
  const heading = first ? `New Selestial account: ${facts.company}` : `New company on Selestial: ${facts.company}`;
  const when = new Date(facts.createdAt).toUTCString().replace("GMT", "UTC");
  const lines = [
    `Company: ${facts.company}`,
    `Owner: ${facts.owner}${facts.ownerEmail ? ` (${facts.ownerEmail})` : ""}`,
    `Created: ${when}`,
    `Time zone: ${facts.timezone}`,
    first ? "This is the person's first company." : `This person has now created ${facts.companiesByPerson} companies.`,
    ...(facts.source ? [`Came from: ${facts.source}`] : []),
  ];
  const action = facts.consoleUrl ? { label: "Open Companies", url: facts.consoleUrl } : undefined;
  return {
    subject: heading,
    html: emailLayout({ preheader: lines[1], heading, bodyHtml: lines.map((line) => `<p style="margin:0 0 10px 0;">${escapeHtml(line)}</p>`).join(""), action, footnote: "You get this because your address is on SIGNUP_ALERT_EMAILS for this Selestial backend." }),
    text: emailText({ heading, lines, action, footnote: "You get this because your address is on SIGNUP_ALERT_EMAILS for this Selestial backend." }),
  };
}

/** The campaign words a person can read, from the checked journey: "google / cpc / spring" or a landing path. */
function sourceWords(touch: { source?: string; medium?: string; campaign?: string; landing?: string } | undefined): string | null {
  if (!touch) return null;
  const parts = [touch.source, touch.medium, touch.campaign].filter((part): part is string => Boolean(part?.trim())).map((part) => part.trim().slice(0, 60));
  if (parts.length > 0) return parts.join(" / ");
  return touch.landing?.trim() ? touch.landing.trim().slice(0, 120) : null;
}

export const facts = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<SignupFacts | null> => {
    const company = await ctx.db.get(args.companyId);
    if (!company || company.closingAt !== undefined || company.deletedAt !== undefined) return null;
    const owner = await ctx.db
      .query("members")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .filter((q) => q.eq(q.field("role"), "owner"))
      .first();
    const made = company.createdBy
      ? (
          await ctx.db
            .query("companies")
            .withIndex("by_creator_setupKey", (q) => q.eq("createdBy", company.createdBy))
            .take(50)
        ).filter((row) => row.createdAt <= company.createdAt).length
      : 1;
    const journey = await journeyOf(ctx, company._id);
    const origin = process.env.ADMIN_ORIGIN?.trim() || process.env.APP_ORIGIN?.trim() || null;
    return {
      company: company.name,
      owner: owner?.name?.trim() || "Name not given",
      ownerEmail: owner?.email ?? null,
      timezone: company.timezone,
      createdAt: company.createdAt,
      companiesByPerson: Math.max(1, made),
      source: sourceWords(journey?.first ?? journey?.last),
      consoleUrl: origin ? `${origin.replace(/\/$/, "")}/staff/companies` : null,
    };
  },
});

/** Sends the email to each address. Tries again later only when the service was busy or unreachable. */
export const send = internalAction({
  args: { companyId: v.id("companies"), attempt: v.number(), only: v.optional(v.array(v.string())) },
  handler: async (ctx, args): Promise<{ reached: number }> => {
    const provider = emailProvider();
    const configured = signupAlertRecipients();
    const recipients = args.only ? configured.filter((address) => args.only!.includes(address)) : configured;
    if (!provider || recipients.length === 0) return { reached: 0 };
    const found = await ctx.runQuery(internal.signupAlerts.facts, { companyId: args.companyId });
    if (!found) return { reached: 0 };
    const message = signupAlertEmail(found);
    let reached = 0;
    const again: string[] = [];
    for (const to of recipients) {
      try {
        const result = await provider.send({ to, ...message, idempotencyKey: `signup-alert-${args.companyId}-${to}` });
        if (result.ok) reached += 1;
        else if (result.retryable) again.push(to);
      } catch {
        again.push(to);
      }
    }
    if (again.length > 0 && args.attempt < RETRY.length) await ctx.scheduler.runAfter(RETRY[args.attempt], internal.signupAlerts.send, { companyId: args.companyId, attempt: args.attempt + 1, only: again });
    return { reached };
  },
});

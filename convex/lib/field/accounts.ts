/**
 * My Work sign-in bindings: a signed-in person bound to one cleaner in one company.
 *
 * A binding is made only by proving the person is that cleaner:
 *  - from the cleaner's own portal link, unlocked by a one-time code in the last half hour (the code went to
 *    the phone or email on file), or
 *  - from the portal link when the sign-in's verified email is the cleaner's email on file.
 * Holding a portal link alone is not enough: links get forwarded.
 *
 * A binding grants the cleaner's own assignments, visits and time, and nothing an office member sees. The
 * office can revoke it; an ended engagement makes it read-only (lib/builders.ts cleanerMutation).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { SignedIn } from "../builders";
import { isVerifiedAsOf, portalLinkForToken, portalLinkState } from "../cleaners/portal";
import { userError } from "../errors";
import { recordEvent } from "../events";

type Ctx = QueryCtx | MutationCtx;

/** The live bindings for a signed-in person, with their companies. */
export async function accountsFor(ctx: Ctx, who: Pick<SignedIn, "userId" | "issuer">) {
  const rows = await ctx.db
    .query("cleanerAccounts")
    .withIndex("by_user", (q) => q.eq("userId", who.userId))
    .take(50);
  const out: { account: Doc<"cleanerAccounts">; company: Doc<"companies">; cleaner: Doc<"cleaners"> }[] = [];
  for (const account of rows) {
    if (account.issuer !== who.issuer || account.revokedAt !== undefined) continue;
    const company = await ctx.db.get(account.companyId);
    const cleaner = await ctx.db.get(account.cleanerId);
    if (!company || !cleaner || company.deletedAt || company.closingAt || cleaner.companyId !== company._id) continue;
    out.push({ account, company, cleaner });
  }
  return out;
}

export type ConnectProblem = "link" | "not_cleaner" | "ended" | "unverified" | "other_person";

const PROBLEM_WORDS: Record<ConnectProblem, string> = {
  link: "This link can't be used to connect My Work. Ask the office for a new one.",
  not_cleaner: "This link isn't a cleaner's own link.",
  ended: "This engagement has ended, so My Work can't be connected.",
  unverified: "Confirm it's you first: get a code on the portal page, then connect again within half an hour.",
  other_person: "This cleaner's work is already connected to a different sign-in. Ask the office to disconnect it first.",
};

/**
 * Binds the signed-in person to the portal link's cleaner. Idempotent for the same person. One live binding
 * per cleaner, so a forwarded link never quietly adds a second reader of someone's work.
 */
export async function connectAccount(ctx: MutationCtx, who: SignedIn, token: string): Promise<{ companyId: Id<"companies">; accountId: Id<"cleanerAccounts">; already: boolean }> {
  const now = Date.now();
  const link = await portalLinkForToken(ctx, token);
  if (!link || link.purpose !== "portal" || portalLinkState(link, now) !== "active") throw userError(PROBLEM_WORDS.link, "not_allowed");
  if (link.holder !== "cleaner" || !link.cleanerId) throw userError(PROBLEM_WORDS.not_cleaner, "not_allowed");
  const company = await ctx.db.get(link.companyId);
  const cleaner = await ctx.db.get(link.cleanerId);
  if (!company || !cleaner || cleaner.companyId !== company._id || company.deletedAt || company.closingAt) throw userError(PROBLEM_WORDS.link, "not_allowed");
  if (cleaner.status === "ended") throw userError(PROBLEM_WORDS.ended, "not_allowed");
  const emailMatches = who.emailVerified && !!who.email && !!cleaner.email && cleaner.email.trim().toLowerCase() === who.email;
  const codeVerified = isVerifiedAsOf(link, now);
  if (!emailMatches && !codeVerified) throw userError(PROBLEM_WORDS.unverified, "not_allowed");
  const existing = await ctx.db
    .query("cleanerAccounts")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id))
    .take(20);
  const live = existing.filter((row) => row.revokedAt === undefined);
  const mine = live.find((row) => row.userId === who.userId && row.issuer === who.issuer);
  if (mine) return { companyId: company._id, accountId: mine._id, already: true };
  if (live.length > 0) throw userError(PROBLEM_WORDS.other_person, "not_allowed");
  const accountId = await ctx.db.insert("cleanerAccounts", {
    companyId: company._id,
    cleanerId: cleaner._id,
    userId: who.userId,
    issuer: who.issuer,
    email: who.email,
    linkedAt: now,
    linkedVia: emailMatches ? "verified_email" : "portal_link",
  });
  await recordEvent(ctx, {
    companyId: company._id,
    type: "cleaner.my_work_connected",
    actor: { kind: "cleaner_portal", cleanerId: cleaner._id, linkId: link._id },
    subject: { table: "cleanerAccounts", id: accountId },
    data: { cleanerId: cleaner._id, via: emailMatches ? "verified_email" : "portal_link" },
  });
  return { companyId: company._id, accountId, already: false };
}

/** The office disconnects a cleaner's sign-in. Their records stay; the sign-in reaches nothing more. */
export async function revokeAccount(ctx: MutationCtx, account: Doc<"cleanerAccounts">, memberId: Id<"members">, reason: string | undefined): Promise<void> {
  if (account.revokedAt !== undefined) return;
  const now = Date.now();
  await ctx.db.patch(account._id, { revokedAt: now, revokedBy: memberId, revokeReason: reason?.trim().slice(0, 300) || undefined });
  // The mobile app on that person's phones stops hearing about this cleaner's work (convex/lib/mobile/schema.ts).
  const phones = await ctx.db
    .query("mobileInstallations")
    .withIndex("by_audience", (q) => q.eq("companyId", account.companyId).eq("audienceId", account.cleanerId))
    .take(20);
  for (const phone of phones) if (phone.userId === account.userId && phone.revokedAt === undefined) await ctx.db.patch(phone._id, { revokedAt: now, revokeReason: "my_work_disconnected" });
  await recordEvent(ctx, { companyId: account.companyId, type: "cleaner.my_work_disconnected", actor: { kind: "member", memberId }, subject: { table: "cleanerAccounts", id: account._id }, data: { cleanerId: account.cleanerId } });
}

/** Revokes every live binding for a cleaner (an ended engagement, an erasure). */
export async function revokeCleanerAccounts(ctx: MutationCtx, companyId: Id<"companies">, cleanerId: Id<"cleaners">, memberId: Id<"members">, reason: string): Promise<number> {
  const rows = await ctx.db
    .query("cleanerAccounts")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId))
    .take(20);
  let n = 0;
  for (const row of rows) {
    if (row.revokedAt !== undefined) continue;
    await revokeAccount(ctx, row, memberId, reason);
    n += 1;
  }
  return n;
}

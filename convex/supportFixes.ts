/**
 * Help & Support fixes (docs/support/00-architecture.md, Phase 4): preview a fix, confirm it, and see what was
 * fixed. The list of fixes and how each runs are in lib/support/fixes.ts.
 *
 * - `preview` reads the fix from live records for this person: what it does, what it looks like now and
 *   after, and whether they may make it. It never changes anything.
 * - `apply` runs one fix after a person pressed Confirm on its preview. The assistant can only offer a fix;
 *   it never calls this. A press is applied once (clientKey), only if the records still match what was
 *   shown (fingerprint), only for someone the fix's own operation allows, and only inside a Manage support
 *   session for staff. Each fix is recorded under who really made it, with the reason, before and after,
 *   the result and the request it was for.
 * - `history` is the Owner's list of fixes; `forRequest` the fixes made for one request.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { companyMutation, companyQuery, ownerQuery } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { allow } from "./lib/rateLimit";
import { SUPPORT_NAME } from "./lib/support/catalog";
import { availableFixes, describeFix, previewFix, runFix } from "./lib/support/fixes";
import { fixTargetValidator, fixViaValidator, type FixTarget } from "./lib/support/fixSchema";
import { systemMessage, viewerFor, visibleRequest } from "./lib/support/requests";

const HOUR = 60 * 60 * 1000;
/** Fixes one person (or one staff session) may confirm in an hour. Each one is a real change. */
const PER_HOUR = 30;
const REASON_MAX = 500;

/** One fix, as it would run now, for the person asking. */
export const preview = companyQuery({
  args: { target: fixTargetValidator },
  handler: async (ctx, args) => previewFix(ctx, args.target, Date.now()),
});

/** The fixes that could help now, from the company's own records. Help shows them beside its open issues. */
export const available = companyQuery({
  args: {},
  handler: async (ctx) => availableFixes(ctx, Date.now()),
});

/** Runs one fix the person confirmed. Refusals throw, so nothing is recorded as done that wasn't. */
export const apply = companyMutation({
  args: {
    target: fixTargetValidator,
    /** The preview's fingerprint when Confirm was pressed. */
    fingerprint: v.string(),
    /** Made by the browser for this press. The same key again returns the first result. */
    clientKey: v.string(),
    via: fixViaValidator,
    reason: v.optional(v.string()),
    requestId: v.optional(v.id("supportRequests")),
  },
  // Opened to Manage-mode support sessions for staff who recover agent work; each kind then checks its own
  // capability (lib/support/fixes.ts FIX_KINDS), so a fix that reaches a customer also needs communications.send.
  support: { capability: "agents.recover", summary: "applied a Help & Support fix", describe: (args) => describeFix(args.target as FixTarget) },
  handler: async (ctx, args) => {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(args.clientKey)) throw userError("Something went wrong preparing this. Reload and try again.");
    const earlier = await ctx.db
      .query("supportFixes")
      .withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("clientKey", args.clientKey))
      .first();
    if (earlier) return { fixId: earlier._id, result: earlier.result, words: earlier.words, after: earlier.after };

    const reason = args.reason?.trim().slice(0, REASON_MAX) || undefined;
    if (ctx.support && (reason?.length ?? 0) < 10) throw userError("Say why you're making this fix. The company's Owner sees it with the fix.");

    let request: Doc<"supportRequests"> | null = null;
    if (args.requestId) {
      request = ctx.support ? await ctx.db.get(args.requestId) : await visibleRequest(ctx, viewerFor(ctx.member, ctx.role), args.requestId);
      if (!request || request.companyId !== ctx.companyId) notFound();
    }

    const now = Date.now();
    const preview = await previewFix(ctx, args.target, now);
    if (preview.state !== "ready") throw userError(preview.words ?? "This can't be done now.", preview.state === "not_allowed" ? "not_allowed" : "invalid");
    if (preview.fingerprint !== args.fingerprint) throw userError("This changed since you looked. Check the new preview, then confirm again.");

    const who = ctx.support ? `support:${ctx.support.session._id}` : `member:${ctx.member._id}`;
    if (!(await allow(ctx, `support-fix:${who}`, PER_HOUR, HOUR))) throw userError("That's a lot of fixes in one hour. Wait a little, or ask our team.", "limit");

    const run = await runFix(ctx, args.target, now);
    const fixId = await ctx.db.insert("supportFixes", {
      companyId: ctx.companyId,
      target: args.target,
      title: preview.title,
      actor: ctx.support ? { kind: "staff", staffId: ctx.support.staff._id, sessionId: ctx.support.session._id } : { kind: "member", memberId: ctx.member._id },
      via: args.via,
      reason,
      requestId: request?._id,
      before: preview.before,
      after: run.after,
      result: run.result,
      words: run.words,
      clientKey: args.clientKey,
      at: now,
    });
    if (request) {
      const by = ctx.support ? SUPPORT_NAME : ctx.member.name;
      const body = `${by} confirmed a fix: ${preview.title}. ${run.words}`;
      // A conversation with the assistant shows only its own phase: the note goes there, where it was offered.
      if (request.stage === "assistant") await ctx.db.insert("supportMessages", { requestId: request._id, companyId: request.companyId, author: "system", body, via: "app", attachmentIds: [], at: now, phase: "assistant" });
      else await systemMessage(ctx, request, body, now);
    }
    return { fixId, result: run.result, words: run.words, after: run.after };
  },
});

type FixRowOut = {
  id: string;
  title: string;
  who: string;
  bySupport: boolean;
  via: Doc<"supportFixes">["via"];
  reason: string | null;
  before: Doc<"supportFixes">["before"];
  after: Doc<"supportFixes">["after"];
  result: Doc<"supportFixes">["result"];
  words: string;
  at: number;
  request: { id: string; reference: string } | null;
};

async function shape(ctx: QueryCtx, fix: Doc<"supportFixes">, names: Map<string, string>): Promise<FixRowOut> {
  let who = SUPPORT_NAME;
  if (fix.actor.kind === "member") {
    const id = fix.actor.memberId;
    if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "A former member");
    who = names.get(id)!;
  }
  const request = fix.requestId ? await ctx.db.get(fix.requestId) : null;
  return {
    id: fix._id,
    title: fix.title,
    who,
    bySupport: fix.actor.kind === "staff",
    via: fix.via,
    reason: fix.reason ?? null,
    before: fix.before,
    after: fix.after,
    result: fix.result,
    words: fix.words,
    at: fix.at,
    request: request && request.companyId === fix.companyId ? { id: request._id, reference: request.reference } : null,
  };
}

/** Every fix made in the company, newest first: the Owner's support history. */
export const history = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("supportFixes")
      .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(50);
    const names = new Map<string, string>();
    const out: FixRowOut[] = [];
    for (const row of rows) out.push(await shape(ctx, row, names));
    return out;
  },
});

/** The fixes made for one request, for whoever can see the request. */
export const forRequest = companyQuery({
  args: { requestId: v.id("supportRequests") },
  whileLocked: true,
  handler: async (ctx, args) => {
    const request = ctx.support ? await ctx.db.get(args.requestId) : await visibleRequest(ctx, viewerFor(ctx.member, ctx.role), args.requestId);
    if (!request || request.companyId !== ctx.companyId) notFound();
    return fixesOn(ctx, request);
  },
});

/** Also used by the staff desk's request view (convex/supportDesk.ts). */
export async function fixesOn(ctx: QueryCtx, request: Doc<"supportRequests">): Promise<FixRowOut[]> {
  const rows = await ctx.db
    .query("supportFixes")
    .withIndex("by_request_at", (q) => q.eq("requestId", request._id))
    .order("desc")
    .take(30);
  const names = new Map<string, string>();
  const out: FixRowOut[] = [];
  for (const row of rows) if (row.companyId === request.companyId) out.push(await shape(ctx, row, names));
  return out;
}

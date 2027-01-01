/**
 * Failures a screen could only report (docs/reliability/04-errors.md). A background save, a read marker or a
 * refresh that fails used to be thrown away (audit finding 07). The screen now reports what kind of failure it
 * was, where, and on which route with every identifier removed. Nothing else is sent: no message text, no
 * error words and no record ids. The reporter and workspace are kept only as one-way hashes, for counting.
 *
 * The `client_failures` check (convex/lib/operations/detectors.ts) opens an incident when the same failure
 * happens to several people or companies in half an hour, or once where one person is stopped by it (BLOCKING_AREAS),
 * and closes it as "no further reports" when none has come for half an hour, which is not proof of a fix. A report
 * never fails the screen: a refused or rate-limited report is dropped quietly.
 *
 * Two reports come from people with no workspace, and neither opens an endpoint to the public: creating a company
 * (reportSignup: signed in, one area) and a public form (reportPublicForm: only Selestial's web
 * server, which holds PUBLIC_FORM_SECRET). Neither says who it was or which company's form.
 */
import { v } from "convex/values";

import type { MutationCtx } from "./_generated/server";
import { sessionForToken } from "./lib/booking/tokens";
import { companyMutation, serverMutation, signedInMutation, staffQuery } from "./lib/builders";
import { cleanArea, fingerprintOf, isFailureKind, parseFingerprint, routePattern, WATCHED_KINDS } from "./lib/failures";
import { allow, allowShared } from "./lib/rateLimit";
import { applicantLinkForToken } from "./lib/recruiter/links";
import { literals } from "./lib/statuses";

const MINUTE = 60 * 1000;
/** Per person: plenty for a screen that is genuinely failing, too few to fill the table. */
const REPORTS_PER_WINDOW = 20;
const WINDOW_MS = 10 * MINUTE;
/** All reports together from people with no workspace, per form: enough to notice, never enough to fill the table. */
const UNPLACED_PER_WINDOW = 40;

async function shortHash(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`selestial.client-failure.v1:${text}`)));
  return Array.from(digest.slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const report = companyMutation({
  anyArea: true,
  // A locked workspace's screens fail too, and those are the ones worth seeing.
  whileLocked: true,
  args: {
    area: v.string(),
    kind: v.string(),
    route: v.string(),
    code: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const area = cleanArea(args.area);
    if (!area || !isFailureKind(args.kind)) return { recorded: false };
    if (!(await allow(ctx, `clientFailures.report:${ctx.member._id}`, REPORTS_PER_WINDOW, WINDOW_MS))) return { recorded: false };
    const code = args.code && /^[a-z_]{2,32}$/.test(args.code) ? args.code : args.kind;
    await ctx.db.insert("opsSignals", {
      kind: "client_failure",
      source: fingerprintOf(area, args.kind, routePattern(args.route)),
      detail: code,
      at: Date.now(),
      reporter: await shortHash(ctx.member._id),
      workspace: await shortHash(ctx.companyId),
    });
    return { recorded: true };
  },
});

const REFERENCE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newFailureReference = () => `F-${Array.from(crypto.getRandomValues(new Uint8Array(7)), (byte) => REFERENCE_LETTERS[byte % REFERENCE_LETTERS.length]).join("")}`;

/**
 * "Tell Selestial" from an Owner still choosing a plan, whose company can't open a support request yet
 * (supportRequests.requireOpen). It counts as one more report of the failure they saw, so staff are alerted as for any
 * other, and gives them a reference to quote by email. Staff see the reference on the incident; it leads to no one by itself.
 */
export const askForHelp = companyMutation({
  anyArea: true,
  whileLocked: true,
  args: { area: literals(["setup.save", "setup.action"] as const) },
  handler: async (ctx, args): Promise<{ reference: string | null }> => {
    if (!(await allow(ctx, `clientFailures.help:${ctx.member._id}`, 3, WINDOW_MS))) return { reference: null };
    const reference = newFailureReference();
    await ctx.db.insert("opsSignals", { kind: "client_failure", source: fingerprintOf(args.area, "unknown", "/app/setup"), detail: "asked_for_help", at: Date.now(), reporter: await shortHash(ctx.member._id), workspace: await shortHash(ctx.companyId), reference });
    return { reference };
  },
});

/** Creating a company failed, for someone who has none to report as. The kind only; one area and one route. */
export const reportSignup = signedInMutation({
  args: { kind: v.string(), code: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!isFailureKind(args.kind) || !WATCHED_KINDS.has(args.kind)) return { recorded: false };
    const who = await shortHash(`user:${ctx.userId}`);
    if (!(await allow(ctx, `clientFailures.signup:${who}`, 5, WINDOW_MS))) return { recorded: false };
    if (!(await allowShared(ctx, "clientFailures.signup", UNPLACED_PER_WINDOW, WINDOW_MS))) return { recorded: false };
    const code = args.code && /^[a-z_]{2,32}$/.test(args.code) ? args.code : args.kind;
    await ctx.db.insert("opsSignals", { kind: "client_failure", source: fingerprintOf("signup.company", args.kind, "/app"), detail: code, at: Date.now(), reporter: who });
    return { recorded: true };
  },
});

/** Selestial's public forms whose sending goes through its own web server, and the route each is reported under. */
const PUBLIC_FORMS = { booking: "/b", booking_agreement: "/b", booking_send: "/b", application: "/apply", application_send: "/c/apply", texts: "/b/texts" } as const;
/** The last step of a form runs on the visitor's private link, so its report must come with one that works. */
const LINK_REPORTS = 3;

async function namesOpenLink(ctx: MutationCtx, form: "booking_send" | "application_send", token: string): Promise<string | null> {
  if (form === "booking_send") return (await sessionForToken(ctx, token))?.session._id ?? null;
  const link = await applicantLinkForToken(ctx, token);
  return link && link.purpose === "apply" ? link._id : null;
}

/** A public form failed. Which form and which kind of failure: never the visitor, the company or what was typed. */
export const reportPublicForm = serverMutation({
  args: { form: literals(["booking", "booking_agreement", "booking_send", "application", "application_send", "texts"] as const), kind: v.string(), token: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!isFailureKind(args.kind) || !WATCHED_KINDS.has(args.kind)) return { recorded: false };
    if (args.form === "booking_send" || args.form === "application_send") {
      const link = args.token ? await namesOpenLink(ctx, args.form, args.token.slice(0, 200)) : null;
      if (!link || !(await allow(ctx, `clientFailures.link:${link}`, LINK_REPORTS, WINDOW_MS))) return { recorded: false };
    }
    if (!(await allowShared(ctx, `clientFailures.form:${args.form}`, UNPLACED_PER_WINDOW, WINDOW_MS))) return { recorded: false };
    await ctx.db.insert("opsSignals", { kind: "client_failure", source: fingerprintOf(`form.${args.form}`, args.kind, PUBLIC_FORMS[args.form]), detail: args.kind, at: Date.now() });
    return { recorded: true };
  },
});

/** How many reports the staff view reads: enough for a day of a busy failure, bounded so the page stays quick. */
const RECENT_CAP = 2000;

/**
 * For the staff Reliability page: failures screens reported in the last day, grouped by where they happened.
 * Counts and distinct hashes only; there is nothing else to show (no text, no ids were ever kept).
 */
export const recent = staffQuery({
  args: {},
  handler: async (ctx) => {
    const since = Date.now() - 24 * 60 * MINUTE;
    const rows = await ctx.db
      .query("opsSignals")
      .withIndex("by_kind_at", (q) => q.eq("kind", "client_failure").gt("at", since))
      .order("desc")
      .take(RECENT_CAP + 1);
    const groups = new Map<string, { reports: number; people: Set<string>; workspaces: Set<string>; codes: Set<string>; lastAt: number }>();
    for (const row of rows.slice(0, RECENT_CAP)) {
      const group = groups.get(row.source) ?? { reports: 0, people: new Set<string>(), workspaces: new Set<string>(), codes: new Set<string>(), lastAt: row.at };
      group.reports += 1;
      if (row.reporter) group.people.add(row.reporter);
      if (row.workspace) group.workspaces.add(row.workspace);
      group.codes.add(row.detail);
      group.lastAt = Math.max(group.lastAt, row.at);
      groups.set(row.source, group);
    }
    const failures = [...groups.entries()].map(([fingerprint, group]) => {
      const parsed = parseFingerprint(fingerprint);
      return { fingerprint, area: parsed?.area ?? fingerprint, kind: parsed?.kind ?? "unknown", route: parsed?.route ?? "", reports: group.reports, people: group.people.size, workspaces: group.workspaces.size, codes: [...group.codes].slice(0, 5), lastAt: group.lastAt };
    });
    failures.sort((a, b) => b.workspaces - a.workspaces || b.people - a.people || b.lastAt - a.lastAt);
    return { since, capped: rows.length > RECENT_CAP, failures: failures.slice(0, 50) };
  },
});

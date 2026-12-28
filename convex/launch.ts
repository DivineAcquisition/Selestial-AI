/**
 * Launch: from a finished setup to a business customers and applicants can use (docs/setup/launch.md).
 *
 * Setup prepares private drafts and can't publish them (convex/configure.ts, convex/activation.ts). This is the explicit
 * step after it: the Owner reviews everything on one screen, says what Selestial may do, and approves once. Each piece is
 * then published by its own small job, through the same functions the workspace's own buttons use.
 *
 * How it stays safe to repeat, resume and stop:
 *  - One launch per company, and one row per piece (companyId and key): approving twice, from two tabs, or after a change
 *    finds the same rows. Every handler first looks for what already exists, so nothing is made twice.
 *  - Approval binds to what was on screen (`hash`), and each draft to what it was then (`seen`). A draft changed since
 *    waits for the Owner instead of going out.
 *  - A piece is one mutation: it all happens or none of it does. If it throws, stepFailed records why and tries again
 *    later, MAX_ATTEMPTS times. The other pieces go on.
 *  - Before every step: the launch wasn't taken back, the Owner who approved still is one, and the company may work.
 *  - sweep (cron) finds a step whose worker went away, and a wait whose time is up.
 *
 * Public:   review, save, prepare, approve, status, retry, recheck, undo, terms, recordReview, staffing, setWorkload,
 *           programs, saveProgram, strip
 * Internal: tick, step, stepFailed, run, wake, pageAnswer, checkToSend, checkSent, sweep
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { queueForSetup } from "./configure";
import { accessFor } from "./lib/activation/work";
import { noticeInApp } from "./lib/activation/notices";
import { kitFor } from "./lib/agreements/compose";
import { DOC_TYPE_BY_KEY } from "./lib/agreements/catalog";
import { localParts } from "./lib/availability";
import { managerMutation, managerQuery, ownerMutation, staffMutation } from "./lib/builders";
import { choiceFor, PAGE_FOR } from "./lib/configure/catalog";
import { linkOrigin } from "./lib/dispatch/links";
import { emailProvider } from "./lib/email/provider";
import { platformSender } from "./lib/email/senders";
import { checkSubject, supportAddressOf } from "./lib/email/support";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { CHECKLIST, headline, MOVING, ROWS, rowState } from "./lib/launch/checklist";
import { gather, lineOf, startingDecisions } from "./lib/launch/facts";
import { sourcesFor, textHash } from "./lib/launch/jurisdictions";
import { pieces, PROGRAM_TITLES, PROGRAMS } from "./lib/launch/plan";
import { programProblem, startingProgram, programWorkflow } from "./lib/launch/programs";
import { HANDLERS, takeBack } from "./lib/launch/publish";
import { textFor } from "./lib/launch/publish/agreements";
import { CHECK_LIMIT, CHECK_WAIT } from "./lib/launch/publish/care";
import { planNow, savePlan } from "./lib/launch/publish/dispatch";
import type { Env, Outcome } from "./lib/launch/publish/env";
import { pageOpened } from "./lib/launch/publish/forms";
import { audiences, programRow } from "./lib/launch/publish/retention";
import { reviewOf } from "./lib/launch/review";
import { launchOf, itemsOf, ALL, statusOf } from "./lib/launch/status";
import { AUTHORIZE, decisionsValidator, type Decisions } from "./lib/launch/schema";
import { isOwner, roleOf } from "./lib/roles";
import { sha256 } from "./lib/agreements/hash";
import { stateFact, factsOf } from "./lib/setup/facts";
import { stateName } from "./lib/usStates";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Pieces worked at once. The rest wait their turn; none is dropped. */
export const CONCURRENCY = 4;
export const MAX_ATTEMPTS = 3;
export const LEASE_MS = 2 * MINUTE;
const BACKOFF_MS = [15 * SECOND, MINUTE, 5 * MINUTE];

type Ctx = QueryCtx | MutationCtx;
const itemByKey = (ctx: Ctx, companyId: Id<"companies">, key: string) => ctx.db.query("launchItems").withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", key)).first();

async function log(ctx: MutationCtx, launch: Doc<"launches">, item: { key: string; title: string }, what: Doc<"launchLog">["what"], words: string) {
  await ctx.db.insert("launchLog", { companyId: launch.companyId, launchId: launch._id, key: item.key, title: item.title, what, words: words.slice(0, 400), at: Date.now() });
}

// ── The review ──────────────────────────────────────────────────────────────────────────

/** Everything as it would go live. Owners and Managers read it; only the Owner approves. */
export const review = managerQuery({
  args: {},
  handler: async (ctx) => {
    const launch = await launchOf(ctx, ctx.companyId);
    const facts = await gather(ctx, ctx.company);
    const decisions = launch?.decisions ?? startingDecisions(facts);
    const members = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(100)).filter((row) => row.status === "active");
    return {
      revision: launch?.revision ?? 0, status: launch?.status ?? ("review" as const), approvedAt: launch?.approved?.at ?? null, version: launch?.version ?? 0,
      // Decided since the last approval, and not live yet.
      changed: launch?.approved ? sha256(JSON.stringify(launch.approved.decisions)) !== sha256(JSON.stringify(launch.decisions)) : false,
      decisions, isOwner: isOwner(ctx.role), company: facts.booking.profile.displayName || ctx.company.name, location: facts.location, workforce: facts.workforce,
      members: members.map((row) => ({ id: row._id, name: row.name, role: roleOf(row.role) })),
      ...(await reviewOf(ctx, facts, decisions)),
    };
  },
});

function checked(d: Decisions): Decisions {
  const states = [...new Set(d.states.map((code) => code.trim().toUpperCase()))];
  for (const code of states) if (!stateName(code)) throw userError(`"${code}" isn't a US state.`);
  if (states.length > 12) throw userError("Choose up to 12 states.");
  const offered = [...new Set(d.offered)].filter((id) => choiceFor(id) !== null).slice(0, 40);
  const policies: Decisions["policies"] = {};
  for (const [key, value] of Object.entries(d.policies).slice(0, 80)) policies[key] = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 1000) : value;
  for (const line of ["residential", "commercial"] as const) {
    const openings = d.hiring[line].openings;
    if (openings !== undefined && (!Number.isInteger(openings) || openings < 1 || openings > 500)) throw userError("The number of openings is a whole number, one or more.");
  }
  for (const visits of Object.values(d.workload)) if (visits !== undefined && (!Number.isInteger(visits) || visits < 0 || visits > 5000)) throw userError("Visits a week is a whole number.");
  return { ...d, lines: [...new Set(d.lines)], states, offered, policies, restore: [...new Set(d.restore)].slice(0, 100) };
}

/** Saves the choices on the review. Publishes nothing. An older screen can't overwrite a newer one. */
export const save = ownerMutation({
  args: { expectedRevision: v.number(), decisions: decisionsValidator },
  handler: async (ctx, args) => {
    const launch = await launchOf(ctx, ctx.companyId);
    if ((launch?.revision ?? 0) !== args.expectedRevision) throw userError("These choices were changed in another tab. Your screen now shows the latest.");
    const decisions = checked(args.decisions);
    const now = Date.now();
    if (launch) await ctx.db.patch(launch._id, { decisions, revision: launch.revision + 1, updatedAt: now });
    else await ctx.db.insert("launches", { companyId: ctx.companyId, status: "review", version: 0, revision: 1, decisions, createdAt: now, updatedAt: now });
    return { revision: (launch?.revision ?? 0) + 1 };
  },
});

/** Prepares private drafts for the services chosen on the review, through setup's own builder. Publishes nothing. */
export const prepare = ownerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    const launch = await launchOf(ctx, ctx.companyId);
    if (!launch) throw userError("Choose your services first.");
    const { lines, offered } = launch.decisions;
    const facts = await factsOf(ctx, ctx.companyId);
    const said = facts.find((row) => row.key === "services.categories" && row.state === "confirmed");
    const categories = new Set(Array.isArray(said?.value) ? said.value : said?.value ? [said.value] : []);
    for (const id of offered) if (lines.includes(lineOf(id))) categories.add(choiceFor(id)!.category);
    for (const line of lines) if (![...categories].some((c) => PAGE_FOR[c as keyof typeof PAGE_FOR] === line)) categories.add(line);
    await stateFact(ctx, ctx.companyId, ctx.member._id, "services.categories", [...categories]);
    await stateFact(ctx, ctx.companyId, ctx.member._id, "services.offered", offered);
    return { queued: await queueForSetup(ctx, ctx.company, ctx.member._id, ["services"]) };
  },
});

/**
 * The Owner's approval of the review they have on screen. Every piece they allowed starts; pieces that wait for them, a
 * reviewer or a connection say so and hold nothing else up. Approving again picks up what changed and leaves the rest.
 */
export const approve = ownerMutation({
  fullPlan: true,
  args: { hash: v.string() },
  handler: async (ctx, args) => {
    const launch = await launchOf(ctx, ctx.companyId);
    if (!launch) throw userError("Look over the review first.");
    const facts = await gather(ctx, ctx.company);
    const seen = await reviewOf(ctx, facts, launch.decisions);
    if (seen.hash !== args.hash) throw userError("Something changed after this screen opened. Look at the latest, then approve.");
    if (!launch.decisions.lines.length || !launch.decisions.offered.length) throw userError("Choose what you clean and at least one service first.");
    if (!AUTHORIZE.some((key) => launch.decisions.authorize[key])) throw userError("Choose at least one thing Selestial may set live.");
    const now = Date.now();
    const version = launch.version + 1;
    await ctx.db.patch(launch._id, { status: "running", version, approved: { by: ctx.member._id, at: now, decisions: launch.decisions, seen: seen.seen, hash: args.hash }, settledAt: undefined, toldAt: undefined, updatedAt: now });
    const wanted = pieces(facts, launch.decisions);
    const existing = new Map((await itemsOf(ctx, launch._id)).map((row) => [row.key, row]));
    for (const piece of wanted) {
      const about = { ...piece.about, ...(piece.needs ? { needs: piece.needs } : {}) };
      const row = existing.get(piece.key);
      existing.delete(piece.key);
      const fresh = { title: piece.title, order: piece.order, about, after: piece.after, version, state: "queued" as const, words: "Waiting its turn.", blocker: undefined, watch: undefined, attempts: 0, leaseUntil: undefined, nextRunAt: now, lastError: undefined, updatedAt: now };
      if (row) await ctx.db.patch(row._id, fresh);
      else await ctx.db.insert("launchItems", { companyId: ctx.companyId, launchId: launch._id, key: piece.key, row: piece.row, kind: piece.kind, links: [], facts: [], createdAt: now, ...fresh });
    }
    // No longer chosen: kept on record as private. What it already published stays live until the Owner takes it down.
    for (const row of existing.values()) if (row.state !== "undone") await ctx.db.patch(row._id, { state: "private", words: row.live?.published ? "You no longer chose this. It's still live until you take it down." : "You didn't choose this.", watch: undefined, blocker: undefined, updatedAt: now });
    await log(ctx, launch, { key: "launch", title: "Your approval" }, "approved", `${ctx.member.name} approved ${wanted.length} pieces.`);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "launch.approved", actor: byMember(ctx), subject: { table: "launches", id: launch._id }, data: { version, pieces: wanted.length, allowed: AUTHORIZE.filter((key) => launch.decisions.authorize[key]).join(", ") } });
    await ctx.scheduler.runAfter(0, internal.launch.tick, { launchId: launch._id });
    return { pieces: wanted.length };
  },
});

// ── The work ────────────────────────────────────────────────────────────────────────────

const settledFor = (item: Doc<"launchItems"> | undefined) => !item || (item.state !== "queued" && !(item.state === "working" && !item.watch));

/** Starts the pieces that can go now, up to CONCURRENCY at once. */
export const tick = internalMutation({
  args: { launchId: v.id("launches") },
  handler: async (ctx, args) => {
    const launch = await ctx.db.get(args.launchId);
    if (!launch || launch.status !== "running") return { started: 0 };
    const now = Date.now();
    const items = await itemsOf(ctx, launch._id);
    const byKey = new Map(items.map((row) => [row.key, row]));
    let busy = items.filter((row) => row.state === "queued" && row.leaseUntil !== undefined && row.leaseUntil > now).length;
    let started = 0;
    for (const item of items) {
      if (busy >= CONCURRENCY) break;
      if (item.state !== "queued" || item.nextRunAt > now || (item.leaseUntil !== undefined && item.leaseUntil > now)) continue;
      if (!item.after.every((key) => settledFor(byKey.get(key)))) continue;
      await ctx.db.patch(item._id, { leaseUntil: now + LEASE_MS, words: "Working on it.", updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.launch.run, { itemId: item._id });
      busy += 1;
      started += 1;
    }
    return { started };
  },
});

type Follow = { kind: "page"; url: string | null; tries: number } | { kind: "check" } | null;

/** One piece, once. The step itself is one mutation; anything outside (opening a page, sending a check) follows it. */
export const run = internalAction({
  args: { itemId: v.id("launchItems") },
  handler: async (ctx, args): Promise<string> => {
    let follow: Follow;
    try {
      follow = await ctx.runMutation(internal.launch.step, args);
    } catch (error) {
      // The step rolled back whole. A message meant for a person travels as ConvexError data; anything else is ours.
      const data = (error as { data?: { message?: unknown } }).data;
      const said = data && typeof data.message === "string" ? data.message : null;
      console.error("A launch step failed.", { itemId: args.itemId, error: error instanceof Error ? error.message : String(error) });
      await ctx.runMutation(internal.launch.stepFailed, { itemId: args.itemId, words: said ?? "Something went wrong on our side, and nothing was left half done.", forOwner: said !== null });
      return "failed";
    }
    if (follow?.kind === "page") {
      let status: number | null = null;
      if (follow.url) {
        try {
          status = (await fetch(follow.url, { method: "GET", redirect: "follow", headers: { "User-Agent": "Selestial/1.0 (checks that a published page opens)" } })).status;
        } catch {
          status = null;
        }
      }
      await ctx.runMutation(internal.launch.pageAnswer, { itemId: args.itemId, status, url: follow.url, tries: follow.tries + 1 });
    }
    if (follow?.kind === "check") await sendCheck(ctx, args.itemId);
    return follow?.kind ?? "done";
  },
});

const pageUrl = (item: Doc<"launchItems">) => (linkOrigin() ? (item.links.find((link) => link.public)?.href ?? null) : null);

export const step = internalMutation({
  args: { itemId: v.id("launchItems") },
  handler: async (ctx, args): Promise<Follow> => {
    const item = await ctx.db.get(args.itemId);
    const launch = item ? await ctx.db.get(item.launchId) : null;
    if (!item || !launch || !launch.approved || launch.status === "undone" || launch.status === "review" || item.state === "undone") return null;
    const now = Date.now();
    const company = await ctx.db.get(item.companyId);
    if (!company || company.closingAt || company.deletedAt) return null;
    const settle = (outcome: Outcome) => finish(ctx, launch, item, outcome, now);

    if (company.suspendedAt || company.billingLockedAt !== undefined) return settle({ state: "waiting", words: "Your account is on hold, so nothing new goes live until it's restored.", blocker: { words: "Your account is on hold.", who: "owner", action: { label: "Open billing", href: "/app/settings/billing" } } });
    const owner = await ctx.db.get(launch.approved.by);
    if (!owner || owner.companyId !== company._id || owner.status !== "active" || !isOwner(owner.role)) return settle({ state: "needs_you", words: "The person who approved this is no longer the Owner. The Owner can approve it again.", blocker: { words: "It needs the current Owner's approval.", who: "owner", action: { label: "Open the review", href: "/app/setup/launch" } } });

    // A page already published waits only to be opened.
    if (item.state === "working" && (item.watch?.kind === "page" || item.watch?.kind === "apply")) return { kind: "page", url: pageUrl(item), tries: item.attempts };

    const d = launch.approved.decisions;
    const line = item.about.line as "residential" | "commercial" | undefined;
    const elsewhere = (item.kind === "form" && line && !d.lines.includes(line)) || (item.kind === "apply" && line && d.hiring[line].mode === "private") || (item.kind === "prospector" && !d.lines.includes("commercial"));
    const needs = item.about.needs as (typeof AUTHORIZE)[number] | undefined;
    if (needs && !d.authorize[needs] && !elsewhere) return settle({ state: "needs_you", words: "Kept private: you haven't allowed this yet.", blocker: { words: "You haven't allowed this yet.", who: "owner", action: { label: "Allow it in the review", href: "/app/setup/launch?edit=1#allow" } } });

    const env: Env = {
      ctx: accessFor(ctx, company, owner), company, launch, item, d, f: await gather(ctx, company), seen: launch.approved.seen, now, retrying: item.about.again === "1",
      other: (key) => itemByKey(ctx, company._id, key),
    };
    const outcome = await HANDLERS[item.kind](env);
    await settle(outcome);
    if (outcome.state === "working" && (outcome.watch?.kind === "page" || outcome.watch?.kind === "apply")) return { kind: "page", url: pageUrl((await ctx.db.get(item._id))!), tries: 0 };
    if (outcome.state === "working" && outcome.watch?.kind === "support_check") {
      const row = await supportAddressOf(ctx, company._id);
      const check = row?.check;
      if (row && (!check || env.retrying || (check.receivedAt === undefined && now - check.sentAt >= CHECK_WAIT && check.tries < CHECK_LIMIT))) return { kind: "check" };
    }
    return null;
  },
});

/** Writes what became of a piece, logs what happened once, starts what waited on it, and closes the launch when nothing moves. */
async function finish(ctx: MutationCtx, launch: Doc<"launches">, item: Doc<"launchItems">, outcome: Outcome, now: number): Promise<null> {
  // Checked again and still fine: what this launch did to it stays as it was first said.
  const still = item.state === "done" && outcome.state === "done" && item.how !== undefined;
  const about = { ...item.about };
  delete about.again;
  await ctx.db.patch(item._id, {
    about, state: outcome.state, words: still && outcome.how === "reused" ? item.words : outcome.words.slice(0, 400), how: still ? item.how : (outcome.how ?? item.how), ref: outcome.ref ?? item.ref, links: outcome.links ?? item.links, facts: outcome.facts ?? item.facts, live: outcome.live ?? (outcome.state === "done" ? item.live : undefined),
    blocker: outcome.blocker, undo: outcome.undo ?? item.undo, watch: outcome.watch, attempts: 0, leaseUntil: undefined, lastError: undefined, nextRunAt: now + (outcome.againMs ?? (outcome.watch ? Math.max(MINUTE, outcome.watch.until - now) : 0)), checkedAt: now, updatedAt: now,
  });
  // An email on its way is looked at once more soon; after that the sweep keeps looking.
  if (outcome.state === "working" && outcome.watch?.kind === "message" && item.state !== "working") await ctx.scheduler.runAfter(outcome.againMs ?? MINUTE, internal.launch.run, { itemId: item._id });
  if (outcome.log && !still) {
    const last = (await ctx.db.query("launchLog").withIndex("by_launch_at", (q) => q.eq("launchId", launch._id)).order("desc").take(ALL)).find((row) => row.key === item.key);
    if (!last || last.what !== outcome.log.what || last.words !== outcome.log.words) await log(ctx, launch, item, outcome.log.what, outcome.log.words);
  }
  // What gave up waiting for this one gets its turn now that it is done.
  if (outcome.state === "done" && item.state !== "done")
    for (const row of await itemsOf(ctx, launch._id)) if (row.after.includes(item.key) && (row.state === "needs_you" || row.state === "waiting")) await ctx.db.patch(row._id, { state: "queued", words: "Waiting its turn.", blocker: undefined, attempts: 0, leaseUntil: undefined, nextRunAt: now, updatedAt: now });
  await onward(ctx, launch._id);
  return null;
}

async function onward(ctx: MutationCtx, launchId: Id<"launches">) {
  const launch = (await ctx.db.get(launchId))!;
  if (launch.status !== "running" && launch.status !== "settled") return;
  const items = await itemsOf(ctx, launchId);
  const now = Date.now();
  if (items.some((row) => row.state === "queued")) {
    if (launch.status === "settled") await ctx.db.patch(launchId, { status: "running", settledAt: undefined, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.launch.tick, { launchId });
    return;
  }
  if (items.some((row) => MOVING.includes(row.state))) return;
  if (launch.status === "running") await ctx.db.patch(launchId, { status: "settled", settledAt: now, checkedAt: now, updatedAt: now });
  if (launch.toldAt !== undefined) return;
  // One word in the app when everything that could finish has. The two emails are their own pieces, so nothing repeats them.
  const told = headline(items);
  await ctx.db.patch(launchId, { toldAt: now });
  await noticeInApp(ctx, { companyId: launch.companyId, kind: "batch_finished", headline: told.title, summary: told.ready ? "Your links, prices, workflows, standards and drafts are ready to use." : `${told.rowsReady} of ${told.rowsThatApply} parts are ready.${told.needsYou ? ` ${told.needsYou} need you.` : ""}`, target: { table: "launches", id: launchId, label: "Your launch", href: "/app/setup/launch" }, key: `launch:${launchId}:${launch.version}` });
}

/** A step that threw: its writes are gone. Tried again later, and after MAX_ATTEMPTS it says why and waits to be asked. */
export const stepFailed = internalMutation({
  args: { itemId: v.id("launchItems"), words: v.string(), forOwner: v.boolean() },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    const launch = item ? await ctx.db.get(item.launchId) : null;
    if (!item || !launch || launch.status === "undone" || item.state === "undone") return;
    const attempts = item.attempts + 1;
    const now = Date.now();
    // Words meant for the Owner name something only they can change, so trying the same thing again wouldn't help.
    if (args.forOwner || attempts >= MAX_ATTEMPTS) {
      await finish(ctx, launch, item, args.forOwner ? { state: "needs_you", words: args.words, blocker: { words: args.words, who: "owner" } } : { state: "failed", words: args.words, log: { what: "failed", words: args.words } }, now);
      await ctx.db.patch(item._id, { lastError: args.words.slice(0, 300) });
      return;
    }
    const wait = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
    await ctx.db.patch(item._id, { state: "queued", words: "Trying again shortly.", attempts, leaseUntil: undefined, lastError: args.words.slice(0, 300), nextRunAt: now + wait, updatedAt: now });
    await ctx.scheduler.runAfter(wait, internal.launch.tick, { launchId: launch._id });
    // The rest go on meanwhile.
    await ctx.scheduler.runAfter(0, internal.launch.tick, { launchId: launch._id });
  },
});

/** Something a piece waited for happened (a check arrived, a drawing finished): looked at again now. */
export const wake = internalMutation({
  args: { companyId: v.id("companies"), key: v.string() },
  handler: async (ctx, args) => {
    const item = await itemByKey(ctx, args.companyId, args.key);
    if (!item || item.state === "undone" || item.state === "queued" || (item.leaseUntil !== undefined && item.leaseUntil > Date.now())) return;
    await ctx.scheduler.runAfter(0, internal.launch.run, { itemId: item._id });
  },
});

export const pageAnswer = internalMutation({
  args: { itemId: v.id("launchItems"), status: v.union(v.number(), v.null()), url: v.union(v.string(), v.null()), tries: v.number() },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    const launch = item ? await ctx.db.get(item.launchId) : null;
    if (!item || !launch || item.state !== "working" || (item.watch?.kind !== "page" && item.watch?.kind !== "apply")) return;
    const answer = pageOpened(item, { ok: args.status !== null && args.status >= 200 && args.status < 300, status: args.status, tries: args.url ? args.tries : 99, url: args.url });
    const known = item.facts.filter((row) => !answer.facts?.some((fact) => fact.label === row.label));
    const words = item.kind === "apply" && answer.state === "done" ? "Open. It opens from outside, with its own form." : answer.words;
    const facts = answer.facts ? [...known, ...(item.kind === "apply" ? answer.facts.filter((row) => row.label === "Opens from outside") : answer.facts)] : item.facts;
    await finish(ctx, launch, item, { ...answer, words, facts, live: answer.live ?? item.live, ...(answer.state === "working" ? { watch: item.watch } : {}) }, Date.now());
    if (answer.state === "working") {
      await ctx.db.patch(item._id, { attempts: args.tries });
      await ctx.scheduler.runAfter(answer.againMs ?? MINUTE, internal.launch.run, { itemId: item._id });
    }
  },
});

// ── The support address's check ─────────────────────────────────────────────────────────

/** The check to send, recorded before it goes, so a second worker finds it already on its way. */
export const checkToSend = internalMutation({
  args: { itemId: v.id("launchItems") },
  handler: async (ctx, args): Promise<{ senderId: Id<"emailSenders">; to: string; subject: string; from: string; key: string } | null> => {
    const item = await ctx.db.get(args.itemId);
    const row = item ? await supportAddressOf(ctx, item.companyId) : null;
    const own = platformSender();
    if (!row || !own.ok) return null;
    const now = Date.now();
    if (row.check && row.check.receivedAt === undefined && !row.check.problem && now - row.check.sentAt < MINUTE) return null;
    const token = sha256(`${row._id}:${now}:${Math.random()}`).slice(0, 24);
    await ctx.db.patch(row._id, { check: { token, sentAt: now, tries: (row.check?.receivedAt === undefined ? (row.check?.tries ?? 0) : 0) + 1 } });
    return { senderId: row._id, to: row.address, subject: checkSubject(token), from: own.from, key: `support-check:${row._id}:${token}` };
  },
});

export const checkSent = internalMutation({
  args: { itemId: v.id("launchItems"), senderId: v.id("emailSenders"), problem: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.senderId);
    if (!row?.check || !args.problem || row.check.receivedAt !== undefined) return;
    await ctx.db.patch(row._id, { check: { ...row.check, problem: args.problem } });
    await ctx.scheduler.runAfter(0, internal.launch.run, { itemId: args.itemId });
  },
});

async function sendCheck(ctx: Pick<ActionCtx, "runMutation">, itemId: Id<"launchItems">): Promise<void> {
  const work = await ctx.runMutation(internal.launch.checkToSend, { itemId });
  const provider = emailProvider();
  if (!work || !provider) return;
  let problem: string | null = null;
  try {
    const text = "Selestial sent this to make sure this address works. Nobody needs to do anything, and no customer received it.";
    const answer = await provider.send({ to: work.to, from: work.from, subject: work.subject, text, html: `<p>${text}</p>`, idempotencyKey: work.key, headers: { "Auto-Submitted": "auto-generated" } });
    if (!answer.ok) problem = `The check couldn't be sent: ${answer.problem}`;
  } catch {
    // No answer: it may have gone. Left waiting, and sent again only after its time is up.
    problem = null;
  }
  await ctx.runMutation(internal.launch.checkSent, { itemId, senderId: work.senderId, problem });
}

// ── Recovery ────────────────────────────────────────────────────────────────────────────

/** Every few minutes: steps whose worker went away, waits that are due, and launches that lost their next turn. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let again = 0;
    for (const item of await ctx.db.query("launchItems").withIndex("by_state_next", (q) => q.eq("state", "queued").lte("nextRunAt", now)).take(200)) {
      if (item.leaseUntil !== undefined && item.leaseUntil > now) continue;
      const launch = await ctx.db.get(item.launchId);
      if (!launch || launch.status !== "running") continue;
      if (item.leaseUntil !== undefined) await ctx.db.patch(item._id, { leaseUntil: undefined });
      await ctx.scheduler.runAfter(0, internal.launch.tick, { launchId: launch._id });
      again += 1;
    }
    for (const item of await ctx.db.query("launchItems").withIndex("by_state_next", (q) => q.eq("state", "working").lte("nextRunAt", now)).take(200)) {
      await ctx.db.patch(item._id, { nextRunAt: now + 5 * MINUTE });
      await ctx.scheduler.runAfter(0, internal.launch.run, { itemId: item._id });
      again += 1;
    }
    // An email the service took: looked at again for whether it arrived, while its item still watches it.
    for (const item of await ctx.db.query("launchItems").withIndex("by_state_next", (q) => q.eq("state", "done").gt("nextRunAt", now - 24 * 60 * MINUTE).lte("nextRunAt", now)).take(200)) {
      if (item.watch?.kind !== "message" || item.watch.until < now) continue;
      await ctx.db.patch(item._id, { nextRunAt: now + 30 * MINUTE });
      await ctx.scheduler.runAfter(0, internal.launch.run, { itemId: item._id });
      again += 1;
    }
    return { again };
  },
});

/** Tries one piece again now. Only a piece that isn't moving; what already worked is looked at, not done twice. */
export const retry = ownerMutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const item = await itemByKey(ctx, ctx.companyId, args.key);
    const launch = item ? await ctx.db.get(item.launchId) : null;
    if (!item || !launch) return notFound();
    if (launch.status === "undone") throw userError("This launch was taken back. Approve the review again to start it.");
    if (MOVING.includes(item.state) && item.watch === undefined) return null;
    const now = Date.now();
    const sender = item.kind === "care_address" ? await supportAddressOf(ctx, ctx.companyId) : null;
    if (sender?.check && sender.check.receivedAt === undefined) await ctx.db.patch(sender._id, { check: undefined });
    await ctx.db.patch(item._id, { state: "queued", about: { ...item.about, again: "1" }, words: "Trying again.", attempts: 0, watch: undefined, blocker: undefined, leaseUntil: undefined, nextRunAt: now, updatedAt: now });
    // The email about it waits on it, so it is looked at again too.
    if (item.kind === "care_address") { const notice = await itemByKey(ctx, ctx.companyId, "notice:care"); if (notice && notice.state === "needs_you") await ctx.db.patch(notice._id, { state: "queued", attempts: 0, nextRunAt: now, updatedAt: now }); }
    await log(ctx, launch, item, "retried", `${ctx.member.name} asked to try again.`);
    await onward(ctx, launch._id);
    return null;
  },
});

/** Looks at every piece again, as it is now. What waits on something that is ready since then goes on. */
export const recheck = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const launch = await launchOf(ctx, ctx.companyId);
    if (!launch?.approved || launch.status === "undone") return { checking: 0 };
    const items = (await itemsOf(ctx, launch._id)).filter((row) => !MOVING.includes(row.state) && row.state !== "undone" && !(row.state === "private" && row.version !== launch.version));
    for (const [at, item] of items.entries()) await ctx.scheduler.runAfter(Math.floor(at / CONCURRENCY) * 250, internal.launch.run, { itemId: item._id });
    await ctx.db.patch(launch._id, { checkedAt: Date.now() });
    return { checking: items.length };
  },
});

/**
 * Takes back what this launch published. Newest first, each through its own record. Bookings, applications, signed
 * agreements, messages and this record all stay, and so does anything that was there before or changed since.
 */
export const undo = ownerMutation({
  args: { confirm: v.literal(true) },
  handler: async (ctx) => {
    const launch = await launchOf(ctx, ctx.companyId);
    if (!launch?.approved || launch.status === "undone") throw userError("There's no launch to take back.");
    const now = Date.now();
    await ctx.db.patch(launch._id, { status: "undone", updatedAt: now });
    const items = (await itemsOf(ctx, launch._id)).reverse();
    let taken = 0;
    for (const item of items) {
      const words: string[] = [];
      for (const change of [...(item.undo ?? [])].reverse()) { const said = await takeBack(ctx, change); if (said) words.push(said); }
      const changed = words.length > 0;
      if (changed) { taken += 1; await log(ctx, launch, item, "undone", words[0]); }
      await ctx.db.patch(item._id, { state: "undone", words: words[0] ?? (item.how === "reused" ? "Left alone: it was yours before." : "Nothing to take back."), undo: undefined, watch: undefined, blocker: undefined, live: undefined, leaseUntil: undefined, updatedAt: now });
    }
    const prospector = await ctx.db.query("prospectorSettings").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).first();
    if (prospector?.researchApproved && prospector.status !== "active") await ctx.db.patch(prospector._id, { researchApproved: undefined });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "launch.taken_back", actor: byMember(ctx), subject: { table: "launches", id: launch._id }, data: { taken } });
    return { taken };
  },
});

// ── The result ──────────────────────────────────────────────────────────────────────────

export const status = managerQuery({ args: {}, handler: async (ctx) => statusOf(ctx, ctx.company, ctx.role) });

/** One line for Home and the agents' pages: where the launch stands, and this agent's part of it. */
export const strip = managerQuery({
  args: { agent: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const launch = await launchOf(ctx, ctx.companyId);
    if (!launch?.approved || launch.status === "undone") return launch || (await factsOf(ctx, ctx.companyId)).some((row) => row.key === "services.categories" && row.state === "confirmed") ? { started: false as const, isOwner: isOwner(ctx.role) } : null;
    const items = await itemsOf(ctx, launch._id);
    const told = headline(items);
    const mine = args.agent ? ROWS.filter((row) => CHECKLIST[row].agent === args.agent).map((row) => ({ row, title: CHECKLIST[row].title, state: rowState(items.filter((item) => item.row === row)), links: items.filter((item) => item.row === row && item.state === "done").flatMap((item) => item.links.filter((link) => link.public)).slice(0, 2) })) : [];
    return { started: true as const, isOwner: isOwner(ctx.role), approvedAt: launch.approved.at, ...told, mine };
  },
});

// ── Terms: who reviewed them ────────────────────────────────────────────────────────────

/** Each agreement text and state still in question: the exact words, the official pages to read them against, and any review. */
export const terms = managerQuery({
  args: {},
  handler: async (ctx) => {
    const launch = await launchOf(ctx, ctx.companyId);
    const facts = await gather(ctx, ctx.company);
    const seen = await reviewOf(ctx, facts, launch?.decisions ?? startingDecisions(facts));
    return { isOwner: isOwner(ctx.role), agreements: seen.agreements };
  },
});

function reviewFields(args: { state: string; docType: string; textHash: string; status: "reviewed" | "unresolved"; reviewer: string; reviewedOn: string; note?: string }, today: string) {
  if (!stateName(args.state)) throw userError("Choose a US state.");
  if (!DOC_TYPE_BY_KEY.has(args.docType)) throw userError("That isn't an agreement Selestial offers.");
  const reviewer = args.reviewer.replace(/\s+/g, " ").trim();
  if (reviewer.length < 5) throw userError("Name the person who reviewed it, and what qualifies them (for example their bar number or firm).");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.reviewedOn) || Number.isNaN(Date.parse(args.reviewedOn)) || args.reviewedOn > today) throw userError("Enter the day it was reviewed.");
  const again = new Date(`${args.reviewedOn}T12:00:00Z`);
  again.setUTCFullYear(again.getUTCFullYear() + 1);
  return { state: args.state.toUpperCase(), docType: args.docType, textHash: args.textHash, status: args.status, reviewer: reviewer.slice(0, 160), reviewedOn: args.reviewedOn, reviewAgainOn: again.toISOString().slice(0, 10), ...(args.note?.trim() ? { note: args.note.trim().slice(0, 500) } : {}), createdAt: Date.now() };
}
const reviewArgs = { state: v.string(), docType: v.string(), textHash: v.string(), status: v.union(v.literal("reviewed"), v.literal("unresolved")), reviewer: v.string(), reviewedOn: v.string(), note: v.optional(v.string()) };

/** The Owner records that their own lawyer reviewed exactly these words for this state. Selestial never decides this itself. */
export const recordReview = ownerMutation({
  fullPlan: true,
  args: { ...reviewArgs, qualified: v.literal(true) },
  handler: async (ctx, args) => {
    const text = await textFor(ctx, ctx.companyId, args.docType, args.state.toUpperCase());
    if (textHash(text.clauses) !== args.textHash) throw userError("The words changed since that review. Read the latest text first.");
    const row = reviewFields(args, localParts(Date.now(), ctx.company.timezone).day);
    const id = await ctx.db.insert("agreementJurisdictions", { companyId: ctx.companyId, ...row, recordedBy: ctx.member.name });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "agreement_review.recorded", actor: byMember(ctx), subject: { table: "agreementJurisdictions", id }, data: { state: row.state, docType: row.docType, status: row.status } });
    const key = `agreement:${row.docType}:${row.state}`;
    const item = await itemByKey(ctx, ctx.companyId, key);
    const launch = item ? await ctx.db.get(item.launchId) : null;
    if (item && launch && (launch.status === "running" || launch.status === "settled")) {
      const now = Date.now();
      // The terms, and the page that can now offer real bookings on them.
      await ctx.db.patch(item._id, { state: "queued", attempts: 0, nextRunAt: now, blocker: undefined, updatedAt: now });
      const line = item.about.templates.split(",").map(lineOf)[0];
      const form = await itemByKey(ctx, ctx.companyId, `form:${line}`);
      if (form && line === "residential" && !MOVING.includes(form.state) && form.state !== "private") await ctx.db.patch(form._id, { state: "queued", attempts: 0, nextRunAt: now, updatedAt: now });
      await onward(ctx, launch._id);
    }
    return null;
  },
});

/** Selestial's own counsel's review of its starting text, for every company in that state. Admins only. */
export const recordCoverage = staffMutation({
  adminOnly: true,
  args: { ...reviewArgs, qualified: v.literal(true) },
  handler: async (ctx, args) => {
    const type = DOC_TYPE_BY_KEY.get(args.docType);
    if (!type) throw userError("That isn't an agreement Selestial offers.");
    if (textHash(kitFor(type).clauses) !== args.textHash) throw userError("Those aren't the words Selestial uses today.");
    if (!sourcesFor(args.state.toUpperCase(), args.docType).length) throw userError("Add the official sources for this state first (lib/launch/jurisdictions.ts).");
    await ctx.db.insert("agreementJurisdictions", { ...reviewFields(args, new Date().toISOString().slice(0, 10)), recordedBy: ctx.staff.email });
    return null;
  },
});

// ── The staffing plan ───────────────────────────────────────────────────────────────────

export const staffing = managerQuery({
  args: {},
  handler: async (ctx) => {
    const launch = await launchOf(ctx, ctx.companyId);
    const workload = launch?.decisions.workload ?? {};
    const { startDay, plan } = await planNow(ctx, ctx.company, workload, Date.now());
    const saved = await ctx.db.query("staffingPlans").withIndex("by_company_day", (q) => q.eq("companyId", ctx.companyId)).order("desc").first();
    return { startDay, plan, workload, savedAt: saved?.updatedAt ?? null, timezone: ctx.company.timezone, isOwner: isOwner(ctx.role) };
  },
});

export const setWorkload = ownerMutation({
  fullPlan: true,
  args: { residentialVisitsPerWeek: v.optional(v.number()), commercialVisitsPerWeek: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const launch = await launchOf(ctx, ctx.companyId);
    const now = Date.now();
    const decisions = checked({ ...(launch?.decisions ?? startingDecisions(await gather(ctx, ctx.company))), workload: args });
    if (launch) await ctx.db.patch(launch._id, { decisions, revision: launch.revision + 1, ...(launch.approved ? { approved: { ...launch.approved, decisions: { ...launch.approved.decisions, workload: args } } } : {}), updatedAt: now });
    else await ctx.db.insert("launches", { companyId: ctx.companyId, status: "review", version: 0, revision: 1, decisions, createdAt: now, updatedAt: now });
    await savePlan(ctx, ctx.company, ctx.member, args, now);
    await ctx.scheduler.runAfter(0, internal.launch.wake, { companyId: ctx.companyId, key: "dispatch:plan" });
    return null;
  },
});

// ── The repeat-business program ─────────────────────────────────────────────────────────

export const programs = managerQuery({
  args: {},
  handler: async (ctx) => {
    const facts = await gather(ctx, ctx.company);
    const now = Date.now();
    const rows = await Promise.all(PROGRAMS.map((key) => programRow(ctx, ctx.companyId, key)));
    const lapse = rows[2]?.timing.lapseDays ?? 60;
    const count = await audiences(ctx, ctx.companyId, lapse, now);
    return {
      isOwner: isOwner(ctx.role), company: ctx.company.name, completed: count.completed,
      programs: await Promise.all(PROGRAMS.map(async (key, at) => {
        const row = rows[at];
        const program = row ? { key, messages: row.messages, timing: row.timing } : startingProgram(key, { cadence: facts.inputs.cadence ?? null, lapseDays: ctx.company.retention?.followUpPlan?.lapseDays ?? null });
        const workflow = row?.workflowId ? await ctx.db.get(row.workflowId) : null;
        const inside = workflow ? await ctx.db.query("customWorkflowRuns").withIndex("by_workflow_status", (q) => q.eq("workflowId", workflow._id).eq("status", "active")).take(100) : [];
        const next = inside.map((entry) => entry.nextAt).filter((value): value is number => typeof value === "number").sort((a, b) => a - b)[0] ?? null;
        return { key, title: PROGRAM_TITLES[key], saved: row !== null, revision: row?.revision ?? 0, messages: program.messages, timing: program.timing, about: programWorkflow(program).about, count: count[key], running: workflow?.state === "live", workflow: workflow ? { id: workflow._id, state: workflow.state } : null, inside: inside.length, nextSendAt: next };
      })),
    };
  },
});

/** Changes a sequence's words or timing. A workflow already running keeps its own version until it is published again here. */
export const saveProgram = managerMutation({
  fullPlan: true,
  args: { key: v.union(v.literal("first_clean"), v.literal("protect_recurring"), v.literal("win_back")), revision: v.number(), messages: v.array(v.object({ step: v.string(), subject: v.string(), body: v.string() })), timing: v.record(v.string(), v.number()) },
  handler: async (ctx, args) => {
    const row = await programRow(ctx, ctx.companyId, args.key);
    if ((row?.revision ?? 0) !== args.revision) throw userError("Someone changed this sequence after you opened it. Your screen now shows the latest.");
    const start = startingProgram(args.key, { cadence: null, lapseDays: null });
    if (args.messages.map((m) => m.step).join() !== start.messages.map((m) => m.step).join()) throw userError("A sequence keeps its own steps. Change their words, or edit its workflow.");
    const program = { key: args.key, messages: args.messages.map((m) => ({ step: m.step, subject: m.subject.replace(/\s+/g, " ").trim(), body: m.body.trim() })), timing: args.timing };
    const problem = programProblem(program);
    if (problem) throw userError(problem);
    const now = Date.now();
    if (row) await ctx.db.patch(row._id, { messages: program.messages, timing: program.timing, revision: row.revision + 1, editedBy: ctx.member._id, updatedAt: now });
    else await ctx.db.insert("retentionPrograms", { companyId: ctx.companyId, key: args.key, messages: program.messages, timing: program.timing, revision: 1, editedBy: ctx.member._id, createdAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "retention.program_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { program: args.key } });
    return null;
  },
});

/**
 * A client's own page for one repeating plan: a private link, no sign-in and no account (docs/recurring/06-client-page.md).
 *
 * The link is the only way in. It names one plan of one client, ends by itself and can be ended at any time. Opening it, or a
 * mail program looking at it, changes nothing. What a client presses there is a request: a person at the company makes the
 * change, with the same preview and the same rules as always, so a forwarded link can never move a visit or money by itself.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { bookingSettingsOf } from "./lib/booking/settings";
import { companyQuery, managerMutation, salesLinkMutation, salesLinkQuery } from "./lib/builders";
import { readProfile } from "./lib/compliance/profile";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { fileUrl } from "./lib/files/intake";
import { payToken, payUrl } from "./lib/finance/payLinks";
import { allow } from "./lib/rateLimit";
import { free, lotsOf } from "./lib/recurring/benefits";
import { controlOn, recurringOn, requireControl } from "./lib/recurring/controls";
import { invoicesOf } from "./lib/recurring/project";
import { loadPlan, termsOf } from "./lib/recurring/sources";
import { isOwner } from "./lib/roles";
import { addDays } from "./lib/sales/cadence";
import { linkToken, linkUrl, newLinkId, salesLinksConfigured } from "./lib/sales/links";
import { todayIn } from "./lib/sales/plans";
import { liveTaskByKey, openTask, setTaskState } from "./lib/taskState";
import { text } from "./lib/text";

const DAY = 86_400_000;
/** How long before a visit a client may still ask to skip or move it. Later than this they are asked to call. */
const NOTICE = 24 * 3_600_000;
const DAYS = [30, 90, 365] as const;
export const canValidator = v.object({ skip: v.boolean(), move: v.boolean(), pause: v.boolean(), end: v.boolean(), extra: v.boolean(), money: v.boolean() });
type Link = { link: Doc<"planLinks">; company: Doc<"companies"> };

// ── The company's side ──────────────────────────────────────────────────────────────────────────────

const stateOf = (link: Doc<"planLinks">, now: number) => (link.revoked ? ("ended" as const) : link.expiresAt <= now ? ("expired" as const) : ("open" as const));

export const forPlan = companyQuery({
  args: { ref: v.string() },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const now = Date.now();
    const links = await ctx.db
      .query("planLinks")
      .withIndex("by_company_ref", (q) => q.eq("companyId", ctx.companyId).eq("ref", args.ref))
      .order("desc")
      .take(10);
    const live = links.find((link) => stateOf(link, now) === "open") ?? null;
    const asks = await ctx.db
      .query("planAsks")
      .withIndex("by_company_ref", (q) => q.eq("companyId", ctx.companyId).eq("ref", args.ref))
      .order("desc")
      .take(20);
    return {
      ready: salesLinksConfigured(),
      taking: await controlOn(ctx, ctx.companyId, "client_changes"),
      live: live ? { id: live._id, can: live.can, expiresAt: live.expiresAt } : null,
      asks: asks.map((row) => ({ id: row._id, ask: row.ask, state: row.state, answer: row.answer ?? null, at: row.createdAt })),
    };
  },
});

/** Makes the page, or changes what the one they have can do. One plan has one page that works at a time. */
export const make = managerMutation({
  fullPlan: true,
  args: { ref: v.string(), can: canValidator, days: v.number() },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    if (!salesLinksConfigured()) throw userError("Private links aren't set up on Selestial yet.");
    if (!(DAYS as readonly number[]).includes(args.days)) throw userError("Choose how long it stays open.");
    const found = await loadPlan(ctx, ctx.companyId, args.ref);
    if (!found) throw userError("Not found.", "not_found");
    // What a client owes is the Owner's to show, as on every other page of theirs.
    if (args.can.money && !isOwner(ctx.role)) throw userError("Only the Owner can show a client their bills here.");
    const now = Date.now();
    const links = await ctx.db
      .query("planLinks")
      .withIndex("by_company_ref", (q) => q.eq("companyId", ctx.companyId).eq("ref", args.ref))
      .take(50);
    const live = links.find((link) => stateOf(link, now) === "open");
    if (live) {
      await ctx.db.patch(live._id, { can: args.can, expiresAt: now + args.days * DAY, updatedAt: now });
      return { linkId: live._id, again: true };
    }
    const linkId = await ctx.db.insert("planLinks", { companyId: ctx.companyId, customerId: found.plan.customerId, propertyId: found.plan.propertyId, ref: args.ref, publicId: newLinkId(), can: args.can, expiresAt: now + args.days * DAY, createdBy: ctx.member._id, createdAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring.link_made", actor: byMember(ctx), subject: { table: "customers", id: found.plan.customerId }, data: { ref: args.ref, planId: found.plan._id } });
    return { linkId, again: false };
  },
});

/** The page's address, to send. It is worked out each time and never kept. */
export const address = managerMutation({
  args: { linkId: v.id("planLinks") },
  handler: async (ctx, args) => {
    const link = await owned(ctx, args.linkId);
    if (stateOf(link, Date.now()) !== "open") throw userError("This page has closed. Make a new one.");
    const token = await linkToken("plan", link.publicId);
    if (!token) throw userError("Private links aren't set up on Selestial yet.");
    return { url: linkUrl("plan", token) };
  },
});

export const end = managerMutation({
  args: { linkId: v.id("planLinks") },
  handler: async (ctx, args) => {
    const link = await owned(ctx, args.linkId);
    if (link.revoked) return null;
    await ctx.db.patch(link._id, { revoked: { at: Date.now(), by: ctx.member._id, reason: "Ended by the company." }, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring.link_ended", actor: byMember(ctx), subject: { table: "customers", id: link.customerId }, data: { ref: link.ref } });
    return null;
  },
});

/** Says what became of a request. The change was made with the plan's own buttons; this only tells the client's page. */
export const answer = managerMutation({
  args: { askId: v.id("planAsks"), done: v.boolean(), answer: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const ask = await owned(ctx, args.askId);
    if (ask.state !== "waiting") return { already: true };
    const words = args.done ? undefined : text(args.answer ?? "", "What to tell the client", 300);
    await ctx.db.patch(ask._id, { state: args.done ? "done" : "declined", ...(words ? { answer: words } : {}), by: ctx.member._id, updatedAt: Date.now() });
    const task = await liveTaskByKey(ctx, ctx.companyId, `plan-ask:${ask._id}`);
    if (task) await setTaskState(ctx, task, "done", { outcome: args.done ? "The change was made." : "The client was told it can't be done.", closedAt: Date.now() }, byMember(ctx));
    return { already: false };
  },
});

// ── The client's side ───────────────────────────────────────────────────────────────────────────────

async function resolve(ctx: QueryCtx | MutationCtx, publicId: string): Promise<Link | null> {
  if (!recurringOn()) return null;
  const link = await ctx.db
    .query("planLinks")
    .withIndex("by_publicId", (q) => q.eq("publicId", publicId))
    .unique();
  const company = link ? await ctx.db.get(link.companyId) : null;
  return link && company && company.suspendedAt === undefined ? { link, company } : null;
}

/** The plan this link is for, checked again every time: still this client's, at this address, and not someone else's since. */
async function planOf(ctx: QueryCtx | MutationCtx, { link, company }: Link) {
  const found = await loadPlan(ctx, company._id, link.ref);
  if (!found || found.plan.customerId !== link.customerId || found.plan.propertyId !== link.propertyId) return null;
  const customer = await ctx.db.get(link.customerId);
  return customer && customer.status === "active" ? { found, customer, terms: await termsOf(ctx, found, company) } : null;
}

async function bookedVisits(ctx: QueryCtx | MutationCtx, link: Doc<"planLinks">, now: number) {
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_property_start", (q) => q.eq("companyId", link.companyId).eq("propertyId", link.propertyId).gte("startsAt", now).lt("startsAt", now + 70 * DAY))
    .filter((q) => q.and(q.eq(q.field("recurring.ref"), link.ref), q.eq(q.field("status"), "scheduled")))
    .take(8);
  return jobs;
}

export const view = salesLinkQuery({
  kind: "plan",
  resolve,
  args: {},
  handler: async (ctx) => {
    if (!ctx.link) return null;
    const { link, company } = ctx.link;
    const now = Date.now();
    const settings = await bookingSettingsOf(ctx, company);
    const contact = await readProfile(ctx, company._id);
    const brand = { name: settings.profile.displayName, color: settings.profile.brandColor, logoUrl: settings.profile.logo ? await fileUrl(ctx, settings.profile.logo) : null, phone: settings.profile.phone ?? contact.identity.supportPhone ?? null, email: settings.profile.email ?? contact.identity.supportEmail ?? null };
    const state = stateOf(link, now);
    const plan = state === "open" ? await planOf(ctx, ctx.link) : null;
    if (!plan) return { state: "closed" as const, why: state === "expired" ? ("expired" as const) : ("ended" as const), brand };
    const { terms, customer } = plan;
    const property = await ctx.db.get(link.propertyId);
    const visits = await bookedVisits(ctx, link, now);
    const taking = (await controlOn(ctx, company._id, "client_changes")) && terms.state !== "ended";
    const membership = plan.found.source === "service" ? await ctx.db.query("memberships").withIndex("by_plan", (q) => q.eq("planId", plan.found.plan._id as Doc<"servicePlans">["_id"])).first() : null;
    const today = todayIn(terms.timezone);
    const lots = membership ? (await lotsOf(ctx, membership._id)).filter((lot) => lot.expiresOn >= today) : [];
    const bills = [];
    if (link.can.money)
      for (const invoice of await invoicesOf(ctx, terms, 12)) {
        if (invoice.status === "draft" || invoice.status === "void") continue;
        const waiting = invoice.totals.processingCents > 0;
        const token = invoice.status === "open" && !waiting ? await payToken(invoice) : null;
        bills.push({ id: invoice._id, number: invoice.number ?? null, what: invoice.lines[0]?.description ?? "Cleaning", totalCents: invoice.totals.totalCents, owedCents: Math.max(0, invoice.totals.balanceCents - invoice.totals.processingCents), at: invoice.issuedAt ?? invoice.createdAt, paid: invoice.status === "paid", waiting, payUrl: token ? payUrl(token) : null });
      }
    const asks = await ctx.db
      .query("planAsks")
      .withIndex("by_company_ref", (q) => q.eq("companyId", company._id).eq("ref", link.ref))
      .order("desc")
      .take(5);
    return {
      state: "open" as const,
      brand,
      name: customer.name.split(" ")[0] ?? customer.name,
      service: terms.service,
      address: property ? { line1: property.address.line1, city: property.address.city } : null,
      frequency: terms.frequencyWords,
      timezone: terms.timezone,
      plan: { state: terms.state, lastDay: terms.lastDay, pause: terms.pause, cents: terms.cents, unit: terms.unit, billsOn: terms.billsOn, collect: terms.collect },
      // Only what is booked. A day that is only expected is never promised to a client.
      visits: visits.map((job) => ({ id: job._id, startsAt: job.startsAt, arrivalWindowMinutes: job.arrivalWindowMinutes ?? 0, mayAsk: job.startsAt - now > NOTICE })),
      included: membership ? { free: lots.reduce((sum, lot) => sum + free(lot), 0), booked: lots.reduce((sum, lot) => sum + lot.reserved, 0), until: lots.map((lot) => lot.expiresOn).sort()[0] ?? null } : null,
      bills: link.can.money ? bills : null,
      can: taking ? link.can : { skip: false, move: false, pause: false, end: false, extra: false, money: link.can.money },
      asks: asks.map((row) => ({ id: row._id, kind: row.ask.kind, day: "day" in row.ask ? row.ask.day : "from" in row.ask ? row.ask.from : null, state: row.state, answer: row.answer ?? null, at: row.createdAt })),
      expiresAt: link.expiresAt,
    };
  },
});

const no = (why: string) => ({ ok: false as const, why });
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const askValidator = v.union(
  v.object({ kind: v.literal("skip"), jobId: v.id("jobs") }),
  v.object({ kind: v.literal("move"), jobId: v.id("jobs"), day: v.string(), words: v.optional(v.string()) }),
  v.object({ kind: v.literal("pause"), from: v.string(), until: v.optional(v.string()) }),
  v.object({ kind: v.literal("resume") }),
  v.object({ kind: v.literal("end"), from: v.string(), words: v.string() }),
  v.object({ kind: v.literal("extra"), words: v.string() }),
);
const TITLES = { skip: "wants to skip a visit", move: "wants another day", pause: "wants to pause", resume: "wants to start again", end: "wants to end their plan", extra: "asked for extra work" } as const;

/** A client asks for something. It becomes one request for a person, and changes no visit, plan or bill. */
export const ask = salesLinkMutation({
  kind: "plan",
  resolve,
  args: { ask: askValidator, key: v.string() },
  handler: async (ctx, args) => {
    const { link, company } = ctx.link;
    const now = Date.now();
    const plan = stateOf(link, now) === "open" ? await planOf(ctx, ctx.link) : null;
    if (!plan || plan.terms.state === "ended") return no("This page has closed. Please contact us directly.");
    if (!/^[\w-]{8,64}$/.test(args.key)) return no("Reload the page and try again.");
    const seen = await ctx.db
      .query("planAsks")
      .withIndex("by_link_key", (q) => q.eq("linkId", link._id).eq("key", args.key))
      .unique();
    if (seen) return { ok: true as const, askId: seen._id };
    const { ask } = args;
    const may = ask.kind === "resume" ? link.can.pause : link.can[ask.kind];
    if (!may || !(await controlOn(ctx, company._id, "client_changes"))) return no("Please contact us to change this.");
    if (!(await allow(ctx, `plan-ask:${link._id}`, 12, DAY))) return no("That's a lot of requests for one day. Please contact us directly.");
    const today = todayIn(plan.terms.timezone);
    if (ask.kind === "skip" || ask.kind === "move") {
      const visit = (await bookedVisits(ctx, link, now)).find((job) => job._id === ask.jobId);
      if (!visit) return no("That visit isn't on your schedule any more.");
      if (visit.startsAt - now <= NOTICE) return no("That visit is less than a day away. Please call us.");
    }
    const days = [ask.kind === "move" ? ask.day : null, ask.kind === "pause" || ask.kind === "end" ? ask.from : null, ask.kind === "pause" ? (ask.until ?? null) : null].filter((day): day is string => day !== null);
    if (days.some((day) => !DATE.test(day) || day < today || day > addDays(today, 730))) return no("Choose a day from today on.");
    if (ask.kind === "pause" && ask.until && ask.until <= ask.from) return no("Choose a day to start again after the pause begins.");
    if (ask.kind === "resume" && !plan.terms.pause) return no("Your plan isn't paused.");
    const words = "words" in ask && ask.words ? ask.words.trim().slice(0, 500) : undefined;
    if ((ask.kind === "end" || ask.kind === "extra") && !words) return no("Tell us a little more.");
    const waiting = await ctx.db
      .query("planAsks")
      .withIndex("by_company_ref", (q) => q.eq("companyId", company._id).eq("ref", link.ref))
      .order("desc")
      .take(20);
    if (waiting.some((row) => row.state === "waiting" && row.ask.kind === ask.kind && ("jobId" in ask ? "jobId" in row.ask && row.ask.jobId === ask.jobId : true))) return no("You already asked for this. We'll be in touch.");
    const askId = await ctx.db.insert("planAsks", { companyId: company._id, linkId: link._id, customerId: link.customerId, ref: link.ref, key: args.key, ask: { ...ask, ...(words !== undefined ? { words } : {}) } as Doc<"planAsks">["ask"], state: "waiting", createdAt: now, updatedAt: now });
    const taskId = await openTask(ctx, {
      companyId: company._id,
      agent: "retention",
      title: `${plan.customer.name} ${TITLES[ask.kind]}`.slice(0, 200),
      nextAction: `They asked on their own page${days.length ? ` for ${days.join(" to ")}` : ""}. Open the plan in Recurring, look at what the change does, and make it or say no.${words ? ` In their words: "${words.slice(0, 250)}"` : ""}`.slice(0, 500),
      dueAt: now + DAY,
      completionCondition: "The change is made, or the client was told it can't be.",
      about: { table: "customers", id: link.customerId },
      key: `plan-ask:${askId}`,
      actor: { kind: "system" },
    });
    await ctx.db.patch(askId, { taskId });
    await recordEvent(ctx, { companyId: company._id, type: "recurring.client_asked", actor: { kind: "customer", customerId: link.customerId, linkId: link._id }, subject: { table: "customers", id: link.customerId }, data: { ref: link.ref, planId: plan.found.plan._id, kind: ask.kind } });
    return { ok: true as const, askId };
  },
});

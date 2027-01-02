/**
 * Where a Prospector email's links go (docs/prospector/05-campaigns.md §6): the cleaning company's own walkthrough
 * scheduling and quote request pages, at /c/visit/<token>, and the page to manage a booked walkthrough at
 * /c/visit/manage/<token>.
 *
 * The token is the only authorization (salesLinkQuery / salesLinkMutation, kinds "prospect" and "prospect_booking").
 * The page shows the company and its services, never anything Prospector knows about the recipient, so a forwarded
 * link reveals no CRM data; every field is typed by the person filling it in.
 *
 * Reading the page changes nothing: no lead, no interest, no slot is consumed and outreach does not stop. A visit is
 * counted only by `opened`, which the page calls after it has rendered in a browser (link scanners and prefetchers
 * don't run it), and an open is never treated as interest.
 *
 * A submission is received and kept in one transaction (the chosen time is held from that moment, checked again
 * against everything on the member's calendar), then routed to Sales by `route`: the opportunity, the note with
 * what was asked, the walkthrough on Calendar, outreach stopped for that business. Routing is idempotent and retried
 * by `retry`; one that keeps failing is marked for a person, and the page never says "confirmed" before it is.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { salesLinkMutation, salesLinkQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { allow } from "./lib/rateLimit";
import { fileInquiry } from "./lib/sales/intake";
import { linkToken, linkUrl, newLinkId } from "./lib/sales/links";
import { enqueueRun } from "./lib/sales/runs";
import { openSlots, requireOpen, scheduleReadiness } from "./lib/sales/walkthroughs";
import { onDay } from "./lib/prospector/spec";
import { COMMERCIAL_CATEGORIES, settingsOf } from "./lib/prospector/settings";
import { endThread } from "./lib/prospector/threads";

const MINUTE = 60_000;
const SYSTEM = { kind: "system" } as const;

export const BUILDING_TYPES = ["Office", "Medical or dental office", "Property or common areas", "Gym or fitness studio", "Retail store", "School or daycare", "Warehouse or industrial", "Restaurant", "Other", "Not sure"] as const;
export const SIZES = ["Under 5,000 sq ft", "5,000 to 20,000 sq ft", "20,000 to 50,000 sq ft", "Over 50,000 sq ft", "Not sure"] as const;
export const FREQUENCIES = ["Daily", "A few times a week", "Weekly", "Every two weeks", "Monthly", "One time", "Not sure"] as const;

type Found = { link: Doc<"prospectorLinks">; company: Doc<"companies"> };

async function resolve(ctx: QueryCtx | MutationCtx, publicId: string): Promise<Found | null> {
  const link = await ctx.db
    .query("prospectorLinks")
    .withIndex("by_publicId", (q) => q.eq("publicId", publicId))
    .first();
  const company = link ? await ctx.db.get(link.companyId) : null;
  return link && company ? { link, company } : null;
}

type Managed = { request: Doc<"prospectorRequests">; link: Doc<"prospectorLinks">; company: Doc<"companies"> };

async function resolveManage(ctx: QueryCtx | MutationCtx, publicId: string): Promise<Managed | null> {
  const request = await ctx.db
    .query("prospectorRequests")
    .withIndex("by_manage", (q) => q.eq("manageId", publicId))
    .first();
  const link = request ? await ctx.db.get(request.linkId) : null;
  const company = request ? await ctx.db.get(request.companyId) : null;
  return request && link && company ? { request, link, company } : null;
}

function linkState(link: Doc<"prospectorLinks">, now: number): "open" | "expired" | "revoked" {
  if (link.revokedAt !== undefined) return "revoked";
  if (link.expiresAt <= now) return "expired";
  return "open";
}

/** What the company offers, from its published commercial services. Nothing about the recipient. */
async function companyView(ctx: QueryCtx | MutationCtx, company: Doc<"companies">) {
  const settings = await settingsOf(ctx, company._id);
  const services: string[] = [];
  for (const id of settings?.serviceIds ?? []) {
    const row = await ctx.db.get(id);
    if (row && row.companyId === company._id && row.status === "active" && (COMMERCIAL_CATEGORIES as readonly string[]).includes(row.category)) services.push(row.name);
  }
  return { name: settings?.senderName?.trim() || company.name, services: services.slice(0, 8), timezone: company.timezone };
}

// ── The page ──────────────────────────────────────────────────────────────────────────────────────────

export const page = salesLinkQuery({
  kind: "prospect",
  resolve,
  args: {},
  handler: async (ctx) => {
    if (!ctx.link) return null;
    const { link, company } = ctx.link;
    const now = Date.now();
    const state = linkState(link, now);
    const view = await companyView(ctx, company);
    if (state !== "open") return { state, purpose: link.purpose, company: view, preview: link.preview } as const;
    const walk = link.purpose === "walkthrough" ? await scheduleReadiness(ctx, company) : null;
    const slots = walk?.ok ? await openSlots(ctx, company, walk.schedule, now) : [];
    const campaign = link.campaignId ? await ctx.db.get(link.campaignId) : null;
    return {
      state,
      purpose: link.purpose,
      preview: link.preview,
      company: view,
      // "book": choose a time now. "request": ask, and the company replies with times.
      mode: link.purpose === "quote" ? ("quote" as const) : walk?.ok && slots.length ? ("book" as const) : ("request" as const),
      durationMinutes: walk?.ok ? walk.schedule.durationMinutes : null,
      slots: slots.map((slot) => slot.startsAt),
      // A campaign that asks for both offers the other way to answer.
      alsoQuote: campaign?.ask === "both" && link.purpose === "walkthrough",
      options: { buildingTypes: BUILDING_TYPES, sizes: SIZES, frequencies: FREQUENCIES },
    };
  },
});

/** The page rendered in a browser. Counted for the campaign's own view, never as interest, never for a preview. */
export const opened = salesLinkMutation({
  kind: "prospect",
  resolve,
  args: {},
  handler: async (ctx) => {
    const { link } = ctx.link;
    if (link.preview || linkState(link, Date.now()) !== "open") return null;
    if (!(await allow(ctx, `prospect-open:${link._id}`, 20, 60 * MINUTE))) return null;
    await ctx.db.patch(link._id, { opens: link.opens + 1, ...(link.firstOpenedAt === undefined ? { firstOpenedAt: Date.now() } : {}) });
    return null;
  },
});

const clean = (value: string | undefined, max: number) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const contactArgs = v.object({ name: v.string(), email: v.string(), phone: v.optional(v.string()), title: v.optional(v.string()) });
const businessArgs = v.object({ name: v.string(), line1: v.string(), city: v.string(), state: v.string(), postalCode: v.string(), buildingType: v.string(), size: v.string(), frequency: v.string(), notes: v.optional(v.string()) });

function checkForm(contact: { name: string; email: string; phone?: string; title?: string }, business: Doc<"prospectorRequests">["business"]) {
  const out = {
    contact: { name: clean(contact.name, 120), email: clean(contact.email, 200).toLowerCase(), ...(clean(contact.phone, 40) ? { phone: clean(contact.phone, 40) } : {}), ...(clean(contact.title, 120) ? { title: clean(contact.title, 120) } : {}) },
    business: {
      name: clean(business.name, 160),
      line1: clean(business.line1, 200),
      city: clean(business.city, 80),
      state: clean(business.state, 40).toUpperCase(),
      postalCode: clean(business.postalCode, 10),
      buildingType: clean(business.buildingType, 60),
      size: clean(business.size, 60),
      frequency: clean(business.frequency, 60),
      ...(clean(business.notes, 1000) ? { notes: clean(business.notes, 1000) } : {}),
    },
  };
  const problems: string[] = [];
  if (out.contact.name.length < 2) problems.push("Add your name.");
  if (!EMAIL.test(out.contact.email)) problems.push("Add a work email we can reply to.");
  if (!out.business.name) problems.push("Add the business name.");
  if (!out.business.line1 || !out.business.city || !out.business.state) problems.push("Add the site's street, city and state.");
  if (!/^\d{5}(-\d{4})?$/.test(out.business.postalCode)) problems.push("Add the site's ZIP code.");
  if (!(BUILDING_TYPES as readonly string[]).includes(out.business.buildingType)) problems.push("Choose a building type, or Not sure.");
  if (!(SIZES as readonly string[]).includes(out.business.size)) problems.push("Choose an approximate size, or Not sure.");
  if (!(FREQUENCIES as readonly string[]).includes(out.business.frequency)) problems.push("Choose how often, or Not sure.");
  return { ...out, problems };
}

type Submitted = { ok: true; state: Doc<"prospectorRequests">["state"]; manage: string | null; startsAt: number | null; words: string } | { ok: false; words: string; preview?: true; taken?: true };

async function manageUrl(request: Pick<Doc<"prospectorRequests">, "manageId">): Promise<string | null> {
  const token = await linkToken("prospect_booking", request.manageId);
  return token ? linkUrl("prospect_booking", token) : null;
}

/**
 * A walkthrough (with a time, when hours are set) or a quote request. Kept and acknowledged in this transaction;
 * Sales gets it from `route`. The same `clientKey` answers with the same request, so a double click or a retry is one.
 */
export const submit = salesLinkMutation({
  kind: "prospect",
  resolve,
  args: { clientKey: v.string(), purpose: v.union(v.literal("walkthrough"), v.literal("quote")), contact: contactArgs, business: businessArgs, startsAt: v.optional(v.number()), sameAsRecipient: v.optional(v.boolean()), website: v.optional(v.string()) },
  handler: async (ctx, args): Promise<Submitted> => {
    const { link, company } = ctx.link;
    const now = Date.now();
    if (link.preview) return { ok: false, preview: true, words: "This is a preview. Nothing was sent, saved or booked." };
    if (linkState(link, now) !== "open") return { ok: false, words: "This link has expired. Reply to the email and the company will help." };
    // A form a person fills in leaves this empty; a bot that fills in every field is refused quietly.
    if (args.website?.trim()) return { ok: false, words: "Something went wrong. Please try again." };
    const clientKey = args.clientKey.slice(0, 64);
    const repeat = await ctx.db
      .query("prospectorRequests")
      .withIndex("by_link_key", (q) => q.eq("linkId", link._id).eq("clientKey", clientKey))
      .first();
    if (repeat) return { ok: true, state: repeat.state, manage: await manageUrl(repeat), startsAt: repeat.walkthrough?.startsAt ?? null, words: "Already received." };
    if (!(await allow(ctx, `prospect-submit:${link._id}`, 6, 60 * MINUTE))) return { ok: false, words: "Too many tries in a short time. Wait a few minutes and try again." };
    const earlier = await ctx.db
      .query("prospectorRequests")
      .withIndex("by_link", (q) => q.eq("linkId", link._id))
      .take(10);
    if (earlier.filter((row) => row.state !== "cancelled").length >= 3) return { ok: false, words: "This link already has requests waiting. Reply to the email and the company will help." };
    const form = checkForm(args.contact, args.business);
    if (form.problems.length) return { ok: false, words: form.problems.join(" ") };

    let walkthrough: Doc<"prospectorRequests">["walkthrough"];
    if (args.purpose === "walkthrough" && args.startsAt !== undefined) {
      const ready = await scheduleReadiness(ctx, company);
      if (!ready.ok) return { ok: false, words: "Online booking isn't available right now. Send it as a request and the company will reply with times." };
      try {
        const slot = await requireOpen(ctx, company, ready.schedule, args.startsAt, now);
        walkthrough = { startsAt: slot.startsAt, endsAt: slot.endsAt, memberId: ready.schedule.memberId };
      } catch {
        return { ok: false, taken: true, words: "That time was just taken or is no longer available. Please choose another." };
      }
    }
    const sequence = link.sequenceId ? await ctx.db.get(link.sequenceId) : null;
    const purposeWords = args.purpose === "quote" ? "Asked for a quote" : walkthrough ? "Chose a walkthrough time" : "Asked for a walkthrough";
    const requestId = await ctx.db.insert("prospectorRequests", {
      companyId: company._id,
      linkId: link._id,
      purpose: args.purpose,
      clientKey,
      ...(link.campaignId ? { campaignId: link.campaignId } : {}),
      ...(link.organizationId ? { organizationId: link.organizationId } : {}),
      ...(sequence ? { sequenceId: sequence._id } : {}),
      state: "received",
      contact: form.contact,
      business: form.business,
      sameAsRecipient: args.sameAsRecipient === true,
      ...(walkthrough ? { walkthrough } : {}),
      manageId: newLinkId(),
      attempts: 0,
      history: [{ at: now, what: purposeWords }],
      createdAt: now,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.prospectorPublic.route, { requestId });
    const request = (await ctx.db.get(requestId))!;
    return { ok: true, state: "received", manage: await manageUrl(request), startsAt: walkthrough?.startsAt ?? null, words: "Received." };
  },
});

// ── Routing to Sales ──────────────────────────────────────────────────────────────────────────────────

function when(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(at));
}

/**
 * One received request to Sales, in one transaction: the opportunity (the same one a reply from this thread would
 * make), a note with what they asked and who asked, the walkthrough saved on Calendar, outreach to the business
 * stopped, and the account marked as Sales'. Idempotent: a routed request is left as it is.
 */
export const route = internalMutation({
  args: { requestId: v.id("prospectorRequests") },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request || request.state !== "received") return null;
    const company = await ctx.db.get(request.companyId);
    if (!company) return null;
    const now = Date.now();
    const sequence = request.sequenceId ? await ctx.db.get(request.sequenceId) : null;
    const org = request.organizationId ? await ctx.db.get(request.organizationId) : null;
    const original = sequence ? await ctx.db.get(sequence.contactId) : null;
    const campaign = request.campaignId ? await ctx.db.get(request.campaignId) : null;
    const settings = await settingsOf(ctx, company._id);
    const { contact, business } = request;
    const site = `${business.line1}, ${business.city}, ${business.state} ${business.postalCode}`;
    const asked = request.purpose === "quote" ? "a quote" : request.walkthrough ? `a walkthrough on ${when(request.walkthrough.startsAt, company.timezone)}` : "a walkthrough";
    const inquiry = [`${contact.name} asked for ${asked} for ${business.name}.`, `Site: ${site}. ${business.buildingType}, ${business.size}, cleaning ${business.frequency.toLowerCase()}.`, business.notes ? `Notes: ${business.notes}` : ""].filter(Boolean).join(" ");
    const stated = (key: string, value: string) => ({ key, value: value.slice(0, 200), source: { kind: "customer" as const, excerpt: value.slice(0, 200) }, status: "stated" as const, at: request.createdAt });
    const { opportunity, created } = await fileInquiry(ctx, company, {
      contact: { name: contact.name, email: contact.email, ...(contact.phone ? { phone: contact.phone } : {}) },
      kind: "commercial",
      source: { kind: "prospector", externalId: org?._id ?? request.linkId, ...(campaign ? { campaign: campaign.name.slice(0, 80) } : {}) },
      inquiry,
      receivedAt: request.createdAt,
      channel: "email",
      facts: [
        stated("prospector_business", business.name),
        stated("prospector_address", site),
        stated("building_type", business.buildingType),
        stated("approximate_size", business.size),
        stated("frequency", business.frequency),
        ...(contact.title ? [stated("prospector_contact_title", contact.title)] : []),
        ...(business.notes ? [stated("notes", business.notes)] : []),
      ],
      timing: request.walkthrough ? `Walkthrough ${when(request.walkthrough.startsAt, company.timezone)}` : business.frequency,
      consent: [{ channel: "email", source: "web_form", evidence: `Asked for ${request.purpose === "quote" ? "a quote" : "a walkthrough"} on ${settings?.senderName ?? company.name}'s page, from a link in Prospector's email.` }],
      // The same opportunity a reply in this thread makes: a reply and a form from one business are one inquiry.
      dedupeKey: sequence ? `prospector:${sequence._id}` : `prospector-link:${request.linkId}:${request._id}`,
      actor: SYSTEM,
    });

    // Who asked, beside who was emailed: both kept, nothing overwritten.
    const differs = original?.email && original.email.toLowerCase() !== contact.email;
    const lines = [
      `Sourced by Prospector${campaign ? ` · campaign “${campaign.name}”` : ""}.`,
      `${contact.name}${contact.title ? `, ${contact.title}` : ""} (${contact.email}${contact.phone ? `, ${contact.phone}` : ""}) asked for ${asked}.`,
      `Business: ${business.name}. Site: ${site}. ${business.buildingType}; ${business.size}; ${business.frequency}.`,
      ...(business.notes ? [`Their notes: "${business.notes}"`] : []),
      ...(differs ? [`Prospector had emailed ${[original?.name, original?.email].filter(Boolean).join(", ")}${org ? ` at ${org.name}` : ""}. Someone else filled in the form; both are kept, and nothing on file was changed.`] : []),
      ...(org && org.name.toLowerCase() !== business.name.toLowerCase() ? [`The business name they typed differs from the one Prospector found (${org.name}).`] : []),
      request.purpose === "quote" ? "No price was given. Prepare the quote in Sales." : request.walkthrough ? "The walkthrough is on Calendar. Confirm it with them, or change it from the opportunity." : "They asked for a walkthrough without choosing a time. Reply with times.",
    ];
    await ctx.db.insert("salesMessages", { companyId: company._id, opportunityId: opportunity._id, customerId: opportunity.customerId, direction: "note", channel: "internal", author: { kind: "system" }, body: lines.join("\n").slice(0, 4000), at: now });
    if (created) {
      const first = await ctx.db
        .query("salesMessages")
        .withIndex("by_company_opportunity", (q) => q.eq("companyId", company._id).eq("opportunityId", opportunity._id))
        .first();
      await enqueueRun(ctx, opportunity, { trigger: "inquiry", key: `inquiry:${opportunity._id}`, messageId: first?._id });
    } else await enqueueRun(ctx, opportunity, { trigger: "reply", key: `prospect-request:${request._id}` });

    // Outreach to this business stops: Sales has it now.
    if (sequence) await endThread(ctx, sequence, "handed_off", request.purpose === "quote" ? "They asked for a quote. With Sales now." : "They asked for a walkthrough. With Sales now.", now, { coolDown: false });
    if (org && org.owner === "prospector") {
      await ctx.db.patch(org._id, { owner: "sales", stage: "handed_off", opportunityId: opportunity._id, handedOffAt: org.handedOffAt ?? now, activeContactId: undefined, nextAction: `With Sales since ${onDay(now, company.timezone)}. Prospector writes nothing more here.`, updatedAt: now });
      await recordEvent(ctx, { companyId: company._id, type: "prospector.handed_off", actor: SYSTEM, subject: { table: "prospectorOrganizations", id: org._id }, data: { opportunityId: opportunity._id, via: request.purpose } });
    }
    if (original && original.state !== "opted_out" && original.state !== "replied") await ctx.db.patch(original._id, { state: "replied", updatedAt: now });

    // The walkthrough, saved on Calendar for the person who goes, at the time held for it.
    let assessmentId: Id<"assessments"> | undefined;
    let propertyId: Id<"properties"> | undefined;
    if (request.walkthrough && !request.walkthrough.assessmentId) {
      propertyId = await ctx.db.insert("properties", { companyId: company._id, customerId: opportunity.customerId, label: business.name, address: { line1: business.line1, city: business.city, region: business.state, postalCode: business.postalCode }, kind: "commercial", status: "active", createdAt: now });
      assessmentId = await ctx.db.insert("assessments", {
        companyId: company._id,
        customerId: opportunity.customerId,
        propertyId,
        status: "scheduled",
        assessorMemberId: request.walkthrough.memberId,
        scheduledAt: request.walkthrough.startsAt,
        durationMinutes: Math.round((request.walkthrough.endsAt - request.walkthrough.startsAt) / MINUTE),
        siteContact: { name: contact.name, email: contact.email, ...(contact.phone ? { phone: contact.phone } : {}) },
        requiredFindings: [],
        photos: [],
        createdBy: request.walkthrough.memberId,
        createdAt: now,
        updatedAt: now,
      });
    }
    await ctx.db.patch(request._id, {
      state: "routed",
      opportunityId: opportunity._id,
      customerId: opportunity.customerId,
      ...(propertyId ? { propertyId } : {}),
      ...(request.walkthrough && assessmentId ? { walkthrough: { ...request.walkthrough, assessmentId } } : {}),
      problem: undefined,
      history: [...request.history, { at: now, what: request.walkthrough ? "Saved on Calendar and sent to Sales" : "Sent to Sales" }].slice(-20),
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: company._id, type: request.purpose === "quote" ? "prospector.quote_requested" : request.walkthrough ? "prospector.walkthrough_booked" : "prospector.walkthrough_requested", actor: SYSTEM, subject: { table: "prospectorRequests", id: request._id }, data: { opportunityId: opportunity._id } });
    return null;
  },
});

/** Requests whose routing didn't finish are tried again; after three tries one is marked for a person, still holding its time. */
export const retry = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const stuck = await ctx.db
      .query("prospectorRequests")
      .withIndex("by_state_created", (q) => q.eq("state", "received").lt("createdAt", now - 2 * MINUTE))
      .take(50);
    for (const request of stuck) {
      const attempts = (request.attempts ?? 0) + 1;
      if (attempts > 3) {
        await ctx.db.patch(request._id, { state: "needs_attention", problem: "It couldn't be sent to Sales automatically. Open it and add it by hand.", history: [...request.history, { at: now, what: "Needs a person: routing to Sales failed" }].slice(-20), updatedAt: now });
        await recordEvent(ctx, { companyId: request.companyId, type: "prospector.request_needs_attention", actor: SYSTEM, subject: { table: "prospectorRequests", id: request._id } });
        continue;
      }
      await ctx.db.patch(request._id, { attempts, updatedAt: now });
      await ctx.scheduler.runAfter(attempts * MINUTE, internal.prospectorPublic.route, { requestId: request._id });
    }
    return stuck.length;
  },
});

// ── Managing a booked walkthrough ─────────────────────────────────────────────────────────────────────

export const manage = salesLinkQuery({
  kind: "prospect_booking",
  resolve: resolveManage,
  args: {},
  handler: async (ctx) => {
    if (!ctx.link) return null;
    const { request, company } = ctx.link;
    const now = Date.now();
    const view = await companyView(ctx, company);
    const assessment = request.walkthrough?.assessmentId ? await ctx.db.get(request.walkthrough.assessmentId) : null;
    const startsAt = assessment?.scheduledAt ?? request.walkthrough?.startsAt ?? null;
    const ready = request.walkthrough && request.state !== "cancelled" ? await scheduleReadiness(ctx, company) : null;
    const slots = ready?.ok ? await openSlots(ctx, company, ready.schedule, now, { ignore: { requestId: request._id, ...(assessment ? { assessmentId: assessment._id } : {}) } }) : [];
    return {
      company: view,
      purpose: request.purpose,
      state: assessment?.status === "cancelled" ? ("cancelled" as const) : request.state,
      // Confirmed only once it is saved on the company's calendar.
      confirmed: request.state === "routed" && (request.purpose === "quote" || !request.walkthrough || assessment?.status === "scheduled"),
      startsAt,
      endsAt: startsAt !== null && request.walkthrough ? startsAt + (request.walkthrough.endsAt - request.walkthrough.startsAt) : null,
      business: request.business.name,
      site: `${request.business.line1}, ${request.business.city}, ${request.business.state} ${request.business.postalCode}`,
      canChange: request.walkthrough !== undefined && request.state !== "cancelled" && startsAt !== null && startsAt > now + 60 * MINUTE,
      slots: slots.map((s) => s.startsAt),
    };
  },
});

async function noteToSales(ctx: MutationCtx, request: Doc<"prospectorRequests">, body: string, now: number) {
  if (!request.opportunityId || !request.customerId) return;
  await ctx.db.insert("salesMessages", { companyId: request.companyId, opportunityId: request.opportunityId, customerId: request.customerId, direction: "note", channel: "internal", author: { kind: "system" }, body, at: now });
}

export const cancel = salesLinkMutation({
  kind: "prospect_booking",
  resolve: resolveManage,
  args: {},
  handler: async (ctx) => {
    const { request, company } = ctx.link;
    const now = Date.now();
    if (request.state === "cancelled") return { ok: true };
    if (!(await allow(ctx, `prospect-manage:${request._id}`, 10, 60 * MINUTE))) throw userError("Too many changes in a short time. Wait a few minutes.", "limit");
    const assessment = request.walkthrough?.assessmentId ? await ctx.db.get(request.walkthrough.assessmentId) : null;
    if (assessment && assessment.status === "scheduled") await ctx.db.patch(assessment._id, { status: "cancelled", updatedAt: now });
    await ctx.db.patch(request._id, { state: "cancelled", history: [...request.history, { at: now, what: "Cancelled by them" }].slice(-20), updatedAt: now });
    await noteToSales(ctx, request, `${request.contact.name} cancelled ${request.walkthrough ? `the walkthrough on ${when(request.walkthrough.startsAt, company.timezone)}` : "their request"} from the link in their confirmation.`, now);
    await recordEvent(ctx, { companyId: company._id, type: "prospector.walkthrough_cancelled", actor: SYSTEM, subject: { table: "prospectorRequests", id: request._id } });
    return { ok: true };
  },
});

export const reschedule = salesLinkMutation({
  kind: "prospect_booking",
  resolve: resolveManage,
  args: { startsAt: v.number() },
  handler: async (ctx, args) => {
    const { request, company } = ctx.link;
    const now = Date.now();
    if (!request.walkthrough || request.state === "cancelled") throw userError("This walkthrough can't be changed here. Reply to the company's email.", "not_allowed");
    if (!(await allow(ctx, `prospect-manage:${request._id}`, 10, 60 * MINUTE))) throw userError("Too many changes in a short time. Wait a few minutes.", "limit");
    const ready = await scheduleReadiness(ctx, company);
    if (!ready.ok) throw userError("Online changes aren't available right now. Reply to the company's email.", "not_allowed");
    const assessmentId = request.walkthrough.assessmentId;
    const slot = await requireOpen(ctx, company, ready.schedule, args.startsAt, now, { requestId: request._id, ...(assessmentId ? { assessmentId } : {}) });
    if (assessmentId) await ctx.db.patch(assessmentId, { scheduledAt: slot.startsAt, durationMinutes: Math.round((slot.endsAt - slot.startsAt) / MINUTE), assessorMemberId: ready.schedule.memberId, updatedAt: now });
    await ctx.db.patch(request._id, { walkthrough: { ...request.walkthrough, startsAt: slot.startsAt, endsAt: slot.endsAt, memberId: ready.schedule.memberId }, history: [...request.history, { at: now, what: `Moved to ${when(slot.startsAt, company.timezone)}` }].slice(-20), updatedAt: now });
    await noteToSales(ctx, request, `${request.contact.name} moved the walkthrough from ${when(request.walkthrough.startsAt, company.timezone)} to ${when(slot.startsAt, company.timezone)}.`, now);
    await recordEvent(ctx, { companyId: company._id, type: "prospector.walkthrough_rescheduled", actor: SYSTEM, subject: { table: "prospectorRequests", id: request._id } });
    return { ok: true, startsAt: slot.startsAt };
  },
});


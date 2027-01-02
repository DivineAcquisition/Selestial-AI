/**
 * One business opened from any of Prospector's views (docs/prospector/08-five-views.md): what is known, where it came from, and the one
 * next step. And saving: one press, free, and undone as easily while nothing else has happened.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import { byMember, recordEvent } from "../events";
import type { Role } from "../roles";
import { ATTRIBUTION } from "../directory/overture";
import { requireWorkspace } from "./access";
import { areaAnswer, prospectingArea } from "./area";
import { eligibility } from "./contacts";
import { accountOf } from "./discover";
import { alsoKnown, knownRecords, nameKeyOf, type Known } from "./fit";
import { activeLookup, lookupView, quoteFor } from "./lookup";
import { openSequenceOf } from "./outreach";
import { draftRow, settingsOf, targetLabel } from "./settings";
import { REPLY_WORDS, STAGE_WORDS } from "./spec";
import type { Who } from "./workspace";

type Ctx = QueryCtx | MutationCtx;
type Org = Doc<"prospectorOrganizations">;
type Place = Doc<"directoryPlaces">;
const PATH = "/app/agents/prospector";

export type NextStep = { do: "open_sales" | "read_reply" | "wait" | "campaign" | "find_contact" | "open_thread" | "save" | "none"; label: string; words: string; href?: string };

/** The company's relationship with a business it hasn't added, if any. Said before anything is offered. */
function standing(known: Known, place: Pick<Place, "nameKey" | "domain">): { code: "customer" | "sales" | "excluded"; words: string } | null {
  const has = (names: Set<string>, domains: Set<string>) => names.has(place.nameKey) || (place.domain !== undefined && domains.has(place.domain));
  if (has(known.excludedNames, known.excludedDomains)) return { code: "excluded", words: "On your do-not-contact list." };
  if (has(known.customerNames, known.customerDomains)) return { code: "customer", words: "Already one of your customers." };
  if (has(known.openNames, known.openDomains)) return { code: "sales", words: "Already an open opportunity in Sales." };
  return null;
}

/** The one thing to do next, from the account's own record. A reply comes before everything; what Sales owns is Sales'. */
export async function nextStep(ctx: Ctx, org: Org, now: number): Promise<NextStep> {
  if (org.owner === "sales") return { do: "open_sales", label: "Open in Sales", words: "Sales has this business now.", href: org.opportunityId ? `/app/agents/sales/pipeline?open=${org.opportunityId}` : "/app/agents/sales/pipeline" };
  if (org.stage === "do_not_contact") return { do: "none", label: "", words: org.nextAction ?? "On your do-not-contact list." };
  if (org.stage === "replied") return { do: "read_reply", label: "Read their reply", words: "They wrote back.", href: `${PATH}/conversations?account=${org._id}` };
  if (await activeLookup(ctx, org)) return { do: "wait", label: "", words: "Prospector is looking for who buys cleaning." };
  if (await openSequenceOf(ctx, org._id)) return { do: "open_thread", label: "Open the conversation", words: org.nextAction ?? "Prospector is writing to them.", href: `${PATH}/accounts?account=${org._id}` };
  const contacts = await ctx.db.query("prospectorContacts").withIndex("by_organization", (q) => q.eq("organizationId", org._id)).take(30);
  if (contacts.some((c) => (c.state === "candidate" || c.state === "active") && eligibility(c, now).ok)) return { do: "campaign", label: "Write to them", words: "There is a verified address. You read the email before anything goes." };
  return { do: "find_contact", label: "Find contact", words: "Look for the person who buys cleaning, and check their address." };
}

/** A place nobody here has added. An account opens through its own record (workspace.ts accountRecord). */
export async function placeRecord(ctx: QueryCtx, company: Doc<"companies">, placeId: Id<"directoryPlaces">, now: number) {
  const place = await ctx.db.get(placeId);
  if (!place) return null;
  const settings = await settingsOf(ctx, company._id);
  const area = areaAnswer(prospectingArea(company, { excludedPostalCodes: settings?.excludedPostalCodes ?? [] }), { postalCode: place.postalCode, lat: place.lat, lng: place.lng });
  // Another company's area isn't this one's to read through a link, even of public facts.
  if (area.inside !== true) return null;
  const org = await accountOf(ctx, company._id, place);
  if (org) return { type: "account" as const, organizationId: org._id };
  const known = standing(await alsoKnown(ctx, company._id, await knownRecords(ctx, company._id), place), place);
  const nameKey = place.nameKey;
  const signal = (await ctx.db.query("prospectorSpotted").withIndex("by_company_status_at", (q) => q.eq("companyId", company._id).eq("status", "new")).order("desc").take(150)).find((row) => nameKeyOf(row.name) === nameKey);
  return {
    type: "place" as const,
    id: place._id,
    name: place.name,
    segment: place.segment,
    kind: targetLabel(place.segment, settings?.customSegments ?? []),
    address: { line1: place.line1 ?? null, city: place.city ?? null, state: place.region, postalCode: place.postalCode ?? null },
    website: place.website ?? null,
    phone: place.phone ?? null,
    why: [area.words, ...(settings?.targets.includes(place.segment) ? ["One of the kinds of business you chose."] : [])],
    standing: known,
    signal: signal ? { id: signal._id, kind: signal.kind, fact: signal.fact, url: signal.sourceUrl, source: signal.sourceName } : null,
    source: { name: ATTRIBUTION, from: place.datasets, release: place.release, updatedAt: place.sourceUpdatedAt ?? null, collectedAt: place.collectedAt },
    now,
  };
}

/** The last thing they wrote, in their own words, so what to do about it can be decided beside it. */
async function lastReply(ctx: QueryCtx, organizationId: Id<"prospectorOrganizations">): Promise<{ from: string | null; words: string; more: boolean; at: number; readAs: string | null } | null> {
  const threads = await ctx.db.query("prospectorSequences").withIndex("by_organization", (q) => q.eq("organizationId", organizationId)).order("desc").take(5);
  const replies = (await Promise.all(threads.map((thread) => ctx.db.query("prospectorMessages").withIndex("by_sequence", (q) => q.eq("sequenceId", thread._id)).order("desc").take(30)))).flat().filter((message) => message.direction === "in");
  const last = replies.sort((a, b) => (b.receivedAt ?? b.createdAt) - (a.receivedAt ?? a.createdAt))[0];
  if (!last) return null;
  const contact = last.contactId ? await ctx.db.get(last.contactId) : null;
  return { from: contact?.name ?? last.from ?? null, words: last.body.slice(0, 600), more: last.body.length > 600, at: last.receivedAt ?? last.createdAt, readAs: last.category ? REPLY_WORDS[last.category] : null };
}

/** An account's next step, price and last lookup: what the inspector says above the account's own record. */
export async function accountNext(ctx: QueryCtx, company: Doc<"companies">, organizationId: Id<"prospectorOrganizations">, role: Role, now: number) {
  const org = await ctx.db.get(organizationId);
  if (!org || org.companyId !== company._id) return null;
  const next = await nextStep(ctx, org, now);
  return { id: org._id, name: org.name, saved: org.savedAt !== undefined, stage: org.stage, stageWords: STAGE_WORDS[org.stage], owner: org.owner, next, quote: next.do === "find_contact" ? await quoteFor(ctx, company, org, role, now) : null, reply: next.do === "read_reply" ? await lastReply(ctx, org._id) : null, lookup: await lookupView(ctx, org) };
}

// ── Saving ────────────────────────────────────────────────────────────────────────────────────────────

/** A company's first saved business needs somewhere to be listed: Prospector's draft settings. Nothing in them is authorized. */
export async function openWorkspace(ctx: MutationCtx, company: Doc<"companies">, now: number): Promise<void> {
  if (!(await settingsOf(ctx, company._id))) await ctx.db.insert("prospectorSettings", await draftRow(ctx, company, now));
}

/**
 * Saves a place to Accounts. Free: nobody is looked up, written to or queued, and a research batch doesn't take it up by
 * itself. A place the company already has is marked saved, never added twice.
 */
export async function savePlaceAs(ctx: MutationCtx & Who, args: { placeId: Id<"directoryPlaces"> }): Promise<{ organizationId: Id<"prospectorOrganizations">; created: boolean }> {
  requireWorkspace(ctx.company);
  const place = await ctx.db.get(args.placeId);
  if (!place) throw userError("That business isn't in the directory any more.", "not_found");
  const now = Date.now();
  await openWorkspace(ctx, ctx.company, now);
  const existing = await accountOf(ctx, ctx.companyId, place);
  if (existing) {
    if (existing.savedAt === undefined) await ctx.db.patch(existing._id, { savedAt: now, savedBy: ctx.member._id });
    return { organizationId: existing._id, created: false };
  }
  const settings = await settingsOf(ctx, ctx.companyId);
  if (areaAnswer(prospectingArea(ctx.company, settings!), { postalCode: place.postalCode, lat: place.lat, lng: place.lng }).inside !== true) throw userError("That business is outside your service area.");
  const known = standing(await alsoKnown(ctx, ctx.companyId, await knownRecords(ctx, ctx.companyId), place), place);
  if (known) throw userError(known.words);
  const organizationId = await ctx.db.insert("prospectorOrganizations", {
    companyId: ctx.companyId,
    name: place.name,
    nameKey: place.nameKey,
    ...(place.domain ? { domain: place.domain } : {}),
    ...(place.website ? { website: place.website } : {}),
    ...(place.phone ? { phone: place.phone } : {}),
    kind: place.segment === "property_management" ? "management_company" : "business",
    target: place.segment,
    address: { ...(place.line1 ? { line1: place.line1 } : {}), ...(place.city ? { city: place.city } : {}), state: place.region, ...(place.postalCode ? { postalCode: place.postalCode } : {}), country: "US", lat: place.lat, lng: place.lng },
    stage: "new",
    owner: "prospector",
    source: { kind: "directory", ref: place.sourceId, at: now },
    placeId: place._id,
    savedAt: now,
    savedBy: ctx.member._id,
    nextAction: "Find who buys cleaning.",
    createdAt: now,
    updatedAt: now,
  });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.business_saved", actor: byMember(ctx), subject: { table: "prospectorOrganizations", id: organizationId } });
  return { organizationId, created: true };
}

/** Whether anything at all has happened with an account since it was saved. */
async function untouched(ctx: MutationCtx, org: Org): Promise<boolean> {
  if (org.source.kind !== "directory" || org.stage !== "new" || org.owner !== "prospector" || org.runId || org.pausedAt !== undefined || org.byHand) return false;
  const [contact, fact, touch, sequence, enrollment, place] = await Promise.all([
    ctx.db.query("prospectorContacts").withIndex("by_organization", (q) => q.eq("organizationId", org._id)).first(),
    ctx.db.query("prospectorFacts").withIndex("by_organization", (q) => q.eq("organizationId", org._id)).first(),
    ctx.db.query("prospectorTouches").withIndex("by_organization", (q) => q.eq("organizationId", org._id)).first(),
    ctx.db.query("prospectorSequences").withIndex("by_organization", (q) => q.eq("organizationId", org._id)).first(),
    ctx.db.query("prospectorEnrollments").withIndex("by_company_org", (q) => q.eq("companyId", org.companyId).eq("organizationId", org._id)).first(),
    ctx.db.query("prospectorLocations").withIndex("by_organization", (q) => q.eq("organizationId", org._id)).first(),
  ]);
  return !contact && !fact && !touch && !sequence && !enrollment && !place;
}

export async function setSavedAs(ctx: MutationCtx & Who, args: { organizationId: Id<"prospectorOrganizations">; saved: boolean }): Promise<{ kept: boolean }> {
  const org = await ctx.db.get(args.organizationId);
  if (!org || org.companyId !== ctx.companyId) throw userError("That business isn't in this company.", "not_found");
  if (args.saved) {
    if (org.savedAt === undefined) await ctx.db.patch(org._id, { savedAt: Date.now(), savedBy: ctx.member._id });
    return { kept: true };
  }
  // Saved a moment ago and nothing since: taking the mark off takes back the press. Anything more, and only the mark goes.
  if (await untouched(ctx, org)) {
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.business_unsaved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    await ctx.db.delete(org._id);
    return { kept: false };
  }
  if (org.savedAt !== undefined) await ctx.db.patch(org._id, { savedAt: undefined, savedBy: undefined });
  return { kept: true };
}

/**
 * Sets a business aside: not for now, and out of every working list. It is not "do not contact", and can be taken up again.
 * Nothing is deleted. One Prospector is writing to, or that Sales has, is ended there first.
 */
export async function setAsideAs(ctx: MutationCtx & Who, args: { organizationId: Id<"prospectorOrganizations">; reason?: string }): Promise<null> {
  const org = await ctx.db.get(args.organizationId);
  if (!org || org.companyId !== ctx.companyId) throw userError("That business isn't in this company.", "not_found");
  if (org.owner !== "prospector") throw userError("Sales has this business now. Close it in Sales instead.");
  if (org.stage === "do_not_contact" || org.stage === "set_aside") return null;
  if ((await openSequenceOf(ctx, org._id)) || (await activeLookup(ctx, org))) throw userError("Prospector is working on this business. Pause it there first.");
  const reason = (args.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "Set aside by your team.";
  await ctx.db.patch(org._id, { stage: "set_aside", setAsideReason: reason, nextAction: undefined, updatedAt: Date.now() });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.account_set_aside", actor: byMember(ctx), subject: { table: "prospectorOrganizations", id: org._id } });
  return null;
}

export async function takeUpAs(ctx: MutationCtx & Who, args: { organizationId: Id<"prospectorOrganizations"> }): Promise<null> {
  const org = await ctx.db.get(args.organizationId);
  if (!org || org.companyId !== ctx.companyId) throw userError("That business isn't in this company.", "not_found");
  if (org.stage !== "set_aside") return null;
  await ctx.db.patch(org._id, { stage: "new", setAsideReason: undefined, runId: undefined, doneStep: undefined, nextAction: "Find who buys cleaning.", updatedAt: Date.now() });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.account_taken_up", actor: byMember(ctx), subject: { table: "prospectorOrganizations", id: org._id } });
  return null;
}

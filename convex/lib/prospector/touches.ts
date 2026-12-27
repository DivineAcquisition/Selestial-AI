/**
 * Calls and visits: outreach a person does with Prospector's research in hand (docs/prospector/06-calls-and-visits.md).
 *
 * Prospector prepares and a person acts. Nothing here dials, texts, sends or travels: these functions say who is
 * worth a call or a visit today and why, what is known about them with its source, and keep what the person says
 * happened. The same rules that hold an email hold a call: never a customer, a Sales account, a business on the
 * do-not-contact list, or one outside the strategy and the service area.
 *
 *  - An answer ends the emails: once someone there has spoken with the team, Prospector writes nothing more on its own.
 *  - "Not interested" puts the business on the do-not-contact list, exactly as Accounts does.
 *  - "Wants a walkthrough" gives it to Sales, with what was said and everything Prospector knows.
 *  - Nothing is made up. A phone number, name, hour or address that isn't known is said to be missing.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { activeSuppressions, blockingSuppression } from "../compliance/permissions";
import { normalAddress } from "../compliance/recipients";
import { milesBetween } from "../coverage";
import { userError } from "../errors";
import { byMember, recordEvent } from "../events";
import type { Fact } from "../sales/agentSchema";
import { fileInquiry } from "../sales/intake";
import { enqueueRun } from "../sales/runs";
import { literals } from "../statuses";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { areaAnswer, prospectingArea } from "./area";
import { doNotContact } from "./gate";
import { handOff } from "./handoff";
import { offerOf, openSequenceOf } from "./outreach";
import { afterBusinessDays, localClock, nextWindow, zoneFor } from "./schedule";
import { settingsOf, targetLabel } from "./settings";
import { REPLY_WORDS, ROLE_WORDS, SEGMENT_DEFS, STAGE_WORDS, type FactTopic, type Segment, type Stage } from "./spec";
import { endThread, PROSPECTOR } from "./threads";
import { closeTasks, excludeAccountAs, type Who } from "./workspace";

type Org = Doc<"prospectorOrganizations">;
type Contact = Doc<"prospectorContacts">;
type Settings = Doc<"prospectorSettings">;

const DAY = 24 * 60 * 60 * 1000;

export const TOUCH_KINDS = ["call", "visit"] as const;
export type TouchKind = (typeof TOUCH_KINDS)[number];
export const TOUCH_OUTCOMES = ["walkthrough", "call_back", "no_answer", "met", "flyer", "not_interested"] as const;
export type TouchOutcome = (typeof TOUCH_OUTCOMES)[number];
export const touchKindValidator = literals(TOUCH_KINDS);
export const touchOutcomeValidator = literals(TOUCH_OUTCOMES);

/** What each kind can end in. */
const ALLOWED: Record<TouchKind, readonly TouchOutcome[]> = {
  call: ["walkthrough", "call_back", "no_answer", "not_interested"],
  visit: ["walkthrough", "met", "flyer", "not_interested"],
};

export const OUTCOME_WORDS: Record<TouchOutcome, string> = {
  walkthrough: "Wants a walkthrough",
  call_back: "Asked for a call back",
  no_answer: "No answer",
  met: "Met someone",
  flyer: "Left a flyer",
  not_interested: "Not interested",
};

/** The pace a person keeps. Small on purpose: a list that can be finished. */
export const TOUCH_LIMITS = {
  /** Calls suggested for a day. Call backs that are due are always added. */
  callsADay: 12,
  /** Unanswered calls to one business before it is left alone. */
  tries: 3,
  /** Business days before an unanswered call is tried again. */
  againAfter: 2,
  /** Days after Prospector's last email that a call or visit still belongs to the same approach, cool-down or not. */
  sameApproach: 14,
  /** Days before a place that was visited is suggested again. */
  visitAgain: 30,
  /** Stops suggested for a trip, and the most one trip holds. */
  stops: 5,
  mostStops: 10,
  /** How far apart, in miles, a suggested trip's stops may be from its first. */
  tripMiles: 6,
  /** The furthest ahead a call back can be asked for. */
  callBackDays: 180,
} as const;

/** The stages a business can be called or visited in. Everything else is Sales', finished with, or not suitable. */
const OPEN_STAGES = ["replied", "contacted", "ready", "researched", "suitable", "finished"] as const satisfies readonly Stage[];

/** A US number as it is dialled and as it is read, or null: one that isn't whole is never offered. */
export function phoneOf(raw: string | undefined | null): { dial: string; shown: string } | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return null;
  return { dial: `+1${ten}`, shown: `${ten.slice(0, 3)} ${ten.slice(3, 6)} ${ten.slice(6)}` };
}

/** What to notice at the door: things anyone can see, for the note Sales gets. */
const LOOK: Partial<Record<Segment, string[]>> = {
  fitness: ["Floors and mats", "Locker rooms", "Glass front", "Cleaner's sign-in"],
  restaurant: ["Dining floor", "Restrooms", "Glass front", "Kitchen entrance"],
  retail: ["Shop floor", "Glass front", "Restrooms", "Stock room"],
  warehouse: ["Floor size", "Break room", "Restrooms", "Loading area"],
  industrial: ["Floor size", "Break room", "Restrooms", "Loading area"],
  multifamily: ["Lobby", "Hallways", "Stairs", "Laundry room"],
  property_management: ["Lobby", "Hallways", "Stairs", "Shared restrooms"],
  hospitality: ["Lobby", "Hallways", "Public restrooms", "Glass front"],
  medical: ["Waiting room", "Exam rooms", "Restrooms", "Cleaner's sign-in"],
  dental: ["Waiting room", "Treatment rooms", "Restrooms", "Cleaner's sign-in"],
};
const LOOK_DEFAULT = ["Floors", "Restrooms", "Glass front", "Cleaner's sign-in"];
export const lookFor = (target: string | undefined): string[] => LOOK[target as Segment] ?? LOOK_DEFAULT;

const firstName = (name: string | undefined | null) => (name ?? "").trim().split(/\s+/)[0] ?? "";
const dayWords = (at: number, zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "long", month: "short", day: "numeric" }).format(new Date(at));
const listWords = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * What to say first. Only what is known and allowed: the caller, the business's name in the strategy, the published
 * services it may offer, the town, and an email that really went. No price, no claim, nothing about other clients.
 */
export function openingLine(input: { kind: TouchKind; caller: string; sender: string; contact: string | null; services: string[]; city: string | null; emailedAt: number | null; wroteBack?: boolean; zone: string }): string {
  const caller = firstName(input.caller);
  // "Harbor Clean Co." ends the sentence itself.
  const sender = input.sender.trim().replace(/\.$/, "");
  const who = caller ? `this is ${caller} with ${sender}` : `this is ${sender}`;
  const first = firstName(input.contact);
  const offer = input.services.length ? `We do ${listWords(input.services.slice(0, 2).map((name) => name.toLowerCase()))}${input.city ? ` here in ${input.city}` : ""}.` : `We're a cleaning company${input.city ? ` here in ${input.city}` : ""}.`;
  if (input.kind === "visit") return `Hi, ${caller ? `I'm ${caller} from ${sender}` : `I'm with ${sender}`}. ${offer} ${first ? `Is ${input.contact!.trim()} in?` : "Who looks after the cleaning here?"}`;
  const emailed = input.wroteBack ? " Thanks for writing back to us." : input.emailedAt !== null ? ` We emailed you on ${new Intl.DateTimeFormat("en-US", { timeZone: input.zone, weekday: "long" }).format(new Date(input.emailedAt))}.` : "";
  return `Hi${first ? ` ${first}` : ""}, ${who}.${emailed} ${offer} Who looks after yours now?`;
}

// ── Who may be approached ────────────────────────────────────────────────────────────────

/** The checks that need only the business itself. The reason it can't be approached, or null. */
function closedWords(org: Org, now: number): string | null {
  if (org.stage === "do_not_contact") return "On your do-not-contact list.";
  if (org.customerId) return "Already one of your customers.";
  if (org.owner !== "prospector" || org.opportunityId || org.stage === "handed_off") return "Sales has this business now.";
  if (org.pausedAt !== undefined) return "Paused by your team.";
  if (org.stage === "set_aside" || org.fit?.verdict === "not_suitable") return org.setAsideReason ?? "It doesn't fit your strategy.";
  if (org.stage === "new") return "Prospector hasn't checked it yet.";
  // The cool-down leaves a business alone. A call or a visit soon after the last email is still the same approach.
  const resting = org.coolDownUntil !== undefined && org.coolDownUntil > now;
  if (resting && org.byHand?.callBackAt === undefined && !(org.lastContactedAt !== undefined && now - org.lastContactedAt < TOUCH_LIMITS.sameApproach * DAY)) return `Resting until ${new Date(org.coolDownUntil!).toISOString().slice(0, 10)}.`;
  return null;
}

/** Outside the strategy as it is now: its industry, its size, or an address placed outside the area. */
function outsideWords(company: Doc<"companies">, settings: Settings, org: Org): string | null {
  if (org.target !== undefined && !settings.targets.includes(org.target)) return "Its industry isn't in your strategy now.";
  if (org.employees !== undefined && ((settings.minEmployees !== undefined && org.employees < settings.minEmployees) || (settings.maxEmployees !== undefined && org.employees > settings.maxEmployees))) return "Its size is outside your strategy now.";
  if (org.address && areaAnswer(prospectingArea(company, settings), org.address).inside === false) return "Outside your prospecting area.";
  return null;
}

async function contactsOf(ctx: QueryCtx | MutationCtx, org: Org): Promise<Contact[]> {
  return ctx.db
    .query("prospectorContacts")
    .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
    .take(20);
}

const personAt = (org: Org, contacts: Contact[]): Contact | null =>
  contacts.find((c) => c.state === "replied") ?? contacts.find((c) => c._id === org.activeContactId) ?? contacts.find((c) => c.state === "active") ?? contacts.find((c) => c.name) ?? contacts[0] ?? null;

/** The do-not-contact list, an opt-out by anyone there, and a number that asked for no messages at all. */
async function refusedWords(ctx: QueryCtx | MutationCtx, org: Org, contacts: Contact[]): Promise<string | null> {
  if (contacts.some((c) => c.state === "opted_out" || c.state === "do_not_contact")) return "Someone there asked not to be contacted.";
  const addresses = contacts.flatMap((c) => (c.email ? [c.email.toLowerCase()] : []));
  // An address is only the way in: the domain and the name are checked with it, so one is given even with no contact.
  for (const address of addresses.length ? addresses.slice(0, 5) : [`nobody@${org.domain ?? "invalid"}`]) {
    const listed = await doNotContact(ctx, org.companyId, address, org);
    if (listed) return listed.words;
  }
  const number = normalAddress("sms", org.phone);
  if (number && blockingSuppression(await activeSuppressions(ctx, org.companyId, "sms", number), "marketing")) return "That number asked not to be contacted.";
  return null;
}

type Thread = { emailedAt: number | null; busy: string | null; reply: { words: string; at: number } | null };

/** Where Prospector's own emails stand: the last one that went, a reply, and whether one is about to go. */
async function threadOf(ctx: QueryCtx | MutationCtx, org: Org): Promise<Thread> {
  const sequences = await ctx.db
    .query("prospectorSequences")
    .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
    .order("desc")
    .take(5);
  const live = sequences.find((s) => s.state === "awaiting_approval" || s.state === "scheduled" || s.state === "active" || s.state === "answering");
  let emailedAt: number | null = null;
  let reply: Thread["reply"] = null;
  for (const sequence of sequences.slice(0, 2)) {
    const messages = await ctx.db
      .query("prospectorMessages")
      .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
      .order("desc")
      .take(20);
    for (const m of messages) {
      if (m.direction === "out" && m.state === "sent" && m.sentAt !== undefined) emailedAt = Math.max(emailedAt ?? 0, m.sentAt);
      if (m.direction === "in" && m.kind === "reply" && m.category && (reply === null || (m.receivedAt ?? m.createdAt) > reply.at)) reply = { words: REPLY_WORDS[m.category], at: m.receivedAt ?? m.createdAt };
    }
  }
  // Its first email hasn't gone yet: a call now would be answered by an email a moment later.
  const busy = live && (live.state === "awaiting_approval" || live.state === "scheduled") ? "Its first email is about to go." : null;
  return { emailedAt, busy, reply };
}

/** The first email of an approved, running campaign is on its way to it, though no thread is open yet. */
async function queuedByCampaign(ctx: QueryCtx | MutationCtx, org: Org): Promise<boolean> {
  const rows = await ctx.db
    .query("prospectorEnrollments")
    .withIndex("by_company_org", (q) => q.eq("companyId", org.companyId).eq("organizationId", org._id))
    .take(10);
  for (const row of rows) if (row.state === "selected" && (await ctx.db.get(row.campaignId))?.status === "active") return true;
  return false;
}

/** Every business in an open stage, the most recently updated first in each. Read once where both lists are shown. */
export async function pool(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Org[]> {
  const found = await Promise.all(
    OPEN_STAGES.map((stage) =>
      ctx.db
        .query("prospectorOrganizations")
        .withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", stage))
        .order("desc")
        .take(200),
    ),
  );
  return found.flat();
}

// ── Calls ─────────────────────────────────────────────────────────────────────────────

export type CallRow = {
  id: Id<"prospectorOrganizations">;
  name: string;
  target: string | null;
  place: string | null;
  person: string | null;
  title: string | null;
  phone: { dial: string; shown: string };
  why: string;
  /** Whether it is a fair time to ring there: weekday, 8 to 6 where they are. */
  when: { now: boolean; words: string };
  tries: number;
};

/** Where they are, now: a fair time to call, or when the next one starts. */
function thereWords(org: Org, company: Doc<"companies">, now: number): { now: boolean; words: string } {
  const zone = zoneFor(org.address?.state, company.timezone);
  const clock = localClock(now, zone);
  const fair = clock.weekday >= 1 && clock.weekday <= 5 && clock.minutes >= 8 * 60 && clock.minutes < 18 * 60;
  if (fair) return { now: true, words: "Now" };
  const next = nextWindow(now, zone, 8, 18);
  const sameDay = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(next)) === new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(now));
  return { now: false, words: sameDay ? "After 8 AM" : `${new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "long" }).format(new Date(next))} from 8` };
}

const placeWords = (org: Org) => [org.address?.city, org.address?.state].filter(Boolean).join(", ") || null;

/** Who to call today, best first: call backs that are due, replies, emails with no answer, no address, then the rest. */
export async function callList(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, settings: Settings, now: number, read?: Org[]): Promise<{ today: CallRow[]; more: CallRow[]; later: { id: Id<"prospectorOrganizations">; name: string; target: string | null; at: number }[]; noNumber: number }> {
  const orgs = read ?? (await pool(ctx, company._id));
  const zone = company.timezone;
  const endOfToday = now + (24 * 60 - localClock(now, zone).minutes) * 60_000;
  const later: { id: Id<"prospectorOrganizations">; name: string; target: string | null; at: number }[] = [];
  let noNumber = 0;
  const open: { org: Org; rank: number; at: number }[] = [];
  for (const org of orgs) {
    if (closedWords(org, now) || outsideWords(company, settings, org)) continue;
    const hand = org.byHand;
    if (!phoneOf(org.phone)) {
      noNumber += 1;
      continue;
    }
    if (hand?.callBackAt !== undefined) {
      if (hand.callBackAt >= endOfToday) later.push({ id: org._id, name: org.name, target: org.target ?? null, at: hand.callBackAt });
      else open.push({ org, rank: 0, at: hand.callBackAt });
      continue;
    }
    if ((hand?.tries ?? 0) >= TOUCH_LIMITS.tries) continue;
    if (hand?.callAfter !== undefined && hand.callAfter > now) continue;
    const rank = org.stage === "replied" ? 1 : org.stage === "contacted" || org.stage === "finished" ? 2 : org.stage === "researched" || org.stage === "suitable" ? 3 : 4;
    open.push({ org, rank, at: -(org.lastContactedAt ?? 0) });
  }
  open.sort((a, b) => a.rank - b.rank || a.at - b.at || a.org.name.localeCompare(b.org.name));
  const rows: { row: CallRow; due: boolean }[] = [];
  for (const { org, rank } of open.slice(0, 80)) {
    if (rows.length >= 40) break;
    const contacts = await contactsOf(ctx, org);
    if (await refusedWords(ctx, org, contacts)) continue;
    const thread = await threadOf(ctx, org);
    if (rank > 0) {
      if (thread.busy || (await queuedByCampaign(ctx, org))) continue;
      // An email gets a day to be read before anyone rings about it.
      if (!thread.reply && thread.emailedAt !== null && now - thread.emailedAt < DAY) continue;
    }
    const person = personAt(org, contacts);
    const why =
      rank === 0
        ? "Asked you to call back"
        : thread.reply
          ? `Wrote back: ${thread.reply.words.toLowerCase()}`
          : (org.byHand?.tries ?? 0) > 0
            ? `No answer ${dayWords(org.byHand!.calledAt!, zone)}`
            : thread.emailedAt !== null
              ? `Emailed ${dayWords(thread.emailedAt, zone)}, no reply`
              : contacts.some((c) => c.email)
                ? "Not emailed yet"
                : "No email address found";
    rows.push({
      due: rank === 0,
      row: { id: org._id, name: org.name, target: org.target ?? null, place: placeWords(org), person: person?.name ?? null, title: person ? (person.title ?? ROLE_WORDS[person.role]) : null, phone: phoneOf(org.phone)!, why, when: thereWords(org, company, now), tries: org.byHand?.tries ?? 0 },
    });
  }
  const size = Math.max(TOUCH_LIMITS.callsADay, rows.filter((r) => r.due).length);
  return { today: rows.slice(0, size).map((r) => r.row), more: rows.slice(size).map((r) => r.row), later: later.sort((a, b) => a.at - b.at).slice(0, 60), noNumber };
}

// ── Visits ─────────────────────────────────────────────────────────────────────────────

type Point = { lat: number; lng: number };
const pointOf = (org: Org): Point | null => (org.address?.lat !== undefined && org.address?.lng !== undefined ? { lat: org.address.lat, lng: org.address.lng } : null);

/** The shortest way through a few places: on from where the person just was, or trying each as the first. */
export function shortestOrder<T>(places: T[], at: (place: T) => Point | null, from: Point | null = null): T[] {
  const known = places.filter((p) => at(p) !== null);
  const rest = places.filter((p) => at(p) === null);
  let best = known;
  let shortest = Infinity;
  const nearest = from && known.length ? known.reduce((a, b) => (milesBetween(from, at(b)!) < milesBetween(from, at(a)!) ? b : a)) : null;
  for (const start of nearest ? [nearest] : known) {
    const left = known.filter((p) => p !== start);
    const order = [start];
    let miles = 0;
    while (left.length) {
      const here = at(order.at(-1)!)!;
      const next = left.reduce((a, b) => (milesBetween(here, at(b)!) < milesBetween(here, at(a)!) ? b : a));
      miles += milesBetween(here, at(next)!);
      order.push(next);
      left.splice(left.indexOf(next), 1);
    }
    if (miles < shortest) {
      shortest = miles;
      best = order;
    }
  }
  return [...best, ...rest];
}

/** A few places close together: around whichever has the nearest neighbours, or, before any is on the map, the ZIP code with the most. */
export function suggestTrip(orgs: Org[]): Org[] {
  const placed = orgs.filter((org) => pointOf(org)).slice(0, 150);
  let best: Org[] = [];
  let spread = Infinity;
  for (const org of placed) {
    const near = placed
      .map((other) => ({ other, miles: milesBetween(pointOf(org)!, pointOf(other)!) }))
      .filter((row) => row.miles <= TOUCH_LIMITS.tripMiles)
      .sort((a, b) => a.miles - b.miles)
      .slice(0, TOUCH_LIMITS.stops);
    const miles = near.reduce((sum, row) => sum + row.miles, 0);
    if (near.length > best.length || (near.length === best.length && miles < spread)) {
      best = near.map((row) => row.other);
      spread = miles;
    }
  }
  const byZip = new Map<string, Org[]>();
  // A place not on the map yet can only be put beside others of its ZIP code.
  for (const org of orgs) if (!pointOf(org) && org.address?.postalCode) byZip.set(org.address.postalCode, [...(byZip.get(org.address.postalCode) ?? []), org]);
  const zip = [...byZip.values()].sort((a, b) => b.length - a.length)[0]?.slice(0, TOUCH_LIMITS.stops) ?? [];
  return zip.length > best.length ? zip : best;
}

export type Stop = { id: Id<"prospectorOrganizations">; name: string; target: string | null; street: string; town: string; point: Point | null; why: string; miles: number | null };

/** Whether a business has a door to knock on: a street, not only a town. */
const hasDoor = (org: Org) => Boolean(org.address?.line1?.trim() && (org.address.city?.trim() || org.address.postalCode?.trim()));

/** Today's trip: the stops a person kept, or a few close together to start from, and what else is near them. */
export async function visitList(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, settings: Settings, now: number, read?: Org[]) {
  const orgs = read ?? (await pool(ctx, company._id));
  const zone = company.timezone;
  let noStreet = 0;
  const doors: Org[] = [];
  for (const org of orgs) {
    if (closedWords(org, now) || outsideWords(company, settings, org)) continue;
    if (!hasDoor(org)) {
      noStreet += 1;
      continue;
    }
    if (org.byHand?.tripAt === undefined && org.byHand?.visitAfter !== undefined && org.byHand.visitAfter > now) continue;
    doors.push(org);
  }
  const kept = doors.filter((org) => org.byHand?.tripAt !== undefined);
  const allowed = async (list: Org[]) => {
    const out: Org[] = [];
    for (const org of list) if (!(await refusedWords(ctx, org, await contactsOf(ctx, org)))) out.push(org);
    return out;
  };
  const chosen = await allowed((kept.length ? kept : suggestTrip(doors)).sort((a, b) => a.name.localeCompare(b.name)));
  // Part way through a trip, the order goes on from the last door, so the next stop never changes behind them.
  const last = kept.length ? (await visitsSince(ctx, company, now)).at(-1) : undefined;
  const lastOrg = last ? await ctx.db.get(last.organizationId) : null;
  const ordered = shortestOrder(chosen, pointOf, lastOrg ? pointOf(lastOrg) : null);
  const why = (org: Org) =>
    org.byHand?.calledAt !== undefined ? `Called ${dayWords(org.byHand.calledAt, zone)}` : org.stage === "replied" ? "Wrote back" : org.lastContactedAt !== undefined ? `Emailed ${dayWords(org.lastContactedAt, zone)}` : "Not contacted yet";
  const view = (org: Org, from: Point | null): Stop => {
    const point = pointOf(org);
    return {
      id: org._id,
      name: org.name,
      target: org.target ?? null,
      street: org.address!.line1!.trim(),
      town: [org.address!.city, [org.address!.state, org.address!.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", "),
      point,
      why: why(org),
      miles: point && from ? Math.round(milesBetween(from, point) * 10) / 10 : null,
    };
  };
  const stops = ordered.map((org, i) => view(org, i > 0 ? pointOf(ordered[i - 1]!) : null));
  const on = new Set(ordered.map((org) => org._id));
  const start = ordered[0] ? pointOf(ordered[0]) : null;
  const zips = new Set(ordered.map((org) => org.address?.postalCode).filter(Boolean));
  const others = doors.filter((org) => !on.has(org._id)).map((org) => ({ org, stop: view(org, start) }));
  others.sort((a, b) => (a.stop.miles ?? Infinity) - (b.stop.miles ?? Infinity) || Number(zips.has(b.org.address?.postalCode)) - Number(zips.has(a.org.address?.postalCode)) || a.org.name.localeCompare(b.org.name));
  const nearby: Stop[] = [];
  for (const { org, stop } of others.slice(0, 40)) {
    if (nearby.length >= 24) break;
    if (!(await refusedWords(ctx, org, await contactsOf(ctx, org)))) nearby.push(stop);
  }
  return { stops, planned: kept.length > 0, nearby, noStreet };
}

// ── What was done today ─────────────────────────────────────────────────────────────────────

/**
 * The newest calls or visits. The pages read them on each account and in Activity now; this stays for one release, because
 * the site already open in a browser reads it while the new one is published (docs/foundation/06-deployments.md).
 */
export async function recentTouches(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, kind: TouchKind, limit = 60) {
  const rows = await ctx.db
    .query("prospectorTouches")
    .withIndex("by_company_kind_at", (q) => q.eq("companyId", companyId).eq("kind", kind))
    .order("desc")
    .take(limit);
  const out = [];
  for (const row of rows) {
    const [org, member] = await Promise.all([ctx.db.get(row.organizationId), ctx.db.get(row.memberId)]);
    out.push({ id: row._id, organizationId: row.organizationId, name: org?.name ?? "A business no longer on file", target: org?.target ?? null, outcome: row.outcome, words: OUTCOME_WORDS[row.outcome], note: row.note ?? null, by: member?.name ?? "Your team", at: row.at, callBackAt: row.callBackAt ?? null, opportunityId: row.opportunityId ?? null });
  }
  return out;
}

/** Since midnight where the company is, oldest first. */
async function touchesToday(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, kind: TouchKind, now: number): Promise<Doc<"prospectorTouches">[]> {
  const midnight = now - localClock(now, company.timezone).minutes * 60_000 - 60_000;
  return ctx.db
    .query("prospectorTouches")
    .withIndex("by_company_kind_at", (q) => q.eq("companyId", company._id).eq("kind", kind).gte("at", midnight))
    .take(200);
}
const visitsSince = (ctx: QueryCtx | MutationCtx, company: Doc<"companies">, now: number) => touchesToday(ctx, company, "visit", now);

/** How many businesses were called or visited today, so "Call 3 of 6" keeps counting as the list shortens. */
export async function doneToday(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, kind: TouchKind, now: number): Promise<number> {
  return new Set((await touchesToday(ctx, company, kind, now)).map((row) => row.organizationId)).size;
}

/** The calls and visits made to one business, and whether a page to make another would open. For its account. */
export async function byHandOf(ctx: QueryCtx, organizationId: Id<"prospectorOrganizations">) {
  const org = (await ctx.db.get(organizationId))!;
  const rows = await ctx.db
    .query("prospectorTouches")
    .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
    .order("desc")
    .take(20);
  const touches = [];
  for (const row of rows) touches.push({ id: row._id, kind: row.kind, words: OUTCOME_WORDS[row.outcome], note: row.note ?? null, noticed: row.noticed ?? [], by: (await ctx.db.get(row.memberId))?.name ?? "Your team", at: row.at });
  const open = org.owner === "prospector" && org.stage !== "do_not_contact" && !org.customerId;
  return { touches, canCall: open && phoneOf(org.phone) !== null, canVisit: open && hasDoor(org), callBackAt: org.byHand?.callBackAt ?? null };
}

// ── One business, for the call or the door ───────────────────────────────────────────────────

const GOOD_TO_KNOW: readonly FactTopic[] = ["hours", "size", "locations", "services", "industry", "management", "other"];

/** Everything a person needs for one call or one door, each fact with where it came from. */
export async function brief(ctx: QueryCtx, who: Pick<Who, "company" | "member">, kind: TouchKind, organizationId: Id<"prospectorOrganizations">, now: number) {
  const { company } = who;
  const org = await ctx.db.get(organizationId);
  if (!org || org.companyId !== company._id) return null;
  const settings = await settingsOf(ctx, company._id);
  if (!settings) return null;
  const contacts = await contactsOf(ctx, org);
  const person = personAt(org, contacts);
  const [thread, facts, offer, touches] = await Promise.all([
    threadOf(ctx, org),
    ctx.db
      .query("prospectorFacts")
      .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
      .take(80),
    offerOf(ctx as unknown as MutationCtx, settings),
    ctx.db
      .query("prospectorTouches")
      .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
      .order("desc")
      .take(10),
  ]);
  const known = facts
    .filter((f) => f.kind === "fact" && f.source.kind !== "reply" && f.confidence !== "low" && GOOD_TO_KNOW.includes(f.topic))
    .sort((a, b) => GOOD_TO_KNOW.indexOf(a.topic) - GOOD_TO_KNOW.indexOf(b.topic) || b.retrievedAt - a.retrievedAt);
  const seen = new Set<string>();
  const good = known.filter((f) => (seen.has(f.topic) ? false : seen.add(f.topic))).slice(0, 3);
  const expected = org.target && org.target in SEGMENT_DEFS ? SEGMENT_DEFS[org.target as Segment].roles[0] : undefined;
  const phone = phoneOf(org.phone);
  const blocked = closedWords(org, now) ?? outsideWords(company, settings, org) ?? (await refusedWords(ctx, org, contacts)) ?? (kind === "call" && !phone ? "Prospector has no phone number for it." : null) ?? (kind === "visit" && !hasDoor(org) ? "Prospector has no street address for it." : null);
  return {
    id: org._id,
    name: org.name,
    target: org.target ?? null,
    targetWords: org.target ? targetLabel(org.target, settings.customSegments) : null,
    /** Named when a source gave a name. Otherwise the role that usually looks after cleaning there. */
    askFor: person?.name ? { name: person.name, title: person.title ?? ROLE_WORDS[person.role], known: true } : { name: `The ${(person?.title ?? (person ? ROLE_WORDS[person.role] : expected ? ROLE_WORDS[expected] : "office manager")).toLowerCase()}`, title: null, known: false },
    email: person?.email ?? null,
    phone,
    website: org.website ?? (org.domain ? `https://${org.domain}` : null),
    address: hasDoor(org) ? { street: org.address!.line1!, town: [org.address!.city, [org.address!.state, org.address!.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ") } : null,
    when: thereWords(org, company, now),
    say: openingLine({ kind, caller: who.member.name ?? "", sender: settings.senderName || company.name, contact: person?.name ?? null, services: offer.services.map((s) => s.name), city: org.address?.city ?? null, emailedAt: thread.emailedAt, wroteBack: thread.reply !== null, zone: company.timezone }),
    good: good.map((f) => ({ id: f._id, topic: f.topic, words: f.statement, source: f.source.label })),
    emailedAt: thread.emailedAt,
    reply: thread.reply,
    look: lookFor(org.target),
    tries: org.byHand?.tries ?? 0,
    callBackAt: org.byHand?.callBackAt ?? null,
    before: touches.map((row) => ({ id: row._id, kind: row.kind, words: OUTCOME_WORDS[row.outcome], note: row.note ?? null, at: row.at })),
    blocked,
    stageWords: STAGE_WORDS[org.stage],
    opportunityId: org.opportunityId ?? null,
    /** When an unanswered call would be tried again. */
    againAt: afterBusinessDays(now, TOUCH_LIMITS.againAfter, zoneFor(org.address?.state, company.timezone), 8, 18),
  };
}

// ── Saying what happened ───────────────────────────────────────────────────────────────────

const words = (value: string | undefined, max: number) => (value ?? "").trim().replace(/\s+/g, " ").slice(0, max);

export type TouchInput = {
  organizationId: Id<"prospectorOrganizations">;
  kind: TouchKind;
  outcome: TouchOutcome;
  note?: string;
  callBackAt?: number;
  noticed?: string[];
  /** Who asked for the walkthrough, as they gave it. */
  person?: { name?: string; email?: string; phone?: string; emailOk?: boolean; when?: string };
};

/** Records a call or a visit a person made, and does the one thing that follows from how it ended. */
export async function recordTouchAs(ctx: MutationCtx & Who, input: TouchInput): Promise<{ opportunityId: Id<"salesOpportunities"> | null; againAt: number | null }> {
  if (!ALLOWED[input.kind].includes(input.outcome)) throw userError(input.kind === "call" ? "That isn't how a call ends." : "That isn't how a visit ends.");
  const org = await ctx.db.get(input.organizationId);
  if (!org || org.companyId !== ctx.companyId) throw userError("That account isn't in this company.");
  if (org.stage === "do_not_contact") throw userError("This business is on your do-not-contact list, so nothing more is recorded for it.");
  if (org.owner !== "prospector") throw userError("Sales has this business now. Add what happened to its opportunity.");
  if (org.customerId) throw userError("This business is already your customer. Add what happened to the customer.");
  const now = Date.now();
  const zone = zoneFor(org.address?.state, ctx.company.timezone);
  const note = words(input.note, 1000);
  const noticed = [...new Set(input.noticed ?? [])].filter((item) => lookFor(org.target).includes(item));
  let callBackAt: number | undefined;
  if (input.outcome === "call_back") {
    if (input.callBackAt === undefined || !Number.isFinite(input.callBackAt)) throw userError("Pick a day to call back.");
    if (input.callBackAt < now - 60_000) throw userError("Pick a day that hasn't passed.");
    if (input.callBackAt > now + TOUCH_LIMITS.callBackDays * DAY) throw userError("Pick a day within the next six months.");
    callBackAt = input.callBackAt;
  }
  const touchId = await ctx.db.insert("prospectorTouches", { companyId: ctx.companyId, organizationId: org._id, kind: input.kind, outcome: input.outcome, memberId: ctx.member._id, at: now, ...(note ? { note } : {}), ...(noticed.length ? { noticed } : {}), ...(callBackAt !== undefined ? { callBackAt } : {}) });
  const actor = byMember(ctx);
  await recordEvent(ctx, { companyId: ctx.companyId, type: input.kind === "call" ? "prospector.called" : "prospector.visited", actor, subject: { table: "prospectorOrganizations", id: org._id }, data: { outcome: input.outcome } });

  // What the next lists read. A promised call back is settled by any call, whatever came of it.
  const unanswered = input.outcome === "no_answer";
  const tries = unanswered ? (org.byHand?.tries ?? 0) + 1 : 0;
  const againAt = unanswered && tries < TOUCH_LIMITS.tries ? afterBusinessDays(now, TOUCH_LIMITS.againAfter, zone, 8, 18) : null;
  const byHand: NonNullable<Org["byHand"]> =
    input.kind === "call"
      ? { ...org.byHand, calledAt: now, tries, callAfter: againAt ?? undefined, callBackAt }
      : { ...org.byHand, visitedAt: now, visitAfter: now + TOUCH_LIMITS.visitAgain * DAY, tripAt: undefined };
  await ctx.db.patch(org._id, { byHand, updatedAt: now });
  const callback = await liveTaskByKey(ctx, ctx.companyId, `prospector:callback:${org._id}`);
  if (callback && input.kind === "call") await setTaskState(ctx, callback, "done", { outcome: `Called: ${OUTCOME_WORDS[input.outcome].toLowerCase()}.`, closedAt: now }, actor);

  if (input.outcome === "not_interested") {
    await excludeAccountAs(ctx, { organizationId: org._id, reason: `Told your team they aren't interested, ${input.kind === "call" ? "on a call" : "on a visit"}.` });
    return { opportunityId: null, againAt: null };
  }
  if (input.outcome === "walkthrough") {
    const opportunityId = await toSales(ctx, { org: (await ctx.db.get(org._id))!, touchId, kind: input.kind, note, noticed, person: input.person ?? {}, now });
    await ctx.db.patch(touchId, { opportunityId });
    return { opportunityId, againAt: null };
  }
  if (input.outcome === "call_back" || input.outcome === "met") {
    // Someone there spoke with the team, so the emails stop: the team carries it from here.
    const open = await openSequenceOf(ctx, org._id);
    if (open) await endThread(ctx, open, "owner", "Your team spoke with them, so Prospector stopped writing.", now, { coolDown: false });
    const nextAction = callBackAt !== undefined ? `Call back ${dayWords(callBackAt, zone)}.` : "Your team met them. Call or visit again when it suits.";
    await ctx.db.patch(org._id, { ...(org.stage === "replied" ? {} : { stage: "contacted" as const }), lastContactedAt: now, coolDownUntil: undefined, nextAction, ...(input.outcome === "met" ? { byHand: { ...byHand, callAfter: afterBusinessDays(now, 5, zone, 8, 18) } } : {}), updatedAt: now });
    if (callBackAt !== undefined) {
      const live = await liveTaskByKey(ctx, ctx.companyId, `prospector:callback:${org._id}`);
      if (live) await setTaskState(ctx, live, "done", { outcome: "A new day was agreed.", closedAt: now }, actor);
      await openTask(ctx, { companyId: ctx.companyId, agent: "prospector", title: `Call ${org.name} back`.slice(0, 200), nextAction: `They asked for a call ${dayWords(callBackAt, zone)}.${note ? ` ${note}` : ""}`.slice(0, 500), dueAt: callBackAt, completionCondition: "Someone called and said how it went.", about: { table: "prospectorOrganizations", id: org._id }, key: `prospector:callback:${org._id}`, actor: PROSPECTOR });
    }
    return { opportunityId: null, againAt: callBackAt ?? null };
  }
  // No answer, or a flyer left: nobody was spoken with, so Prospector's own emails carry on as they were.
  if (input.outcome === "no_answer") await ctx.db.patch(org._id, { nextAction: againAt !== null ? `No answer. Try again ${dayWords(againAt, zone)}.` : `No answer ${TOUCH_LIMITS.tries} times, so it leaves the call list.` });
  return { opportunityId: null, againAt };
}

/** Gives a business that asked for a walkthrough to Sales, as a reply by email would, with what the person heard and saw. */
async function toSales(
  ctx: MutationCtx & Who,
  input: { org: Org; touchId: Id<"prospectorTouches">; kind: TouchKind; note: string; noticed: string[]; person: NonNullable<TouchInput["person"]>; now: number },
): Promise<Id<"salesOpportunities">> {
  const { org, now } = input;
  const contacts = await contactsOf(ctx, org);
  const known = personAt(org, contacts);
  const name = words(input.person.name, 120) || known?.name || "";
  const email = normalAddress("email", input.person.email) ?? undefined;
  const phone = phoneOf(input.person.phone)?.dial ?? phoneOf(org.phone)?.dial;
  if (input.person.email?.trim() && !email) throw userError("That email address doesn't look right.");
  const caller = ctx.member.name?.trim() || "Your team";
  const how = input.kind === "call" ? `when ${caller} called` : `when ${caller} stopped by`;
  const when = words(input.person.when, 200);
  const said = `${name || "Someone"} at ${org.name} asked for a walkthrough ${how}.${when ? ` Suits them: ${when}.` : ""}${input.note ? ` ${input.note}` : ""}`;
  const noteLines = [said, ...(input.noticed.length ? [`Seen at the door: ${listWords(input.noticed).toLowerCase()}.`] : [])];
  const actor = byMember(ctx);

  // They had written back as well: the same opportunity a reply makes, with the whole conversation.
  const sequences = await ctx.db
    .query("prospectorSequences")
    .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
    .order("desc")
    .take(5);
  for (const sequence of sequences) {
    const messages = await ctx.db
      .query("prospectorMessages")
      .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
      .take(40);
    if (!messages.some((m) => m.direction === "in" && m.kind === "reply")) continue;
    const opportunityId = await handOff(ctx, { sequence, why: said, actor, now });
    if (!opportunityId) throw userError("Sales already has this account.");
    const opportunity = (await ctx.db.get(opportunityId))!;
    await ctx.db.insert("salesMessages", { companyId: ctx.companyId, opportunityId, customerId: opportunity.customerId!, direction: "note", channel: "internal", author: { kind: "member", memberId: ctx.member._id }, body: noteLines.join("\n"), at: now });
    await closeTasks(ctx, org, "With Sales.", actor, now);
    return opportunityId;
  }

  const company = ctx.company;
  const stated = (key: string, value: string): Fact => ({ key, value: value.slice(0, 200), source: { kind: "record", ref: input.touchId }, status: "stated", at: now });
  const address = org.address?.line1 ? [org.address.line1, org.address.city, org.address.state, org.address.postalCode].filter(Boolean).join(", ") : null;
  const facts: Fact[] = [
    { key: "prospector_business", value: org.name.slice(0, 200), source: { kind: "record", ref: org._id }, status: "unverified", at: org.createdAt },
    ...(address ? [{ key: "prospector_address", value: address.slice(0, 200), source: { kind: "record" as const, ref: org._id }, status: "unverified" as const, at: org.createdAt }] : []),
    ...(when ? [stated("prospector_timing", when)] : []),
  ];
  const { opportunity, created } = await fileInquiry(ctx, company, {
    contact: { name: name || org.name, ...(email ? { email } : {}), ...(phone ? { phone } : {}) },
    kind: "commercial",
    source: { kind: "prospector", externalId: org._id },
    inquiry: said,
    receivedAt: now,
    channel: "email",
    spoken: true,
    facts,
    ...(when ? { timing: when } : {}),
    // Only when they said so to the person who asked, and that person says so here.
    consent: email && input.person.emailOk ? [{ channel: "email", source: "verbal", evidence: `Told ${caller} to email them, ${input.kind === "call" ? "on a call" : "in person"}.` }] : [],
    dedupeKey: `prospector-touch:${input.touchId}`,
    actor,
  });
  if (created) {
    const research = (
      await ctx.db
        .query("prospectorFacts")
        .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
        .take(20)
    ).filter((fact) => fact.source.kind !== "reply");
    const day = (at: number) => new Date(at).toISOString().slice(0, 10);
    const lines = [
      `Handed over from Prospector on ${day(now)}.`,
      ...noteLines,
      "",
      `Business: ${org.name}${address ? `, ${address}` : ""}${org.website ? ` (${org.website})` : ""}.`,
      ...(known ? [`Contact on file: ${[known.name, known.title, known.email].filter(Boolean).join(", ")}.`] : []),
      ...(research.length ? ["", "Research (source, date, confidence):", ...research.slice(0, 8).map((f) => `  - ${f.statement.slice(0, 160)} (${f.source.label}, ${day(f.retrievedAt)}, ${f.confidence})`)] : []),
    ];
    await ctx.db.insert("salesMessages", { companyId: ctx.companyId, opportunityId: opportunity._id, customerId: opportunity.customerId, direction: "note", channel: "internal", author: { kind: "system" }, body: lines.join("\n").slice(0, 8000), at: now });
    const first = await ctx.db
      .query("salesMessages")
      .withIndex("by_company_opportunity", (q) => q.eq("companyId", ctx.companyId).eq("opportunityId", opportunity._id))
      .first();
    await enqueueRun(ctx, opportunity, { trigger: "inquiry", key: `inquiry:${opportunity._id}`, messageId: first?._id });
  }
  const open = await openSequenceOf(ctx, org._id);
  if (open) await endThread(ctx, open, "handed_off", "They asked your team for a walkthrough. With Sales now.", now, { coolDown: false });
  await ctx.db.patch(org._id, { owner: "sales", stage: "handed_off", opportunityId: opportunity._id, handedOffAt: now, lastContactedAt: now, activeContactId: undefined, nextAction: `With Sales since ${new Date(now).toISOString().slice(0, 10)}. Prospector writes nothing more here.`, updatedAt: now });
  await closeTasks(ctx, org, "With Sales.", actor, now);
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.handed_off", actor, subject: { table: "prospectorOrganizations", id: org._id }, data: { opportunityId: opportunity._id, via: input.kind } });
  return opportunity._id;
}

/** Keeps these stops as the trip, in place of the ones before. Empty clears it, and a trip is suggested again. */
export async function planTripAs(ctx: MutationCtx & Who, organizationIds: Id<"prospectorOrganizations">[]): Promise<{ toLocate: Id<"prospectorOrganizations">[] }> {
  const ids = [...new Set(organizationIds)];
  if (ids.length > TOUCH_LIMITS.mostStops) throw userError(`A trip holds up to ${TOUCH_LIMITS.mostStops} stops.`);
  const settings = await settingsOf(ctx, ctx.companyId);
  if (!settings) throw userError("Set up Prospector first.");
  const now = Date.now();
  const toLocate: Id<"prospectorOrganizations">[] = [];
  for (const id of ids) {
    const org = await ctx.db.get(id);
    if (!org || org.companyId !== ctx.companyId) throw userError("That account isn't in this company.");
    const blocked = closedWords(org, now) ?? outsideWords(ctx.company, settings, org) ?? (hasDoor(org) ? null : "It has no street address.") ?? (await refusedWords(ctx, org, await contactsOf(ctx, org)));
    if (blocked) throw userError(`${org.name} can't be on the trip. ${blocked}`);
  }
  for (const org of await pool(ctx, ctx.companyId)) if (org.byHand?.tripAt !== undefined && !ids.includes(org._id)) await ctx.db.patch(org._id, { byHand: { ...org.byHand, tripAt: undefined } });
  for (const id of ids) {
    const org = (await ctx.db.get(id))!;
    if (org.byHand?.tripAt === undefined) await ctx.db.patch(id, { byHand: { ...org.byHand, tripAt: now } });
    if (!pointOf(org)) toLocate.push(id);
  }
  return { toLocate };
}

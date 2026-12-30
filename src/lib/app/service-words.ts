/**
 * What the Services pages say (docs/services/00-architecture.md): the front page's one answer, where a change is on its way to
 * going live, and how a service runs from booking to what it leaves. Pure, and only from what the server and the pricing
 * engine answer: a step nobody took is never drawn, and an agent that didn't check isn't shown as if it had.
 */
import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../convex/_generated/api";
import { shortCents, usualJob } from "../../../convex/lib/services/card";
import { quote } from "../../../convex/lib/services/engine";
import { profitability, type Costs, type Profitability } from "../../../convex/lib/services/profit";
import type { Category, Spec } from "../../../convex/lib/services/spec";
import { hasPrice } from "../../../convex/lib/services/store";
import type { PartId } from "./services";

export type Catalog = FunctionReturnType<typeof api.services.catalog>;
export type Row = Catalog["services"][number];
export type Waiting = NonNullable<Row["waiting"]>;
export type View = FunctionReturnType<typeof api.services.service>;

export const KIND_WORDS: Record<Category, string> = { residential: "Homes", short_term_rental: "Rentals", commercial: "Offices", property_management: "Managers", post_construction: "Building work", specialty: "Special" };

/** The order people think of them in: homes, rentals, offices, then the rest. */
export const KIND_ORDER = Object.keys(KIND_WORDS) as Category[];

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const bySelestial = (by: string) => by.startsWith("Selestial");
/** What is left over, to the whole dollar: a glance, not an account. */
export const roundDollars = (cents: number) => shortCents(Math.round(cents / 100) * 100);
export const nameOf = (row: Pick<Row, "name" | "draft">) => row.draft?.name || row.name;

// ── The front page ───────────────────────────────────────────────────────────────────────────────

/** A finished draft that differs from what is live and that nobody has sent: ready to publish, or to send to the Owner. One home's own price that waits is its own question, and doesn't hold it up. */
export const readyDraft = (row: Row) => row.status !== "archived" && row.draft !== null && row.draft.blockers === 0 && (row.live === null || row.draft.changed) && row.waiting === null;
export const unfinished = (row: Row) => row.status !== "archived" && row.draft !== null && row.draft.blockers > 0;

/** What leads the page: a change that needs this person, one of theirs that waits for the Owner, one with a date, or a finished draft. */
export type Lead = { row: Row; kind: "yes" | "sent" | "soon" | "ready" };
export function leadsOf(catalog: Catalog): Lead[] {
  if (!catalog.canDraft) return [];
  const of = (row: Row): Lead | null => {
    if (row.waiting) return row.waiting.state === "scheduled" ? { row, kind: "soon" } : { row, kind: catalog.canPublish ? "yes" : "sent" };
    return readyDraft(row) ? { row, kind: "ready" } : null;
  };
  const rank = { yes: 0, sent: 1, ready: 2, soon: 3 } as const;
  return catalog.services
    .map(of)
    .filter((lead): lead is Lead => lead !== null)
    .sort((a, b) => rank[a.kind] - rank[b.kind] || (a.row.waiting?.submittedAt ?? 0) - (b.row.waiting?.submittedAt ?? 0));
}

/** The front page's one answer. */
export function frontSays(catalog: Catalog, writing: boolean): string {
  const offered = catalog.services.filter((row) => row.status !== "archived");
  if (!catalog.canDraft) return offered.some((row) => row.live) ? "What you can offer." : "Nothing to offer yet.";
  if (writing) return "Selestial is writing your services.";
  const leads = leadsOf(catalog);
  const yes = leads.filter((lead) => lead.kind === "yes");
  const prices = yes.every((lead) => lead.row.waiting?.kind === "publish");
  if (yes.length === 1) return prices ? "One price needs your yes." : "One service needs your yes.";
  if (yes.length) return prices ? `${yes.length} prices need your yes.` : `${yes.length} services need your yes.`;
  const sent = leads.filter((lead) => lead.kind === "sent");
  const owner = catalog.owner ?? "The Owner";
  if (sent.length) return sent.length === 1 ? `${owner} has your new price.` : `${owner} has ${sent.length} of your changes.`;
  const ready = leads.filter((lead) => lead.kind === "ready");
  if (ready.length) return ready.length === 1 ? `${nameOf(ready[0]!.row)} is ready to check.` : `${ready.length} are ready to check.`;
  const left = offered.filter(unfinished);
  if (left.length) return left.length === 1 ? `${nameOf(left[0]!)} isn’t finished.` : `${left.length} aren’t finished.`;
  if (!offered.length) return "What do you sell?";
  return "Every price is live.";
}

/** Whether every live price keeps what the Owner wants to keep. Nothing to say until they have said what they pay and keep. */
export function keepsSay(catalog: Catalog): { good: boolean; title: string; detail: string; serviceId: string | null } | null {
  const live = catalog.services.filter((row) => row.status === "active" && row.keeps);
  if (!live.length || catalog.keepAtLeast === null) return null;
  const low = live.filter((row) => row.keeps!.low).sort((a, b) => a.keeps!.percent - b.keeps!.percent);
  if (!low.length) return { good: true, title: `They all keep at least ${catalog.keepAtLeast}%`, detail: "From your costs", serviceId: null };
  const [first] = low;
  const keeps = first!.keeps!;
  const least = keeps.leastCents ? `, ${shortCents(Math.ceil(keeps.leastCents / 100) * 100)} would keep ${catalog.keepAtLeast}%` : "";
  return { good: false, title: `${first!.name} keeps too little`, detail: `${roundDollars(keeps.keepsCents)} of ${roundDollars(keeps.priceCents)}${least}${low.length > 1 ? `. ${low.length - 1} more` : ""}`, serviceId: first!.id };
}

// ── A change on its way ──────────────────────────────────────────────────────────────────────────

export type Face = { kind: "person"; name: string } | { kind: "selestial" } | { kind: "agent"; agent: "dispatch" | "recruiter" | "sales" | "retention"; ok: boolean } | { kind: "yes" } | { kind: "done" } | { kind: "ahead" };
export type Step = { key: string; face: Face; label: string; under?: string; at: "done" | "now" | "next" };

const CHECK_WORDS: Record<string, [ok: string, not: string]> = { dispatch: ["Fits a day", "Isn’t sure"], recruiter: ["Enough cleaners", "Too few cleaners"], sales: ["Looked at it", "Isn’t sure"], retention: ["Looked at it", "Isn’t sure"] };
export const checked = (checks: Waiting["checks"]) => checks.filter((check) => check.status !== "unavailable");
export const concernOf = (checks: Waiting["checks"]) => checks.find((check) => check.status === "concern") ?? null;

const checkSteps = (checks: Waiting["checks"]): Step[] => checked(checks).map((check) => ({ key: check.agent, face: { kind: "agent", agent: check.agent, ok: check.status === "ok" }, label: (CHECK_WORDS[check.agent] ?? ["Checked", "Isn’t sure"])[check.status === "ok" ? 0 : 1], at: "done" }));

/** Who changed it, which agents checked it, whose yes it waits for, and what comes after. */
export function changeSteps(waiting: Waiting, viewer: { canPublish: boolean; owner: string | null }, day: (at: number) => string): Step[] {
  const did = waiting.kind === "archive" ? "asked to stop it" : waiting.kind === "restore" ? "asked to bring it back" : waiting.was ? "changed it" : "wrote it";
  const ends = waiting.kind === "archive" ? "Stopped" : waiting.kind === "restore" ? "Back" : "Live";
  const who: Step = { key: "who", face: bySelestial(waiting.by) ? { kind: "selestial" } : { kind: "person", name: waiting.by }, label: `${waiting.mine ? "You" : bySelestial(waiting.by) ? "Selestial" : firstName(waiting.by)} ${did}`, at: "done" };
  const yes: Step[] =
    waiting.state === "in_review"
      ? [viewer.canPublish ? { key: "yes", face: { kind: "yes" }, label: "Your yes", at: "now" } : { key: "yes", face: viewer.owner ? { kind: "person", name: viewer.owner } : { kind: "ahead" }, label: `${viewer.owner ?? "The Owner"}’s yes`, at: "now" }]
      : [{ key: "yes", face: { kind: "done" }, label: viewer.canPublish ? "You said yes" : `${viewer.owner ?? "The Owner"} said yes`, at: waiting.state === "approved" ? "now" : "done" }];
  const live: Step = { key: "live", face: { kind: "ahead" }, label: ends, ...(waiting.effectiveAt ? { under: day(waiting.effectiveAt) } : {}), at: "next" };
  return [who, ...checkSteps(waiting.checks), ...yes, live];
}

/** Your own draft, before it is sent or published. */
export function draftSteps(input: { by: string; mine: boolean; isNew: boolean; prepared: boolean; priced: boolean; left: number; checks: Waiting["checks"]; canPublish: boolean; owner: string | null }): Step[] {
  const wrote: Step = input.prepared && input.isNew ? { key: "who", face: { kind: "selestial" }, label: "Selestial wrote it", at: "done" } : { key: "who", face: bySelestial(input.by) ? { kind: "selestial" } : { kind: "person", name: input.by }, label: `${input.mine ? "You" : bySelestial(input.by) ? "Selestial" : firstName(input.by)} ${input.isNew ? "wrote it" : "changed it"}`, at: "done" };
  const live: Step = { key: "live", face: { kind: "ahead" }, label: "Live", at: "next" };
  if (input.left) return [wrote, { key: "left", face: { kind: "yes" }, label: input.priced ? `${plural(input.left, "thing")} left` : "Your price", at: "now" }, live];
  const next: Step[] = input.canPublish ? [{ key: "check", face: { kind: "yes" }, label: "Your check", at: "now" }] : [{ key: "check", face: { kind: "yes" }, label: "Send it", at: "now" }, { key: "yes", face: input.owner ? { kind: "person", name: input.owner } : { kind: "ahead" }, label: `${input.owner ?? "The Owner"}’s yes`, at: "next" }];
  return [wrote, ...checkSteps(input.checks), ...next, live];
}

/** "$12 more on every home" when every sample moves by the same amount; otherwise the usual job, before and after. */
export function changeSays(waiting: Waiting): string {
  if (waiting.kind === "archive") return "Stop offering it";
  if (waiting.kind === "restore") return "Offer it again";
  if (!waiting.was) return "A new service";
  const moved = waiting.prices.map((price) => (price.before !== null && price.after !== null ? price.after - price.before : null));
  const [first] = moved;
  if (first !== undefined && first !== null && first !== 0 && moved.every((by) => by === first)) return `${shortCents(Math.abs(first))} ${first > 0 ? "more" : "less"}${moved.length > 1 ? " on every job" : ""}`;
  const usual = waiting.usual;
  if (usual && usual.wasCents !== null && usual.nowCents !== null && usual.wasCents !== usual.nowCents) return `${usual.label}, ${shortCents(usual.wasCents)} to ${shortCents(usual.nowCents)}`;
  return moved.length && moved.every((by) => by === 0) ? "Same price, other changes" : plural(waiting.changes.length || 1, "change");
}

// ── How a service runs ───────────────────────────────────────────────────────────────────────────

/** "About 3½ hours", to the half hour; minutes when it is short. */
export function aboutHours(minutes: number): string {
  if (minutes <= 0) return "No time set";
  if (minutes < 50) return `About ${Math.max(5, Math.round(minutes / 5) * 5)} minutes`;
  const halves = Math.max(2, Math.round(minutes / 30));
  const whole = Math.floor(halves / 2);
  return `About ${whole}${halves % 2 ? "½" : ""} ${halves === 2 ? "hour" : "hours"}`;
}

export type RunStep = { key: "book" | "look" | "pay" | "team" | "clean" | "keep"; title: string; big: string; detail: string; part: PartId; /** It isn't set yet, or it isn't happening. */ off?: boolean };
/** From booking to what is left, each step from the service itself. Costs are the Owner's: without them the last step isn't drawn. */
export function runOf(spec: Spec, input: { forms: readonly { live: boolean }[]; status: View["service"]["status"]; live: boolean; costs: Costs | null; canSeeCosts: boolean }): RunStep[] {
  const { input: job, label } = usualJob(spec);
  const result = quote(spec, job);
  const priced = hasPrice(spec);
  const asks = spec.pricing.method === "custom_quote";
  const above = spec.pricing.method === "per_area" ? spec.pricing.walkthroughAbove : null;
  const online = input.forms.filter((form) => form.live).length;
  const stopped = input.status === "archived";
  const steps: RunStep[] = [];
  if (stopped) steps.push({ key: "book", title: "They book", big: "Not now", detail: "You stopped offering it", part: "booking", off: true });
  else if (!input.live) steps.push({ key: "book", title: "They book", big: "Not yet", detail: input.forms.length ? `On ${plural(input.forms.length, "form")}, once it’s live` : "Pick a booking form", part: "booking", off: true });
  else steps.push({ key: "book", title: asks ? "They ask" : "They book", big: online ? (asks ? "For a price" : "Online") : "With you", detail: online ? plural(online, "booking form") : "Not on a live booking form", part: "booking" });
  if (asks || (above !== null && above > 0)) steps.push({ key: "look", title: "You look", big: "First", detail: asks ? "Before you give a price" : `Over ${above!.toLocaleString("en-US")} ${spec.pricing.method === "per_area" && spec.pricing.unit === "sq_m" ? "m²" : "sq ft"}`, part: "booking" });
  steps.push(priced && result.totalCents !== null ? { key: "pay", title: "They pay", big: shortCents(result.totalCents), detail: label, part: "price" } : priced ? { key: "pay", title: "They pay", big: "Your price", detail: "After you look", part: "price" } : { key: "pay", title: "They pay", big: "Set it", detail: "Everything waits for this", part: "price", off: false });
  steps.push({ key: "team", title: "Dispatch sends", big: plural(result.time.crewSize, "cleaner"), detail: aboutHours(result.time.elapsedMinutes), part: "team" });
  const photos = spec.included.filter((item) => item.requiresPhoto).length;
  steps.push({ key: "clean", title: "They clean", big: spec.included.length ? plural(spec.included.length, "task") : "No tasks", detail: spec.included.length ? (photos ? `${photos} ${photos === 1 ? "needs" : "need"} a photo` : "No photos asked for") : "Say what’s included", part: "included", ...(spec.included.length ? {} : { off: true }) });
  if (input.canSeeCosts) {
    const profit = input.costs?.pay && priced ? profitability(result, input.costs) : null;
    steps.push(profit ? { key: "keep", title: "You keep", big: roundDollars(profit.contributionCents), detail: "After its costs", part: "costs" } : { key: "keep", title: "You keep", big: "?", detail: priced ? "Add what you pay" : "Shows with a price", part: "costs", off: true });
  }
  return stopped ? steps.map((step) => ({ ...step, off: true })) : steps;
}

/** What an agent isn't sure about, in one sentence, and what would settle it when it says so. Read from the change's own figures. */
export function concernSays(check: Waiting["checks"][number], spec: Spec): { says: string; fix: { title: string; yes: string; no: string; field: string; value: number } | null } {
  const { input } = usualJob(spec);
  const now = quote(spec, input).time;
  const who = check.agent === "recruiter" ? "Recruiter" : "Dispatch";
  const says = check.agent === "recruiter" ? "Recruiter says you’re short of cleaners." : now.elapsedMinutes > spec.team.maxVisitMinutes ? "Dispatch says it takes too long." : `${who} isn’t sure about it.`;
  const suggested = check.suggestion;
  if (!suggested || suggested.field !== "team.crewSize") return { says, fix: null };
  const then = quote({ ...spec, team: { ...spec.team, crewSize: suggested.value, maxCrew: Math.max(spec.team.maxCrew, suggested.value) } }, { ...input, crewSize: suggested.value }).time;
  return { says, fix: { title: `Send ${plural(suggested.value, "cleaner")}, and it takes ${aboutHours(then.elapsedMinutes).replace(/^About /, "about ")}`, yes: `Send ${suggested.value}`, no: `Keep ${spec.team.crewSize}`, field: suggested.field, value: suggested.value } };
}

/** The headline over one service, at every moment. */
export function serviceSays(view: View, spec: Spec, draft: { changes: number; left: number; priced: boolean } | null): string {
  const { waiting } = view;
  if (waiting && !waiting.moved) {
    const concern = concernOf(waiting.checks);
    const usual = waiting.usual;
    const moves = usual && usual.wasCents !== null && usual.nowCents !== null && usual.wasCents !== usual.nowCents;
    if (!view.canPublish) return `${view.owner ?? "The Owner"} has ${waiting.mine ? "your" : "the"} ${waiting.kind === "publish" ? (moves ? "new price" : "change") : "request"}.`;
    if (waiting.state === "scheduled") return "It has a date.";
    if (waiting.kind === "archive") return "Stop offering it?";
    if (waiting.kind === "restore") return "Offer it again?";
    if (concern) return concernSays(concern, spec).says;
    return moves ? `${shortCents(usual.wasCents!)} becomes ${shortCents(usual.nowCents!)}?` : view.live ? "This change needs your yes." : "Ready for your yes.";
  }
  if (view.service.status === "archived") return "You stopped offering it.";
  if (draft && !view.live) return !draft.priced ? "It needs a price." : draft.left ? `${plural(draft.left, "thing")} left.` : "It’s ready to go live.";
  if (draft && draft.changes) return `${plural(draft.changes, "change")} so far.`;
  return `How ${spec.name ? inASentence(spec.name) : "it"} runs.`;
}

/** "Standard clean" inside a sentence is "a standard clean"; "Office cleaning" is "office cleaning". A name with capitals of its own stays as written. */
export function inASentence(name: string): string {
  const plain = /^[A-Z][^A-Z]*$/.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name;
  return plain === name || /(ing|service|s)$/i.test(plain) ? plain : `${/^[aeiou]/i.test(plain) ? "an" : "a"} ${plain}`;
}

/** "Price: $150.00 → $165.00." read as its label, the old value and the new one. Anything else is left as written. */
export function beforeAfter(line: string): { label: string; before: string; after: string } | null {
  const match = /^([^:]+): (.+?) → (.+?)\.?$/.exec(line);
  return match ? { label: match[1]!, before: plainMoney(match[2]!), after: plainMoney(match[3]!) } : null;
}
/** "$140.00" is "$140". Cents that aren't zero stay. */
export const plainMoney = (text: string) => text.replace(/(\$[\d,]+)\.00\b/g, "$1");

// ── Whether a price is a good one ────────────────────────────────────────────────────────────────

/**
 * What a job's costs say about its price: whether it needs a look, why in one line, and how much of it stays. "Fine" is only
 * said when nothing the owner asked for is missed: what to keep, and the smallest job they'd take.
 */
export function priceSays(profit: Profitability, costs: Pick<Costs, "floorMarginPercent" | "minimumJobCents">): { low: boolean; title: string; share: string | null } {
  const floor = costs.floorMarginPercent;
  const least = costs.minimumJobCents;
  const keeps = profit.contributionMarginPercent;
  const share = keeps === null || keeps < 0 ? null : `It keeps ${Math.round(keeps)}% of the price${profit.markupPercent === null ? "" : `, ${Math.round(profit.markupPercent)}% on top of its costs`}.`;
  const say = (low: boolean, title: string) => ({ low, title, share });
  if (profit.contributionCents < 0) return say(true, "It costs more than it brings");
  if (floor !== null && profit.floorCents === null) return say(true, `No price can keep ${Math.round(floor)}%`);
  // A month's price covers several visits, so it isn't measured against one small job.
  if (least !== null && profit.visits === 1 && profit.revenueCents < least) return say(true, `It’s under your smallest job, ${shortCents(least)}`);
  if (floor !== null && keeps !== null && keeps < floor) return say(true, `It keeps ${Math.round(keeps)}%. You want ${Math.round(floor)}%`);
  return say(false, floor === null ? `It keeps ${Math.round(keeps ?? 0)}%` : "This price is fine");
}

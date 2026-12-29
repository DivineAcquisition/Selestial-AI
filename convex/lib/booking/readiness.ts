/**
 * Whether an experience can be published, in words an owner acts on. Blockers stop publishing; warnings
 * are shown and do not. Each item names where the fix lives, because most fixes belong to another part
 * of Selestial: a price is fixed in Services, a deposit rule in the booking rules, an agreement
 * in Company Agreements, card payments in Finance. Editing an experience never changes any of them.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { verifiedPlan } from "../billing/access";
import { isFullPlan } from "../billing/catalog";
import { savedCardAccount, savedCardState } from "../finance/autopay";
import { onlinePaymentState } from "../finance/provider";
import { businessSettingsOf } from "../settings/business";
import { startingCents } from "../services/engine";
import { publishedCatalog } from "../services/store";
import type { Spec } from "../services/spec";
import { prepareAgreement, sampleFacts } from "./agreement";
import { anyoneWorks, hasSupply, loadSupply } from "./capacity";
import type { Definition } from "./definition";
import { capabilityOn } from "./capabilities";
import { instantBlocker, pairPolicyId, policyIdFor, sizePlan } from "./logic";
import { daysWords, pairBlocker } from "./pairs";
import { dueNow, policyWords, type BookingSettings } from "./settings";

export type Fix = "services" | "booking_rules" | "agreements" | "finance" | "business" | "experience" | "billing" | "cleaners";

export type Item = { severity: "blocker" | "warning"; message: string; fix: Fix; field?: string };

export const FIX_LINKS: Record<Fix, { href: string; label: string }> = {
  services: { href: "/app/services", label: "Open Services" },
  booking_rules: { href: "/app/agents/sales/booking-forms?panel=rules", label: "Open booking rules" },
  agreements: { href: "/app/agreements/templates", label: "Open agreement templates" },
  finance: { href: "/app/finance/setup", label: "Set up payments" },
  business: { href: "/app/settings/business", label: "Open Business details" },
  experience: { href: "", label: "" },
  billing: { href: "/app/settings/billing", label: "Open Plan & Usage" },
  cleaners: { href: "/app/cleaners", label: "Open Cleaners" },
};

export type Catalog = Map<string, { name: string; spec: Spec; status: Doc<"services">["status"] }>;

export async function catalogOf(ctx: QueryCtx, companyId: Doc<"companies">["_id"]): Promise<Catalog> {
  const out: Catalog = new Map();
  for (const row of await publishedCatalog(ctx, companyId)) out.set(row.service.key, { name: row.version.spec.name, spec: row.version.spec, status: row.service.status });
  return out;
}

/** Everything that would stop this definition from taking a real booking. */
export async function readiness(ctx: QueryCtx, company: Doc<"companies">, def: Definition, settings: BookingSettings, catalog: Catalog): Promise<Item[]> {
  const items: Item[] = [];
  const block = (message: string, fix: Fix, field?: string) => items.push({ severity: "blocker", message, fix, field });
  const warn = (message: string, fix: Fix, field?: string) => items.push({ severity: "warning", message, fix, field });

  if (!isFullPlan(verifiedPlan(company))) block(verifiedPlan(company) ? "Booking pages aren't part of the Recruiter plan. They need Operate." : "Booking pages need an active plan.", "billing");
  if (!settings.handle) block("Choose your booking address in the booking rules (for example /b/bright-homes).", "booking_rules", "handle");

  const shown = def.services.offered.filter((s) => !s.hidden);
  if (!shown.length) block("Offer at least one service.", "experience", "services");
  const specs: Spec[] = [];
  for (const offered of def.services.offered) {
    const found = catalog.get(offered.serviceKey);
    if (!found) block(`"${offered.displayName || offered.serviceKey}" has no published version in Services.`, "services", `service:${offered.serviceKey}`);
    else if (found.status !== "active") block(`"${found.name}" is archived in Services.`, "services", `service:${offered.serviceKey}`);
    else if (!offered.hidden) specs.push(found.spec);
  }
  if (def.services.featuredKey && shown.every((s) => s.serviceKey !== def.services.featuredKey)) warn("The featured service is hidden, so nothing is featured.", "experience", "services");

  // Services whose plans start online, with what still stands in the way of one that is set to.
  const plansStart = new Set<Spec>();
  if (def.behavior.mode === "instant") {
    for (const offered of def.services.offered) {
      const found = catalog.get(offered.serviceKey);
      const rule = offered.repeat;
      if (offered.hidden || !rule || !found) continue;
      const field = `service:${offered.serviceKey}`;
      const stays = (why: string, fix: Fix) => warn(`"${found.name}" is set to start plans online, but customers still send a request: ${why}`, fix, field);
      const policyId = policyIdFor(def, offered.serviceKey);
      const policy = settings.paymentPolicies.find((p) => p.id === policyId);
      if (!capabilityOn(settings, "plans")) stays("recurring visits and monthly plans are switched off in the booking rules.", "booking_rules");
      else if (found.spec.pricing.method === "recurring_package" && found.spec.pricing.basis !== "schedule") stays("this package has a number of visits a month but no schedule to book them by.", "services");
      else if (rule.collect === "card" && (!policy || policy.kind === "none")) stays("a card is only saved with a payment, and nothing is paid when booking.", "booking_rules");
      else if (rule.collect === "card" && !(await savedCardAccount(ctx, company._id))) stays((await savedCardState(ctx, company._id)).why ?? "a card can't be saved yet.", "finance");
      else if (rule.firstKey && !catalog.get(rule.firstKey)) block(`The first visit chosen for "${found.name}" isn't published in Services.`, "services", field);
      else plansStart.add(found.spec);
    }
  }
  if (def.behavior.mode === "instant" && specs.length) {
    const bookable = specs.filter((spec) => plansStart.has(spec) || !instantBlocker(spec, null));
    if (!bookable.length) block("None of the offered services can be booked instantly. Switch to an estimate or walkthrough request, or offer a service with a set price.", "experience", "behavior.mode");
    const startsOnline = (spec: Spec) => plansStart.has(spec);
    for (const spec of specs) {
      const why = startsOnline(spec) ? null : instantBlocker(spec, null);
      if (why) warn(`"${spec.name}": ${why} Customers who choose it send a request instead.`, "services");
      else if (spec.pricing.method === "hourly_per_cleaner" || spec.pricing.method === "hourly_per_crew") warn(`"${spec.name}" is priced by the hour, so customers see an estimate and send a request.`, "services");
      if (spec.modifiers.recurring.enabled && def.services.showFrequencies && !startsOnline(spec)) warn(`"${spec.name}" offers recurring schedules. Choosing one sends a request, because recurring visits and billing aren't connected yet.`, "services");
    }
  }

  const plan = sizePlan(specs, def.sizes.labels, def.behavior.customQuoteAboveArea);
  if (plan.area?.kind === "cards" && plan.area.cards.length === 0) warn("Every size is above the custom-quote size, so every visitor is sent to a request.", "experience", "behavior.customQuoteAboveArea");

  if (def.behavior.promotionId) {
    const carriers = specs.filter((spec) => spec.modifiers.promotions.some((p) => p.id === def.behavior.promotionId));
    if (!carriers.length) block("The chosen offer isn't a promotion on any offered service.", "services", "behavior.promotionId");
    else if (carriers.some((spec) => !spec.modifiers.promotions.find((p) => p.id === def.behavior.promotionId)!.approved)) block("The chosen offer isn't approved in Services.", "services", "behavior.promotionId");
  }

  // Payment: each service's rule from the booking rules, its own or the form's, and a way to take cards.
  const byKey = new Map(def.services.offered.filter((o) => !o.hidden).map((o) => [o.serviceKey, catalog.get(o.serviceKey)] as const));
  const names = (keys: string[]) => keys.map((key) => `"${byKey.get(key)?.name ?? key}"`).join(", ");
  const using = new Map<string, { own: string[]; all: string[] }>();
  if (def.behavior.mode === "instant") {
    for (const offered of def.services.offered) {
      if (offered.hidden) continue;
      const id = policyIdFor(def, offered.serviceKey);
      if (id === null) continue;
      const row = using.get(id) ?? { own: [], all: [] };
      row.all.push(offered.serviceKey);
      if (offered.paymentPolicyId !== undefined) row.own.push(offered.serviceKey);
      using.set(id, row);
    }
    if (!using.size && def.behavior.paymentPolicyId && !shown.length) using.set(def.behavior.paymentPolicyId, { own: [], all: [] });
  }
  let collects = false;
  for (const [id, { own, all }] of using) {
    const policy = settings.paymentPolicies.find((p) => p.id === id);
    // Where it is chosen: on the service's card when only services name it, otherwise on the form.
    const chosenBy = def.behavior.paymentPolicyId === id || !own.length ? "behavior.paymentPolicyId" : `service:${own[0]}`;
    if (!policy) {
      block(chosenBy === "behavior.paymentPolicyId" ? "The chosen payment policy no longer exists in the booking rules." : `The payment policy chosen for ${names(own)} no longer exists in the booking rules. Choose another on its card.`, "booking_rules", chosenBy);
      continue;
    }
    if (policy.kind === "none") continue;
    collects = true;
    const online = await onlinePaymentState(ctx, company._id);
    const provider = online.provider === "square" ? "Square" : "Stripe";
    // A percentage of the least a service can cost: below the provider's minimum, that customer couldn't pay.
    const least = policy.kind === "deposit_percent" ? Math.min(...all.flatMap((key) => (byKey.get(key) ? [startingCents(byKey.get(key)!.spec)] : [])).filter((cents): cents is number => cents !== null && cents > 0)) : Infinity;
    if (Number.isFinite(least) && dueNow(policy, least) < online.minCents) warn(`${policy.percent}% of your smallest price is under $${(online.minCents / 100).toFixed(2)}, the least ${provider} takes online. Those customers are asked to contact you. Raise the deposit to avoid it.`, "booking_rules", chosenBy);
    if (policy.kind === "deposit_fixed" && (policy.cents ?? 0) < online.minCents) block("This deposit is below your payment provider’s minimum. Increase it in booking rules.", "booking_rules", chosenBy);
    if (!online.ready) block(`"${policy.label}" takes a card payment, but online payments through ${provider} aren't ready in Revenue.`, "finance", chosenBy);
  }
  if (collects) {
    if (settings.scheduling.mode === "request") warn("Preferred times are requests and skip payment. Choose open times in booking rules to collect payment at checkout.", "booking_rules");
  } else if (![...using.keys()].length && settings.paymentPolicies.some((p) => p.kind !== "none")) {
    // The company set up a way to be paid and this form doesn't use it: say so here, where the form is published.
    warn(def.behavior.mode === "instant" ? "This form doesn't collect payment. Your booking rules have a payment policy, but it isn't chosen on this form." : "This form sends a request, so it doesn't collect payment. Choose \"Book instantly\" to use a payment policy.", "experience", "behavior.paymentPolicyId");
  } else if (!using.size && def.behavior.mode === "instant") {
    warn("No payment is taken when booking. The visit is invoiced through Revenue as usual.", "booking_rules", "behavior.paymentPolicyId");
  }

  // Agreement: approved, and complete once a booking's facts are filled in.
  if (def.behavior.agreementId) {
    const rule = settings.agreements.find((a) => a.id === def.behavior.agreementId);
    if (!rule) block("The chosen agreement no longer exists in the booking rules.", "booking_rules", "behavior.agreementId");
    else {
      const prepared = await prepareAgreement(ctx, company._id, rule, sampleFacts(settings.profile.displayName, specs[0], company.timezone));
      if (!prepared.ok) {
        const missing = prepared.unresolved.map((u) => u.replace(/^\[\[TO CONFIRM:\s*|\]\]$/g, ""));
        block(missing.length ? `"${rule.label}" still needs: ${[...new Set(missing)].slice(0, 6).join(", ")}. Add them as standing answers in the booking rules.` : prepared.why, missing.length ? "booking_rules" : "agreements", "behavior.agreementId");
      }
    }
  }

  // Terms by service and state: each approved, and complete for that service.
  for (const row of def.behavior.serviceAgreements ?? []) {
    const rule = settings.agreements.find((a) => a.id === row.agreementId);
    const found = catalog.get(row.serviceKey);
    if (!found) continue;
    if (!rule) block(`The ${row.state} agreement for "${found.name}" no longer exists in the booking rules.`, "booking_rules", "behavior.serviceAgreements");
    else {
      const prepared = await prepareAgreement(ctx, company._id, rule, sampleFacts(settings.profile.displayName, found.spec, company.timezone));
      if (!prepared.ok) block(prepared.unresolved.length ? `The ${row.state} agreement for "${found.name}" still needs: ${[...new Set(prepared.unresolved)].slice(0, 6).join(", ")}.` : prepared.why, prepared.unresolved.length ? "booking_rules" : "agreements", "behavior.serviceAgreements");
    }
  }

  await pairItems(ctx, company, def, settings, catalog, (severity, message, fix, field) => items.push({ severity, message, fix, field }));

  for (const t of def.content.trust) if (!t.confirmed) block(`Confirm that "${t.text}" is true before it's published.`, "experience", `trust:${t.id}`);

  // Where and when: the company's own rules, read from Business details.
  const business = businessSettingsOf(company);
  if (!business.serviceAreas.length && !business.radii.length) warn("No service ZIP codes or radius are set. Every ZIP except explicit exclusions is accepted.", "business");
  if (business.serviceAreas.length && business.radii.length) warn("Online booking accepts only your listed ZIP codes. Your radius still applies to staff bookings.", "business");
  if (!business.hours.length) warn("No booking hours are set, so times are offered Monday to Saturday, 8 AM to 6 PM.", "business");
  if (def.behavior.mode === "instant" && settings.scheduling.mode === "capacity") {
    const supply = await loadSupply(ctx, company, Date.now(), Date.now() + 14 * 24 * 60 * 60_000);
    if (!hasSupply(supply) && settings.scheduling.payForPreferred) warn("No ready cleaner has said when they work. Customers can still book your opening hours, one visit at a time. Assign a cleaner to each visit in Dispatch.", "cleaners");
    else if (!hasSupply(supply)) warn("No ready cleaner has said when they work, so customers can only request a time. Payment is skipped until open times are available.", "cleaners");
    else {
      // A cleaner counts for a time only in their own ZIP codes and with the service's skills. A gap in either shows
      // customers a calendar with every day full, which nobody sees from the form itself.
      const worked = new Set(supply.cleaners.flatMap((cleaner) => cleaner.areas));
      const empty = business.serviceAreas.filter((zip) => !worked.has(zip) && !business.excludedAreas.includes(zip));
      if (empty.length) warn(`No ready cleaner with working hours covers ${empty.length === 1 ? empty[0] : `${empty.length} of your ZIP codes (${empty.slice(0, 4).join(", ")}${empty.length > 4 ? "…" : ""})`}, so customers there see every day as full. Add ${empty.length === 1 ? "it" : "them"} to a cleaner's areas.`, "cleaners");
      for (const spec of specs) {
        if (instantBlocker(spec, null)) continue;
        const able = supply.cleaners.filter((cleaner) => spec.team.skills.every((skill) => cleaner.skills.includes(skill))).length;
        if (able < spec.team.crewSize) warn(`"${spec.name}" needs ${spec.team.crewSize === 1 ? "a cleaner" : `${spec.team.crewSize} cleaners`}${spec.team.skills.length ? ` with ${spec.team.skills.join(", ")}` : ""}, and ${able === 0 ? "no ready cleaner with working hours fits" : `only ${able} fit${able === 1 ? "s" : ""}`}. Customers see every day as full for it.`, "cleaners");
      }
    }
  }
  return items;
}

/**
 * Two-visit offers: both services live and able to be one of two visits, a payment policy that still exists, terms that
 * can say one price for both, and the switch in the booking rules. `add` files each against its own offer.
 */
export async function pairItems(ctx: QueryCtx, company: Doc<"companies">, def: Definition, settings: BookingSettings, catalog: Catalog, add: (severity: Item["severity"], message: string, fix: Fix, field: string) => void): Promise<void> {
  const shown = (def.services.pairs ?? []).filter((pair) => !pair.hidden);
  if (!shown.length) return;
  if (def.behavior.mode !== "instant") return add("warning", "This form sends requests, so its two-visit offers aren't shown.", "experience", "behavior.mode");
  if (!capabilityOn(settings, "pairs")) add("warning", "Two-visit offers are switched off in the booking rules, so customers don't see them.", "booking_rules", `pair:${shown[0]!.id}`);
  const online = await onlinePaymentState(ctx, company._id);
  for (const pair of shown) {
    const field = `pair:${pair.id}`;
    const blockers = (["first", "second"] as const).map((which) => {
      const found = catalog.get(pair[which].serviceKey);
      if (!found) return `The ${which} visit's service isn't published in Services`;
      return found.status !== "active" ? `"${found.name}" is archived in Services` : pairBlocker(found.spec, which);
    });
    const why = blockers.find((words) => words !== null);
    if (why) {
      add("blocker", `"${pair.name}" can't be sold: ${why}.`, "services", field);
      continue;
    }
    const [first, second] = [catalog.get(pair.first.serviceKey)!, catalog.get(pair.second.serviceKey)!];
    for (const [which, spec, off] of [["first", first.spec, pair.first.off], ["second", second.spec, pair.second.off]] as const) {
      if (!off || off.kind !== "percent") continue;
      const limit = spec.modifiers.discounts.maxTotalPercent;
      if (off.value > limit) add("warning", `"${pair.name}" takes ${off.value}% off the ${which} visit, but "${spec.name}" allows discounts up to ${limit}% in Services. Customers get ${limit}%.`, "services", field);
    }
    const id = pairPolicyId(def, pair);
    const policy = id ? settings.paymentPolicies.find((p) => p.id === id) : null;
    if (id && !policy) add("blocker", `The payment policy chosen for "${pair.name}" no longer exists in the booking rules.`, "booking_rules", field);
    if (policy && policy.kind !== "none" && !online.ready) add("blocker", `"${pair.name}" takes a card payment, but online payments aren't ready in Revenue.`, "finance", field);
    const rule = def.behavior.agreementId && !def.behavior.serviceAgreements?.length ? settings.agreements.find((a) => a.id === def.behavior.agreementId) : undefined;
    if (rule) {
      const prepared = await prepareAgreement(ctx, company._id, rule, sampleFacts(settings.profile.displayName, first.spec, company.timezone, { name: pair.name, spec: second.spec, days: daysWords(pair) }));
      if (!prepared.ok) add("blocker", `"${pair.name}" needs terms for two visits. ${prepared.why}`, "agreements", field);
    }
  }
}

/** What one offered service does on the page before a customer gives any answer, and what makes it a request. */
export type OfferNote = { kind: "book" | "request" | "off"; badge: string; why: string | null; fix: Fix | null };

/**
 * The Owner's side of the customer's badge (outcome.ts): which cards book, which only send a request, and where that is
 * changed. Facts only a customer brings (their address, the size of their home) are not in it.
 */
export async function offerNotes(ctx: QueryCtx, company: Doc<"companies">, def: Definition, settings: BookingSettings, catalog: Catalog): Promise<Record<string, OfferNote>> {
  const out: Record<string, OfferNote> = {};
  const works = await anyoneWorks(ctx, company._id);
  // Without a ready cleaner, the Owner can still take bookings in the opening hours, one visit at a time.
  const holds = settings.scheduling.mode === "capacity" && (works || settings.scheduling.payForPreferred === true);
  const cards = def.services.offered.some((o) => o.repeat) && (await savedCardAccount(ctx, company._id)) !== null;
  const request = (badge: string, why: string, fix: Fix): OfferNote => ({ kind: "request", badge, why, fix });
  for (const offered of def.services.offered) {
    const spec = catalog.get(offered.serviceKey)?.spec;
    if (!spec) continue;
    const id = policyIdFor(def, offered.serviceKey);
    const policy = settings.paymentPolicies.find((p) => p.id === id);
    // A plan that starts online is a booking like any other here; what still stops one is on the checklist.
    const startsPlan = spec.pricing.method === "recurring_package" && spec.pricing.basis === "schedule" && offered.repeat !== undefined && capabilityOn(settings, "plans") && (offered.repeat.collect === "link" || (policy !== undefined && policy.kind !== "none" && cards));
    const blocked = startsPlan ? null : instantBlocker(spec, null);
    out[offered.serviceKey] =
      def.behavior.mode !== "instant"
        ? request(def.behavior.mode === "estimate_request" ? "Request an estimate" : "Request a walkthrough", "This form sends requests. Choose \"Book instantly\" under How it books to take bookings.", "experience")
        : blocked
          ? request(spec.pricing.method === "custom_quote" ? "Request a quote" : "Request this plan", blocked, "services")
          : spec.pricing.method === "hourly_per_cleaner" || spec.pricing.method === "hourly_per_crew"
            ? request("Request an estimate", "It is priced by the hour, so customers see an estimate.", "services")
            : holds
              ? { kind: "book", badge: policy && policy.kind !== "none" ? `Books. ${policyWords(policy)}` : "Books with nothing due today", why: works ? null : "No ready cleaner has said when they work, so your opening hours are booked, one visit at a time.", fix: works ? null : "cleaners" }
              : settings.scheduling.mode === "request"
                ? request("Request a time", "Your booking rules take preferred times. Choose open times to reserve them and take payment.", "booking_rules")
                : request("Request a time", "No ready cleaner has said when they work, so no time can be reserved and nothing is charged.", "cleaners");
  }
  for (const pair of def.services.pairs ?? []) {
    const id = pairPolicyId(def, pair);
    const policy = settings.paymentPolicies.find((p) => p.id === id);
    out[`pair:${pair.id}`] = !capabilityOn(settings, "pairs")
      ? { kind: "off", badge: "Not shown", why: "Two-visit offers are switched off in the booking rules.", fix: "booking_rules" }
      : def.behavior.mode !== "instant"
        ? { kind: "off", badge: "Not shown", why: "This form sends requests.", fix: "experience" }
        : holds
          ? { kind: "book", badge: policy && policy.kind !== "none" ? `Books both visits. ${policyWords(policy)}` : "Books both visits with nothing due today", why: null, fix: null }
          : request("Request both times", "No time can be reserved with your booking rules and cleaners as they are, so both visits are asked for and nothing is charged.", settings.scheduling.mode === "request" ? "booking_rules" : "cleaners");
  }
  return out;
}

export const blockersOf = (items: Item[]) => items.filter((i) => i.severity === "blocker");

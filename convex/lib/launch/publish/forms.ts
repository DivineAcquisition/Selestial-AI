/**
 * One public booking form per line of work. Homes book a time when the prices and the terms for every state are approved,
 * and ask for an estimate otherwise; businesses always ask for a walkthrough. A page counts only once its published
 * version takes a submission from start to finish (pathCheck) and its address opens from outside the app
 * (convex/launch.ts openPage).
 */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { createExperience, publicUrl, publishDefinition, writeDraft } from "../../../bookingExperiences";
import { sha256 } from "../../agreements/hash";
import { AGREEMENT_FOR } from "../../configure/catalog";
import { defaultDefinition, KIND_LABELS, questionsFor, upgradeDefinition, type CustomQuestion, type Definition } from "../../booking/definition";
import { instantBlocker } from "../../booking/logic";
import { blockersOf, catalogOf, readiness, FIX_LINKS } from "../../booking/readiness";
import { agreementFor, answersComplete, load, recalc, requestReason } from "../../booking/session";
import { onlinePaymentState } from "../../finance/provider";
import { bookingSettingsOf, paymentFor, settingsRow } from "../../booking/settings";
import { canonical, neutralAnswers } from "../../services/store";
import { stateName } from "../../usStates";
import type { Line } from "../creative/concepts";
import { freeHandle, lineOf } from "../facts";
import { LINE_WORDS } from "../plan";
import { ruleId } from "./agreements";
import { keptPrivate, needsYou, notOnPlan, waitingOn, type Access, type Env, type Outcome } from "./env";
import { findService } from "./services";

const SLUG: Record<Line, string> = { residential: "home-cleaning", commercial: "commercial-cleaning" };

/** The company's public address and profile, made once from what it confirmed. What is already there is kept. */
export async function ensurePublicProfile(env: Env): Promise<{ handle: string; made: boolean }> {
  const { ctx, company, f, d, now } = env;
  const settings = await bookingSettingsOf(ctx, company);
  if (settings.handle) return { handle: settings.handle, made: false };
  const handle = await freeHandle(ctx, company, d.handle);
  const profile = { ...settings.profile, ...(settings.profile.phone || !f.phone ? {} : { phone: f.phone }), ...(settings.profile.email || !f.email ? {} : { email: f.email }), ...(settings.profile.website || !f.website ? {} : { website: f.website }) };
  const row = await settingsRow(ctx, ctx.companyId);
  if (row) await ctx.db.patch(row._id, { handle, profile, revision: row.revision + 1, updatedBy: ctx.member._id, updatedAt: now });
  else await ctx.db.insert("bookingSettings", { ...settings, handle, profile, revision: 1, updatedBy: ctx.member._id, updatedAt: now });
  return { handle, made: true };
}

/** Asked of a business before a walkthrough: who they are, how often, and what matters. The size of the area is its own step. */
const BUSINESS_QUESTIONS: CustomQuestion[] = [
  { id: "business_name", label: "Business name", help: "", type: "short_text", purpose: "general", required: true, options: [], max: 120 },
  { id: "contact_role", label: "Your role", help: "So we know who decides on the cleaning.", type: "choice", purpose: "general", required: true, options: ["Owner", "Office manager", "Facilities or property manager", "Someone else"], max: 0 },
  { id: "clean_frequency", label: "How often do you need cleaning?", help: "", type: "choice", purpose: "scheduling", required: true, options: ["Every weekday", "A few times a week", "Weekly", "Less often", "One time", "Not sure yet"], max: 0 },
  { id: "cleanable_area", label: "About how much space needs cleaning?", help: "A rough number of square feet is fine.", type: "short_text", purpose: "property", required: false, options: [], max: 60 },
];

async function pageOf(ctx: QueryCtx | MutationCtx, companyId: Doc<"companies">["_id"], line: Line) {
  const rows = (await ctx.db.query("bookingExperiences").withIndex("by_company_updated", (q) => q.eq("companyId", companyId)).order("desc").take(100)).filter((row) => row.kind === line);
  return { live: rows.find((row) => row.status === "published") ?? null, down: rows.find((row) => row.status === "unpublished") ?? null, draft: rows.find((row) => row.status === "draft") ?? null, archived: rows.find((row) => row.status === "archived") ?? null };
}

/** Which approved terms each service signs in each state, and whether every pair has some. */
async function termsFor(env: Env, services: { key: string; templateId: string }[]) {
  const settings = await bookingSettingsOf(env.ctx, env.company);
  const rows: NonNullable<Definition["behavior"]["serviceAgreements"]> = [];
  const missing: string[] = [];
  for (const service of services)
    for (const state of env.d.states) {
      const rule = settings.agreements.find((row) => row.id === ruleId(AGREEMENT_FOR[service.templateId] ?? "none", state));
      const template = rule ? await env.ctx.db.get(rule.templateId) : null;
      if (rule && template?.status === "approved") rows.push({ serviceKey: service.key, state, agreementId: rule.id });
      else missing.push(stateName(state) ?? state);
    }
  return { rows, missing: [...new Set(missing)], complete: missing.length === 0 && env.d.states.length > 0 };
}

export async function publishForm(env: Env): Promise<Outcome> {
  const { ctx, item, d, company } = env;
  const line = item.about.line as Line;
  if (!env.f.included.sales) return notOnPlan("Booking forms come with Sales, which isn't on your plan.");
  const found = await pageOf(ctx, ctx.companyId, line);
  if (!d.lines.includes(line)) return keptPrivate(`You said you don't clean ${LINE_WORDS[line].who}, so this page stays unpublished.`);
  const { handle } = await ensurePublicProfile(env);
  const linksOf = (row: Doc<"bookingExperiences">) => {
    const url = publicUrl(handle, row.slug);
    return [...(url ? [{ label: LINE_WORDS[line].form, href: url, public: true }] : []), { label: "Edit page", href: `/app/agents/sales/booking-forms/${row._id}` }];
  };
  // A page this launch made, and nobody has edited, keeps up with the services and terms approved since. Any other is left.
  const mine = found.live !== null && found.live.draftSavedBy === "Selestial" && !found.live.draftDiffers && (item.undo ?? []).some((row) => row.table === "bookingExperiences" && row.id === found.live!._id);
  if (found.live && !mine) {
    const path = await pathCheck(ctx, found.live);
    if (path) return needsYou(`Your live page has a problem: ${path}`, "Open the page", `/app/agents/sales/booking-forms/${found.live._id}`, { how: "reused", ref: { table: "bookingExperiences", id: found.live._id }, links: linksOf(found.live), live: { published: true, running: false } });
    return { state: "working", how: "reused", words: "Already live. Checking that it opens.", ref: { table: "bookingExperiences", id: found.live._id }, links: linksOf(found.live), facts: factsOf(upgradeDefinition(found.live.draft)), live: { published: true, running: true }, watch: { kind: "page", id: found.live._id, until: env.now + 10 * 60_000 }, log: { what: "reused", words: `${found.live.name} was already live.` } };
  }
  if (found.down && !d.restore.includes(item.key)) return needsYou(`You took ${found.down.name} down, so it was left that way. Bring it back in the review if you want it.`, "Open the review", undefined, { ref: { table: "bookingExperiences", id: found.down._id } });

  const services: { key: string; templateId: string; name: string }[] = [];
  const priced: boolean[] = [];
  const catalog = await catalogOf(ctx, ctx.companyId);
  for (const id of d.offered.filter((row) => lineOf(row) === line)) {
    const service = await findService(ctx, ctx.companyId, id);
    const live = service?.status === "active" ? catalog.get(service.key) : undefined;
    if (!service || !live) continue;
    services.push({ key: service.key, templateId: id, name: live.name });
    priced.push(!instantBlocker(live.spec, null));
  }
  if (!services.length) return needsYou(`No ${line === "residential" ? "home" : "commercial"} service is live yet, so there's nothing for this page to offer.`, "Finish your services");

  let page = (mine ? found.live : null) ?? found.down ?? found.draft;
  let how: Outcome["how"] = "changed";
  if (!page) {
    const id = await createExperience(ctx, line, line === "residential" ? "Home cleaning" : "Commercial cleaning");
    page = (await ctx.db.get(id))!;
    how = "created";
  }
  // A short, stable address, unless the page has been out in the world under another one.
  if (page.publishedVersion === undefined && page.slug !== SLUG[line]) {
    const taken = (await ctx.db.query("bookingExperiences").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).take(100)).some((row) => row._id !== page!._id && row.slug === SLUG[line]);
    if (!taken) await ctx.db.patch(page._id, { slug: SLUG[line], name: page.name === KIND_LABELS[line].label ? (line === "residential" ? "Home cleaning" : "Commercial cleaning") : page.name });
  }
  const terms = await termsFor(env, services);
  // Booking online takes a deposit unless the Owner allowed paying after the visit, so it waits for card payments. Until then the page takes requests.
  const payment = paymentFor({ mode: "instant", paymentPolicyId: page.draft.behavior.paymentPolicyId }, await bookingSettingsOf(ctx, company));
  const payable = payment?.kind === "none" || (await onlinePaymentState(ctx, ctx.companyId)).ready;
  const instant = line === "residential" && terms.complete && payable && priced.some(Boolean);
  const ours = page.draftSavedBy === "Selestial" || page.draftRevision <= 1;
  if (page._id === found.live?._id) how = "changed";
  const def: Definition = structuredClone(upgradeDefinition(page.draft));
  if (ours) {
    const known = new Map(def.services.offered.map((row) => [row.serviceKey, row]));
    def.services.offered = services.map((row, at) => known.get(row.key) ?? { serviceKey: row.key, displayName: "", blurb: "", benefits: [], badge: at === 0 && services.length > 1 && line === "residential" ? "Good place to start" : "", hidden: false });
    for (const row of def.services.offered) if (row.badge === "Most popular") row.badge = "";
    def.services.featuredKey = services[0].key;
    def.services.comparison.rows = def.services.comparison.rows.map((row) => ({ ...row, included: row.included.filter((key) => services.some((s) => s.key === key)) })).filter((row) => row.included.length);
    if (line === "commercial" && canonical(def.behavior.questions) === canonical(questionsFor("commercial"))) {
      // Its own step asks the size when a service is priced by it. Otherwise a rough size is one of the questions.
      const sized = services.some((row) => catalog.get(row.key)!.spec.pricing.method !== "custom_quote");
      def.behavior.questions = [...BUSINESS_QUESTIONS.filter((row) => !sized || row.id !== "cleanable_area"), ...def.behavior.questions];
      const size = def.steps.find((row) => row.id === "size");
      if (size) size.copy.subtitle = "A rough size is fine. We confirm it when we visit.";
    }
  } else def.services.offered = def.services.offered.filter((row) => catalog.has(row.serviceKey));
  // Never a page that books on terms nobody approved: without them it takes requests, which bind nobody.
  def.behavior.mode = line === "commercial" ? "walkthrough_request" : instant ? (ours || def.behavior.mode === "instant" ? "instant" : def.behavior.mode) : "estimate_request";
  if (def.behavior.mode !== "instant") { def.behavior.paymentPolicyId = null; def.behavior.agreementId = null; }
  else def.behavior.paymentPolicyId ??= payment?.id ?? null;
  if (def.behavior.mode === "instant" && terms.rows.length) { def.behavior.serviceAgreements = terms.rows; def.behavior.agreementId = null; } else delete def.behavior.serviceAgreements;
  if (ours && def.behavior.mode !== "instant") {
    // A page that takes a request says so from its first screen to its last.
    const base = defaultDefinition("commercial");
    for (const step of def.steps) if (line === "residential" && (step.id === "checkout" || step.id === "confirmation")) step.copy = structuredClone(base.steps.find((row) => row.id === step.id)!.copy);
  }

  if (mine && canonical(def) === canonical(upgradeDefinition(found.live!.draft))) return { state: item.state === "done" ? "done" : "working", how: "reused", words: item.state === "done" ? item.words : "Already live. Checking that it opens.", ref: { table: "bookingExperiences", id: page._id }, links: linksOf(page), live: { published: true, running: true }, ...(item.state === "done" ? {} : { watch: { kind: "page", id: page._id, until: env.now + 10 * 60_000 } }) };

  const problems = blockersOf(await readiness(ctx, company, def, await bookingSettingsOf(ctx, company), catalog));
  if (problems.length) return needsYou(problems[0].message, FIX_LINKS[problems[0].fix].label || "Open the page", FIX_LINKS[problems[0].fix].href || `/app/agents/sales/booking-forms/${page._id}`, { ref: { table: "bookingExperiences", id: page._id }, links: linksOf(page) });
  await writeDraft(ctx, (await ctx.db.get(page._id))!, def, page.draftRevision, { force: true });
  await ctx.db.patch(page._id, { draftSavedBy: "Selestial" });
  const before = page.publishedVersion ?? null;
  const { version } = await publishDefinition(ctx, (await ctx.db.get(page._id))!, def, "Published from your setup.");
  const live = (await ctx.db.get(page._id))!;
  const path = await pathCheck(ctx, live);
  // Thrown, not reported: the page is taken back with everything this step wrote, and nothing half-working is left live.
  if (path) throw new Error(`The page's own test failed: ${path}`);
  return {
    state: "working", how, words: "Published. Checking that it opens from outside.", ref: { table: "bookingExperiences", id: live._id }, links: linksOf(live),
    facts: [...factsOf(def), { label: "Services", value: services.map((row) => row.name).join(", ") }, { label: "Version", value: String(version) }, ...(line === "residential" && !terms.complete && terms.missing.length ? [{ label: "Books online when", value: `terms are reviewed for ${terms.missing.join(", ")}` }] : []), ...(line === "residential" && terms.complete && !payable ? [{ label: "Books online when", value: "card payments are set up in Revenue, for the deposit" }] : [])],
    live: { published: true, running: true }, watch: { kind: "page", id: live._id, until: env.now + 10 * 60_000 },
    undo: [...(item.undo ?? []), { how: before === null ? "made" : "changed", table: "bookingExperiences", id: live._id, before: { publishedVersion: before, status: page.status } }],
    log: { what: "published", words: `${live.name} is live at version ${version}.` },
  };
}

const factsOf = (def: Definition) => [{ label: "Customers can", value: def.behavior.mode === "instant" ? "Book a time" : def.behavior.mode === "estimate_request" ? "Ask for an estimate" : "Ask for a walkthrough" }];

/**
 * Sends one made-up booking through the published page's own code, as far as a customer can go without paying, and removes
 * it. Null when it gets there; otherwise the words for what stopped it. It is marked as a test, so it makes no customer,
 * no task and no message.
 */
export async function pathCheck(ctx: Access | MutationCtx, page: Doc<"bookingExperiences">): Promise<string | null> {
  const company = (await ctx.db.get(page.companyId))!;
  const now = Date.now();
  const make = { companyId: page.companyId, experienceId: page._id, version: page.publishedVersion ?? 0, test: true, tokenHash: sha256(`launch-check:${page._id}:${now}`), tokenIssuedAt: now, expiresAt: now + 60_000, status: "active" as const, step: "location" as const, mode: page.draft.behavior.mode, home: {}, answers: {}, answersState: "incomplete" as const, quoteState: "none" as const, agreementState: "not_required" as const, paymentState: "not_required" as const, capacityState: "none" as const, confirmationState: "open" as const, blockers: [], attribution: { source: "test", medium: "", campaign: "", referrer: "", landing: "" }, lastSeenAt: now, createdAt: now, updatedAt: now };
  const id = await ctx.db.insert("bookingSessions", make);
  try {
    let session = (await ctx.db.get(id))!;
    let L = await load(ctx, session, company);
    if (!L.eligible.ok) return L.eligible.why ?? "The page isn't taking bookings.";
    const area = L.plan.area?.kind === "cards" ? L.plan.area.cards[0]?.facts : L.plan.area ? { area: 1500 } : {};
    const zip = L.business.serviceAreas[0] ?? "21201";
    for (const row of L.offered) {
      const states = L.def.behavior.serviceAgreements?.filter((a) => a.serviceKey === row.service.key).map((a) => a.state) ?? [];
      const answers: Record<string, string | string[] | boolean> = {};
      for (const q of L.def.behavior.questions) if (q.required && q.purpose !== "access") answers[q.id] = q.type === "choice" ? q.options[0] : q.type === "multi_choice" ? [q.options[0]] : q.type === "yes_no" ? true : "Sample";
      await ctx.db.patch(id, {
        postalCode: zip, inArea: true, contact: { firstName: "Sample", lastName: "Customer", email: "sample@example.com", phone: "+14105550100", textOk: false },
        address: { line1: "1 Sample St", city: "Sample City", region: states[0] ?? "MD", postalCode: zip }, home: { ...area, bedrooms: 2, bathrooms: 1 },
        answers: answers as never, accessAnswered: L.def.behavior.questions.filter((q) => q.purpose === "access").map((q) => q.id),
        selection: { serviceKey: row.service.key, ...(row.spec.pricing.method === "per_unit" ? { units: Math.max(1, row.spec.pricing.minimumUnits) } : {}), ...(row.spec.pricing.method === "spaces" ? { spaces: row.spec.pricing.spaces.slice(0, 1).map((space) => ({ id: space.id, quantity: 1 })) } : {}), addOns: [], answers: neutralAnswers(row.spec) as never },
      });
      session = await recalc(ctx, id);
      L = await load(ctx, session, company);
      const request = requestReason(session, L, session.quote ?? null);
      if (!answersComplete(session, L, request !== null)) return `${row.spec.name}: a customer can't finish the details.`;
      if (request === null) {
        if (!session.quote || session.quote.grandTotalCents === null) return `${row.spec.name}: no price is shown.`;
        // The words themselves, filled in for a customer who answered only what they must. An unfinished one can't be signed.
        const terms = await agreementFor(ctx, { ...session, schedule: { date: "2030-01-15", startsAt: Date.UTC(2030, 0, 15, 15), windowMinutes: 60, preferredOnly: false } as never }, L, session.quote ?? null);
        if (terms && !terms.ok) return `${row.spec.name}: its terms still need ${terms.unresolved.length ? terms.unresolved.slice(0, 3).join(", ").toLowerCase() : "approval"}.`;
        if (L.agreementGap) return `${row.spec.name}: its terms aren't approved.`;
        if (session.agreementState === "not_required" && L.def.behavior.serviceAgreements?.length) return `${row.spec.name}: its agreement isn't asked for.`;
      }
    }
    return L.offered.length ? null : "No services are available.";
  } finally {
    await ctx.db.delete(id);
  }
}

/** After the page was opened from outside (convex/launch.ts openPage). */
export function pageOpened(item: { how?: Outcome["how"]; title: string }, answer: { ok: boolean; status: number | null; tries: number; url: string | null }): Outcome {
  if (answer.ok) return { state: "done", words: "Live. It opens from outside, and a test request goes all the way through.", facts: [{ label: "Opens from outside", value: "Yes" }, { label: "Test request", value: "Passed" }], log: { what: "verified", words: `${item.title} opens at its public address.` } };
  if (answer.tries < 5) return { state: "working", words: "Published. Checking that it opens from outside.", againMs: 60_000 * answer.tries };
  return waitingOn("selestial", answer.url ? `It's published, but the address didn't open when Selestial checked it${answer.status ? ` (it answered ${answer.status})` : ""}. Try it yourself, then check again.` : "It's published, but Selestial's public address isn't set on this deployment.", { live: { published: true, running: null } });
}

/**
 * The final review: every price, page, term, automation, email and file as it would go live, what each still needs, and
 * what the Owner took down before and might want back. Reading it changes nothing. `seen` is what an approval holds
 * on to: a draft that differs from it later isn't published from that approval.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { publicUrl } from "../../bookingExperiences";
import { sha256 } from "../agreements/hash";
import { isAnswered } from "../agreements/variables";
import { pricing } from "../billing/access";
import { choiceFor } from "../configure/catalog";
import { readProfile } from "../compliance/profile";
import { nameSlug } from "../email/managed";
import { supportAddressOf, supportDomain } from "../email/support";
import { siteOrigin } from "../dispatch/links";
import { canonical, draftOf, publishedSpec, specHash } from "../services/store";
import { formatCents } from "../services/words";
import { STATE_CODES, stateName } from "../usStates";
import { agreementTypes, freeHandle, LAUNCH_CORE, lineOf, policyQuestions, sampleAgreement, type LaunchFacts } from "./facts";
import { sourcesFor, textHash } from "./jurisdictions";
import { compare, localRange, priceTests, sitePrices, sitePriceWords, type Observation } from "./pricing";
import { LINE_WORDS, pieces, STARTERS } from "./plan";
import { standingTerms, textFor } from "./publish/agreements";
import { RESEARCH_TARGET } from "./publish/prospector";
import { chosenSpec, findService, starterSpec } from "./publish/services";
import { workflowFrom } from "./publish/workflows";
import type { Decisions, Line } from "./schema";
import { templateOf } from "../workflows/custom/templates";
import { programWorkflow, startingProgram } from "./programs";
import { PROGRAMS } from "./plan";

export type ServiceRow = {
  template: string; line: Line; name: string; serviceId: Id<"services"> | null; state: "live" | "archived" | "draft" | "new"; quoted: boolean; example: boolean; choice: string | null; needsChoice: boolean; scope: string[]; comparison: ReturnType<typeof compare>;
  site: { words: string; quote: string; url: string }[]; local: { words: string; sources: { publisher: string; url: string; on: string }[] } | null; tests: { passed: number; total: number; failed: string[] };
};
export type AgreementRow = {
  docType: string; label: string; state: string; stateName: string; services: string[]; approved: boolean; open: string[]; sample: string;
  sources: { title: string; authority: string; url: string; applies: string; effectiveOn: string | null; retrievedOn: string; clauses: string[] }[];
};

/** The words of the company's own site, from its last reading: the pages while they are kept, or each service's own line. */
async function siteText(ctx: QueryCtx, companyId: Doc<"companies">["_id"]) {
  const read = (await ctx.db.query("websiteReads").withIndex("by_company_started", (q) => q.eq("companyId", companyId)).order("desc").take(5)).find((row) => row.status === "ready");
  if (!read) return { pages: [], readAt: null };
  const kept = await ctx.db.query("websitePages").withIndex("by_company_read", (q) => q.eq("companyId", companyId).eq("readId", read._id)).take(40);
  return { readAt: read.finishedAt ?? read.startedAt, pages: [...kept.map((row) => ({ url: row.url, text: row.text })), ...read.services.filter((row) => row.advertised).map((row) => ({ url: row.sourceRef, text: `${row.name}\n${row.name}: ${row.advertised}` }))] };
}

/** Published prices from the company's own pricing research: one per business, the same unit, and at least three, or nothing. */
async function localPrices(ctx: QueryCtx, briefs: Doc<"researchBriefs">[]) {
  for (const brief of briefs) {
    if (brief.state !== "ready") continue;
    const rows: Observation[] = [];
    for (const finding of brief.findings) {
      if (!finding.comparable || finding.priceCents === null || (finding.basis !== "firm_published" && finding.basis !== "advertised_starting" && finding.basis !== "estimated")) continue;
      const source = finding.sourceIds[0] ? await ctx.db.get(finding.sourceIds[0]) : null;
      if (source?.url) rows.push({ cents: finding.priceCents, per: finding.unit.toLowerCase(), market: brief.geography, publisher: source.publisher ?? new URL(source.url).hostname, url: source.url, retrievedOn: new Date(source.retrievedAt ?? brief.createdAt).toISOString().slice(0, 10) });
    }
    for (const unit of new Set(rows.map((row) => row.per))) {
      const range = /visit|clean|job/.test(unit) ? localRange(rows, { per: unit, market: brief.geography }) : null;
      if (range) return { ...range, unit };
    }
  }
  return null;
}

export async function reviewOf(ctx: QueryCtx, f: LaunchFacts, d: Decisions) {
  const company = f.company;
  const seen: Record<string, string> = {};
  const missing: { section: "company" | "services" | "terms" | "hiring" | "launch"; words: string }[] = [];
  const takenDown: { key: string; words: string }[] = [];
  const site = await siteText(ctx, company._id);
  const found = sitePrices(site.pages);
  const briefs = await ctx.db.query("researchBriefs").withIndex("by_company_created", (q) => q.eq("companyId", company._id)).order("desc").take(20);

  // ── Services and prices ──
  const services: ServiceRow[] = [];
  for (const id of d.offered.filter((row) => choiceFor(row) !== null && d.lines.includes(lineOf(row)))) {
    const key = `service:${id}`;
    const row = await findService(ctx, company._id, id);
    const live = row?.status === "active" ? await publishedSpec(ctx, row) : null;
    const draft = row && row.status === "draft" ? await draftOf(ctx, company._id, row._id) : null;
    const base = live?.spec ?? draft?.spec ?? starterSpec(id, f.costs).spec;
    const choice = d.prices[id];
    const spec = live ? base : chosenSpec(base, choice);
    const shown = spec ?? base;
    if (draft) seen[key] = specHash(draft.spec);
    if (row?.status === "archived") takenDown.push({ key, words: `${row.name} is archived` });
    const local = row ? await localPrices(ctx, briefs.filter((b) => b.serviceId === row._id)) : null;
    const tests = priceTests(shown);
    const own = found.filter((price) => price.service === id);
    const result = compare(shown, f.costs, d.goal ?? null, local);
    // The website's own plain price for the same job is worth saying when it disagrees. An offer never is.
    const plain = own.find((price) => price.kind === "set" && (price.per === null || price.per === "visit"));
    if (plain && result.currentCents !== null && Math.abs(plain.cents - result.currentCents) > result.currentCents * 0.1) result.flags.push(`Your website says ${formatCents(plain.cents)}. This would charge ${formatCents(result.currentCents)}.`);
    services.push({
      template: id, line: lineOf(id), name: row?.name ?? choiceFor(id)!.label, serviceId: row?._id ?? null, state: live ? ("live" as const) : row?.status === "archived" ? ("archived" as const) : draft ? ("draft" as const) : ("new" as const),
      quoted: shown.pricing.method === "custom_quote", example: base.illustrative, choice: choice ?? null, needsChoice: !live && spec === null, scope: shown.included.map((item) => item.label).slice(0, 12), comparison: result,
      site: own.map((price) => ({ words: sitePriceWords(price), quote: price.words, url: price.url })), local: local ? { words: `${formatCents(local.low)} to ${formatCents(local.high)} ${local.unit}, from ${local.count} local businesses' own pages`, sources: local.sources } : null,
      tests: { passed: tests.filter((test) => test.passed).length, total: tests.length, failed: tests.filter((test) => !test.passed).map((test) => `${test.name}: ${test.found}`) },
    });
    if (!live && spec === null) missing.push({ section: "services", words: `Choose a price for ${choiceFor(id)!.label.toLowerCase()}.` });
  }
  if (!d.lines.length) missing.push({ section: "company", words: "Say whether you clean homes, businesses or both." });
  if (!services.length && d.lines.length) missing.push({ section: "services", words: "Choose at least one service." });

  // ── Terms ──
  const questions = policyQuestions(d.offered.filter((id) => d.lines.includes(lineOf(id))), d.policies, String(d.policies.companyName ?? company.name)).map((def) => ({ key: def.key, label: def.label, ask: def.ask, type: def.type, choices: def.choices ?? null, help: def.help ?? null, value: d.policies[def.key] ?? null }));
  const unanswered = questions.filter((q) => !isAnswered(q.value ?? undefined));
  if (unanswered.length) missing.push({ section: "terms", words: `${unanswered.length} ${unanswered.length === 1 ? "answer is" : "answers are"} missing from your terms.` });
  if (!d.states.length) missing.push({ section: "company", words: "Add the state you work in. Agreement terms depend on it." });
  const agreements: AgreementRow[] = [];
  for (const type of agreementTypes(d.offered.filter((id) => d.lines.includes(lineOf(id)))))
    for (const state of d.states) {
      const text = await textFor(ctx, company._id, type.docType, state);
      const hash = textHash(text.clauses);
      const sample = sampleAgreement({ docType: type.docType, templateId: type.templates[0], state, companyName: String(d.policies.companyName ?? company.name), timezone: company.timezone, standing: standingTerms(d.policies, state) });
      seen[`agreement:${type.docType}:${state}`] = hash;
      agreements.push({ docType: type.docType, label: type.label, state, stateName: stateName(state) ?? state, services: type.templates.map((id) => choiceFor(id)?.label ?? id), approved: text.approved, open: sample.unresolved, sample: sample.markdown, sources: sourcesFor(state, type.docType).map((row) => ({ title: row.title, authority: row.authority, url: row.url, applies: row.applies, effectiveOn: row.effectiveOn ?? null, retrievedOn: row.retrievedOn, clauses: row.clauses })) });
    }

  // ── Public pages ──
  const handle = f.booking.handle ?? (await freeHandle(ctx, company, d.handle));
  const pages = await ctx.db.query("bookingExperiences").withIndex("by_company_updated", (q) => q.eq("companyId", company._id)).take(100);
  const forms = (["residential", "commercial"] as const).map((line) => {
    const live = pages.find((row) => row.kind === line && row.status === "published");
    const down = pages.find((row) => row.kind === line && row.status === "unpublished");
    if (!live && down) takenDown.push({ key: `form:${line}`, words: `${down.name} was taken down` });
    const covered = agreements.filter((row) => services.some((s) => s.line === line && agreementTypes([s.template])[0]?.docType === row.docType));
    const books = line === "residential" && covered.length > 0 && covered.every((row) => !row.open.length) && services.some((s) => s.line === "residential" && !s.quoted && !s.needsChoice);
    return { line, title: LINE_WORDS[line].form, offered: d.lines.includes(line), live: Boolean(live), url: publicUrl(handle, live?.slug ?? (line === "residential" ? "home-cleaning" : "commercial-cleaning")), will: line === "commercial" ? "Businesses ask for a walkthrough" : books ? "Customers book a time" : "Customers ask for an estimate", why: line === "commercial" ? "Commercial work is priced after you see the site." : books ? null : "Booking a time needs a price, and every answer in your terms. An estimate request binds nobody." };
  });

  // ── Hiring ──
  const needs: Doc<"hiringNeeds">[] = [];
  for (const status of ["open", "paused", "draft"] as const) needs.push(...(await ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", status)).take(200)));
  const hiring = (["residential", "commercial"] as const).map((line) => {
    const own = needs.find((row) => row.launchLine === line && row.status !== "closed");
    if (own?.status === "paused") takenDown.push({ key: `apply:${line}`, words: `${own.title} is paused` });
    const choice = d.hiring[line];
    if (choice.mode !== "private" && !choice.engagement) missing.push({ section: "hiring", words: `Say whether ${line === "residential" ? "home" : "commercial"} cleaners would be employees or contractors.` });
    if (choice.mode === "opening" && !choice.openings) missing.push({ section: "hiring", words: `Say how many ${line === "residential" ? "home" : "commercial"} cleaners you're hiring.` });
    return { line, title: LINE_WORDS[line].role, open: own?.status === "open" && own.publicApply === true, url: `${siteOrigin()}/apply/${handle}/${own?.slug ?? (line === "residential" ? "home-cleaner" : "commercial-cleaner")}` };
  });

  // ── Workflows ──
  const workflows = [];
  const steps = (def: { steps: { kind: string; title?: string }[]; settings: { maxMessages: number } }) => (def.settings.maxMessages ? `Sends at most ${def.settings.maxMessages} ${def.settings.maxMessages === 1 ? "message" : "messages"} to one person` : "Sends no messages by itself");
  for (const starter of STARTERS.filter((row) => !row.line || d.lines.includes(row.line))) {
    const template = starter.by === "workflow" ? templateOf(starter.template) : null;
    const existing = starter.by === "workflow" ? await workflowFrom(ctx, company._id, starter.template) : null;
    if (existing && ["paused", "held", "stopped"].includes(existing.state)) takenDown.push({ key: `workflow:${starter.key}`, words: `${existing.name} is ${existing.state === "held" ? "on hold" : existing.state}` });
    workflows.push({ key: starter.key, area: starter.area, title: starter.title, by: starter.by, does: starter.by === "agent" ? starter.does : (template?.description ?? ""), messages: template?.status === "ready" ? steps(template.definition as never) : "The agent's own settings apply", live: existing?.state === "live" });
  }
  const programs = PROGRAMS.map((key) => { const program = startingProgram(key, { cadence: f.inputs.cadence ?? null, lapseDays: company.retention?.followUpPlan?.lapseDays ?? null }); const work = programWorkflow(program); return { key, title: work.name, does: work.about, messages: steps(work.definition as never), words: program.messages.map((row) => row.body) }; });

  const lookup = pricing("prospector_account_research", 1);
  const support = await supportAddressOf(ctx, company._id);
  const domain = supportDomain();
  const { messaging } = await readProfile(ctx, company._id);
  const list = pieces(f, d);
  const hash = sha256(canonical({ d, seen, forms: forms.map((row) => [row.line, row.url, row.will]) }));
  return {
    services, core: d.lines.map((line) => ({ line, templates: LAUNCH_CORE[line].map((id) => ({ id, label: choiceFor(id)!.label })) })),
    questions, agreements, states: STATE_CODES.map((code) => ({ code, name: stateName(code)! })), handle, handleFixed: f.booking.handle !== undefined, forms, hiring, workflows, programs, takenDown, missing, pieces: list.length,
    website: { readAt: site.readAt, prices: found.length },
    plan: { creativeStudio: f.creativeStudio, customWorkflows: f.customWorkflows, included: f.included },
    email: { from: messaging.emailFromAddress ?? f.email?.trim().toLowerCase() ?? null, set: messaging.emailFromAddress !== undefined },
    // Where customers could write: each connected inbox, and the address Selestial would make.
    support: { inboxes: f.inboxes.map((row) => ({ address: row.address, care: row.care })), made: support?.address ?? (domain ? `${nameSlug(company.name, 40)}@${domain}` : null) },
    // Looking a business up is Selestial's published credit price. Null while there is none.
    research: lookup.ok ? { each: lookup.credits, most: lookup.credits * RESEARCH_TARGET.high } : null,
    texting: messaging.registration.status === "approved",
    seen, hash,
  };
}

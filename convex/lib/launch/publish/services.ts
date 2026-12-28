/**
 * One service, live at the price the Owner approved. An existing live service is left exactly as it is; a draft is
 * published only when it is still the one they reviewed, and only when its price passes every test.
 */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { archiveFromLaunch, publishServiceDraft } from "../../../services";
import { choiceFor } from "../../configure/catalog";
import { suggestPricing, typicalJob } from "../../configure/pricing";
import { byMember } from "../../events";
import { quote } from "../../services/engine";
import type { Costs } from "../../services/profit";
import { defaultPricing, type Spec } from "../../services/spec";
import { draftOf, publishedSpec, specHash, submissionProblems } from "../../services/store";
import { templateById } from "../../services/templates";
import { formatCents } from "../../services/words";
import { createDraft, writeDraft } from "../../services/workflow";
import { priceTests } from "../pricing";
import { needsYou, type Access, type Env, type Outcome } from "./env";

/** Other names the same service goes by, so a company's own "House cleaning" is never doubled by a template. */
const ALIASES: Record<string, RegExp> = {
  "res-standard": /^(standard|regular|basic|general|maintenance)?\s*(house|home|residential)?\s*clean(ing)?$/i,
  "res-deep": /\bdeep clean/i,
  "res-move": /\bmove[- ]?(in|out)|end of (lease|tenancy)/i,
  "res-recurring": /\b(recurring|weekly|bi-?weekly|monthly)\b.*\b(clean|plan|service|maintenance)/i,
  "com-office": /\b(office|janitorial)\b/i,
  "com-retail": /\bretail|store clean/i,
  "com-common": /\bcommon[- ]?area|lobb(y|ies)/i,
  "com-recurring": /\b(recurring|contract).*(commercial|maintenance)|commercial (contract|maintenance)/i,
  "com-periodic": /\b(initial|periodic).*(clean)|commercial deep/i,
};

/** The company's service for this template: made from it, or its own under another name in the same kind of work. */
export async function findService(ctx: QueryCtx | MutationCtx, companyId: Doc<"companies">["_id"], templateId: string): Promise<Doc<"services"> | null> {
  const category = choiceFor(templateId)?.category;
  const rows: Doc<"services">[] = [];
  for (const status of ["active", "draft", "archived"] as const)
    rows.push(...(await ctx.db.query("services").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status)).take(300)));
  const best = (match: (row: Doc<"services">) => boolean) => rows.find((row) => match(row) && row.status !== "archived") ?? rows.find(match) ?? null;
  const own = best((row) => row.templateId === templateId);
  if (own && own.status !== "archived") return own;
  const alias = ALIASES[templateId];
  const named = alias ? rows.find((row) => row.status !== "archived" && row.category === category && row.templateId === undefined && alias.test(row.name.trim())) : null;
  return named ?? own;
}

/** The draft as it would be published for one price choice. Null: the Owner hasn't chosen, and an example price is never published. */
/**
 * What the booking page already asks isn't asked again as part of the price: the size has its own step, and how the
 * crew gets in is a private answer only the crew sees. Asked here too, no price could be shown until both were typed.
 */
const SIZE = new Set(["home-size-sq-ft", "office-size-sq-ft", "store-size-sq-ft"]);
const ACCESS = "how-will-the-crew-get-in";
function askedOnce(spec: Spec): Spec {
  const sized = spec.pricing.method !== "custom_quote";
  const questions = spec.questions.filter((row) => row.id !== ACCESS && !(sized && SIZE.has(row.id)));
  return questions.length === spec.questions.length ? spec : { ...spec, questions };
}

export function chosenSpec(draft: Spec, choice: string | undefined): Spec | null {
  const spec = askedOnce(draft);
  if (choice === "estimate") return { ...spec, pricing: defaultPricing("custom_quote"), modifiers: { ...spec.modifiers, minimumCents: null, recurring: { ...spec.modifiers.recurring, enabled: false }, firstClean: { ...spec.modifiers.firstClean, enabled: false } }, illustrative: false };
  if (!spec.illustrative) return spec;
  return choice === "standard" ? { ...spec, illustrative: false } : null;
}

export const starterSpec = (templateId: string, costs: Costs | null) => suggestPricing(templateById(templateId)!.spec, costs);

function proofOf(spec: Spec) {
  const tests = priceTests(spec);
  const job = typicalJob(spec);
  const priced = job && spec.pricing.method !== "custom_quote" ? quote(spec, job.input) : null;
  return { failed: tests.filter((row) => !row.passed), facts: [{ label: "Price", value: priced?.totalCents != null ? `${priced.per === "month" ? "A month" : job!.label}: ${formatCents(priced.totalCents)}` : "Quoted after a visit" }, { label: "Price tests", value: `${tests.filter((row) => row.passed).length} of ${tests.length} passed` }] };
}

export async function publishService(env: Env): Promise<Outcome> {
  const { ctx, item, d, seen } = env;
  const templateId = item.about.template;
  const found = await findService(ctx, ctx.companyId, templateId);
  const link = (id: string) => [{ label: "Open service", href: `/app/services/${id}` }];

  if (found?.status === "archived" && !d.restore.includes(item.key)) return needsYou(`You archived ${found.name}, so it was left alone. Bring it back in the review if you want it.`, "Open the review", undefined, { ref: { table: "services", id: found._id }, links: link(found._id) });
  if (found?.status === "active") {
    const live = await publishedSpec(ctx, found);
    if (live) {
      const proof = proofOf(live.spec);
      return { state: proof.failed.length ? "needs_you" : "done", how: "reused", words: proof.failed.length ? `Already live, and its price needs a look: ${proof.failed[0].name.toLowerCase()}. ${proof.failed[0].found}.` : "Already live. Left exactly as you had it.", ref: { table: "services", id: found._id }, links: link(found._id), facts: [{ label: "Version", value: String(live.version) }, ...proof.facts], live: { published: true, running: null }, ...(proof.failed.length ? { blocker: { words: proof.failed[0].found, who: "owner" as const, action: { label: "Open service", href: link(found._id)[0].href } } } : {}), log: { what: "reused", words: `${found.name} was already live.` } };
    }
  }

  let service = found && found.status !== "archived" ? found : null;
  let how: Outcome["how"] = "changed";
  if (!service) {
    const made = await createDraft(ctx, { category: templateById(templateId)!.category, spec: starterSpec(templateId, env.f.costs).spec, origin: "template", templateId, via: "workspace", actor: { kind: "system" } });
    service = (await ctx.db.get(made.serviceId))!;
    how = "created";
  } else if (service.latestVersion === 0) how = "created";
  const draft = await draftOf(ctx, ctx.companyId, service._id);
  if (!draft) return needsYou(`${service.name} has no draft to publish.`, "Open service", `/app/services/${service._id}`);
  const base = { ref: { table: "services", id: service._id }, links: link(service._id) };
  if (seen[item.key] && seen[item.key] !== specHash(draft.spec)) return needsYou(`${service.name} changed after you approved it. Look at it again, then approve.`, "Open the review", undefined, base);
  const spec = chosenSpec(draft.spec, d.prices[templateId]);
  if (!spec) return needsYou(`${service.name} still has an example price. Set your price, use the standard one, or take requests for a quote.`, "Choose a price", undefined, base);
  const proof = proofOf(spec);
  if (proof.failed.length) return needsYou(`${service.name}: ${proof.failed[0].name.toLowerCase()} failed. ${proof.failed[0].found}.`, "Open service", `/app/services/${service._id}`, { ...base, facts: proof.facts });
  const problems = submissionProblems(spec);
  if (problems.length) return needsYou(`${service.name}: ${problems[0]}`, "Open service", `/app/services/${service._id}`, base);
  let revision = draft.revision;
  if (specHash(spec) !== specHash(draft.spec)) revision = (await writeDraft(ctx, service, draft, spec, draft.step, byMember(ctx), "workspace")).revision;
  const result = await publishServiceDraft(ctx, { serviceId: service._id, expectedRevision: revision, reason: "Published from your setup, at the price you approved." });
  const live = (await ctx.db.get(service._id))!;
  return {
    state: "done", how, words: `Live at version ${result.version}.`, ...base,
    facts: [{ label: "Version", value: String(result.version) }, ...proof.facts], live: { published: true, running: null },
    undo: [...(item.undo ?? []), { how: service.publishedVersion === undefined ? "made" : "changed", table: "services", id: service._id, before: { publishedVersion: service.publishedVersion ?? null } }],
    log: { what: "published", words: `${live.name} went live at version ${result.version}.` },
  };
}

/** Takes back a service this launch put on sale. One people already booked keeps those bookings. */
export const undoService = (ctx: Access, id: string) => { const serviceId = ctx.db.normalizeId("services", id); return serviceId ? archiveFromLaunch(ctx, serviceId) : Promise.resolve(false); };

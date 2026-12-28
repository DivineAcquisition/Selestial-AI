/**
 * The company's quality standards, live for visits from now on, and one email that says what was set. An email the provider
 * accepted is not one that arrived: the item keeps both apart, from the message's own record.
 */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { sha256 } from "../../agreements/hash";
import { STANDARD_FOR } from "../../configure/catalog";
import { byMember, recordEvent } from "../../events";
import { notifyMembers, noticeKey } from "../../notify/route";
import type { NoticeEvent } from "../../notify/catalog";
import { checkedRequirements, publishStandard, standardKey, TEMPLATES, versionsOf } from "../../quality/standards";
import type { Requirement } from "../../quality/schema";
import { draftOf, publishedSpec } from "../../services/store";
import { templateById } from "../../services/templates";
import { liveStandards } from "../../quality/live";
import { findService } from "./services";
import { needsYou, notOnPlan, type Env, type Outcome } from "./env";

/** The baseline every visit is held to: the crew's own record, nothing that needs a photo inside someone's home. */
export const COMPANY_BASELINE: Requirement[] = [
  { id: "checklist-complete", kind: "checklist_completion", label: "Every checklist item is marked done, or skipped with a reason", level: "required", responsible: "crew", phase: "completion" },
  { id: "issues-reported", kind: "site_confirmation", label: "The crew says whether anything was damaged, unsafe or left undone", level: "required", responsible: "crew", phase: "completion", escalateAfterHours: 4 },
  { id: "periodic-review", kind: "inspection", label: "A manager reviews every 10th visit to the same place", level: "advisory", responsible: "office", phase: "after", when: { everyNthVisit: 10 } },
];

/** Photos of a customer's home are asked for, not demanded, until the Owner decides otherwise. */
const privacyFirst = (rows: Requirement[], home: boolean): Requirement[] => (home ? rows.map((row) => (row.kind === "required_evidence" && row.level === "required" ? { ...row, level: "advisory" as const } : row)) : rows);

export async function standardInForce(ctx: QueryCtx | MutationCtx, companyId: Doc<"companies">["_id"], key: string) {
  return (await versionsOf(ctx, companyId, key)).find((row) => row.status === "published") ?? null;
}

export async function publishQuality(env: Env): Promise<Outcome> {
  const { ctx, item, now } = env;
  if (!env.f.included.quality) return notOnPlan("Quality isn't on your plan. Your services still carry their checklists.");
  const templateId = item.about.template;
  const links = [{ label: "Open standard", href: "/app/agents/quality/standards" }];
  let level: "company" | "service" = "company";
  let key = standardKey("company");
  let name = "Company standard";
  let requirements = COMPANY_BASELINE;
  let serviceKey: string | undefined;
  if (templateId) {
    const service = await findService(ctx, ctx.companyId, templateId);
    if (!service || service.status !== "active") return needsYou("Its service isn't live yet, so there are no visits for this standard to judge.", "Finish your services");
    // Visits carry the service's name, so the standard is filed under the live one, whatever the template was called.
    level = "service";
    key = standardKey("service", service.name);
    serviceKey = service.name.trim().toLowerCase().replace(/\s+/g, " ");
    const kind = STANDARD_FOR[templateId];
    name = `${service.name} standard`.slice(0, 80);
    const spec = (await publishedSpec(ctx, service))?.spec ?? (await draftOf(ctx, ctx.companyId, service._id))?.spec ?? templateById(templateId)!.spec;
    requirements = privacyFirst(TEMPLATES[kind].requirements, spec.category === "residential");
    // An extra is checked only on a visit that has it: the crew's checklist carries it, by name.
    const extras = spec.addOns.filter((row) => row.priceCents > 0 && !row.coversItemId).slice(0, 8);
    if (extras.length) requirements = [...requirements, { id: "extras-done", kind: "checklist_completion", label: `Extras the customer bought are done: ${extras.map((row) => row.label.toLowerCase()).join(", ")}`.slice(0, 200), level: "required", responsible: "crew", phase: "completion" }];
  }
  const versions = await versionsOf(ctx, ctx.companyId, key);
  const live = versions.find((row) => row.status === "published");
  if (live) return { state: "done", how: "reused", words: "Already live. Left as you had it.", ref: { table: "qualityStandards", id: live._id }, links, facts: factsOf(live), live: { published: true, running: null }, log: { what: "reused", words: `${live.name} was already live.` } };
  let draft = versions.find((row) => row.status === "draft") ?? null;
  const how = draft ? ("changed" as const) : ("created" as const);
  // Setup's own untouched draft takes the wording above; one a person edited is published as they left it.
  const untouched = draft && templateId && sha256(JSON.stringify(draft.requirements)) === sha256(JSON.stringify(checkedRequirements(TEMPLATES[STANDARD_FOR[templateId]].requirements, "service")));
  if (!draft) {
    const id = await ctx.db.insert("qualityStandards", { companyId: ctx.companyId, level, key, version: (versions[0]?.version ?? 0) + 1, status: "draft", name, ...(templateId ? { template: STANDARD_FOR[templateId] } : {}), requirements: checkedRequirements(requirements, level), createdBy: byMember(ctx), createdAt: now, updatedAt: now, ...(serviceKey ? { serviceKey } : {}) });
    draft = (await ctx.db.get(id))!;
  } else if (untouched) {
    await ctx.db.patch(draft._id, { requirements: checkedRequirements(requirements, level), name, updatedAt: now });
    draft = (await ctx.db.get(draft._id))!;
  }
  if (!draft.requirements.length) return needsYou("This standard has nothing in it to check yet.", "Open standard", links[0].href, { ref: { table: "qualityStandards", id: draft._id } });
  const published = await publishStandard(ctx, draft, ctx.member._id);
  await recordEvent(ctx, { companyId: ctx.companyId, type: "quality_standard.published", actor: byMember(ctx), subject: { table: "qualityStandards", id: draft._id }, data: { level, version: draft.version, via: "launch" } });
  return { state: "done", how, words: "Live for visits from now on.", ref: { table: "qualityStandards", id: published._id }, links, facts: factsOf(published), live: { published: true, running: null }, undo: [...(item.undo ?? []), { how: "made", table: "qualityStandards", id: published._id }], log: { what: "published", words: `${published.name} is live.` } };
}

const factsOf = (row: Doc<"qualityStandards">) => [{ label: "Must be met", value: String(row.requirements.filter((r) => r.level === "required").length) }, { label: "Good to have", value: String(row.requirements.filter((r) => r.level === "advisory").length) }];

/** A requirement in a customer's words, for an ad. Null for one that is only the team's own business. */
export function customerWords(row: Requirement): string | null {
  if (row.level !== "required" && row.kind !== "inspection") return null;
  if (row.id === "extras-done") return "Every extra you asked for is done";
  if (row.kind === "checklist_completion") return "Every item on the list is done, or we tell you why";
  if (row.kind === "inspection") return row.when?.everyNthVisit ? "A manager looks over visits regularly" : null;
  if (row.id === "issues-reported") return "Anything damaged or unsafe is reported the same day";
  if (row.id === "secured") return "The building is locked up when we leave";
  if (row.kind === "required_evidence" && row.evidence?.photoKind === "after") return "Photos of the finished work";
  return null;
}

export const standardsRevision = (rows: Doc<"qualityStandards">[]) => sha256(rows.map((row) => `${row.key}@${row.version}`).sort().join("|")).slice(0, 16);

/** One email to the Owner, once for this launch and this set of facts. Its item follows the message's own record. */
export async function sendNotice(env: Env, event: Extract<NoticeEvent, "launch_quality" | "launch_care">, key: string, said: string): Promise<Outcome> {
  const { ctx, launch } = env;
  const dedupe = noticeKey({ event, ref: launch._id, key }, ctx.member._id);
  const find = () => ctx.db.query("messages").withIndex("by_company_dedupe", (q) => q.eq("companyId", ctx.companyId).eq("dedupeKey", dedupe)).first();
  let message = await find();
  // The Owner asked to try again after it failed: a new message, because the old one's record stays what it was.
  const again = message && ["failed", "not_sent"].includes(message.status) && env.retrying;
  if (!message || again) {
    const attempt = again ? `${key}:${env.now}` : key;
    const planned = await notifyMembers(ctx, { companyId: ctx.companyId, event, ref: launch._id, key: attempt, only: [ctx.member._id] });
    if (planned.skipped.some((row) => row.why === "settings")) return { state: "done", words: "You turned these emails off, so it's only here.", facts: [{ label: "Email", value: "Off in your notice settings" }] };
    if (!planned.planned.length) return { state: "failed", words: "There's no email address on your account to write to." };
    message = (await ctx.db.get(planned.planned[0].messageId))!;
  }
  return noticeOutcome(message, said);
}

export function noticeOutcome(message: Doc<"messages">, said: string): Outcome {
  const ref = { table: "messages", id: message._id };
  const watch = { kind: "message", id: message._id, until: Date.now() + 24 * 60 * 60_000 };
  switch (message.status) {
    case "delivered":
      return { state: "done", words: "Delivered to your inbox.", ref, facts: [{ label: "Email", value: "Delivered" }], log: { what: "sent", words: `${said} It was delivered.` } };
    case "sent":
      return { state: "done", words: "Sent. The email service accepted it and hasn't said it arrived yet.", ref, watch, againMs: 15 * 60_000, facts: [{ label: "Email", value: "Accepted, delivery not confirmed" }], log: { what: "sent", words: said } };
    case "queued": case "sending": case "held":
      return { state: "working", words: message.status === "held" ? "Written. It goes in the morning, so it doesn't wake you." : "On its way.", ref, watch, againMs: 60_000 };
    default:
      return { state: "failed", words: message.problem ?? "The email didn't go.", ref, facts: [{ label: "Email", value: "Not sent" }], log: { what: "failed", words: message.problem ?? "The email didn't go." } };
  }
}

export async function noticeQuality(env: Env): Promise<Outcome> {
  if (!env.f.included.quality) return notOnPlan("Quality isn't on your plan, so there are no standards to write to you about.");
  const rows = await liveStandards(env.ctx, env.ctx.companyId);
  if (!rows.length) return needsYou("No standard is live yet, so there's nothing to confirm.", "Open standards", "/app/agents/quality/standards");
  return sendNotice(env, "launch_quality", standardsRevision(rows), "The email about your cleaning standards was sent.");
}

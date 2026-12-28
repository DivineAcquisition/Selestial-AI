/**
 * One agreement text for one state. The Owner reads it with their own terms filled in and approves it with the rest of the
 * launch; that approval is what puts it in use. A text that changed after it was on their screen waits for another look.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { DOC_TYPE_BY_KEY } from "../../agreements/catalog";
import { kitFor } from "../../agreements/compose";
import { approveTemplate, createTemplate, toInput } from "../../agreements/templates";
import { VARIABLE_BY_KEY } from "../../agreements/variables";
import { settingsRow, bookingSettingsOf } from "../../booking/settings";
import type { BookingAgreementRule } from "../../booking/schema";
import { stateName } from "../../usStates";
import { isPerJob, sampleAgreement } from "../facts";
import { textHash } from "../jurisdictions";
import type { Decisions } from "../schema";
import { choiceFor } from "../../configure/catalog";
import { needsYou, type Env, type Outcome } from "./env";

type Ctx = QueryCtx | MutationCtx;

export const ruleId = (docType: string, state: string) => `launch-${docType.replace(/_/g, "-")}-${state.toLowerCase()}`.slice(0, 40);

/** The company's text for this state: one it already uses, or Selestial's starting text. */
export async function textFor(ctx: Ctx, companyId: Id<"companies">, docType: string, state: string): Promise<{ template: Doc<"agreementTemplates"> | null; clauses: { key: string; title: string; body: string }[]; approved: boolean }> {
  const rows = (await ctx.db.query("agreementTemplates").withIndex("by_company_doctype", (q) => q.eq("companyId", companyId).eq("docType", docType)).take(50)).filter((row) => row.status !== "archived" && row.jurisdictions?.includes(state));
  const template = rows.find((row) => row.status === "approved" && row.approvedVersion !== undefined) ?? rows[0] ?? null;
  if (!template) return { template: null, clauses: kitFor(DOC_TYPE_BY_KEY.get(docType)!).clauses.map(toInput), approved: false };
  const approved = template.status === "approved" && template.approvedVersion !== undefined;
  const row = await ctx.db.query("agreementTemplateVersions").withIndex("by_company_template_version", (q) => q.eq("companyId", companyId).eq("templateId", template._id).eq("version", approved ? template.approvedVersion! : template.currentVersion)).unique();
  return { template, clauses: row?.clauses ?? [], approved };
}

/** The Owner's terms this text uses: only fields they answered, and never one a single job fills in. */
export function standingTerms(policies: Decisions["policies"], state: string): BookingAgreementRule["standing"] {
  // Said only when a booking says nothing about it: a customer who gives entry details has theirs instead (bookingTerms).
  const out: BookingAgreementRule["standing"] = { governingState: state, accessMethod: "Arranged with the customer before the visit." };
  for (const [key, value] of Object.entries(policies)) if (VARIABLE_BY_KEY.has(key) && !isPerJob(key) && value !== "") out[key] = value;
  return out;
}

export async function publishAgreement(env: Env): Promise<Outcome> {
  const { ctx, company, item, d } = env;
  const { docType, state } = item.about;
  if (!state) return needsYou("Which state do you work in? Agreement terms depend on it.", "Add your state");
  const type = DOC_TYPE_BY_KEY.get(docType)!;
  const templates = item.about.templates.split(",").filter(Boolean);
  const standing = standingTerms(d.policies, state);
  const text = await textFor(ctx, ctx.companyId, docType, state);
  const kit = { clauses: text.clauses.map((row) => ({ ...row, version: (row as { version?: number }).version ?? 1 })) as never };

  // Every service on this text, as a customer would get it in this state.
  const samples = templates.map((templateId) => ({ templateId, rendered: sampleAgreement({ docType, templateId, state, companyName: String(d.policies.companyName ?? company.name), timezone: company.timezone, standing, kit }) }));
  const open = [...new Set(samples.flatMap((row) => row.rendered.unresolved))];
  if (open.length) return needsYou(`Still to answer: ${open.slice(0, 4).join(", ")}${open.length > 4 ? ` and ${open.length - 4} more` : ""}.`, "Finish your terms");
  const wrong = samples.find((row) => !row.rendered.markdown.includes(`law of ${state}`));
  if (wrong) return { state: "failed", words: `The sample for ${choiceFor(wrong.templateId)?.label ?? "a service"} didn't name ${stateName(state)}, so nothing was approved.` };

  const read = env.seen[item.key];
  if (!text.approved && read && read !== textHash(text.clauses)) return needsYou(`The ${type.label} text for ${stateName(state)} changed after you approved it. Look at it again, then approve.`, "Read the terms", "/app/setup/launch?edit=1#terms");

  let template = text.template;
  let how: Outcome["how"] = template ? "reused" : "created";
  if (!template) {
    const id = await createTemplate(ctx, { title: `${type.label} (${stateName(state)})`, docType, sourceCatalogKey: docType });
    await ctx.db.patch(id, { jurisdictions: [state], standing });
    template = (await ctx.db.get(id))!;
  }
  const links = [{ label: "Read the text", href: "/app/agreements/templates" }];
  const base = { ref: { table: "agreementTemplates", id: template._id }, links, how };
  const undo = how === "created" ? [...(item.undo ?? []), { how: "made" as const, table: "agreementTemplates", id: template._id }] : item.undo;

  if (!text.approved) {
    await approveTemplate(ctx, template, template.currentVersion);
    how = how === "created" ? "created" : "changed";
    await ctx.db.patch(template._id, { standing });
    template = (await ctx.db.get(template._id))!;
  }

  // The booking rules carry it, with the Owner's terms, for the pages that offer these services (forms.ts).
  const settings = await bookingSettingsOf(ctx, company);
  const rule: BookingAgreementRule = { id: ruleId(docType, state), label: `${type.label} (${state})`, templateId: template._id, standing };
  const existing = settings.agreements.find((row) => row.id === rule.id);
  if (JSON.stringify(existing) !== JSON.stringify(rule)) {
    const row = await settingsRow(ctx, ctx.companyId);
    const agreements = [...settings.agreements.filter((a) => a.id !== rule.id), rule];
    if (row) await ctx.db.patch(row._id, { agreements, revision: row.revision + 1, updatedBy: ctx.member._id, updatedAt: env.now });
    else await ctx.db.insert("bookingSettings", { ...settings, agreements, revision: 1, updatedBy: ctx.member._id, updatedAt: env.now });
  }
  return {
    state: "done", ...base, how, undo, words: text.approved ? "You already approved this text. It's in use for these services." : "Approved and in use for these services.",
    facts: [{ label: "Version", value: String(template.approvedVersion) }, { label: "Services", value: templates.map((id) => choiceFor(id)?.label ?? id).join(", ") }, { label: "Sample agreements", value: `${samples.length} complete` }],
    live: { published: true, running: null }, log: { what: text.approved ? "reused" : "published", words: `${type.label} for ${stateName(state)} is approved for use.` },
  };
}

/**
 * What a draft still needs, split by who can do it:
 *  - selestial: words and lists Selestial can write from what is already on the service (a description, what's included and
 *    not, the questions a price needs). Never an amount.
 *  - price: the price itself. Only the person sets it, here, or (for the Owner) from their own costs.
 *  - confirm: what only the company can say: that example prices fit its market, that it has what the work requires.
 *  - fix: anything else a check found, with the page where it is fixed.
 */
import { placeOf, type PartId, type WindowId } from "@/lib/app/services";

import { checkSpec } from "../../../../convex/lib/services/engine";
import type { Spec } from "../../../../convex/lib/services/spec";
import { hasPrice } from "../../../../convex/lib/services/store";

export type Place = { part: PartId; open?: WindowId };
export type Gap = { id: string; kind: "selestial" | "price" | "confirm" | "fix"; label: string; place: Place | null; ask?: string };

export function gapsOf(spec: Spec): Gap[] {
  const gaps: Gap[] = [];
  if (!spec.summary.trim()) gaps.push({ id: "summary", kind: "selestial", label: "What customers read", place: placeOf("summary"), ask: "Write a short, plain customer description (what the visit covers, not how it's priced)." });
  if (spec.included.length === 0) gaps.push({ id: "included", kind: "selestial", label: "What’s included", place: placeOf("included"), ask: "Suggest the included tasks, grouped by room or area, as they'd appear on the crew's checklist." });
  if (spec.excluded.length === 0) gaps.push({ id: "excluded", kind: "selestial", label: "What’s not included", place: placeOf("excluded"), ask: "Suggest what is not included, so customers know before they book." });
  if (spec.questions.length === 0 && spec.pricing.method !== "fixed") gaps.push({ id: "questions", kind: "selestial", label: "What to ask first", place: placeOf("questions"), ask: "Suggest the few questions a customer should answer before a price, and when an answer means a walkthrough first." });
  const problems = checkSpec(spec);
  const pricingBlocked = problems.some((p) => p.severity === "blocker" && p.field.startsWith("pricing"));
  if (!hasPrice(spec) || pricingBlocked) gaps.push({ id: "price", kind: "price", label: "The price", place: placeOf("pricing") });
  if (spec.illustrative) gaps.push({ id: "illustrative", kind: "confirm", label: "The example prices are yours", place: { part: "finish" } });
  for (const r of spec.requirements.filter((x) => !x.confirmed)) gaps.push({ id: `req-${r.id}`, kind: "confirm", label: r.label, place: { part: "finish" } });
  const covered = new Set(["summary", "included", "excluded", "illustrative"]);
  for (const p of problems) {
    if (p.severity !== "blocker" || covered.has(p.field) || p.field.startsWith("pricing") || p.field.startsWith("requirements")) continue;
    if (gaps.some((g) => g.kind === "fix" && g.label === p.message)) continue;
    gaps.push({ id: `fix-${p.field}-${gaps.length}`, kind: "fix", label: p.message, place: placeOf(p.field) });
  }
  return gaps;
}

/** The request for Selestial, built only from what the person ticked. */
export function finishRequest(gaps: Gap[]): string {
  const asks = gaps.filter((g) => g.kind === "selestial" && g.ask).map((g, i) => `${i + 1}. ${g.ask}`);
  return ["Help me finish this service's draft:", ...asks, "Use only what's already on the service and what I've told you. Don't change any price or amount, and don't submit or publish. When you're done, tell me in one line what's still missing."].join("\n");
}

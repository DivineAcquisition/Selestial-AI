/**
 * A more specific Quality standard (service, client, property) over the company default, as the owner sees it.
 * The stored model is unchanged (convex/lib/quality/standards.ts): a requirement with the same id replaces the
 * default's, one with `waived` turns it off here with a reason, and any other id adds a requirement. So:
 *
 *   Customize = copy the default's requirement into this standard, same id, then edit it
 *   Restore   = remove that copy, so the default applies again and follows its later versions
 *   Waive     = a copy marked waived, with the owner's reason
 */
import type { Requirement } from "../../../convex/lib/quality/schema";

export type LayerState = "inherited" | "customized" | "waived";
export type Layered = { id: string; shared: Requirement; own: Requirement | null; state: LayerState };

/** The default's requirements, each with what this standard does to it. */
export function layered(shared: readonly Requirement[], own: readonly Requirement[]): Layered[] {
  const mine = new Map(own.map((r) => [r.id, r]));
  return shared.map((r) => {
    const o = mine.get(r.id) ?? null;
    return { id: r.id, shared: r, own: o, state: o ? (o.waived ? "waived" : "customized") : "inherited" };
  });
}

/** This standard's own additions: requirements whose id the default doesn't have. */
export function additions(shared: readonly Requirement[], own: readonly Requirement[]): Requirement[] {
  const ids = new Set(shared.map((r) => r.id));
  return own.filter((r) => !ids.has(r.id));
}

export function customize(own: readonly Requirement[], shared: Requirement): Requirement[] {
  if (own.some((r) => r.id === shared.id)) return [...own];
  const copy: Requirement = structuredClone(shared);
  delete copy.waived;
  return [...own, copy];
}

export function restore(own: readonly Requirement[], id: string): Requirement[] {
  return own.filter((r) => r.id !== id);
}

export function waive(own: readonly Requirement[], shared: Requirement, reason: string): Requirement[] {
  const copy: Requirement = { ...structuredClone(shared), waived: { reason } };
  return [...own.filter((r) => r.id !== shared.id), copy];
}

export function updateOwn(own: readonly Requirement[], id: string, patch: Partial<Requirement>): Requirement[] {
  return own.map((r) => (r.id === id ? { ...r, ...patch } : r));
}

/**
 * A requirement id the server accepts (lowercase slug, 2–48 characters) that this standard and its default
 * don't use yet. Owners never see or type ids.
 */
export function freshId(base: string, taken: readonly string[]): string {
  const slug =
    base
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "requirement";
  const used = new Set(taken);
  if (!used.has(slug) && slug.length >= 2) return slug;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${slug.slice(0, 44)}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${slug.slice(0, 36)}-${Date.now().toString(36)}`;
}

const PHASE: Record<Requirement["phase"], string> = { before: "Before the visit", during: "During the visit", completion: "When the visit is finished", after: "After the visit" };
const WHO: Record<Requirement["responsible"], string> = { crew: "The crew", crew_lead: "The crew lead", office: "Your office", owner: "You", customer: "The customer" };

/** One line describing what the requirement asks for, who does it, and when. No ids, no codes. */
export function requirementWords(r: Requirement): string {
  const parts = [WHO[r.responsible], PHASE[r.phase].toLowerCase()];
  const when: string[] = [];
  if (r.when?.firstVisitOnly) when.push("first visits only");
  if (r.when?.recurringOnly) when.push("recurring visits only");
  if (r.when?.everyNthVisit) when.push(`every ${r.when.everyNthVisit}th visit`);
  return `${parts.join(", ")}${when.length ? ` · ${when.join(", ")}` : ""}`;
}

/** The same requirement before and after, in the few words the owner changes. */
export function requirementDiff(a: Requirement, b: Requirement): string[] {
  const out: string[] = [];
  if (a.label !== b.label) out.push(`"${a.label}" → "${b.label}"`);
  if (a.level !== b.level) out.push(`${a.level === "required" ? "Required" : "Advisory"} → ${b.level === "required" ? "Required" : "Advisory"}`);
  if ((a.evidence?.minPhotos ?? null) !== (b.evidence?.minPhotos ?? null)) out.push(`${a.evidence?.minPhotos ?? 0} → ${b.evidence?.minPhotos ?? 0} photos`);
  return out;
}

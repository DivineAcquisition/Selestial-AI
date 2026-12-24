/**
 * The onboarding editor's rules, as a draft: checking them, saying what each one does in plain words, and
 * what publishing them would change for each relationship type. Pure functions, so the editor, the review
 * dialog, the publish mutation and the tests all agree.
 *
 * A requirement row is shared by every relationship type in its `appliesTo`. A change made while editing one
 * relationship type is kept as that type's override (settings.ts, `resolveFor`), so it cannot reach another.
 */
import { fingerprint } from "./onboarding";
import { ENGAGEMENTS, type Engagement, type RequirementKind } from "./schema";
import { fromSnapshot, resolveFor, type Definition, type RuleOverrides, type RuleSnapshot } from "./settings";

export const ROLE_WORDS: Record<Engagement, string> = { contractor: "Contractors", employee: "Employees", subcontractor: "Subcontractor workers" };

/** Kinds a relationship type can never have. Contractor tax work stays out of employee onboarding; a supplier's workers are paid and taxed through their company. */
const NOT_FOR: Partial<Record<RequirementKind, Engagement[]>> = { tax: ["employee", "subcontractor"], payment: ["subcontractor"] };

export function kindAllowedFor(kind: RequirementKind, role: Engagement): boolean {
  return !(NOT_FOR[kind] ?? []).includes(role);
}

const clean = (value: string | undefined, max: number) => {
  const out = (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return out || undefined;
};
const services = (list: string[] | undefined) => [...new Set((list ?? []).map((name) => name.trim().toLowerCase()).filter(Boolean))].slice(0, 20);
const sameList = (a: string[] | undefined, b: string[] | undefined) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...(b ?? [])].sort());

/**
 * The rules as they would be kept: trimmed, bounded, overrides only where they differ and only for types the
 * rule applies to. Problems a person must fix come back as words; nothing is silently changed in meaning.
 */
export function normalizeRules(input: RuleSnapshot[], options: { agreementTypes: string[]; requiredModules: number }): { rules: RuleSnapshot[]; problems: string[] } {
  const problems: string[] = [];
  const seen = new Set<string>();
  const rules: RuleSnapshot[] = [];
  for (const raw of input.slice(0, 60)) {
    const label = clean(raw.label, 80);
    const key = (raw.key || "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
    if (!key) continue;
    if (seen.has(key)) {
      problems.push(`Two steps are both called "${raw.label}". Rename one.`);
      continue;
    }
    seen.add(key);
    const appliesTo = ENGAGEMENTS.filter((role) => raw.appliesTo.includes(role));
    const name = label ?? raw.key;
    if (raw.status === "active") {
      if (!label) problems.push("Every step needs a name.");
      if (appliesTo.length === 0) problems.push(`"${name}" applies to nobody. Choose who it is for, or remove it.`);
      for (const role of appliesTo) if (!kindAllowedFor(raw.kind, role)) problems.push(`"${name}" can't be part of ${ROLE_WORDS[role].toLowerCase()}' onboarding: ${raw.kind === "tax" ? "the contractor tax document is only for independent contractors" : "a subcontractor company pays its own workers"}.`);
      if (raw.kind === "equipment" && !raw.providedBy) problems.push(`Say who provides "${name}": the company, the cleaner or the crew.`);
      if (raw.agreementDocType && !options.agreementTypes.includes(raw.agreementDocType)) problems.push(`"${name}" names an agreement type that isn't a workforce agreement.`);
      if (raw.kind === "training" && options.requiredModules === 0 && [raw.effect, ...Object.values(raw.overrides ?? {}).map((o) => o?.effect)].includes("blocks_assignments")) problems.push(`"${name}" holds up work, but no training module is required. Mark a module required, or let it hold up nothing.`);
    }
    if (raw.validForDays !== undefined && (!Number.isInteger(raw.validForDays) || raw.validForDays < 1 || raw.validForDays > 3650)) problems.push(`"${name}": validity is a whole number of days, from 1 to 3650.`);
    const base = { effect: raw.effect, reviewer: raw.reviewer, validForDays: raw.validForDays, forServices: services(raw.forServices) };
    const overrides: RuleOverrides = {};
    for (const role of appliesTo) {
      const own = raw.overrides?.[role];
      if (!own) continue;
      const kept: NonNullable<RuleOverrides[Engagement]> = {};
      if (own.effect !== undefined && own.effect !== base.effect) kept.effect = own.effect;
      if (own.reviewer !== undefined && own.reviewer !== base.reviewer) kept.reviewer = own.reviewer;
      if (own.validForDays !== undefined) {
        if (!Number.isInteger(own.validForDays) || own.validForDays < 0 || own.validForDays > 3650) problems.push(`"${name}": validity is a whole number of days, from 1 to 3650.`);
        else if ((own.validForDays === 0 ? undefined : own.validForDays) !== base.validForDays) kept.validForDays = own.validForDays;
      }
      if (own.forServices !== undefined && !sameList(services(own.forServices), base.forServices)) kept.forServices = services(own.forServices);
      if (Object.keys(kept).length) overrides[role] = kept;
    }
    rules.push({
      key,
      label: label ?? raw.key,
      description: clean(raw.description, 400),
      kind: raw.kind,
      effect: raw.effect,
      appliesTo,
      reviewer: raw.reviewer,
      validForDays: raw.validForDays,
      providedBy: raw.kind === "equipment" ? raw.providedBy : undefined,
      forServices: base.forServices,
      cleanerCompletes: raw.cleanerCompletes,
      agreementDocType: raw.agreementDocType || undefined,
      wordsChangedAt: raw.wordsChangedAt,
      officeReview: raw.officeReview,
      guide: raw.kind === "acknowledgment" ? raw.guide : undefined,
      overrides: Object.keys(overrides).length ? overrides : undefined,
      order: Number.isFinite(raw.order) ? raw.order : rules.length * 10,
      status: raw.status,
    });
  }
  return { rules, problems: [...new Set(problems)] };
}

/** The rules' fingerprint: order, wording and settings, so a change made anywhere is noticed. */
export function rulesFingerprint(rules: RuleSnapshot[]): string {
  return fingerprint(rules.filter((rule) => rule.status === "active").map((rule) => ({ ...rule, wordsChangedAt: undefined })).sort((a, b) => a.key.localeCompare(b.key)));
}

/**
 * What an unmet step does to this person, with a concrete consequence. Never says optional paperwork stops
 * all work: only "blocks_assignments" without services does.
 */
export function effectWords(def: Pick<Definition, "effect" | "forServices" | "validForDays">): string {
  const expiry = def.validForDays ? ` It must be renewed every ${def.validForDays} days.` : "";
  if (def.effect === "informational") return `Shown to them, and holds up nothing.${expiry}`;
  if (def.effect === "blocks_payment") return `Can accept work, but isn't paid until it's done.${expiry}`;
  if (def.forServices.length) return `Can accept other work, but needs it before ${def.forServices.join(", ")} work.${expiry}`;
  return `Isn't offered any work until it's done.${expiry}`;
}

export type RuleChange = {
  key: string;
  label: string;
  role: Engagement;
  change: "added" | "removed" | "changed";
  /** Each difference in words, before → after. */
  details: string[];
  /** What it does to work and payment for this role. */
  impact: { work: boolean; payment: boolean };
};

const EFFECT_SHORT = { blocks_assignments: "holds up work", blocks_payment: "holds up payment", informational: "holds up nothing" } as const;
const REVIEWER_SHORT = { owner: "the Owner", manager: "a manager or the Owner" } as const;

function describe(before: Definition, after: Definition): string[] {
  const out: string[] = [];
  if (before.label !== after.label) out.push(`Name: "${before.label}" → "${after.label}"`);
  if ((before.description ?? "") !== (after.description ?? "")) out.push(`Words shown: "${before.description ?? ""}" → "${after.description ?? ""}"`);
  if (before.effect !== after.effect || !sameList(before.forServices, after.forServices)) out.push(`${effectWords({ ...before, validForDays: undefined })} → ${effectWords({ ...after, validForDays: undefined })}`);
  if (before.validForDays !== after.validForDays) out.push(`Valid for: ${before.validForDays ? `${before.validForDays} days` : "no expiry"} → ${after.validForDays ? `${after.validForDays} days` : "no expiry"}`);
  if (before.reviewer !== after.reviewer) out.push(`Checked by: ${REVIEWER_SHORT[before.reviewer]} → ${REVIEWER_SHORT[after.reviewer]}`);
  if ((before.officeReview ?? false) !== (after.officeReview ?? false)) out.push(after.officeReview ? "A person now checks it before it counts" : "No longer checked by a person before it counts");
  if (before.providedBy !== after.providedBy) out.push(`Provided by: ${before.providedBy ?? "—"} → ${after.providedBy ?? "—"}`);
  if ((before.agreementDocType ?? "") !== (after.agreementDocType ?? "")) out.push("A different agreement type satisfies it");
  if (before.order !== after.order) out.push("Moved in the order");
  return out;
}

/** Every difference, per relationship type, between two rule sets: what the review dialog lists. */
export function diffRules(beforeRules: RuleSnapshot[], afterRules: RuleSnapshot[]): RuleChange[] {
  const before = fromSnapshot(beforeRules);
  const after = fromSnapshot(afterRules);
  const out: RuleChange[] = [];
  const keys = [...new Set([...before.map((d) => d.key), ...after.map((d) => d.key)])];
  for (const role of ENGAGEMENTS) {
    for (const key of keys) {
      const b = before.find((d) => d.key === key && d.appliesTo.includes(role));
      const a = after.find((d) => d.key === key && d.appliesTo.includes(role));
      if (!a && !b) continue;
      if (a && !b) {
        const r = resolveFor(a, role);
        out.push({ key, label: a.label, role, change: "added", details: [effectWords(r)], impact: { work: r.effect === "blocks_assignments", payment: r.effect === "blocks_payment" } });
      } else if (b && !a) {
        const r = resolveFor(b, role);
        out.push({ key, label: b.label, role, change: "removed", details: [`No longer asked. Before: ${EFFECT_SHORT[r.effect]}.`], impact: { work: r.effect === "blocks_assignments", payment: r.effect === "blocks_payment" } });
      } else if (a && b) {
        const rb = resolveFor(b, role);
        const ra = resolveFor(a, role);
        const details = describe(rb, ra);
        if (!details.length) continue;
        const effectMoved = rb.effect !== ra.effect || !sameList(rb.forServices, ra.forServices) || rb.validForDays !== ra.validForDays;
        out.push({ key, label: a.label, role, change: "changed", details, impact: { work: effectMoved && (rb.effect === "blocks_assignments" || ra.effect === "blocks_assignments"), payment: effectMoved && (rb.effect === "blocks_payment" || ra.effect === "blocks_payment") } });
      }
    }
  }
  return out;
}

/** The relationship types that share a requirement row with `role`, for "also applies to" warnings. */
export function sharedWith(rule: Pick<RuleSnapshot, "appliesTo">, role: Engagement): Engagement[] {
  return rule.appliesTo.filter((other) => other !== role);
}

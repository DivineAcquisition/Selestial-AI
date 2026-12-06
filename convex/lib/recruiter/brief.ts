/**
 * The applicant brief, in plain code: what the checked readings say about one applicant, merged with what
 * people already corrected or confirmed, and what follows from it (questions, a review against the role,
 * next steps, interview questions). Nothing here calls a model; nothing here guesses.
 *
 * Rules kept here (docs/recruiter/12-applicant-brief.md):
 * - A value a person confirmed or entered is never replaced by a file. A newer file that disagrees becomes a
 *   proposal, applied only when a person accepts it.
 * - Sources that disagree are kept side by side (state "conflict"), each with its own source.
 * - A value a person dismissed stays dismissed while files keep saying the same thing.
 * - Experience is totalled only when every listed role has a start and end month.
 * - The role review states what the files show for each requirement. There is no score and no ranking.
 */
import { normalizeEmail, normalizePhone } from "./mail";
import type { Basis, Section } from "./briefSchema";
import type { briefItemValidator, proposalValidator, readFactValidator, sourceValidator } from "./briefSchema";

export type BriefItem = typeof briefItemValidator.type;
export type Proposal = typeof proposalValidator.type;
export type BriefSource = typeof sourceValidator.type;
export type ReadFact = typeof readFactValidator.type;

/** One person's facts in one current file: what feeds a brief. */
export type Piece = { documentId: BriefSource["documentId"]; version: number; fileName: string; readBy: "text" | "transcription"; facts: ReadFact[] };

export type BriefChange = { itemKey: string; label: string; before?: string; after?: string; kind: "read" | "conflict" | "source_removed"; fileName?: string };

export const SECTION_LABELS: Record<Section, string> = {
  contact: "Contact",
  experience: "Experience",
  cleaning: "Cleaning experience",
  skills: "Skills and training",
  availability: "Availability",
  service_area: "Service area",
};

const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  email: "Email",
  phone: "Phone",
  location: "Location",
  role: "Role",
  residential: "Residential cleaning",
  commercial: "Commercial cleaning",
  office: "Office cleaning",
  short_term_rental: "Short-term rental turnovers",
  move_out: "Move-in / move-out cleaning",
  post_construction: "Post-construction cleaning",
  other: "Other cleaning",
  equipment: "Equipment",
  training: "Training",
  certificate: "Certificate",
  skill: "Skill",
  language: "Language",
  statement: "Availability",
  area: "Area",
  travel: "Travel",
};

export function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

export const BASIS_LABELS: Record<Basis, string> = {
  applicant_stated: "Applicant stated",
  interview_recorded: "Recorded in interview notes",
  owner_confirmed: "Confirmed by owner",
  owner_entered: "Confirmed by owner",
};

/** Fields with one value per applicant: two different values are a conflict, not two items. */
const SINGLE = new Set(["contact.name", "contact.email", "contact.phone", "contact.location"]);

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "x";

/** What makes two values the same: case, spacing and punctuation don't count; email and phone are normalized. */
export function sameValue(field: string, a: string, b: string): boolean {
  if (field === "email") return normalizeEmail(a) === normalizeEmail(b);
  if (field === "phone") {
    const x = normalizePhone(a);
    return x !== null && x === normalizePhone(b);
  }
  return slug(a) === slug(b);
}

export function itemKeyOf(section: Section, field: string, value: string, detail?: ReadFact["detail"]): string {
  const base = `${section}.${field}`;
  if (SINGLE.has(base)) return base;
  if (section === "experience") {
    const who = detail?.employer || detail?.title ? `${slug(detail?.employer ?? "")}.${slug(detail?.title ?? "")}` : slug(value);
    return `${base}.${who}`;
  }
  return `${base}.${slug(value)}`;
}

function sourceOf(piece: Piece, fact: ReadFact): BriefSource {
  return { documentId: piece.documentId, version: piece.version, fileName: piece.fileName, quote: fact.quote, page: fact.page, start: fact.start, end: fact.end, segment: fact.segment, readBy: piece.readBy };
}

const sameSource = (a: BriefSource, b: BriefSource) => a.documentId === b.documentId && a.start === b.start && a.segment === b.segment;

type Fresh = { key: string; section: Section; field: string; value: string; basis: Basis; detail?: ReadFact["detail"]; variants: { value: string; sources: BriefSource[]; basis: Basis; detail?: ReadFact["detail"] }[] };

const sameDetail = (a?: ReadFact["detail"], b?: ReadFact["detail"]) => slug(a?.start ?? "") === slug(b?.start ?? "") && slug(a?.end ?? "") === slug(b?.end ?? "");

/** Everything the current files say, grouped by item. Different values for one item are kept as variants. */
export function freshItems(pieces: Piece[]): Fresh[] {
  const byKey = new Map<string, Fresh>();
  for (const piece of pieces) {
    for (const fact of piece.facts) {
      const key = itemKeyOf(fact.section, fact.field, fact.value, fact.detail);
      const source = sourceOf(piece, fact);
      let item = byKey.get(key);
      if (!item) {
        item = { key, section: fact.section, field: fact.field, value: fact.value, basis: fact.basis, detail: fact.detail, variants: [] };
        byKey.set(key, item);
      }
      // Experience: the same employer and title with different dates is a disagreement worth showing.
      const variant = item.variants.find((row) => sameValue(fact.field, row.value, fact.value) && (fact.section !== "experience" || sameDetail(row.detail, fact.detail)));
      if (variant) {
        if (!variant.sources.some((s) => sameSource(s, source))) variant.sources.push(source);
        // Interview notes record what was said; an applicant's own words stay "applicant stated".
        if (variant.basis !== fact.basis && fact.basis === "applicant_stated") variant.basis = "applicant_stated";
      } else if (fact.section === "experience" && item.variants.length && slug(fact.value) !== slug(item.variants[0].value) && sameDetail(item.variants[0].detail, fact.detail)) {
        // The same job described in other words: one item, more sources.
        item.variants[0].sources.push(source);
      } else item.variants.push({ value: fact.value, sources: [source], basis: fact.basis, detail: fact.detail });
    }
  }
  for (const item of byKey.values()) {
    item.value = item.variants[0].value;
    item.basis = item.variants[0].basis;
    item.detail = item.variants[0].detail;
  }
  return [...byKey.values()];
}

const isPerson = (basis: Basis) => basis === "owner_confirmed" || basis === "owner_entered";

export function labelOf(item: { section: Section; field: string; value: string; detail?: ReadFact["detail"] }): string {
  if (item.section === "experience") {
    const who = [item.detail?.title, item.detail?.employer].filter(Boolean).join(" at ");
    return who || "Role";
  }
  return fieldLabel(item.field);
}

function describe(value: string, detail?: ReadFact["detail"]): string {
  if (!detail) return value;
  const dates = [detail.start, detail.end].filter(Boolean).join(" – ");
  return dates ? `${value} (${dates})` : value;
}

/**
 * The brief after the current files are (re)read. `active` is every document that may still be a source;
 * sources from any other document are marked gone. Returns the new items and proposals and what changed.
 */
export function mergeBrief(input: { items: BriefItem[]; proposals: Proposal[]; pieces: Piece[]; active: Set<string>; now: number }): { items: BriefItem[]; proposals: Proposal[]; changes: BriefChange[] } {
  const { now } = input;
  const fresh = new Map(freshItems(input.pieces).map((item) => [item.key, item]));
  const changes: BriefChange[] = [];
  const items: BriefItem[] = [];
  let proposals = input.proposals.filter((proposal) => proposal.sources.some((s) => input.active.has(s.documentId)));
  const markGone = (sources: BriefSource[]) => sources.map((s) => (input.active.has(s.documentId) ? s : { ...s, gone: true }));
  const firstFile = (sources: BriefSource[]) => sources[0]?.fileName;

  for (const old of input.items) {
    const now_ = fresh.get(old.key);
    fresh.delete(old.key);
    if (isPerson(old.basis) && old.state !== "dismissed") {
      // A person's value stays. Matching sources are added; a disagreeing value becomes a proposal.
      let sources = markGone(old.sources);
      if (now_) {
        for (const variant of now_.variants) {
          if (sameValue(old.field, variant.value, old.value)) {
            for (const s of variant.sources) if (!sources.some((have) => sameSource(have, s))) sources = [...sources, s];
            continue;
          }
          if ((old.declined ?? []).some((value) => sameValue(old.field, value, variant.value))) continue;
          const already = proposals.find((p) => p.itemKey === old.key && sameValue(old.field, p.value, variant.value));
          if (already) {
            already.sources = variant.sources;
            continue;
          }
          proposals = [...proposals, { key: `${old.key}#${slug(variant.value)}`, itemKey: old.key, section: old.section, field: old.field, value: describe(variant.value, variant.detail), sources: variant.sources, replaces: old.value, at: now }];
        }
      }
      if (sources.some((s, i) => s.gone && !old.sources[i]?.gone)) changes.push({ itemKey: old.key, label: labelOf(old), before: old.value, after: old.value, kind: "source_removed", fileName: sources.find((s) => s.gone)?.fileName });
      items.push({ ...old, sources });
      continue;
    }
    if (old.state === "dismissed") {
      // Stays dismissed while the files say what was dismissed; a different value is read as new.
      const different = now_?.variants.filter((variant) => !sameValue(old.field, variant.value, old.value)) ?? [];
      if (!now_ || different.length === 0) {
        items.push({ ...old, sources: markGone(now_ ? now_.variants.flatMap((v) => v.sources) : old.sources) });
        continue;
      }
      const next = fromFresh({ ...now_, variants: different }, now);
      changes.push({ itemKey: next.key, label: labelOf(next), after: next.value, kind: next.state === "conflict" ? "conflict" : "read", fileName: firstFile(next.sources) });
      items.push(next);
      continue;
    }
    // Read from files and untouched by a person: it follows the files.
    if (!now_) {
      changes.push({ itemKey: old.key, label: labelOf(old), before: old.value, kind: "source_removed", fileName: firstFile(old.sources) });
      continue;
    }
    const next = fromFresh(now_, now);
    if (!sameValue(old.field, old.value, next.value) || old.state !== next.state) changes.push({ itemKey: old.key, label: labelOf(next), before: old.value, after: next.value, kind: next.state === "conflict" ? "conflict" : "read", fileName: firstFile(next.sources) });
    items.push({ ...next, at: sameValue(old.field, old.value, next.value) && old.state === next.state ? old.at : now });
  }
  for (const item of fresh.values()) {
    const next = fromFresh(item, now);
    changes.push({ itemKey: next.key, label: labelOf(next), after: next.value, kind: next.state === "conflict" ? "conflict" : "read", fileName: firstFile(next.sources) });
    items.push(next);
  }
  // A proposal for an item that no longer exists or no longer needs it goes away.
  proposals = proposals.filter((p) => items.some((item) => item.key === p.itemKey && isPerson(item.basis) && item.state !== "dismissed" && !sameValue(item.field, item.value, p.value)));
  return { items: items.sort(order), proposals, changes };
}

function fromFresh(item: Fresh, now: number): BriefItem {
  const [first, ...rest] = item.variants;
  return {
    key: item.key,
    section: item.section,
    field: item.field,
    value: first.value,
    basis: first.basis,
    sources: first.sources,
    detail: first.detail,
    state: rest.length ? "conflict" : "current",
    alternatives: rest.length ? item.variants.map((v) => ({ value: describe(v.value, v.detail), sources: v.sources, basis: v.basis })) : undefined,
    at: now,
  };
}

const SECTION_ORDER: Section[] = ["contact", "experience", "cleaning", "skills", "availability", "service_area"];
function order(a: BriefItem, b: BriefItem): number {
  const bySection = SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section);
  if (bySection) return bySection;
  if (a.section === "experience") return (monthOf(b.detail?.start ?? "", 0) ?? 0) - (monthOf(a.detail?.start ?? "", 0) ?? 0);
  return a.key.localeCompare(b.key);
}

// ── A person's changes ────────────────────────────────────────────────────────────────────────────

export type PersonChange =
  | { kind: "correct"; key: string; value: string }
  | { kind: "confirm"; key: string; choose?: number }
  | { kind: "dismiss"; key: string; note?: string }
  | { kind: "add"; section: Section; field: string; value: string }
  | { kind: "accept"; proposalKey: string }
  | { kind: "keep"; proposalKey: string };

export type PersonResult = { items: BriefItem[]; proposals: Proposal[]; change: { itemKey: string; label: string; before?: string; after?: string; kind: "corrected" | "confirmed" | "added" | "dismissed" | "accepted_update" | "kept_value" } };

/** Applies one person's change. Throws a plain-words Error when the change doesn't fit the brief as it is now. */
export function applyPersonChange(brief: { items: BriefItem[]; proposals: Proposal[] }, change: PersonChange, by: BriefItem["by"], now: number): PersonResult {
  const items = brief.items.map((item) => ({ ...item }));
  let proposals = [...brief.proposals];
  const find = (key: string) => {
    const item = items.find((row) => row.key === key);
    if (!item) throw new Error("That detail is no longer in the brief. Reload and try again.");
    return item;
  };
  switch (change.kind) {
    case "correct": {
      const item = find(change.key);
      const before = item.value;
      Object.assign(item, { value: change.value, basis: "owner_entered" as const, state: "current" as const, alternatives: undefined, original: item.original ?? before, by, at: now });
      proposals = proposals.filter((p) => p.itemKey !== item.key);
      return { items, proposals, change: { itemKey: item.key, label: labelOf(item), before, after: change.value, kind: "corrected" } };
    }
    case "confirm": {
      const item = find(change.key);
      const before = item.state === "conflict" ? (item.alternatives ?? []).map((a) => a.value).join(" / ") : item.value;
      if (item.state === "conflict") {
        const chosen = item.alternatives?.[change.choose ?? -1];
        if (!chosen) throw new Error("Choose which value is right.");
        Object.assign(item, { value: chosen.value, sources: chosen.sources, declined: (item.alternatives ?? []).filter((a) => a !== chosen).map((a) => a.value) });
      }
      Object.assign(item, { basis: "owner_confirmed" as const, state: "current" as const, alternatives: undefined, by, at: now });
      return { items, proposals, change: { itemKey: item.key, label: labelOf(item), before, after: item.value, kind: "confirmed" } };
    }
    case "dismiss": {
      const item = find(change.key);
      Object.assign(item, { state: "dismissed" as const, basis: item.basis, note: change.note?.slice(0, 300), by, at: now });
      proposals = proposals.filter((p) => p.itemKey !== item.key);
      return { items, proposals, change: { itemKey: item.key, label: labelOf(item), before: item.value, kind: "dismissed" } };
    }
    case "add": {
      const base = `${change.section}.${change.field}`;
      const key = SINGLE.has(base) ? base : `${base}.owner-${slug(change.value)}`;
      const existing = items.find((row) => row.key === key);
      if (existing && existing.state !== "dismissed") throw new Error(`${labelOf(existing)} is already in the brief. Correct it there.`);
      const item: BriefItem = { key, section: change.section, field: change.field, value: change.value, basis: "owner_entered", sources: [], state: "current", by, at: now };
      const next = existing ? items.map((row) => (row.key === key ? item : row)) : [...items, item];
      return { items: next.sort(order), proposals, change: { itemKey: key, label: labelOf(item), after: change.value, kind: "added" } };
    }
    case "accept": {
      const proposal = proposals.find((p) => p.key === change.proposalKey);
      if (!proposal) throw new Error("That update was already handled.");
      const item = find(proposal.itemKey);
      const before = item.value;
      Object.assign(item, { value: proposal.value, sources: proposal.sources, basis: "owner_confirmed" as const, state: "current" as const, original: item.original ?? before, by, at: now });
      proposals = proposals.filter((p) => p.itemKey !== item.key);
      return { items, proposals, change: { itemKey: item.key, label: labelOf(item), before, after: proposal.value, kind: "accepted_update" } };
    }
    case "keep": {
      const proposal = proposals.find((p) => p.key === change.proposalKey);
      if (!proposal) throw new Error("That update was already handled.");
      const item = find(proposal.itemKey);
      item.declined = [...(item.declined ?? []), proposal.value].slice(-20);
      proposals = proposals.filter((p) => p.key !== proposal.key);
      return { items, proposals, change: { itemKey: item.key, label: labelOf(item), before: proposal.value, after: item.value, kind: "kept_value" } };
    }
  }
}

// ── Experience length ─────────────────────────────────────────────────────────────────────────────

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A month index (year * 12 + month) from wording such as "Mar 2021", "03/2021", "2021-03" or "Present"; null when it has no month. */
export function monthOf(text: string, now: number): number | null {
  const value = text.trim().toLowerCase();
  if (!value) return null;
  if (/^(present|current|now|today|ongoing)$/.test(value)) {
    const date = new Date(now);
    return date.getUTCFullYear() * 12 + date.getUTCMonth();
  }
  let match = value.match(/^([a-z]{3,9})\.?\s+(\d{4})$/);
  if (match) {
    const month = MONTHS.indexOf(match[1].slice(0, 3));
    return month < 0 ? null : Number(match[2]) * 12 + month;
  }
  match = value.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (match && Number(match[1]) >= 1 && Number(match[1]) <= 12) return Number(match[2]) * 12 + Number(match[1]) - 1;
  match = value.match(/^(\d{4})[/.-](\d{1,2})$/);
  if (match && Number(match[2]) >= 1 && Number(match[2]) <= 12) return Number(match[1]) * 12 + Number(match[2]) - 1;
  return null;
}

export type ExperienceTotal = { calculated: true; months: number; roles: number } | { calculated: false; roles: number; why: string };

/** Months covered by the listed roles, overlaps counted once. Only when every role has a start and an end month. */
export function experienceTotal(items: BriefItem[], now: number): ExperienceTotal {
  const roles = items.filter((item) => item.section === "experience" && item.state !== "dismissed");
  if (roles.length === 0) return { calculated: false, roles: 0, why: "No roles are listed." };
  const covered = new Set<number>();
  for (const role of roles) {
    if (role.state === "conflict") return { calculated: false, roles: roles.length, why: "The files give different dates for a role." };
    const start = monthOf(role.detail?.start ?? "", now);
    const end = monthOf(role.detail?.end ?? "", now);
    if (start === null || end === null || end < start) return { calculated: false, roles: roles.length, why: "Not every role has a start and end month, so no total was calculated." };
    for (let m = start; m <= end; m += 1) covered.add(m);
  }
  return { calculated: true, months: covered.size, roles: roles.length };
}

export function monthsWords(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [years ? `${years} year${years === 1 ? "" : "s"}` : "", rest ? `${rest} month${rest === 1 ? "" : "s"}` : ""].filter(Boolean);
  return parts.join(" ") || "less than a month";
}

// ── Against the role ──────────────────────────────────────────────────────────────────────────────

export type RoleNeed = { title: string; requiredAvailability: string; coverageAreas: string[]; requiredSkills: string[]; experience?: string; equipment?: string };

export type ReviewState = "evidence_provided" | "not_stated" | "needs_clarification" | "verification_pending" | "conflicting";
export const REVIEW_LABELS: Record<ReviewState, string> = {
  evidence_provided: "Evidence provided",
  not_stated: "Not stated",
  needs_clarification: "Needs clarification",
  verification_pending: "Verification pending",
  conflicting: "Conflicting information",
};

export type ReviewRow = { key: string; requirement: string; state: ReviewState; note: string; itemKeys: string[] };

const live = (items: BriefItem[]) => items.filter((item) => item.state !== "dismissed");

const DAYS: [string, RegExp][] = [
  ["Mondays", /\bmon(day)?s?\b/],
  ["Tuesdays", /\btue(s|sday)?s?\b/],
  ["Wednesdays", /\bwed(nesday)?s?\b/],
  ["Thursdays", /\bthu(rs|rsday)?s?\b/],
  ["Fridays", /\bfri(day)?s?\b/],
  ["Saturdays", /\bsat(urday)?s?\b/],
  ["Sundays", /\bsun(day)?s?\b/],
];
const ANY_DAY = /\b(any ?day|every ?day|7 days|seven days|all week|open availability|fully available|flexible)\b/;
const WEEKEND = /\bweekends?\b/;
const WEEKDAY = /\bweekdays?\b|\bmon(day)?\s*(-|–|to|through)\s*fri(day)?\b/;

/** The days a requirement names, and whether the stated availability mentions each. Words only; nothing inferred. */
function availabilityGaps(requirement: string, statements: string[]): string[] {
  const need = requirement.toLowerCase();
  const said = statements.join(" ").toLowerCase();
  if (ANY_DAY.test(said)) return [];
  const gaps: string[] = [];
  for (const [name, pattern] of DAYS) {
    const weekend = name === "Saturdays" || name === "Sundays";
    if (!pattern.test(need)) continue;
    if (pattern.test(said) || (weekend && WEEKEND.test(said)) || (!weekend && WEEKDAY.test(said))) continue;
    gaps.push(name);
  }
  if (WEEKEND.test(need) && !WEEKEND.test(said) && !/\bsat(urday)?s?\b|\bsun(day)?s?\b/.test(said)) gaps.push("weekends");
  if (WEEKDAY.test(need) && !WEEKDAY.test(said) && !DAYS.slice(0, 5).some(([, p]) => p.test(said))) gaps.push("weekdays");
  return [...new Set(gaps)];
}

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !["and", "the", "with", "for", "experience", "years", "year", "cleaning"].includes(word));

export function roleReview(items: BriefItem[], need: RoleNeed): ReviewRow[] {
  const rows: ReviewRow[] = [];
  const all = live(items);
  const conflicted = (list: BriefItem[]) => list.some((item) => item.state === "conflict");

  const availability = all.filter((item) => item.section === "availability");
  if (need.requiredAvailability.trim()) {
    const gaps = availabilityGaps(need.requiredAvailability, availability.map((item) => item.value));
    rows.push({
      key: "availability",
      requirement: `Availability: ${need.requiredAvailability}`,
      state: availability.length === 0 ? "not_stated" : conflicted(availability) ? "conflicting" : gaps.length ? "needs_clarification" : "evidence_provided",
      note: availability.length === 0 ? "No availability is stated in the files." : gaps.length ? `The stated availability doesn't mention ${gaps.join(", ")}.` : "Compare the stated availability with the role.",
      itemKeys: availability.map((item) => item.key),
    });
  }

  if (need.coverageAreas.length) {
    const area = all.filter((item) => item.section === "service_area" || (item.section === "contact" && item.field === "location"));
    const named = need.coverageAreas.filter((zip) => area.some((item) => item.value.includes(zip)));
    rows.push({
      key: "service_area",
      requirement: `Service area: ${need.coverageAreas.join(", ")}`,
      state: area.length === 0 ? "not_stated" : conflicted(area) ? "conflicting" : named.length ? "evidence_provided" : "needs_clarification",
      note: area.length === 0 ? "No location or service area is stated." : named.length ? `Names ${named.join(", ")}.` : "The stated area doesn't name a covered postal code. Ask where they can work.",
      itemKeys: area.map((item) => item.key),
    });
  }

  const skillText = all.filter((item) => item.section === "skills" || item.section === "cleaning" || item.section === "experience");
  for (const skill of need.requiredSkills) {
    const wanted = words(skill);
    const evidence = wanted.length ? skillText.filter((item) => wanted.some((word) => `${item.value} ${fieldLabel(item.field)}`.toLowerCase().includes(word))) : [];
    rows.push({
      key: `skill.${slug(skill)}`,
      requirement: skill,
      state: evidence.length === 0 ? "not_stated" : conflicted(evidence) ? "conflicting" : "evidence_provided",
      note: evidence.length === 0 ? "Not mentioned in the files. Ask about it; it isn't a reason to pass on them." : `Mentioned in ${evidence.length} place${evidence.length === 1 ? "" : "s"}.`,
      itemKeys: evidence.map((item) => item.key),
    });
  }

  if (need.experience?.trim()) {
    const evidence = all.filter((item) => item.section === "cleaning" || item.section === "experience");
    rows.push({
      key: "experience",
      requirement: `Experience: ${need.experience}`,
      state: evidence.length === 0 ? "not_stated" : conflicted(evidence) ? "conflicting" : "evidence_provided",
      note: evidence.length === 0 ? "No work history is in the files. Many good applicants have no resume; ask instead." : "Listed by the applicant; not verified.",
      itemKeys: evidence.map((item) => item.key),
    });
  }

  if (need.equipment?.trim()) {
    const evidence = all.filter((item) => item.section === "skills" && item.field === "equipment");
    rows.push({ key: "equipment", requirement: `Equipment: ${need.equipment}`, state: evidence.length ? "evidence_provided" : "not_stated", note: evidence.length ? "Stated by the applicant." : "Not mentioned in the files.", itemKeys: evidence.map((item) => item.key) });
  }

  const certificates = all.filter((item) => item.section === "skills" && item.field === "certificate");
  for (const certificate of certificates) rows.push({ key: `certificate.${certificate.key}`, requirement: `Certificate: ${certificate.value}`, state: "verification_pending", note: "Submitted · not verified.", itemKeys: [certificate.key] });
  return rows;
}

// ── Questions, next steps, wording ─────────────────────────────────────────────────────────────────

export type Question = { key: string; text: string; why: string };

/** What is still open, as questions an owner could ask the applicant. Missing information is a question, never a judgment. */
export function openQuestions(items: BriefItem[], review: ReviewRow[], now: number): Question[] {
  const out: Question[] = [];
  const all = live(items);
  for (const item of all.filter((row) => row.state === "conflict")) {
    out.push({ key: `conflict.${item.key}`, text: `Which is right for ${labelOf(item).toLowerCase()}: ${(item.alternatives ?? []).map((a) => a.value).join(" or ")}?`, why: "The files disagree." });
  }
  for (const row of review) {
    if (row.state === "evidence_provided" || row.state === "verification_pending") continue;
    if (row.state === "conflicting") continue; // asked above, per item
    if (row.key === "availability") out.push({ key: "q.availability", text: row.state === "not_stated" ? "Which days and hours can you work each week?" : `Can you work ${row.note.replace(/^The stated availability doesn't mention /, "").replace(/\.$/, "")}?`, why: row.note });
    else if (row.key === "service_area") out.push({ key: "q.area", text: "Which areas can you get to for work, and how would you usually get there?", why: row.note });
    else if (row.key === "equipment") out.push({ key: "q.equipment", text: `Have you used ${row.requirement.replace(/^Equipment: /, "")}?`, why: row.note });
    else if (row.key === "experience") out.push({ key: "q.experience", text: "What cleaning work have you done before, paid or unpaid?", why: row.note });
    else out.push({ key: `q.${row.key}`, text: `Do you have experience with ${row.requirement.toLowerCase()}?`, why: row.note });
  }
  const total = experienceTotal(items, now);
  if (!total.calculated && total.roles > 0 && /start and end/.test(total.why)) out.push({ key: "q.dates", text: "When did each of your past jobs start and end (month and year)?", why: "Some roles have no dates." });
  const contact = all.filter((item) => item.section === "contact");
  if (!contact.some((item) => item.field === "email") && !contact.some((item) => item.field === "phone")) out.push({ key: "q.contact", text: "What is the best email or phone number to reach you?", why: "No email or phone is in the files." });
  return out.slice(0, 12);
}

export type NextAction = { kind: "confirm_contact" | "prepare_follow_up" | "send_application_link" | "prepare_interview_questions" | "invite_to_interview" | "create_follow_up_task" | "review_sensitive_file" | "review_conflicts"; label: string; why: string };

const BEFORE_LINK = ["received", "contact_needed", "invitation_awaiting_approval"];
const REVIEWING = ["application_submitted", "screening", "interview", "decision_pending"];

export function nextActions(input: { items: BriefItem[]; questions: Question[]; stage: string; contactUsable: boolean; hasSensitive: boolean; isOwner: boolean; hasRole: boolean }): NextAction[] {
  const out: NextAction[] = [];
  const all = live(input.items);
  const found = all.some((item) => item.section === "contact" && item.field === "email");
  if (input.hasSensitive && input.isOwner) out.push({ kind: "review_sensitive_file", label: "Move or delete the sensitive file", why: "It was kept for you and not read. It belongs in onboarding paperwork." });
  if (all.some((item) => item.state === "conflict")) out.push({ kind: "review_conflicts", label: "Review details that disagree", why: "Two files say different things." });
  if (!input.contactUsable && found) out.push({ kind: "confirm_contact", label: "Confirm how to reach them", why: "An email is in their file. Finding it isn't permission to message them; confirm it first." });
  if (input.questions.length && input.contactUsable) out.push({ kind: "prepare_follow_up", label: "Prepare follow-up", why: `${input.questions.length} question${input.questions.length === 1 ? "" : "s"} still open.` });
  if (BEFORE_LINK.includes(input.stage) && input.contactUsable && input.hasRole) out.push({ kind: "send_application_link", label: "Send application link", why: "They haven't been sent the application yet." });
  if (REVIEWING.includes(input.stage)) out.push({ kind: "prepare_interview_questions", label: "Prepare interview questions", why: "Questions from the role and their history." });
  if (input.stage === "screening" || input.stage === "decision_pending") out.push({ kind: "invite_to_interview", label: "Invite to interview", why: "Your decision; Recruiter then arranges it." });
  out.push({ kind: "create_follow_up_task", label: "Create follow-up task", why: "A reminder about this applicant, with a due date." });
  return out;
}

export function followUpDraft(input: { firstName?: string; roleTitle?: string; companyName: string; questions: Question[] }): string {
  const hello = input.firstName ? `Hi ${input.firstName},` : "Hi,";
  const about = input.roleTitle ? ` about the ${input.roleTitle} role` : "";
  const list = input.questions.slice(0, 5).map((q, i) => `${i + 1}. ${q.text}`).join("\n");
  return `${hello}\n\nThanks for your interest${about} at ${input.companyName}. Before the next step, could you tell us:\n${list}\n\nThank you,\n${input.companyName}`;
}

/** Interview questions from the role and the documented history. Only work-related topics; nothing about a protected characteristic. */
export function interviewQuestions(items: BriefItem[], review: ReviewRow[], need: RoleNeed | null): { text: string; why: string }[] {
  const out: { text: string; why: string }[] = [];
  const all = live(items).filter((item) => item.state !== "conflict");
  for (const role of all.filter((item) => item.section === "experience").slice(0, 3)) {
    const who = [role.detail?.title, role.detail?.employer].filter(Boolean).join(" at ");
    out.push({ text: `Tell me about your work${who ? ` as ${who}` : ""}. What did a typical day involve, and what were you responsible for?`, why: "Listed in their work history." });
  }
  for (const kind of all.filter((item) => item.section === "cleaning").slice(0, 3)) out.push({ text: `You mention ${fieldLabel(kind.field).toLowerCase()}. What kinds of places, and which tasks were yours?`, why: `From: "${kind.sources[0]?.quote ?? kind.value}"` });
  for (const row of review.filter((r) => r.state === "not_stated" || r.state === "needs_clarification").slice(0, 4)) out.push({ text: row.key === "availability" ? "Which days and hours can you work, and is that likely to change?" : row.key === "service_area" ? "Which areas can you reliably get to for work?" : `How have you handled ${row.requirement.replace(/^\w+: /, "").toLowerCase()} before?`, why: row.note });
  for (const conflict of live(items).filter((item) => item.state === "conflict").slice(0, 2)) out.push({ text: `Your files list ${labelOf(conflict).toLowerCase()} differently (${(conflict.alternatives ?? []).map((a) => a.value).join(" / ")}). Which is right?`, why: "The files disagree." });
  out.push({ text: "Walk me through how you clean a kitchen from start to finish.", why: "Standard work question." });
  out.push({ text: "Tell me about a time a client wasn't happy with a clean. What did you do?", why: "Standard work question." });
  if (need?.title) out.push({ text: `What interests you about working as ${need.title} with us?`, why: "Standard question for the role." });
  return out.slice(0, 10);
}

/** A few plain sentences from the brief. Counts and stated facts only. */
export function summaryOf(items: BriefItem[], input: { files: number; now: number; questions: number }): string {
  const all = live(items);
  const name = all.find((item) => item.field === "name" && item.section === "contact")?.value;
  const roles = all.filter((item) => item.section === "experience");
  const total = experienceTotal(items, input.now);
  const cleaning = all.filter((item) => item.section === "cleaning").map((item) => fieldLabel(item.field).replace(/ cleaning$/i, "").toLowerCase());
  const availability = all.filter((item) => item.section === "availability").map((item) => item.value);
  const parts: string[] = [];
  parts.push(`${name ?? "This applicant"}: ${input.files} file${input.files === 1 ? "" : "s"} read.`);
  if (roles.length) parts.push(`${roles.length} role${roles.length === 1 ? "" : "s"} listed${total.calculated ? `, covering ${monthsWords(total.months)}` : ""}.`);
  if (cleaning.length) parts.push(`Cleaning experience stated: ${[...new Set(cleaning)].join(", ")}.`);
  if (availability.length) parts.push(`Availability stated: ${availability.slice(0, 2).join("; ")}.`);
  if (input.questions) parts.push(`${input.questions} question${input.questions === 1 ? "" : "s"} still open.`);
  return parts.join(" ");
}

// ── Comparing two versions of a file ───────────────────────────────────────────────────────────────

export type VersionChange = { kind: "added" | "removed" | "changed"; label: string; before?: string; after?: string };

/** What a newer version of a file says differently from the one it replaces. */
export function compareVersions(older: ReadFact[], newer: ReadFact[]): VersionChange[] {
  const keyed = (facts: ReadFact[]) => {
    const map = new Map<string, ReadFact>();
    for (const fact of facts) {
      const key = itemKeyOf(fact.section, fact.field, fact.value, fact.detail);
      if (!map.has(key)) map.set(key, fact);
    }
    return map;
  };
  const a = keyed(older);
  const b = keyed(newer);
  const out: VersionChange[] = [];
  for (const [key, fact] of b) {
    const before = a.get(key);
    const label = labelOf({ section: fact.section, field: fact.field, value: fact.value, detail: fact.detail });
    if (!before) out.push({ kind: "added", label, after: describe(fact.value, fact.detail) });
    else if (!sameValue(fact.field, before.value, fact.value) || !sameDetail(before.detail, fact.detail)) out.push({ kind: "changed", label, before: describe(before.value, before.detail), after: describe(fact.value, fact.detail) });
  }
  for (const [key, fact] of a) if (!b.has(key)) out.push({ kind: "removed", label: labelOf({ section: fact.section, field: fact.field, value: fact.value, detail: fact.detail }), before: describe(fact.value, fact.detail) });
  return out;
}

// ── People across files ────────────────────────────────────────────────────────────────────────────

export type Identity = { name?: string; email?: string; phone?: string };

/** The applicant's own name, email and phone in one person's facts. */
export function identityOf(facts: ReadFact[]): Identity {
  const first = (field: string) => facts.find((fact) => fact.section === "contact" && fact.field === field)?.value;
  const email = first("email");
  const phone = first("phone");
  return { name: first("name"), email: email ? normalizeEmail(email) : undefined, phone: normalizePhone(phone) ?? undefined };
}

export const nameKey = (name?: string) => (name ? name.toLowerCase().replace(/[^a-z ]+/g, " ").split(/\s+/).filter(Boolean).sort().join(" ") : "");

/**
 * Units (one person in one file) joined into people. Two units join only when they share an email or a
 * phone number; the same name alone never joins them. Returns groups of unit indexes.
 */
export function joinUnits(units: Identity[]): number[][] {
  const parent = units.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  const seen = new Map<string, number>();
  units.forEach((unit, i) => {
    for (const key of [unit.email && `e:${unit.email}`, unit.phone && `p:${unit.phone}`]) {
      if (!key) continue;
      const other = seen.get(key);
      if (other === undefined) seen.set(key, i);
      else parent[root(i)] = root(other);
    }
  });
  const groups = new Map<number, number[]>();
  units.forEach((_, i) => {
    const r = root(i);
    groups.set(r, [...(groups.get(r) ?? []), i]);
  });
  return [...groups.values()];
}

/** Why a person in a file may not be the applicant whose profile it was added to. Null when nothing disagrees. */
export function mismatchWith(found: Identity, applicant: { name?: string; emails: string[]; phones: string[] }): string | null {
  const emailOther = found.email && applicant.emails.length && !applicant.emails.includes(found.email);
  const phoneOther = found.phone && applicant.phones.length && !applicant.phones.includes(found.phone);
  const emailSame = found.email && applicant.emails.includes(found.email);
  const phoneSame = found.phone && applicant.phones.includes(found.phone);
  if (emailSame || phoneSame) return null;
  const a = nameKey(found.name).split(" ").filter(Boolean);
  const b = nameKey(applicant.name).split(" ").filter(Boolean);
  const namesDiffer = a.length > 0 && b.length > 0 && !a.some((word) => b.includes(word));
  if (namesDiffer) return `The file names ${found.name}, not ${applicant.name}.`;
  if (emailOther && phoneOther) return "The email and phone in the file are different from this applicant's.";
  if (emailOther) return "The email in the file is different from this applicant's.";
  if (phoneOther) return "The phone number in the file is different from this applicant's.";
  return null;
}

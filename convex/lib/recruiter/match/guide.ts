/**
 * What a person asks on the phone: only what the application left open, then one or two situations from the work itself.
 * The situations are read by the person who listened, against actions someone could see or do. There are no points for
 * them, no model reads them, and they never change the result of screening.
 */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { answerWords, fieldsFor, missingRequired, type Field } from "../form";
import { formForApplication, sessionOf } from "../forms";
import type { Answer } from "../schema";
import { evaluate } from "../screening";
import { basisFor, latestEvaluation } from "./store";

type Ctx = QueryCtx | MutationCtx;

export type GuideItem = {
  /** Where its answer is kept: the question's key, or "check:" and the rule's. */
  key: string;
  kind: "missing" | "conflict" | "check";
  label: string;
  /** What to say, in the wording the Owner approved. */
  ask: string;
  why: string;
  /** How the answer is recorded, so it's read the same as one from the form. Null for something a person judges. */
  question: Pick<Field, "key" | "label" | "kind" | "options"> | null;
  /** The answers on record that disagree, or the one to look at. */
  onRecord: { from: string; words: string; value: Answer }[];
  required: boolean;
};

export type Scenario = { key: string; question: string; listenFor: string[] };

const SCENARIOS: (Scenario & { services: string[] | null })[] = [
  { key: "damage", services: null, question: "While you're cleaning, you knock a light fixture and it cracks. Nobody else is there. What do you do, step by step?", listenFor: ["Stops and makes the area safe", "Tells the office or lead right away, before leaving", "Takes a photo or writes down what happened", "Doesn't hide it, fix it alone or wait to be asked"] },
  { key: "running_late", services: null, question: "It's 20 minutes before a visit and you can see you'll be late. What do you do?", listenFor: ["Tells the office before the start time", "Gives a new arrival time", "Doesn't skip or shorten the visit without asking"] },
  { key: "turnover_not_ready", services: ["turnover", "short_term_rental"], question: "You arrive for a same-day turnover and the guests are still there. The next guests come at 4. What do you do?", listenFor: ["Doesn't go in or ask the guests to leave alone", "Tells the office right away", "Asks which rooms or tasks come first when time is short"] },
  { key: "turnover_left_behind", services: ["turnover", "short_term_rental"], question: "During a turnover you find a watch under the bed. What do you do?", listenFor: ["Leaves it or puts it somewhere safe and says where", "Reports it with a photo and the unit", "Doesn't contact the guest or take it home"] },
  { key: "office_alarm", services: ["office", "commercial"], question: "You're the last one in an office building at night and the alarm won't set. What do you do?", listenFor: ["Doesn't leave the building unsecured", "Calls the contact on the site sheet or the office", "Writes down the time and what happened"] },
  { key: "lead_quality", services: ["lead"], question: "You're leading a team of two and a bathroom isn't up to standard with 15 minutes left. What do you do?", listenFor: ["Decides what has to be done first", "Shows the teammate what's missing, respectfully", "Tells the office if the visit will run over"] },
];

/** Two situations at most: the one for this kind of work, and what happens when something breaks. */
export function scenariosFor(need: Pick<Doc<"hiringNeeds">, "serviceTypes" | "title">): Scenario[] {
  const words = [...need.serviceTypes, need.title.toLowerCase()];
  const own = SCENARIOS.filter((row) => row.services?.some((service) => words.some((word) => word.toLowerCase().includes(service))));
  return [SCENARIOS[0], own[0] ?? SCENARIOS[1]].map(({ key, question, listenFor }) => ({ key, question, listenFor }));
}

/** Everything still open for one applicant. What they already answered clearly isn't asked again. */
export async function guideFor(ctx: Ctx, application: Doc<"applications">, need: Doc<"hiringNeeds">): Promise<{ items: GuideItem[]; settled: { label: string; answer: string }[]; notes: string[] }> {
  const basis = await basisFor(ctx, application);
  const evaluation = "why" in basis ? null : await latestEvaluation(ctx, application);
  const notes: string[] = [];
  if ("why" in basis || !evaluation) {
    // A role without approved rules: what its own application requires and didn't get, as Recruiter's review lists it.
    const session = await sessionOf(ctx, application);
    const fields = fieldsFor((await formForApplication(ctx, need, session)).definition, need);
    const answers = session?.answers ?? {};
    const own = evaluate(need, answers, application.facts, application.contact.address, fields);
    notes.push(...own.contradictions);
    return {
      items: missingRequired(fields, answers).map((field) => ({ key: field.key, kind: "missing" as const, label: field.label, ask: field.label, why: "The application asks for it and has no answer.", question: pick(field), onRecord: [], required: true })),
      settled: [], notes,
    };
  }
  const byKey = new Map(basis.fields.map((field) => [field.key, field]));
  const items: GuideItem[] = [];
  const seen = new Set<string>();
  for (const row of evaluation.results) {
    const required = row.use !== "preferred";
    if (row.state === "unknown") {
      const field = byKey.get(row.missing ?? row.field);
      if (!field || seen.has(field.key)) continue;
      seen.add(field.key);
      items.push({ key: field.key, kind: "missing", label: row.label, ask: row.ask || field.label, why: row.why, question: pick(field), onRecord: [], required });
    } else if (row.state === "conflicting") {
      const field = byKey.get(row.field);
      const conflict = basis.known.conflicts[row.field];
      if (!field || !conflict || seen.has(field.key)) continue;
      seen.add(field.key);
      items.push({ key: field.key, kind: "conflict", label: row.label, ask: row.ask || field.label, why: row.why, question: pick(field), onRecord: [{ from: "The application", words: answerWords(conflict.submitted, field.kind), value: conflict.submitted }, { from: "Recorded since", words: answerWords(conflict.recorded, field.kind), value: conflict.recorded }], required });
    } else if (row.state === "review") {
      const field = byKey.get(row.field);
      const value = basis.known.answers[row.field] as Answer | undefined;
      items.push({ key: `check:${row.key}`, kind: "check", label: row.label, ask: row.ask || row.label, why: row.needs, question: null, onRecord: field && value !== undefined ? [{ from: "The application", words: answerWords(value, field.kind), value }] : [], required });
    }
  }
  items.sort((a, b) => Number(b.required) - Number(a.required));
  const own = evaluate(need, basis.known.answers, application.facts, application.contact.address, basis.fields);
  notes.push(...own.contradictions);
  return { items, settled: evaluation.results.filter((row) => row.state === "met").map((row) => ({ label: row.label, answer: row.answer })), notes };
}

const pick = (field: Field) => ({ key: field.key, label: field.label, kind: field.kind, options: field.options });

/** What not to ask, said once at the top of the call. */
export const CALL_NOTE = "Ask about the work and what they told us. Leave out age, health, disability, family, religion, where they're from and how they'd get a sitter: none of it decides whether they can do the job.";

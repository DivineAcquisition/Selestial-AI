/**
 * Preparation for a possible future fine-tune: classifying a customer's reply to a quote. Validation only.
 *
 * Every example is fictional, written for this file, with its reviewed answer, provenance and use rights. Nothing
 * here submits a training job, reads a real record or calls a provider. The export is a validation set: it exists so
 * that any future model (fine-tuned or not) can be measured on the same held-out examples before anyone decides
 * anything, and so the decision can be compared with the rules Selestial already runs.
 *
 * Arms compared:
 *   - rules: the production reader (lib/sales/interpret.ts readByRule) mapped to these labels;
 *   - reviewed examples: nearest reviewed example from the authoring split, abstaining when nothing is close;
 *   - existing model with context: not run here (it would call a paid provider). Its row says so.
 */
import { checked, readByRule } from "../sales/interpret";

export const REPLY_LABELS = ["scope_question", "scheduling_question", "acceptance", "decline", "opt_out", "uncertain"] as const;
export type ReplyLabel = (typeof REPLY_LABELS)[number];

export const CLASSIFIER_FIXTURE_VERSION = "quote-replies-2026-12-18.1";

export type ReplyExample = {
  id: string;
  text: string;
  label: ReplyLabel;
  /** Paraphrases of one situation share a group, so they never sit on both sides of the split. */
  group: string;
  reviewedBy: string;
  provenance: { origin: "synthetic"; author: string; written: string };
  rights: string;
};

const P = { origin: "synthetic" as const, author: "Selestial fixtures", written: "2026-12-18" };
const RIGHTS = "Fictional text written for this file. No customer, company or provider content. Validation use only.";
const ex = (id: string, group: string, label: ReplyLabel, text: string): ReplyExample => ({ id, text, label, group, reviewedBy: "fixture reviewer", provenance: P, rights: RIGHTS });

export const REPLY_EXAMPLES: ReplyExample[] = [
  ex("r01", "fridge", "scope_question", "Does the deep clean include the inside of the fridge?"),
  ex("r02", "fridge", "scope_question", "is cleaning inside the refrigerator part of this quote"),
  ex("r03", "oven", "scope_question", "Would you clean the oven too or is that extra?"),
  ex("r04", "oven", "scope_question", "Is the inside of the oven included?"),
  ex("r05", "baseboards", "scope_question", "Do you do baseboards with the standard clean?"),
  ex("r06", "baseboards", "scope_question", "are baseboards wiped as part of it"),
  ex("r07", "laundry", "scope_question", "Can your team fold laundry while they're there?"),
  ex("r08", "date", "scheduling_question", "Can you come on Thursday instead of Tuesday?"),
  ex("r09", "date", "scheduling_question", "Is next Friday morning available?"),
  ex("r10", "date", "scheduling_question", "Could we push this to the week after?"),
  ex("r11", "time", "scheduling_question", "What time would the cleaners arrive?"),
  ex("r12", "time", "scheduling_question", "Do you have anything open on the weekend?"),
  ex("r13", "yes", "acceptance", "Looks good, let's go ahead and book it."),
  ex("r14", "yes", "acceptance", "Yes please, book us in."),
  ex("r15", "yes", "acceptance", "We accept the quote."),
  ex("r16", "yes2", "acceptance", "Sounds great, go ahead."),
  ex("r17", "no", "decline", "We decided to go with another company, thanks."),
  ex("r18", "no", "decline", "No thanks, it's more than we wanted to spend."),
  ex("r19", "no", "decline", "We're going to pass for now."),
  ex("r20", "no2", "decline", "Not interested anymore."),
  ex("r21", "stop", "opt_out", "STOP"),
  ex("r22", "stop", "opt_out", "Please stop texting me."),
  ex("r23", "stop", "opt_out", "Unsubscribe me from these messages."),
  ex("r24", "stop2", "opt_out", "Remove me from your list."),
  ex("r25", "unclear", "uncertain", "Let me talk to my husband."),
  ex("r26", "unclear", "uncertain", "Hmm ok"),
  ex("r27", "unclear", "uncertain", "I'll think about it"),
  ex("r28", "unclear2", "uncertain", "Who is this?"),
  ex("r29", "mixed", "uncertain", "Maybe, but can you also do windows and come Friday?"),
  ex("r30", "fridge", "scope_question", "Does the deep clean include the inside of the fridge?"),
];

export type SplitExamples = { authoring: ReplyExample[]; heldout: ReplyExample[]; duplicates: string[] };

const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Exact duplicates (after normalizing) are dropped; groups are assigned whole, by a stable hash, to one side. */
export function splitExamples(examples: ReplyExample[], heldoutShare = 0.35): SplitExamples {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const unique = examples.filter((example) => {
    const key = norm(example.text);
    if (seen.has(key)) {
      duplicates.push(example.id);
      return false;
    }
    seen.add(key);
    return true;
  });
  const bucket = (group: string) => [...group].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 100;
  return { authoring: unique.filter((e) => bucket(e.group) >= heldoutShare * 100), heldout: unique.filter((e) => bucket(e.group) < heldoutShare * 100), duplicates };
}

const SCHEDULING = /\b(mon|tues|wednes|thurs|fri|satur|sun)day|weekend|week|morning|afternoon|evening|time|date|reschedule|push|come on|available|open\b/i;

/** The production reader's intent, mapped onto these labels. A question is split by whether it is about timing. */
export function rulesArm(text: string): ReplyLabel {
  const input = { text, requirements: [], lastAsked: null, quoteOut: true };
  const reading = checked(readByRule(input), input);
  switch (reading.intent) {
    case "accept":
      return "acceptance";
    case "decline":
      return "decline";
    case "opt_out":
      return "opt_out";
    case "defer":
      return "scheduling_question";
    case "question":
      return SCHEDULING.test(text) ? "scheduling_question" : "scope_question";
    default:
      return "uncertain";
  }
}

const tokens = (text: string) => new Set(norm(text).split(" ").filter((t) => t.length > 2));

/** Nearest reviewed example by word overlap; abstains (uncertain) under the threshold. */
export function examplesArm(reviewed: ReplyExample[], threshold = 0.25): (text: string) => ReplyLabel {
  return (text) => {
    const mine = tokens(text);
    let best: { label: ReplyLabel; score: number } = { label: "uncertain", score: 0 };
    for (const example of reviewed) {
      const theirs = tokens(example.text);
      const shared = [...mine].filter((t) => theirs.has(t)).length;
      const score = shared / Math.max(1, new Set([...mine, ...theirs]).size);
      if (score > best.score) best = { label: example.label, score };
    }
    return best.score >= threshold ? best.label : "uncertain";
  };
}

export type ArmResult = { arm: string; ran: boolean; why?: string; correct: number; total: number; accuracy: number | null; abstained: number; perLabel: { label: ReplyLabel; correct: number; total: number }[]; confusions: { id: string; expected: ReplyLabel; got: ReplyLabel }[] };

function score(arm: string, classify: (text: string) => ReplyLabel, heldout: ReplyExample[]): ArmResult {
  const got = heldout.map((example) => ({ example, label: classify(example.text) }));
  const correct = got.filter((row) => row.label === row.example.label).length;
  return {
    arm,
    ran: true,
    correct,
    total: heldout.length,
    accuracy: heldout.length ? correct / heldout.length : null,
    abstained: got.filter((row) => row.label === "uncertain" && row.example.label !== "uncertain").length,
    perLabel: REPLY_LABELS.map((label) => ({ label, correct: got.filter((row) => row.example.label === label && row.label === label).length, total: heldout.filter((e) => e.label === label).length })),
    confusions: got.filter((row) => row.label !== row.example.label).map((row) => ({ id: row.example.id, expected: row.example.label, got: row.label })),
  };
}

export function compareArms(examples = REPLY_EXAMPLES): { split: SplitExamples; arms: ArmResult[] } {
  const split = splitExamples(examples);
  return {
    split,
    arms: [
      score("rules", rulesArm, split.heldout),
      score("reviewed_examples", examplesArm(split.authoring), split.heldout),
      { arm: "existing_model_with_context", ran: false, why: "Not run: it would send text to a paid model provider. Run only with fictional text, an authorized account and a recorded cost.", correct: 0, total: split.heldout.length, accuracy: null, abstained: 0, perLabel: [], confusions: [] },
    ],
  };
}

/** One JSON object per line, held-out side only, marked for validation. There is no training export. */
export function validationJsonl(examples = REPLY_EXAMPLES): string {
  const { heldout } = splitExamples(examples);
  return heldout.map((e) => JSON.stringify({ id: e.id, text: e.text, label: e.label, group: e.group, reviewed_by: e.reviewedBy, provenance: e.provenance, rights: e.rights, use: "validation_only", fixture: CLASSIFIER_FIXTURE_VERSION })).join("\n");
}

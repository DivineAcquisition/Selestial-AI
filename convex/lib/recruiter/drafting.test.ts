import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { draftBest, mockDrafter, promptFor, REPLY_ANGLES, replyDrafter, replyDrafts, replySelection, type DraftInput, type ReplyDrafter } from "./drafting";
import { scoreOf } from "../../intelligence/bestOfN";

const INPUT: DraftInput = {
  company: "Alpha Cleaning",
  firstName: "Maria",
  role: { title: "House Cleaner", location: "Austin", responsibilities: "Clean homes", availability: "Weekdays", engagement: "Employee", pay: "$22 an hour", payNote: null },
  faq: "Equipment: we provide all supplies and vacuums.",
  message: "Do I need my own vacuum?",
};
const GOOD = "You won't need your own vacuum. We provide all supplies and vacuums.";

/** A drafter that answers from a script, one entry per draft asked for. */
function scripted(answers: (ReturnType<ReplyDrafter["draft"]> extends Promise<infer A> ? A : never)[]): ReplyDrafter & { seen: DraftInput[] } {
  const seen: DraftInput[] = [];
  return {
    name: "scripted",
    seen,
    async draft(input) {
      seen.push(input);
      return answers[seen.length - 1] ?? { answerable: false, why: "Out of answers.", byModel: false };
    },
  };
}

describe("best of up to three reply drafts", () => {
  let before: string | undefined;
  beforeEach(() => {
    before = process.env.RECRUITER_REPLY_DRAFTS;
    delete process.env.RECRUITER_REPLY_DRAFTS;
  });
  afterEach(() => {
    if (before === undefined) delete process.env.RECRUITER_REPLY_DRAFTS;
    else process.env.RECRUITER_REPLY_DRAFTS = before;
  });

  it("takes a first draft that passes the check and reads well, so it costs one call", async () => {
    const drafter = scripted([{ answerable: true, reply: GOOD, byModel: true }]);
    const best = await draftBest(drafter, INPUT);
    expect(best).toMatchObject({ draft: { answerable: true, reply: GOOD, byModel: true }, abstained: false, selection: { stoppedBy: "accepted", calls: 1 } });
    // Each draft carries its own writing note, after the applicant's message and marked as not theirs.
    expect(drafter.seen[0]!.angle).toBe(REPLY_ANGLES[0]);
    expect(promptFor(drafter.seen[0]!)).toMatch(/<\/message>\n\nWriting note from Alpha Cleaning's assistant, not from the applicant: Answer the question/);
  });

  it("asks again when a draft fails the grounding check, and keeps the one that passes", async () => {
    const drafter = scripted([
      { answerable: true, reply: "Bring your own vacuum and get a $500 bonus.", byModel: true },
      { answerable: true, reply: GOOD, byModel: true },
    ]);
    const best = await draftBest(drafter, INPUT);
    expect(best.draft).toEqual({ answerable: true, reply: GOOD, byModel: true });
    expect(best.selection.candidates[0]!.errors[0]).toMatch(/"\$500"/);
    expect(drafter.seen.map((d) => d.angle)).toEqual(REPLY_ANGLES.slice(0, 2));
  });

  it("stops at once when the model says approved information doesn't answer it: a gap, not a failure", async () => {
    const drafter = scripted([{ answerable: false, why: "Nothing approved says whether pets are allowed.", byModel: true }]);
    const best = await draftBest(drafter, INPUT);
    expect(best).toMatchObject({ draft: { answerable: false, why: "Nothing approved says whether pets are allowed.", byModel: true }, abstained: true, selection: { stoppedBy: "abstained", calls: 1 } });
  });

  it("says why the first draft failed when none passes, and reports an unreachable drafter as such", async () => {
    const wrong = { answerable: true as const, reply: "Congratulations, you're hired!", byModel: true };
    const none = await draftBest(scripted([wrong, wrong, wrong]), INPUT);
    expect(none).toMatchObject({ draft: { answerable: false, byModel: true }, abstained: false, selection: { calls: 3 } });
    expect(none.draft).toMatchObject({ why: expect.stringMatching(/hiring decision/) });

    const down = { answerable: false as const, why: "The drafting assistant could not be reached.", byModel: false };
    const out = await draftBest(scripted([down, down]), INPUT);
    expect(out).toMatchObject({ draft: { answerable: false, byModel: false, why: expect.stringMatching(/could not be reached/) }, selection: { stoppedBy: "failures", calls: 2 } });

    // One failure, then a good draft: the retry rescues it.
    const flaky = await draftBest(scripted([down, { answerable: true, reply: GOOD, byModel: true }]), INPUT);
    expect(flaky.draft).toMatchObject({ answerable: true, reply: GOOD });
  });

  it("keeps the best-scoring grounded draft, and uses even a weak one rather than none", async () => {
    const greeting = "Hi Maria!\nWe provide all supplies and vacuums, so no need to bring your own vacuum!";
    const short = "Supplies are provided.";
    const best = await draftBest(scripted([{ answerable: true, reply: greeting, byModel: true }, { answerable: true, reply: short, byModel: true }, { answerable: true, reply: GOOD, byModel: true }]), INPUT);
    expect(best.draft).toMatchObject({ reply: GOOD });
    const weak = await draftBest(scripted([{ answerable: true, reply: short, byModel: true }]), INPUT, { n: 1 });
    expect(weak.draft).toMatchObject({ answerable: true, reply: short });
  });

  it("scores in code: on the question, two to five sentences, no greeting, calm", () => {
    const { rubric } = replySelection(INPUT, 3);
    expect(scoreOf(rubric, GOOD).score).toBe(1);
    const parts = scoreOf(rubric, "Hello! We do! Great!").parts;
    expect(Object.fromEntries(parts.map((p) => [p.name, p.score]))).toMatchObject({ "On the question": 0, "No greeting or sign-off": 0, Calm: 0.3 });
  });

  it("asks for one to three drafts, set by RECRUITER_REPLY_DRAFTS", () => {
    expect(replyDrafts()).toBe(3);
    process.env.RECRUITER_REPLY_DRAFTS = "1";
    expect(replyDrafts()).toBe(1);
    process.env.RECRUITER_REPLY_DRAFTS = "9";
    expect(replyDrafts()).toBe(3);
    process.env.RECRUITER_REPLY_DRAFTS = "nonsense";
    expect(replyDrafts()).toBe(3);
  });

  it("the mock drafter sees each draft's note", async () => {
    const choice = process.env.RECRUITER_MODEL;
    process.env.RECRUITER_MODEL = "mock";
    mockDrafter.seen.length = 0;
    mockDrafter.answer = () => ({ answerable: true, reply: GOOD });
    try {
      await draftBest(replyDrafter()!, INPUT);
      expect(mockDrafter.seen.map((d) => d.angle)).toEqual([REPLY_ANGLES[0]]);
    } finally {
      mockDrafter.answer = null;
      if (choice === undefined) delete process.env.RECRUITER_MODEL;
      else process.env.RECRUITER_MODEL = choice;
    }
  });
});

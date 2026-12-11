/**
 * Claim-level grounding for Recruiter's reply drafts: each pay, schedule, classification, requirement, benefit or
 * timing claim is checked against the approved words for its kind, not against any text that happens to hold the
 * same number. Best-of-N can't turn unsupported drafts into a supported answer.
 */
import { describe, expect, it } from "vitest";

import { checkDraft, draftBest, groundClaims, questionFromProblem, type DraftInput, type ReplyDrafter } from "./drafting";

const INPUT: DraftInput = {
  company: "Alpha Cleaning",
  firstName: "Maria",
  role: { title: "House Cleaner", location: "Austin", responsibilities: "Clean homes. You need your own car to get between homes.", availability: "Weekdays, 8am to 4pm", engagement: "Independent contractor", pay: "$22 an hour", payNote: null },
  faq: "Equipment: we provide all supplies and vacuums. Deposit: a $25 refundable key deposit.",
  message: "What does it pay?",
};

describe("claim-level grounding", () => {
  it("accepts claims each supported by the approved words for their kind", () => {
    expect(groundClaims("The role pays $22 an hour. You'd work weekdays, 8am to 4pm. You need your own car.", INPUT)).toEqual({ ok: true });
    expect(checkDraft("We provide all supplies and vacuums, so there's nothing to buy.", INPUT)).toBeNull();
  });

  it("refuses a pay figure that appears in approved text about something else", () => {
    // $25 is in the FAQ, but as a key deposit: it is not the pay.
    const result = groundClaims("The pay is $25 an hour.", INPUT);
    expect(result).toMatchObject({ ok: false, claim: "pay", missing: true });
    // The old check alone would have let it through, since "$25" is somewhere in approved text.
    expect(checkDraft("The pay is $25 an hour.", INPUT)).toContain('"$25"');
  });

  it("refuses talk of pay when no pay is approved, and leaves a specific question", () => {
    const input = { ...INPUT, role: { ...INPUT.role, pay: null }, faq: "Equipment: we provide all supplies." };
    const problem = checkDraft("The pay is competitive.", input)!;
    expect(problem).toContain("no pay is approved");
    expect(questionFromProblem(problem)).toBe("What does this role pay? Approve the pay on the role, or answer it in the Hiring FAQ, so Recruiter can answer pay questions.");
  });

  it("refuses an employment classification that contradicts the role's worker type, with no question to answer", () => {
    const problem = checkDraft("You'd be an employee on our payroll.", INPUT)!;
    expect(problem).toContain("role is for independent contractors");
    expect(questionFromProblem(problem)).toBeNull();
    const employee = { ...INPUT, role: { ...INPUT.role, engagement: "Employee" } };
    expect(groundClaims("This is 1099 contract work.", employee)).toMatchObject({ ok: false, claim: "classification", missing: false });
  });

  it("refuses schedule figures the availability doesn't give", () => {
    expect(groundClaims("Shifts start at 6am on weekdays.", INPUT)).toMatchObject({ ok: false, claim: "schedule" });
  });

  it("refuses requirements and benefits nothing approved names", () => {
    expect(groundClaims("You must have a background check.", INPUT)).toMatchObject({ ok: false, claim: "requirements" });
    expect(groundClaims("The role comes with health insurance.", INPUT)).toMatchObject({ ok: false, claim: "benefits" });
  });

  it("refuses guarantees, and timing promises nothing approved makes", () => {
    expect(groundClaims("We guarantee you steady work.", INPUT)).toMatchObject({ ok: false, claim: "promise", missing: false });
    expect(groundClaims("We'll call you within 2 days.", INPUT)).toMatchObject({ ok: false, claim: "promise", missing: true });
    const timed = { ...INPUT, faq: `${INPUT.faq} Next steps: we'll call you within 2 days of applying.` };
    expect(groundClaims("We'll call you within 2 days.", timed)).toEqual({ ok: true });
  });

  it("never turns three unsupported drafts into a supported answer", async () => {
    let n = 0;
    const drafter: ReplyDrafter = {
      name: "scripted",
      async draft() {
        n += 1;
        return { answerable: true, reply: ["The pay is $25 an hour.", "It pays $30 an hour plus health insurance.", "You'd be an employee at $25 an hour."][n - 1]!, byModel: true };
      },
    };
    const best = await draftBest(drafter, INPUT, { n: 3 });
    expect(n).toBe(3);
    expect(best.draft.answerable).toBe(false);
    expect(best.selection.chosen).toBeNull();
  });
});

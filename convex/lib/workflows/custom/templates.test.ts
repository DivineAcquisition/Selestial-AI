import { describe, expect, it } from "vitest";

import { checkDefinition, publishable } from "./check";
import { applyEdits, EMPTY } from "./edit";
import { publicationOf } from "./describe";
import { testWorkflow } from "./simulate";
import { TEMPLATES } from "./templates";

/** The names in the brief, so none is quietly dropped. */
const ASKED = [
  "Respond to a new inquiry", "Follow up on an open quote", "Schedule a commercial walkthrough", "Recover an incomplete booking", "Offer recurring service",
  "Find replacement coverage", "Request job acceptance", "Remind a customer of a visit", "Check cleaner arrival", "Review completed work",
  "Remind unfinished applicants", "Invite a reviewed applicant", "Remind about an interview", "Start cleaner onboarding", "Request missing documents",
  "Re-engage inactive customers", "Recover a negative experience", "Check on a recurring client", "Request a referral", "Recognize a customer anniversary",
];

describe("templates", () => {
  it("has the twenty asked for, each once", () => {
    const names = TEMPLATES.map((row) => row.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of ASKED) expect(names).toContain(name);
    expect(new Set(TEMPLATES.map((row) => row.key)).size).toBe(TEMPLATES.length);
  });

  for (const template of TEMPLATES) {
    if (template.status === "future") {
      it(`${template.name}: says what happens today instead`, () => expect(template.needs.length).toBeGreaterThan(40));
      continue;
    }
    it(`${template.name}: can be drafted, published and passes the whole test`, () => {
      const { definition } = template;
      expect(applyEdits({ name: template.name, definition: EMPTY }, [{ op: "replace", definition }])).toMatchObject({ ok: true });
      const problems = checkDefinition(definition, template.name);
      expect(problems.filter((row) => row.level === "error")).toEqual([]);
      expect(publishable(problems)).toBe(true);
      const result = testWorkflow(definition, template.name);
      expect(result.cases.filter((row) => !row.passed).map((row) => `${row.title}: ${row.broken.join(" ")}`)).toEqual([]);
      expect(result.passed).toBe(true);
      // Every step is walked by some case.
      expect([...definition.steps.map((step) => step.id)].filter((id) => !result.reached.includes(id))).toEqual([]);
      expect(result.mostMessages).toBeLessThanOrEqual(definition.settings.maxMessages);
      expect(publicationOf(definition)).not.toBeNull();
    });
  }
});

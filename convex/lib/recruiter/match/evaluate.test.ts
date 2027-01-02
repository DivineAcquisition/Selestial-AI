/**
 * Screening by rules, checked against answers worked out by hand: what is required never bends to points, what is
 * missing is never zero, and what is shown never rounds up to a line it didn't reach.
 */
import { describe, expect, it } from "vitest";

import { fieldsFor, type Field } from "../form";
import { FORM_TEMPLATES } from "../formTemplates";
import type { Answer } from "../schema";
import { clarification, evaluateMatch, matchWords, percentWords, standingOf, type Known } from "./evaluate";
import { checkRubric, daysCovered, implies, type Rubric, type Rule } from "./rules";
import { fromTemplate, shared, withQuestions } from "./templates";

const CLASSIC = FORM_TEMPLATES.find((row) => row.key === "classic")!.make();

const field = (key: string, kind: Field["kind"], extra: Partial<Field> = {}): Field => ({ key, label: key, kind, required: false, section: "a", ...extra }) as Field;
const FIELDS: Field[] = [
  field("availableHours", "hours"),
  field("availableDays", "multi", { options: ["Monday", "Friday", "Saturday", "Sunday"] }),
  field("jobsPerWeek", "number"),
  field("f.tasks", "multi", { options: ["Turnovers", "Homes", "None"] }),
  field("f.training", "yes_no"),
  field("f.own_car_question", "yes_no"),
  field("f.follow", "yes_no", { showIf: { key: "f.training", equals: "Yes" } }),
];
const known = (answers: Record<string, Answer>, more: Partial<Known> = {}): Known => ({ answers, sources: {}, conflicts: {}, checks: {}, ...more });
const rule = (key: string, use: Rule["use"], fieldKey: string, test: Rule["test"], weight = 0, extra: Partial<Rule> = {}): Rule => ({ key, use, field: fieldKey, label: key, test, weight, ask: `${key}?`, ...extra });
const rubric = (rules: Rule[]): Rubric => ({ version: 1, template: "own", equipment: "not_said", threshold: 80, rules });

const WEEKEND = rule("weekend", "required", "availableHours", { kind: "hours", days: ["Saturday", "Sunday"], from: 600, to: 900, match: "all" });
/** 40 for wider hours, 30 for turnovers, 20 for more jobs, 10 for training. */
const WORKED = rubric([
  WEEKEND,
  rule("wider", "preferred", "availableHours", { kind: "hours", days: ["Saturday", "Sunday"], from: 540, to: 960, match: "all" }, 40),
  rule("turnovers", "preferred", "f.tasks", { kind: "includes", values: ["Turnovers"], match: "any" }, 30),
  rule("jobs", "preferred", "jobsPerWeek", { kind: "at_least", value: 4 }, 20),
  rule("training", "preferred", "f.training", { kind: "one_of", values: ["Yes"] }, 10),
]);
const WIDE = ["Saturday 09:00-16:00", "Sunday 09:00-16:00"];

describe("the worked examples", () => {
  it("adds up what is preferred only: 40 + 30 + 10, missing 20, is 80 with everything known", () => {
    const match = evaluateMatch(WORKED, FIELDS, known({ availableHours: WIDE, "f.tasks": ["Turnovers"], jobsPerWeek: 2, "f.training": true }));
    expect(match).toMatchObject({ requirement: "met", points: { applicable: 100, earned: 80, unknown: 0 }, low: 80, high: 80, coverage: 100, complete: true });
    expect(matchWords(match)).toBe("80/100");
    expect(standingOf(match)).toBe("ready");
  });

  it("shows a range, never a zero, when an answer is missing", () => {
    const match = evaluateMatch(WORKED, FIELDS, known({ availableHours: WIDE, "f.tasks": ["Turnovers"], "f.training": true }));
    expect(match).toMatchObject({ requirement: "met", low: 80, high: 100, coverage: 80, complete: false });
    expect(matchWords(match)).toBe("80–100 possible");
    expect(standingOf(match)).toBe("needs_information");
    expect(clarification(match)).toEqual({ fields: ["jobsPerWeek"], question: "jobs?" });
  });

  it("puts a requirement that isn't met first, however many points there are", () => {
    const match = evaluateMatch(rubric([WEEKEND, ...WORKED.rules.slice(2).map((row, index) => ({ ...row, weight: [60, 30, 10][index] }))]), FIELDS, known({ availableHours: ["Saturday 09:00-16:00"], "f.tasks": ["Turnovers"], jobsPerWeek: 5, "f.training": true }));
    expect(match).toMatchObject({ requirement: "unmet", low: 100, high: 100 });
    expect(standingOf(match)).toBe("mismatch");
  });

  it("holds a disagreement for a person, and counts its points as unknown", () => {
    const match = evaluateMatch(WORKED, FIELDS, known({ availableHours: WIDE, "f.tasks": ["Turnovers"], jobsPerWeek: 5, "f.training": true }, { conflicts: { jobsPerWeek: { submitted: 5, recorded: 1, source: "phone" } } }));
    expect(match).toMatchObject({ low: 80, high: 100, coverage: 80, complete: false });
    expect(standingOf(match)).toBe("conflict");
    expect(match.results.find((row) => row.key === "jobs")!.why).toContain("a phone screen says");
  });

  it("leaves what doesn't apply out of the total: 80 of 80 is 100", () => {
    const rules = rubric([...WORKED.rules.filter((row) => row.key !== "jobs"), rule("jobs", "preferred", "jobsPerWeek", { kind: "at_least", value: 4 }, 20, { onlyIf: { field: "f.own_car_question", equals: "Yes" } })]);
    const match = evaluateMatch(rules, FIELDS, known({ availableHours: WIDE, "f.tasks": ["Turnovers"], "f.training": true, "f.own_car_question": false }));
    expect(match).toMatchObject({ points: { applicable: 80, earned: 80, unknown: 0 }, low: 100, high: 100, complete: true });
    expect(match.results.find((row) => row.key === "jobs")).toMatchObject({ state: "not_applicable" });
  });

  it("says there is no score when nothing is preferred, and never zero", () => {
    const match = evaluateMatch(rubric([WEEKEND]), FIELDS, known({ availableHours: WIDE }));
    expect(match).toMatchObject({ low: null, high: null, coverage: null, requirement: "met", complete: true });
    expect(matchWords(match)).toBe("No score configured");
  });
});

describe("the edges", () => {
  it("never rounds 79.6 up to 80", () => {
    expect(percentWords(79.6)).toBe("79.6");
    expect(percentWords(79.96)).toBe("79.9");
    expect(percentWords(79.999)).toBe("79.9");
    expect(percentWords(80)).toBe("80");
    // 199 of 250 is 79.6: shown and compared as itself.
    const rules = shared([rule("a", "preferred", "f.training", { kind: "one_of", values: ["Yes"] }, 199), rule("b", "preferred", "jobsPerWeek", { kind: "at_least", value: 9 }, 51)]);
    expect(rules.reduce((sum, row) => sum + row.weight, 0)).toBe(100);
  });

  it("doesn't take days for hours", () => {
    const { problems } = checkRubric(rubric([{ ...WEEKEND, field: "availableDays" }]), { fields: FIELDS, criteria: [] });
    expect(problems.map((row) => row.code)).toContain("days_without_hours");
    const match = evaluateMatch(rubric([WEEKEND]), FIELDS, known({ availableDays: ["Saturday", "Sunday"] }));
    expect(match.requirement).toBe("unknown");
  });

  it("tells both days from either day, and at least so many", () => {
    const saturday = known({ availableHours: ["Saturday 10:00-15:00"] });
    const test = WEEKEND.test as Extract<Rule["test"], { kind: "hours" }>;
    const need = (extra: Partial<typeof test>) => evaluateMatch(rubric([{ ...WEEKEND, test: { ...test, ...extra } }]), FIELDS, saturday).requirement;
    expect(need({ match: "all" })).toBe("unmet");
    expect(need({ match: "any" })).toBe("met");
    expect(need({ match: "any", atLeast: 2 })).toBe("unmet");
  });

  it.each([
    ["exactly the shift", ["Saturday 10:00-15:00"], true],
    ["a minute short at the start", ["Saturday 10:01-15:00"], false],
    ["a minute short at the end", ["Saturday 10:00-14:59"], false],
    ["two stretches that meet", ["Saturday 10:00-12:00", "Saturday 12:00-15:00"], true],
    ["two stretches with a gap", ["Saturday 10:00-12:00", "Saturday 12:01-15:00"], false],
    ["the night before, past midnight", ["Friday 22:00-15:00"], true],
  ])("reads %s", (_, hours, ok) => {
    expect(daysCovered(hours, { kind: "hours", days: ["Saturday"], from: 600, to: 900, match: "all" })).toEqual(ok ? ["Saturday"] : []);
  });

  it("reads a shift past midnight, and one past the end of the week", () => {
    const night = (day: string) => ({ kind: "hours" as const, days: [day], from: 22 * 60, to: 2 * 60, match: "all" as const });
    expect(daysCovered(["Friday 21:00-03:00"], night("Friday"))).toEqual(["Friday"]);
    expect(daysCovered(["Friday 21:00-23:59"], night("Friday"))).toEqual([]);
    expect(daysCovered(["Friday 22:00-00:00", "Saturday 00:00-02:00"], night("Friday"))).toEqual(["Friday"]);
    expect(daysCovered(["Sunday 22:00-02:00"], night("Sunday"))).toEqual(["Sunday"]);
    expect(daysCovered(["Sunday 22:00-00:00", "Monday 00:00-02:00"], night("Sunday"))).toEqual(["Sunday"]);
  });

  it("reads the same in the weeks the clocks change: a weekly pattern has no date", () => {
    // March 14 and November 7, 2027 are the change days in the US. Nothing below takes a date, so there is nothing to shift.
    expect(daysCovered(["Sunday 01:00-04:00"], { kind: "hours", days: ["Sunday"], from: 60, to: 240, match: "all" })).toEqual(["Sunday"]);
  });

  it("ignores an answer an earlier answer hides", () => {
    const rules = rubric([rule("follow", "preferred", "f.follow", { kind: "one_of", values: ["Yes"] }, 100)]);
    expect(evaluateMatch(rules, FIELDS, known({ "f.training": false, "f.follow": true }))).toMatchObject({ low: null, complete: true });
    expect(evaluateMatch(rules, FIELDS, known({ "f.training": true, "f.follow": true }))).toMatchObject({ low: 100 });
  });

  it("asks about the earlier answer when a condition can't be read", () => {
    const rules = rubric([rule("jobs", "preferred", "jobsPerWeek", { kind: "at_least", value: 1 }, 100, { onlyIf: { field: "f.training", equals: "Yes" } })]);
    expect(evaluateMatch(rules, FIELDS, known({ jobsPerWeek: 3 })).results[0]).toMatchObject({ state: "unknown", missing: "f.training" });
  });

  it("leaves a person's own check to a person, and doesn't call it missing", () => {
    const rules = rubric([rule("look", "manual", "f.tasks", { kind: "person_reviews" })]);
    expect(standingOf(evaluateMatch(rules, FIELDS, known({ "f.tasks": ["Homes"] })))).toBe("person");
    expect(standingOf(evaluateMatch(rules, FIELDS, known({ "f.tasks": ["Homes"] }, { checks: { look: "met" } })))).toBe("ready");
    expect(standingOf(evaluateMatch(rules, FIELDS, known({ "f.tasks": ["Homes"] }, { checks: { look: "unmet" } })))).toBe("mismatch");
  });

  it("gives the same result every time, and changes nothing it reads", () => {
    const answers = Object.freeze({ availableHours: Object.freeze([...WIDE]) as unknown as string[], jobsPerWeek: 3 });
    const first = evaluateMatch(WORKED, FIELDS, known(answers));
    for (let index = 0; index < 50; index += 1) expect(evaluateMatch(WORKED, FIELDS, known(answers))).toEqual(first);
  });
});

describe("checking rules before anyone is screened by them", () => {
  const codes = (rules: Rule[], fields = FIELDS) => checkRubric(rubric(rules), { fields, criteria: [] }).problems.map((row) => row.code);

  it("finds points that don't add up to 100, and points that aren't whole", () => {
    expect(codes([{ ...WORKED.rules[2], weight: 99 }])).toEqual(["weights"]);
    expect(codes([{ ...WORKED.rules[2], weight: 100 }])).toEqual([]);
    expect(codes([{ ...WORKED.rules[2], weight: 0 }, { ...WORKED.rules[3], weight: 100 }])).toContain("weights");
    expect(codes([{ ...WORKED.rules[2], weight: 50.5 }, { ...WORKED.rules[3], weight: 49.5 }])).toContain("weights");
  });

  it("finds an answer counted twice: a preference the requirement already guarantees", () => {
    expect(codes([WEEKEND, rule("again", "preferred", "availableHours", { kind: "hours", days: ["Saturday"], from: 600, to: 720, match: "all" }, 100)])).toContain("double_count");
    expect(codes([WEEKEND, WORKED.rules[1]].map((row) => (row.use === "preferred" ? { ...row, weight: 100 } : row)))).toEqual([]);
    expect(codes([rule("three", "preferred", "jobsPerWeek", { kind: "at_least", value: 3 }, 50), rule("five", "preferred", "jobsPerWeek", { kind: "at_least", value: 5 }, 50)])).toContain("double_count");
  });

  it("finds a question that is gone, a choice that is gone, and a question only some people see", () => {
    expect(codes([rule("one", "required", "f.gone", { kind: "one_of", values: ["Yes"] })])).toEqual(["question_missing"]);
    expect(codes([rule("one", "required", "f.tasks", { kind: "includes", values: ["Windows"], match: "any" })])).toEqual(["choice_missing"]);
    expect(codes([rule("one", "required", "f.follow", { kind: "one_of", values: ["Yes"] })])).toEqual(["hidden_question"]);
    expect(codes([rule("one", "required", "f.follow", { kind: "one_of", values: ["Yes"] }, 0, { onlyIf: { field: "f.training", equals: "Yes" } })])).toEqual([]);
  });

  it("finds a shift nobody could work and two rules nobody could meet together", () => {
    const test = WEEKEND.test as Extract<Rule["test"], { kind: "hours" }>;
    expect(codes([{ ...WEEKEND, test: { ...test, to: test.from } }])).toEqual(["impossible"]);
    expect(codes([{ ...WEEKEND, test: { ...test, minutes: 600 } }])).toEqual(["impossible"]);
    expect(codes([rule("yes", "required", "f.training", { kind: "one_of", values: ["Yes"] }), rule("no", "required", "f.training", { kind: "one_of", values: ["No"] })])).toEqual(["contradiction"]);
  });

  it("finds a form that ends on the very answer a rule accepts", () => {
    const fields = FIELDS.map((row) => (row.key === "f.training" ? { ...row, knockout: { outcome: "gate" as const, test: { kind: "equals" as const, value: "Yes" }, reason: "x", message: "x" } } : row)) as Field[];
    expect(codes([rule("yes", "required", "f.training", { kind: "one_of", values: ["Yes"] })], fields)).toContain("gate_conflict");
  });

  it.each(["Under 40", "No older than 55", "Has no kids", "Lives nearby in 78701", "Speaks fluent English", "Friendly personality", "Would accept less pay", "Has a clean background check"])("refuses points for “%s”", (label) => {
    expect(() => checkRubric(rubric([{ ...WORKED.rules[4], label, weight: 100 }]), { fields: FIELDS, criteria: [] })).toThrow();
  });

  it("doesn't take an amount for an age", () => {
    for (const label of ["Can lift over 40 pounds", "Can take over 30 hours a week", "Under 45 minutes per unit is fine"]) {
      expect(() => checkRubric(rubric([{ ...WORKED.rules[4], label, weight: 100 }]), { fields: FIELDS, criteria: [] })).not.toThrow();
    }
    expect(() => checkRubric(rubric([{ ...WORKED.rules[4], use: "required", label: "Under 40", weight: 0 }]), { fields: FIELDS, criteria: [] })).toThrow(/age/);
  });

  it("never reads a name, an address, a file or free text", () => {
    for (const row of [field("fullName", "text"), field("address", "address"), field("f.essay", "long_text"), field("resume", "file")]) {
      expect(() => checkRubric(rubric([rule("one", "required", row.key, { kind: "one_of", values: ["a"] })]), { fields: [row], criteria: [] })).toThrow();
    }
  });

  it("knows when one test guarantees another", () => {
    expect(implies({ kind: "at_least", value: 5 }, { kind: "at_least", value: 3 })).toBe(true);
    expect(implies({ kind: "at_least", value: 3 }, { kind: "at_least", value: 5 })).toBe(false);
    expect(implies({ kind: "includes", values: ["a", "b"], match: "all" }, { kind: "includes", values: ["b"], match: "any" })).toBe(true);
  });
});

describe("the templates", () => {
  const need = { questions: [], title: "Turnovers", serviceTypes: ["short_term_rental"], coverageAreas: ["EAST"] } as never;
  const shift = { days: ["Saturday", "Sunday"], match: "all" as const, from: 600, to: 900 };
  it.each(["recurring_residential", "turnover", "evening_commercial", "lead_cleaner"] as const)("%s is ready to approve once its questions are added", (key) => {
    for (const extra of [{}, { jobsPerWeek: 3 }, { experience: "required" as const }, { shift: { ...shift, from: null, to: null } }, { shift: { ...shift, from: 20 * 60, to: 60 } }]) {
      const made = fromTemplate(key, { shift, areas: ["EAST"], ...extra });
      const { definition } = withQuestions(CLASSIC, made.questions);
      const { problems, rubric: checked } = checkRubric(made.rubric, { fields: fieldsFor(definition, need), criteria: [] });
      expect(problems).toEqual([]);
      expect(checked.rules.filter((row) => row.use === "preferred").reduce((sum, row) => sum + row.weight, 0)).toBe(100);
      expect(JSON.stringify(made)).not.toMatch(/\bcar\b|vehicle|own supplies|background/i);
    }
  });

  it("adds nothing the application already asks", () => {
    const made = fromTemplate("turnover", { shift, areas: ["EAST"] });
    const first = withQuestions(CLASSIC, made.questions);
    expect(first.added.length).toBeGreaterThan(0);
    expect(withQuestions(first.definition, made.questions).added).toEqual([]);
  });
});

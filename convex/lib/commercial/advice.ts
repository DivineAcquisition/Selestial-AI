/**
 * What a commercial cleaner told us in setup, and which plan covers it. Pure: the setup screen shows it as they answer.
 * It recommends the smallest plan that has everything they chose and says what each larger plan would add. It never
 * chooses a plan, and says plainly when something isn't available yet.
 */
export type Choice = { value: string; label: string; hint?: string };

export const COMMERCIAL_QUESTIONS = [
  { key: "commercial.stage", title: "Where are you with commercial work?", many: false, choices: [{ value: "first", label: "Looking for my first contract" }, { value: "managing", label: "Already cleaning sites" }] },
  { key: "commercial.sites", title: "How many buildings do you clean for clients?", many: false, choices: [{ value: "0", label: "None yet" }, { value: "1-3", label: "1 to 3" }, { value: "4-20", label: "4 to 20" }, { value: "21-75", label: "21 to 75" }, { value: "76+", label: "More than 75" }] },
  { key: "commercial.branches", title: "How many places do you run crews from?", many: false, choices: [{ value: "1", label: "One" }, { value: "2+", label: "Two or more", hint: "Each with its own team and area" }] },
  { key: "commercial.facilities", title: "What kind of buildings?", many: true, choices: [{ value: "office", label: "Offices" }, { value: "retail", label: "Retail" }, { value: "medical", label: "Medical" }, { value: "school", label: "Schools" }, { value: "industrial", label: "Warehouses and industrial" }, { value: "other", label: "Something else" }] },
  { key: "commercial.shifts", title: "When do your crews work?", many: true, choices: [{ value: "day", label: "Daytime" }, { value: "evening", label: "Evenings" }, { value: "overnight", label: "Overnight" }] },
  { key: "commercial.billing", title: "How do you bill?", many: true, choices: [{ value: "per_visit", label: "For each visit" }, { value: "monthly_visits", label: "Monthly, for the visits done" }, { value: "monthly_fee", label: "The same fee every month" }] },
  { key: "commercial.needs", title: "What would help most?", many: true, choices: [{ value: "walkthroughs", label: "Walkthroughs" }, { value: "estimates", label: "Working out labor and price" }, { value: "checklists", label: "The right checklist each night" }, { value: "proof", label: "Photos that show the work" }, { value: "supervisors", label: "Supervisors who see only their sites" }] },
] as const satisfies readonly { key: string; title: string; many: boolean; choices: readonly Choice[] }[];

type Value = string | readonly string[] | undefined;
export type Advice = { plan: "Launch" | "Operate" | null; reasons: string[]; /** Asked for and not available on any plan yet. */ later: string[]; startWith: "bid" | "existing" | null };

export function commercialAdvice(facts: Readonly<Record<string, Value>>): Advice {
  const many = (key: string) => (Array.isArray(facts[key]) ? (facts[key] as readonly string[]) : []);
  const needs = many("commercial.needs");
  const answered = COMMERCIAL_QUESTIONS.some(({ key }) => (Array.isArray(facts[key]) ? facts[key].length > 0 : Boolean(facts[key])));
  const reasons = [...(needs.includes("estimates") ? ["working out labor and price"] : []), ...(needs.includes("checklists") ? ["a checklist for each visit from the client's scope"] : [])];
  const later = [
    ...(facts["commercial.branches"] === "2+" ? ["running several locations with their own teams"] : []),
    ...(needs.includes("supervisors") ? ["supervisors who see only their sites"] : []),
    ...(many("commercial.billing").includes("monthly_fee") ? ["billing the same fee every month"] : []),
  ];
  const stage = facts["commercial.stage"];
  return { plan: !answered ? null : reasons.length ? "Operate" : "Launch", reasons, later, startWith: stage === "first" ? "bid" : stage === "managing" ? "existing" : null };
}

/**
 * Turning what a person asked for into an objective (agent autonomy brief, workstream 4).
 *
 * A model reads the person's words and fills a structured `Intent`; it never writes the plan. `interpret` (pure)
 * decides, deterministically, which existing measure the intent maps to, what to ask when two readings would run
 * differently, and what isn't supported. The plan builders (plan.ts) then resolve the actual actions, permissions,
 * order and bounds from the records, and nothing runs until a person starts the exact version they reviewed.
 *
 * Also here: what applies to any objective once composed. Excluded actions are taken out of every step (never added
 * back by a later replan), and a reporting cadence ("update me each Friday") is scheduled on the company's clock, DST
 * included, and written from the records without a model call.
 */

import { addLocalDays, atLocalMinute, startOfLocalDay } from "../time";
import { localParts } from "../availability";
import { CARE_KIND } from "./care";
import { DISPATCH_KIND } from "./dispatch";
import { MARKETING_KIND } from "./marketing";
import { PROSPECTOR_KIND } from "./prospector";
import { QUALITY_KIND } from "./quality";
import { RECRUITER_KIND } from "./recruiter";
import { RETENTION_KIND } from "./retention";
import { SALES_KIND } from "./sales";

export const RESEARCH_KIND = "research.assessment";

// ── Reporting ───────────────────────────────────────────────────────────────────────────────────

export { reportValidator, type Report } from "./composeSchema";

/** What the person ruled out, as groups a person names. Each maps to catalog actions taken out of every step. */
export const EXCLUSIONS = {
  discounts: ["sales.discount_in_band", "sales.discount_out_of_band", "retention.remedy_within_limit"],
  advertising: ["marketing.create_paused_campaign", "marketing.activate_paid_campaign", "marketing.resume_paid_campaign", "marketing.adjust_budget"],
  publishing: ["marketing.publish_post", "marketing.schedule_post"],
  cold_outreach: ["prospector.send_outreach", "prospector.send_follow_up", "prospector.find_contacts"],
} as const;
export type Exclusion = keyof typeof EXCLUSIONS;
export const EXCLUSION_WORDS: Record<Exclusion, string> = { discounts: "discounts", advertising: "advertising", publishing: "publishing posts", cold_outreach: "writing to new businesses" };

export { composeValidator, type Compose } from "./composeSchema";
import type { Compose, Report } from "./composeSchema";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function reportWords(report: Report): string {
  const h = Math.floor(report.minute / 60);
  const m = report.minute % 60;
  const time = `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  return report.cadence === "daily" ? `every day at ${time}` : `every ${WEEKDAYS[report.weekday ?? 5]} at ${time}`;
}

/**
 * The next report after `after`, on the company's clock: the weekday and local time stay the same across a clock change
 * (9:00 AM stays 9:00 AM the week after daylight saving begins or ends).
 */
export function nextReportAt(report: Report, timezone: string, after: number): number {
  let day = startOfLocalDay(after, timezone);
  for (let i = 0; i < 9; i += 1) {
    const at = atLocalMinute(day, report.minute, timezone);
    const weekday = localParts(day, timezone).weekday;
    if (at > after && (report.cadence === "daily" || weekday === (report.weekday ?? 5))) return at;
    day = addLocalDays(day, 1, timezone);
  }
  return after + 7 * 24 * 60 * 60_000;
}

/** Read-only results actions: a step left with only these had its purpose excluded. */
const READ_ONLY = new Set(["marketing.read_results", "marketing.review_results"]);

/**
 * Steps without the excluded actions. A step whose every working action was excluded is dropped (it only existed to
 * do that), and so is every step waiting on it. A step that never had actions (a check) is kept.
 */
export function withoutExcluded<T extends { key: string; allowedActions: string[]; dependsOn: string[] }>(steps: readonly T[], excluded: readonly Exclusion[]): { steps: T[]; dropped: string[] } {
  const out = new Set<string>(excluded.flatMap((group) => [...EXCLUSIONS[group]]));
  if (!out.size) return { steps: [...steps], dropped: [] };
  const dropped = new Set<string>();
  const trimmed = steps.map((step) => {
    const allowed = step.allowedActions.filter((action) => !out.has(action));
    const removed = allowed.length < step.allowedActions.length;
    if (removed && allowed.every((action) => READ_ONLY.has(action))) dropped.add(step.key);
    return { ...step, allowedActions: allowed };
  });
  let changed = true;
  while (changed) {
    changed = false;
    for (const step of trimmed) {
      if (dropped.has(step.key) || !step.dependsOn.some((d) => dropped.has(d))) continue;
      dropped.add(step.key);
      changed = true;
    }
  }
  return { steps: trimmed.filter((step) => !dropped.has(step.key)), dropped: [...dropped] };
}

// ── Interpreting what was asked ─────────────────────────────────────────────────────────────────

export const OUTCOMES = ["recurring_revenue", "won_back_bookings", "ready_cleaners", "visit_coverage", "first_response", "review_coverage", "campaign_bookings", "walkthroughs", "assessment", "other"] as const;
export const MONEY_MEANINGS = ["monthly_recurring", "collected", "completed_service", "pipeline", "contract", "unclear"] as const;

export type Intent = {
  request: string;
  outcome: (typeof OUTCOMES)[number];
  moneyMeaning?: (typeof MONEY_MEANINGS)[number];
  amount?: number;
  mode?: "add" | "reach";
  target?: number;
  leadHours?: number;
  days?: number;
  date?: string;
  area?: string;
  zips?: string[];
  focus?: ("open_quotes" | "former_customers")[];
  adCeiling?: number;
  team?: boolean;
  allowDiscounts?: boolean;
  excluded?: Exclusion[];
  report?: { cadence: "weekly" | "daily"; weekday?: string; time?: string };
  assessment?: { topic: string; location: string; questions?: string[] };
};

export type Interpreted =
  | { kind: "plan"; request: Record<string, unknown> & { kind: string }; compose: Compose }
  | { kind: "question"; key: string; words: string; choices?: { value: string; label: string }[] }
  | { kind: "unsupported"; words: string; instead?: string };

const deadlineOf = (intent: Intent) => (intent.date ? { kind: "date" as const, date: intent.date } : typeof intent.days === "number" ? { kind: "days" as const, days: intent.days } : null);

function reportOf(input: Intent["report"]): Report | null | string {
  if (!input) return null;
  const minute = (() => {
    if (!input.time) return input.cadence === "daily" ? 15 * 60 : 9 * 60;
    const m = /^(\d{1,2}):(\d{2})$/.exec(input.time.trim());
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  })();
  if (minute === null) return "Ask what time of day the update should come, as HH:MM.";
  if (input.cadence === "daily") return { cadence: "daily", minute };
  const weekday = input.weekday ? WEEKDAYS.findIndex((day) => day.toLowerCase() === input.weekday!.trim().toLowerCase()) : 5;
  if (weekday < 0) return "Ask which day of the week the update should come.";
  return { cadence: "weekly", weekday, minute };
}

/** The structured request a person's words map to, a question when two readings would run differently, or why not. Pure. */
export function interpret(intent: Intent): Interpreted {
  const report = reportOf(intent.report);
  if (typeof report === "string") return { kind: "question", key: "report", words: report };
  const compose: Compose = { ...(intent.excluded?.length ? { excluded: [...new Set(intent.excluded)] } : {}), ...(report ? { report } : {}) };
  const words = intent.request.slice(0, 400);
  const deadline = deadlineOf(intent);
  const needDeadline = (): Interpreted => ({ kind: "question", key: "deadline", words: "By when? A date, or a number of days." });
  switch (intent.outcome) {
    case "recurring_revenue":
    case "won_back_bookings": {
      if (intent.amount === undefined) return { kind: "question", key: "amount", words: "How much, in dollars?" };
      // "$5,000" can mean several different things, and each runs differently: ask once, offering what can be measured.
      const meaning = intent.moneyMeaning ?? "unclear";
      if (intent.outcome === "recurring_revenue" && meaning === "unclear") {
        return { kind: "question", key: "moneyMeaning", words: `Do you mean $${intent.amount.toLocaleString("en-US")} more in monthly recurring service (scheduled plans), or $${intent.amount.toLocaleString("en-US")} in revenue collected? Only the first can be measured as an objective today.`, choices: [{ value: "monthly_recurring", label: "Monthly recurring service" }, { value: "collected", label: "Revenue collected" }] };
      }
      if (intent.outcome === "recurring_revenue" && meaning !== "monthly_recurring") {
        const what = meaning === "collected" ? "revenue collected" : meaning === "completed_service" ? "completed service value" : meaning === "pipeline" ? "pipeline" : "contract value";
        return { kind: "unsupported", words: `Selestial can't measure ${what} as an objective yet, so it won't track progress it can't verify.`, instead: "It can measure new monthly recurring service: the scheduled plans a customer agreed to. Say if you want that instead." };
      }
      if (!deadline) return needDeadline();
      const amountCents = Math.round(intent.amount * 100);
      if (intent.outcome === "won_back_bookings") return { kind: "plan", request: { kind: RETENTION_KIND, amountCents, deadline, request: words }, compose };
      if (intent.mode !== "add" && intent.mode !== "reach") return { kind: "question", key: "mode", words: `Add $${intent.amount.toLocaleString("en-US")} on top of today, or reach $${intent.amount.toLocaleString("en-US")} a month in total?`, choices: [{ value: "add", label: "Add that much" }, { value: "reach", label: "Reach that total" }] };
      const team = intent.team || Boolean(intent.focus?.length) || intent.adCeiling !== undefined;
      return {
        kind: "plan",
        request: {
          kind: SALES_KIND,
          mode: intent.mode,
          amountCents,
          deadline,
          ...(intent.allowDiscounts && !intent.excluded?.includes("discounts") ? { allowDiscounts: true } : {}),
          ...(team ? { team: true } : {}),
          ...(intent.area ? { area: intent.area } : {}),
          ...(intent.zips?.length ? { zips: intent.zips } : {}),
          ...(intent.focus?.length ? { focus: intent.focus } : {}),
          ...(intent.adCeiling !== undefined ? { adCeilingCents: Math.round(intent.adCeiling * 100) } : {}),
          request: words,
        },
        compose,
      };
    }
    case "visit_coverage":
      if (intent.target === undefined) return { kind: "question", key: "target", words: "What share of visits should be covered, as a percentage?" };
      return { kind: "plan", request: { kind: DISPATCH_KIND, target: intent.target, ...(intent.leadHours ? { leadHours: intent.leadHours } : {}), ...(deadline ? { deadline } : {}), request: words }, compose };
    case "first_response":
    case "review_coverage":
      if (intent.target === undefined) return { kind: "question", key: "target", words: "What percentage should meet the standard?" };
      return { kind: "plan", request: { kind: intent.outcome === "first_response" ? CARE_KIND : QUALITY_KIND, target: intent.target, ...(deadline ? { deadline } : {}), request: words }, compose };
    case "ready_cleaners":
    case "campaign_bookings":
    case "walkthroughs": {
      if (intent.target === undefined) return { kind: "question", key: "target", words: "How many?" };
      if (!deadline) return needDeadline();
      const kind = intent.outcome === "ready_cleaners" ? RECRUITER_KIND : intent.outcome === "campaign_bookings" ? MARKETING_KIND : PROSPECTOR_KIND;
      return { kind: "plan", request: { kind, target: intent.target, deadline, ...(intent.outcome === "ready_cleaners" && intent.zips?.length ? { zips: intent.zips } : {}), request: words }, compose };
    }
    case "assessment": {
      const a = intent.assessment;
      if (!a?.location?.trim()) return { kind: "question", key: "location", words: "Which place should be assessed?" };
      if (!deadline) return needDeadline();
      return { kind: "plan", request: { kind: RESEARCH_KIND, topic: (a.topic || `Opening ${a.location}`).slice(0, 160), location: a.location.slice(0, 80), questions: (a.questions ?? []).map((q) => q.slice(0, 200)).slice(0, 8), deadline, request: words }, compose };
    }
    case "other":
      return { kind: "unsupported", words: "That isn't something Selestial can measure or work toward as an objective yet. It won't invent a measure for it.", instead: "You can save it as a task or a draft for your team." };
  }
}

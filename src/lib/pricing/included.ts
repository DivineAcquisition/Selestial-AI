/**
 * What a plan card says is included, in an owner's words, read from the same comparison the page prints in full below
 * (convex/lib/subscriptions/plans.ts comparisonGroups). A line here is backed by rows there: a card shows it only while
 * the plan includes every one of them, so the cards can't promise what the comparison doesn't.
 */
import type { AgentId } from "../../../convex/lib/billing/catalog";
import type { Cell, ComparisonGroup, CorePlanId } from "../../../convex/lib/subscriptions/plans";

/** The job each agent takes off the owner, short enough to read down a list. AGENT rows in the comparison say it in full. */
export const AGENT_JOB: Record<AgentId, string> = {
  sales: "Answers leads and chases quotes",
  dispatch: "Covers call-outs, fills the schedule",
  recruiter: "Screens applicants, books interviews",
  retention: "Reaches out to clients who stopped booking",
  "customer-care": "Answers clients, follows up on complaints",
  marketing: "Drafts your campaigns and posts",
  quality: "Checks photos after the clean",
  prospector: "Finds commercial accounts",
};

export type OfficeIconName = "book" | "paid" | "clients" | "crew" | "talk" | "ask" | "tools" | "safe" | "help" | "studio";
export type IncludedLine = { icon: OfficeIconName; title: string; body: string };

const OFFICE: (IncludedLine & { rows: string[] })[] = [
  { icon: "book", title: "Get booked", body: "Booking pages, quotes, proposals and your calendar", rows: ["platform:booking_forms", "platform:estimates", "platform:calendar"] },
  { icon: "paid", title: "Get paid", body: "Invoices and customer payments", rows: ["platform:invoicing"] },
  { icon: "clients", title: "Know your clients", body: "Every client, home, service and price in one place", rows: ["platform:clients", "platform:services"] },
  { icon: "crew", title: "Run your crew", body: "Applications, interviews, onboarding and agreements", rows: ["platform:applications", "platform:interviews", "platform:onboarding", "platform:agreements"] },
  { icon: "talk", title: "One inbox", body: "The conversations your agents handle, together", rows: ["platform:inbox"] },
  { icon: "ask", title: "Just ask", body: "Ask Selestial AI about your business, in plain words", rows: ["platform:chat"] },
  { icon: "tools", title: "Keep your tools", body: "Gmail, Google Calendar, QuickBooks, HighLevel and more", rows: ["platform:integrations"] },
  { icon: "safe", title: "Stay in charge", body: "Permissions, approvals, reports and a full history", rows: ["platform:permissions", "platform:reporting", "platform:audit"] },
];

const ROOM: { row: string; one: string; many: string }[] = [
  { row: "limit:active_cleaners", one: "cleaner", many: "cleaners" },
  { row: "limit:office_users", one: "office user", many: "office users" },
  { row: "credits", one: "AI credit a month", many: "AI credits a month" },
  { row: "objectives", one: "goal at a time", many: "goals at a time" },
];

export type Included = {
  /** How much of each thing the plan holds: "25", "cleaners". */
  room: { amount: string; label: string }[];
  /** The office software, which is the same on every plan sold today. */
  office: IncludedLine[];
  /** What this plan adds that the one before it doesn't have. */
  extras: IncludedLine[];
};

export function includedIn(plan: CorePlanId, groups: ComparisonGroup[]): Included {
  const rows = new Map(groups.flatMap((group) => group.rows).map((row) => [row.id, row]));
  const cell = (id: string, of: CorePlanId = plan): Cell | null => rows.get(id)?.cells[of] ?? null;
  const text = (id: string, of: CorePlanId = plan) => {
    const found = cell(id, of);
    return found?.kind === "value" ? found.text : null;
  };
  const extras: IncludedLine[] = [];
  if (plan === "operate") {
    if (text("service:onboarding") === "Guided setup" && text("service:migration") !== null) extras.push({ icon: "help", title: "We set it up with you", body: "Guided setup, and help bringing your records over" });
    if (cell("feature:creative_studio")?.kind === "included") extras.push({ icon: "studio", title: "Creative Studio", body: "Images and video for your campaigns" });
  }
  return {
    room: ROOM.flatMap(({ row, one, many }) => {
      const amount = text(row);
      return amount === null ? [] : [{ amount, label: amount === "1" ? one : many }];
    }),
    office: OFFICE.filter((line) => line.rows.every((row) => cell(row)?.kind === "included")).map(({ icon, title, body }) => ({ icon, title, body })),
    extras,
  };
}

/**
 * What the suggestion beside affected work says, for each thing account health can find wrong
 * (convex/lib/support/health.ts FINDINGS). All of it is fixed text: a suggestion, and the question "Ask AI about this"
 * sends, never repeats what a provider, a customer or a record says.
 *
 * Plain module, no React: which finding a page shows is decided here and tested on its own.
 */
import type { Finding, HealthKey } from "../../../../convex/lib/support/health";
import type { LiveRow } from "./health";

/** Where a suggestion can appear, the address it is about, and the parts of the account that matter there. */
export type HelpPlace = "texting" | "integrations" | "migration" | "billing" | "first-work";
export const PLACES: Record<HelpPlace, { page: string; keys: readonly HealthKey[]; ownerOnly?: true }> = {
  texting: { page: "/app/texting", keys: ["texting"] },
  integrations: { page: "/app/settings/connected-apps", keys: ["email", "apps"] },
  migration: { page: "/app/migration", keys: ["imports"] },
  billing: { page: "/app/settings/billing", keys: ["billing"], ownerOnly: true },
  // Failed or blocked work and paused agents. Approvals waiting for a decision are the page's own list, not a problem.
  "first-work": { page: "/app/first-work", keys: ["agents"] },
};

/** `title`: what is wrong. `next`: one step, or what Selestial is doing. Never a promise that it will be fixed. */
export const FINDING_WORDS: Record<Finding, { title: string; next: string }> = {
  email_reconnect: { title: "An inbox needs reconnecting.", next: "Agents can't read new mail there until you reconnect it." },
  email_unreadable: { title: "Selestial can't read an inbox right now.", next: "New mail may reach your agents late. Review the connection." },
  email_stale: { title: "An inbox hasn't been read recently.", next: "Check it again in Account health." },
  email_retrying: { title: "Some recent reads of an inbox failed.", next: "Selestial is trying them again." },
  // Selestial reviews a registration before anything is filed. What the carriers send back is texting_needs_you.
  texting_rejected: { title: "Registration wasn't approved.", next: "Selestial's review turned it down. You can change your details and submit again." },
  texting_interrupted: { title: "The carriers paused your business texting.", next: "Texts from your number are on hold until it's restored." },
  texting_needs_you: { title: "Texting registration needs something from you.", next: "Review what's asked for, then send it back." },
  texting_failed: { title: "Texting registration stopped with a problem.", next: "Selestial's team has been told. You can ask them about it." },
  texting_stale: { title: "Texting registration hasn't been checked recently.", next: "That doesn't mean it was turned down. Review what was last recorded." },
  apps_reconnect: { title: "A connected app needs attention.", next: "Review which one, and reconnect it." },
  apps_unfinished: { title: "A connected app isn't fully set up.", next: "Review which one, and finish its setup." },
  import_stopped: { title: "The last import run stopped before it finished.", next: "You can start it again. Nothing is imported twice." },
  import_decisions: { title: "Some imported records need your decision.", next: "Review them below to finish your import." },
  account_locked: { title: "The account is locked for an unpaid invoice.", next: "Paying the invoice unlocks it." },
  plan_ended: { title: "Your subscription has ended.", next: "Agents keep what arrives but take no steps until you choose a plan." },
  payment_failed: { title: "A payment failed.", next: "Update your payment method to keep the plan. If you dispute the charge, report it and a person will look." },
  credits_out: { title: "No credits are left.", next: "Agents pause paid work until you add credits or the next period starts." },
  plan_ending: { title: "Your plan is set to end.", next: "Review the date, and keep the plan if you want to go on." },
  credits_low: { title: "Credits are running low.", next: "Agents pause paid work if they run out." },
  messaging_funds: { title: "Texting and calling funds need attention.", next: "Review the balance below." },
  billing_unread: { title: "Billing couldn't be refreshed.", next: "What's shown here may be out of date." },
  work_failed: { title: "Some agent work failed.", next: "Review what stopped, and try it again where you can." },
  work_blocked: { title: "Some agent work is waiting on you.", next: "It goes on once you add what's missing or connect an app." },
  agents_paused: { title: "Some of your agents are paused.", next: "They take no steps until someone resumes them." },
};

/** The name account health gives each part, as the question uses it, so the assistant checks that part. */
const TOPIC: Record<HealthKey, string> = { email: "our email connection", texting: "our business texting registration", apps: "our other connected apps", imports: "our records import", billing: "our plan and billing", agents: "our agents' work", setup: "our setup" };

/** The question about a finding: fixed words only. */
export function findingQuestion(key: HealthKey, finding: Finding): string {
  return `Account health shows this about ${TOPIC[key]}: "${FINDING_WORDS[finding].title}" What is the current status, and what should we do next?`;
}

/** An issue's public reference as Selestial writes it (convex/lib/operations/owner.ts incidentReference). Nothing else is put in a question. */
export function issueQuestion(reference: string): string | null {
  return /^INC-[A-Z0-9]{6}$/.test(reference) ? `Explain our open issue ${reference}: what does it affect, what has been done, and what should we do next?` : null;
}

export type CheckState = "checking" | "unanswered" | null;
export type Suggestion = {
  id: string;
  key: HealthKey;
  title: string;
  next: string;
  /** What was recorded about why a registration wasn't approved, or that nothing was. */
  reason: string | null;
  tone: "problem" | "attention";
  checkedAt: number | null;
  /** The reading is older than it should be. */
  stale: boolean;
  /** The reading is old, or the last check got no answer: it is sent to Account health, not taken as current. */
  doubtful: boolean;
  question: string;
};

/** One line's worth; Account health has it in full. */
const short = (words: string | undefined) => (!words ? null : words.length > 140 ? `${words.slice(0, 139).trimEnd()}…` : words);
const isFinding = (value: unknown): value is Finding => typeof value === "string" && value in FINDING_WORDS;
const idOf = (row: Pick<LiveRow, "key" | "finding">) => `${row.key}:${row.finding}`;

/** Every finding in these parts of the account, shown or not: what a dismissal is kept against. */
export function findingIds(rows: readonly LiveRow[]): string[] {
  return rows.filter((row) => isFinding(row.finding)).map(idOf);
}

/**
 * The one suggestion for a place: a problem before anything that only needs a look, then in the place's own order.
 * Not one that is healthy, not set up or under way (no finding), being checked now, dismissed here, or that already has
 * an issue card on the page (every issue account health attaches to a part has its card beside that part's work).
 */
export function suggestionFor(place: HelpPlace, rows: readonly LiveRow[], options: { checks: (row: LiveRow) => CheckState; dismissed: readonly string[] }): Suggestion | null {
  const { keys } = PLACES[place];
  const open = rows
    .filter((row) => keys.includes(row.key) && isFinding(row.finding) && (row.tone === "problem" || row.tone === "attention"))
    .filter((row) => row.issues.length === 0 && !options.dismissed.includes(idOf(row)) && options.checks(row) !== "checking")
    .sort((a, b) => Number(b.tone === "problem") - Number(a.tone === "problem") || keys.indexOf(a.key) - keys.indexOf(b.key));
  const row = open[0];
  if (!row) return null;
  const finding = row.finding as Finding;
  const unanswered = options.checks(row) === "unanswered";
  return {
    id: idOf(row),
    key: row.key,
    title: FINDING_WORDS[finding].title,
    next: unanswered ? "The last check hasn't answered, so this is what Selestial last recorded." : FINDING_WORDS[finding].next,
    reason: finding === "texting_rejected" ? short(row.details[0]) : null,
    tone: row.tone as "problem" | "attention",
    // For paused agents the row's time is when agents were first activated, not when the pause was seen.
    checkedAt: finding === "agents_paused" ? null : row.checkedAt,
    stale: row.stale,
    doubtful: unanswered || row.stale,
    question: findingQuestion(row.key, finding),
  };
}

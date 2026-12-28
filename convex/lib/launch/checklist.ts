/**
 * The delivery checklist: what a launch must leave a cleaning company with, row by row (docs/setup/launch.md). It is the
 * contract the launch, its screen and its tests all read. A row is finished only by its own proof, read from the records
 * it names, never by a job saying it ended. Pure: shared with the screens.
 */
import type { Agent } from "../statuses";

export const ROWS = ["services", "agreements", "sales", "recruiter", "workflows", "quality", "care", "dispatch", "retention", "marketing", "prospector"] as const;
export type Row = (typeof ROWS)[number];

export type ChecklistRow = {
  title: string;
  /** What the owner has when it's done, in one sentence. */
  outcome: string;
  /** The agent whose work it is; null for the company's own catalog and terms. */
  agent: Agent | null;
  /** The records that are the truth. */
  source: string;
  /** The code that carries it out. */
  handledBy: string;
  /** The act that finishes it. */
  operation: string;
  /** What must be true before it counts. */
  proof: string;
  /** What the owner can do when it isn't. */
  repair: string;
  /** Where it lives in the workspace afterwards. */
  home: { label: string; href: string };
};

export const CHECKLIST: Record<Row, ChecklistRow> = {
  services: {
    title: "Services and prices", agent: null,
    outcome: "Every service you sell is live, each with a tested price or a way to ask for a quote.",
    source: "services, serviceVersions", handledBy: "lib/launch/publish/services.ts",
    operation: "services.publishServiceDraft, approved by the Owner for the exact draft they reviewed",
    proof: "The service is active at a published version, and that version passes every price test (lib/launch/pricing.ts).",
    repair: "Confirm or change the price in the review, then try again.", home: { label: "Services", href: "/app/services" },
  },
  agreements: {
    title: "Agreements", agent: null,
    outcome: "Each service uses the right approved terms for the state the work is in.",
    source: "agreementTemplates, bookingSettings.agreements", handledBy: "lib/launch/publish/agreements.ts",
    operation: "Approve the version for its state, on the Owner's approval of the text they read",
    proof: "A sample customer agreement for every service and state renders from the approved version with nothing left open.",
    repair: "Fill in the missing answer, then approve again.", home: { label: "Agreement templates", href: "/app/agreements/templates" },
  },
  sales: {
    title: "Booking pages", agent: "sales",
    outcome: "Two links you can send today: one for homes, one for businesses.",
    source: "bookingExperiences, bookingExperienceVersions", handledBy: "lib/launch/publish/forms.ts",
    operation: "bookingExperiences.publishDefinition",
    proof: "The published page opens from outside the app, and a test submission goes through every step.",
    repair: "Fix what the page names, then publish again.", home: { label: "Booking pages", href: "/app/agents/sales/booking-forms" },
  },
  recruiter: {
    title: "Application pages", agent: "recruiter",
    outcome: "Two links for people who want to work with you: home cleaners and commercial cleaners.",
    source: "applicationForms, hiringNeeds", handledBy: "lib/launch/publish/hiring.ts",
    operation: "Publish the form, attach it to its own role and open the role to the public",
    proof: "The role is open on its own address with its own published form, whichever form is the default.",
    repair: "Answer what the role still needs, then open it.", home: { label: "Hiring roles", href: "/app/agents/recruiter/hiring-setup#roles" },
  },
  workflows: {
    title: "Workflows", agent: null,
    outcome: "The follow-ups and checks a cleaning company needs, tested, with each one's running state shown.",
    source: "customWorkflows, customWorkflowRevisions, customWorkflowTests", handledBy: "lib/launch/publish/workflows.ts",
    operation: "store.testDraft, then store.publishDraft",
    proof: "A published revision exists whose own test passed. Whether it can send is read separately.",
    repair: "Connect what it waits for; it publishes when you try again.", home: { label: "Workflow Builder", href: "/app/workflows" },
  },
  quality: {
    title: "Quality standards", agent: "quality",
    outcome: "A company standard and one for each service, live, and an email confirming what was set.",
    source: "qualityStandards", handledBy: "lib/launch/publish/quality.ts",
    operation: "lib/quality/standards publishStandard, then one email to the Owner",
    proof: "The standard in force for each service resolves to a published version, and the email's send record exists.",
    repair: "Open the standard and publish it, or send the email again.", home: { label: "Standards", href: "/app/agents/quality/standards" },
  },
  care: {
    title: "Customer support address", agent: "customer-care",
    outcome: "An address customers can write to, proven to reach your Care queue.",
    source: "emailSenders (purpose support)", handledBy: "lib/launch/publish/care.ts",
    operation: "Make the address, send it a check, and see the check arrive in this company",
    proof: "A check sent to the address came back into this company's own Inbox.",
    repair: "Send the check again.", home: { label: "Care", href: "/app/agents/customer-care" },
  },
  dispatch: {
    title: "Seven-day staffing plan", agent: "dispatch",
    outcome: "Hours you have, hours you need and where you're short, for the next seven days.",
    source: "staffingPlans, companies.dispatch", handledBy: "lib/launch/publish/dispatch.ts",
    operation: "Work the plan out from real cleaners, hours and visits, and save the rules you confirmed",
    proof: "A plan for the coming week is saved, and leaves out hours nobody has added.",
    repair: "Add cleaners or their hours, then work it out again.", home: { label: "Staffing plan", href: "/app/setup/launch/staffing" },
  },
  retention: {
    title: "Repeat-business program", agent: "retention",
    outcome: "Three follow-up sequences with messages in your name, ready for your next completed clean.",
    source: "retentionPrograms, customWorkflows", handledBy: "lib/launch/publish/retention.ts",
    operation: "Save each sequence and publish the ones that can run",
    proof: "Each sequence is saved with its words, its stop rules and a count from your records.",
    repair: "Edit the sequence, or connect what it waits for.", home: { label: "Repeat-business program", href: "/app/setup/launch/repeat-business" },
  },
  marketing: {
    title: "Ten ad drafts", agent: "marketing",
    outcome: "Eight images and two videos in your brand, private until you decide to use them.",
    source: "mediaAssets, launchCreatives", handledBy: "lib/launch/creative, launchCreative.ts",
    operation: "Draw, check and store each file on its own",
    proof: "The stored file opens at the right size and length, with no words cut off.",
    repair: "Make that one again. Nothing is charged for it.", home: { label: "Creative Studio", href: "/app/agents/marketing/content-creative" },
  },
  prospector: {
    title: "Nearby businesses to call", agent: "prospector",
    outcome: "Real commercial properties near you, each with why it fits and what to say.",
    source: "prospectorOrganizations, prospectorRuns", handledBy: "lib/launch/publish/prospector.ts",
    operation: "Start research only. Nobody is contacted.",
    proof: "Businesses that passed the fit check, counted from their records.",
    repair: "Add your address, or upload a list to start from.", home: { label: "Calls", href: "/app/agents/prospector/calls" },
  },
};

/**
 * Where one piece of a launch stands. Each word means one thing, and none stands in for another:
 *  queued / working   not finished
 *  done               finished, and its proof was read back
 *  held               in place, but something it needs isn't ready, so it isn't running yet
 *  needs_you          waits for the Owner's own decision or detail
 *  waiting            waits for Selestial or an outside service
 *  not_on_plan        the company's plan leaves it out
 *  private            kept private on purpose: not a service or a kind of hiring they confirmed
 *  failed             tried and stopped; can be tried again
 *  undone             this launch's change was taken back
 */
export const ITEM_STATES = ["queued", "working", "done", "held", "needs_you", "waiting", "not_on_plan", "private", "failed", "undone"] as const;
export type ItemState = (typeof ITEM_STATES)[number];
export const STATE_WORDS: Record<ItemState, string> = {
  queued: "Waiting its turn", working: "Working on it", done: "Ready", held: "Not running yet", needs_you: "Needs you", waiting: "Waiting on Selestial", not_on_plan: "Not on your plan", private: "Kept private", failed: "Didn't work", undone: "Taken back",
};
export const MOVING: readonly ItemState[] = ["queued", "working"];
export const SETTLED: readonly ItemState[] = ["done", "held", "needs_you", "waiting", "not_on_plan", "private", "failed", "undone"];

export type RowState = "ready" | "working" | "partly" | "blocked" | "not_applicable";
type Counted = { row: string; state: ItemState };

/** A row's own state, from its pieces. Pieces kept private, or not on the plan, don't hold it back or count for it. */
export function rowState(items: readonly Counted[]): RowState {
  const real = items.filter((item) => item.state !== "private" && item.state !== "not_on_plan" && item.state !== "undone");
  if (!real.length) return "not_applicable";
  if (real.some((item) => MOVING.includes(item.state))) return "working";
  if (real.every((item) => item.state === "done")) return "ready";
  return real.some((item) => item.state === "done" || item.state === "held") ? "partly" : "blocked";
}

/** "Your business is ready" is said only when every row that applies is. Anything less is "in progress", with the counts. */
export function headline(items: readonly Counted[]): { ready: boolean; title: string; rowsReady: number; rowsThatApply: number; working: number; needsYou: number; notOnPlan: number } {
  const states = ROWS.map((row) => rowState(items.filter((item) => item.row === row)));
  const apply = states.filter((state) => state !== "not_applicable");
  const rowsReady = apply.filter((state) => state === "ready").length;
  // Without booking pages nobody can book, whatever else is done: a company with no plan is not ready.
  const canSell = !items.some((item) => item.row === "sales" && item.state === "not_on_plan");
  const ready = apply.length > 0 && rowsReady === apply.length && canSell;
  return { ready, title: ready ? "Your business is ready" : "Your setup is in progress", rowsReady, rowsThatApply: apply.length, notOnPlan: items.filter((item) => item.state === "not_on_plan").length, working: items.filter((item) => MOVING.includes(item.state)).length, needsYou: items.filter((item) => item.state === "needs_you").length };
}

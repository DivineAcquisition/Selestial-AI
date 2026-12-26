/**
 * The scene library (docs/presenter/05-content-studio.md): what each presenter scenario is for, when shown as a
 * scene in Content Studio, and the multi-agent stories made of them. Words only: a scene runs exactly the scenario
 * engine's steps (lib/presenter/kit.ts), nothing is added or skipped, and every Owner decision stays the presenter's.
 *
 * Honesty rules for anything recorded from the demo:
 *  - Juniper Cleaning Co. and everyone in it are fictional; results shown are illustrative, never customer results.
 *  - Agent wording comes from prepared responses on the demo backend, not a live model.
 *  - A story chains separate scenes in order. Each scene starts its own fictional people, so a story shows the
 *    departments handing work on, not one customer's continuous history. Its card says so.
 */
import type { ScenarioId } from "./schema";

export type RecordingPreset = "full" | "focus" | "agent" | "conversation" | "mobile" | "clean" | "tutorial" | "presentation";

export type SceneCard = {
  department: string;
  /** The outcome a viewer sees by the end. */
  outcome: string;
  /** About how long a walkthrough takes at a natural pace, in minutes. */
  minutes: number;
  /** Where to start the recording. */
  startPage: string;
  /** What the camera should follow. */
  focus: string;
  /** The preset that suits it best (Recording panel). */
  preset: RecordingPreset;
  /** Optional narration, one line per beat. Plain words an editor can read aloud or put on screen. */
  narration: readonly string[];
};

export const SCENES: Readonly<Record<ScenarioId, SceneCard>> = {
  sales: {
    department: "Sales",
    outcome: "A text inquiry becomes a priced quote, an accepted booking, and a visit a cleaner has accepted.",
    minutes: 4,
    startPage: "/app/agents/sales/pipeline",
    focus: "The pipeline card for the new prospect, then Approvals, then the client's record.",
    preset: "agent",
    narration: ["A new customer texts asking for a deep-clean price.", "Sales reads the request and prices it from Juniper's own service settings.", "The quote waits for the owner's approval: nothing goes out unapproved.", "The customer accepts from the link in their text.", "Sales books the visit and hands it straight to Dispatch."],
  },
  recruiter: {
    department: "Recruiter",
    outcome: "A careers-page application becomes an interviewed, Owner-approved hire who lands in onboarding.",
    minutes: 6,
    startPage: "/app/agents/recruiter/applicants",
    focus: "The applicant's card, the interview schedule, then the offer in Approvals.",
    preset: "agent",
    narration: ["Someone applies on Juniper's careers page.", "Recruiter screens the application against the role.", "The owner decides who to interview; Recruiter handles the scheduling.", "After the interview, the owner approves the offer.", "The new hire moves into onboarding."],
  },
  dispatch: {
    department: "Dispatch",
    outcome: "A cleaner drops tomorrow's visit the evening before, and Dispatch finds an eligible backup who accepts.",
    minutes: 3,
    startPage: "/app/agents/dispatch/offers-coverage",
    focus: "Offers & coverage, and the cleaner's offer page beside it.",
    preset: "mobile",
    narration: ["Tomorrow's deep clean is offered to the best-fit cleaner.", "She accepts from her text.", "The evening before, her car breaks down.", "Dispatch opens coverage and offers the visit to an eligible backup.", "The backup accepts, and the visit is fully staffed again."],
  },
  care: {
    department: "Care",
    outcome: "A client's text to move a visit becomes an approved, confirmed new time with the cleaner on board.",
    minutes: 4,
    startPage: "/app/agents/customer-care/requests",
    focus: "The care request, Approvals, then the visit on the schedule.",
    preset: "conversation",
    narration: ["A client texts asking to move her visit.", "Care checks the schedule and texts back open times.", "She picks one; the owner approves the move.", "The cleaner confirms the new time."],
  },
  quality: {
    department: "Quality",
    outcome: "A visit reported done without a required photo is reviewed, the photo is requested and supplied, and the review closes.",
    minutes: 3,
    startPage: "/app/schedule",
    focus: "The visit's review panel and the cleaner's photo page.",
    preset: "focus",
    narration: ["The cleaner marks the visit done, one after photo short.", "Quality reviews it against Juniper's standard.", "The owner approves asking the cleaner for the photo.", "She adds it from her private link, and the review updates."],
  },
  retention: {
    department: "Retention",
    outcome: "After a first clean, a permitted follow-up gets a five-star reply and a recurring-plan offer.",
    minutes: 4,
    startPage: "/app/agents/retention",
    focus: "The retention case, Approvals, then the plan offer.",
    preset: "agent",
    narration: ["A new client's first clean is done.", "Retention drafts one feedback request, only because she agreed to texts.", "The owner approves it; she replies with five stars.", "Retention hands her to Sales for a recurring plan."],
  },
  marketing: {
    department: "Marketing",
    outcome: "A campaign package drafted from Juniper's own records, approved, and launched by hand.",
    minutes: 4,
    startPage: "/app/agents/marketing",
    focus: "The campaign's stages and its launch package.",
    preset: "full",
    narration: ["Marketing drafts a search campaign from Juniper's own services and reviews.", "The owner reviews every part before anything is launched.", "Marketing prepares the launch package.", "The owner launches it by hand. Results shown are example data."],
  },
  prospector: {
    department: "Prospector",
    outcome: "A newly expanded medical office is found, its buyer verified, the first email approved by the Owner, and a walkthrough request handed to Sales.",
    minutes: 4,
    startPage: "/app/agents/prospector",
    focus: "The account with its sources, the first email in Approvals, then the deal in Sales' pipeline.",
    preset: "agent",
    narration: ["Prospector looks for medical offices in Juniper's area and reads their own websites.", "It finds who buys cleaning and verifies the address. One it can't check, so it won't write there.", "The owner reviews the first email before anything goes.", "The practice manager replies asking for a walkthrough.", "Prospector hands the account to Sales with everything it found. The businesses are fictional."],
  },
  team: {
    department: "Team",
    outcome: "One revenue goal worked by four agents in order: Sales and Retention start together, Dispatch confirms room, Marketing waits for the checkpoint and the Owner's budget, and the result moves on a real booking.",
    minutes: 5,
    startPage: "/app/objectives",
    focus: "The objective's step order: what started together, what waits and why, then the result.",
    preset: "full",
    narration: ["The owner asks for three thousand dollars more recurring revenue a month, with the team.", "Sales and Retention start together; Marketing prepares demand for approval.", "Dispatch checks the schedule has room. Nothing is changed.", "Marketing's launch waits: for Dispatch, a two-week checkpoint and the owner's budget.", "The owner sets the ad planning ceiling. Spending still needs its own approval.", "A recurring plan is booked, and the result moves, counted once."],
  },
};

export type Story = {
  id: "inquiry_to_recurring" | "applicant_to_visit" | "service_recovery" | "owner_delegation";
  title: string;
  summary: string;
  /** The scenes, played in this order. Empty when the story is not built. */
  chain: readonly ScenarioId[];
  /** Said on the card, always. */
  note: string;
  available: boolean;
};

const CHAINED = "Plays separate scenes in order. Each scene starts with its own fictional people, so this shows departments handing work on, not one customer's continuous history.";

export const STORIES: readonly Story[] = [
  { id: "inquiry_to_recurring", title: "From inquiry to recurring customer", summary: "Sales books, Dispatch staffs, Quality checks, Care handles a change, Retention earns the recurring plan.", chain: ["sales", "dispatch", "quality", "care", "retention"], note: CHAINED, available: true },
  { id: "applicant_to_visit", title: "From applicant to completed visit", summary: "Recruiter hires, Dispatch puts cleaners on visits, Quality checks the work.", chain: ["recruiter", "dispatch", "quality"], note: CHAINED, available: true },
  { id: "service_recovery", title: "Recovering an operational problem", summary: "Care takes the change, Dispatch re-staffs, Quality checks the result, Retention protects the relationship.", chain: ["care", "dispatch", "quality", "retention"], note: CHAINED, available: true },
  {
    id: "owner_delegation",
    title: "Owner delegation",
    summary: "The Owner asks Selestial AI for a plan (\"three more cleaners in Baltimore and more recurring customers next month\") and agents carry it out.",
    chain: ["team"],
    note: "The Owner starts the plan from the objective page, not from one chat instruction: on the demo Company Chat answers with prepared responses. The plan, its order and its result are the product's own.",
    available: true,
  },
];

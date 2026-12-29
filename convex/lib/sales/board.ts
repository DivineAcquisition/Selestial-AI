/**
 * The two pipelines people see, and where a deal stands on its own (docs/sales/03-pipelines.md).
 *
 * A home and a building are sold differently, so each has its own stages. Neither is stored: a deal keeps the five stages
 * and the milestones the Sales agent, HighLevel and every report read, and its place here is worked out from them and from
 * what has happened to it (a walkthrough, a proposal, a signature). So a card can't say something the records don't.
 *
 * A person can still put a deal somewhere when nothing on record decides it, for work done on the phone or on paper. That
 * is kept apart (`placed`), read only here, and lapses as soon as the deal moves on. It is never a milestone: a milestone
 * "quote sent" would tell a customer workflow that a quote went out.
 */
import type { Milestone, Place, Placed, Segment, Stage } from "./schema";

export const BOARD_KINDS = ["residential", "commercial"] as const;
export type BoardKind = (typeof BOARD_KINDS)[number];
/** Offices, buildings and short-term rentals are all sold by proposal, agreement and set-up. Homes are quoted and booked. */
export const boardOf = (segment: Segment): BoardKind => (segment === "residential" ? "residential" : "commercial");

export type BoardStage = { id: Place; label: string; /** What a deal here is waiting for, in a few words. */ means: string };
export const BOARDS: Record<BoardKind, readonly BoardStage[]> = {
  residential: [
    { id: "new", label: "New", means: "Just asked" },
    { id: "details", label: "Details", means: "Learning the home and the work" },
    { id: "ready", label: "Quote ready", means: "Priced, not sent yet" },
    { id: "sent", label: "Quote sent", means: "Waiting on a yes" },
    { id: "agreement", label: "Booking", means: "They said yes. Payment, signature, time" },
    { id: "won", label: "Won", means: "The visit is booked" },
  ],
  commercial: [
    { id: "new", label: "New", means: "Just asked" },
    { id: "details", label: "Qualify", means: "Right building, right service, who decides" },
    { id: "walkthrough", label: "Walkthrough", means: "Seeing the site before pricing it" },
    { id: "ready", label: "Bid", means: "Hours, costs and price" },
    { id: "sent", label: "Proposal sent", means: "Waiting on a yes" },
    { id: "changes", label: "Changes", means: "They asked for something different" },
    { id: "agreement", label: "Agreement", means: "They said yes. Getting it signed" },
    { id: "startup", label: "Start-up", means: "Signed. Billing, access, first day" },
    { id: "won", label: "Won", means: "Service has started" },
  ],
};
export const onBoard = (kind: BoardKind, place: Place) => place === "lost" || BOARDS[kind].some((stage) => stage.id === place);

/** The stored stage each place belongs to. */
export const STAGE_OF: Record<Place, Stage> = { new: "new", details: "qualifying", walkthrough: "qualifying", ready: "quoting", sent: "quoting", changes: "quoting", agreement: "quoting", startup: "quoting", won: "won", lost: "lost" };

/** The proposal the client has, as its own record says, and the booking. Neither tells the deal's milestone when it is withdrawn or cancelled. */
export type Offer = "sent" | "changes" | "accepted" | "withdrawn";
export type DealFacts = {
  segment: Segment;
  stage: Stage;
  milestone?: Milestone;
  placed?: Placed;
  /** When its quote first went out and was accepted. A parked deal goes back to where it had got to. */
  quotedAt?: number;
  acceptedAt?: number;
  /** open: asked for or booked, not done. done: the findings are recorded. */
  walkthrough?: "open" | "done";
  offer?: Offer;
  booking?: "live" | "cancelled";
  /** The accepted proposal's agreement is signed. */
  signed?: boolean;
};
export type Standing = {
  place: Place;
  /** Why nobody can move it among the open stages: a live record decides it. Null: a person may. */
  held: string | null;
  byHand: boolean;
};

/** The customer said yes, and the rest of the way is on record. */
const YES: readonly Milestone[] = ["booking_requested", "proposal_accepted", "agreement_pending", "billing_pending", "ready_to_schedule", "service_activated"];

/** A home has no walkthrough, changes or start-up stage. The few home deals that reach one stand at the nearest it has. */
const onHomes = (place: Place): Place => (place === "walkthrough" ? "details" : place === "changes" ? "sent" : place === "startup" ? "agreement" : place);

/** Where its record puts a deal, before anyone's hand. */
function onRecord(deal: DealFacts): Place {
  const { stage, milestone, offer, booking, walkthrough } = deal;
  if (stage === "won" || stage === "lost") return stage;
  if (offer === "accepted") return deal.signed ? "startup" : "agreement";
  if (milestone && YES.includes(milestone)) return booking === "cancelled" ? "ready" : "agreement";
  if (milestone === "changes_requested") return offer === "withdrawn" ? "ready" : "changes";
  if (milestone === "proposal_sent") return offer === "withdrawn" ? "ready" : "sent";
  // An offer that ran out or was turned down stays where it was, saying so, until a person decides what's next.
  if (milestone === "quote_sent" || milestone === "expired" || milestone === "declined") return "sent";
  if (walkthrough === "open") return "walkthrough";
  if (milestone === "assessment_needed") return walkthrough === "done" ? "ready" : "walkthrough";
  if (milestone === "deferred" && stage === "quoting") return deal.acceptedAt ? "agreement" : deal.quotedAt ? "sent" : "ready";
  if (stage === "quoting" || walkthrough === "done") return "ready";
  return stage === "new" ? "new" : "details";
}

/** What its milestone doesn't know: these happen on the proposal, the booking or the agreement, and the milestone stays as it was. */
export function sinceMilestone(deal: DealFacts): string | null {
  if (deal.stage === "won" || deal.stage === "lost") return null;
  if (deal.offer === "accepted") return deal.signed ? "Agreement signed" : null;
  if (deal.offer === "withdrawn" && (deal.milestone === "proposal_sent" || deal.milestone === "changes_requested")) return "Proposal withdrawn";
  if (deal.booking === "cancelled" && deal.milestone && YES.includes(deal.milestone)) return "Booking canceled";
  return null;
}

/** Why only a live record may move it, or null. */
function heldBy({ stage, offer, booking }: DealFacts): string | null {
  if (stage === "won" || stage === "lost") return null;
  if (offer === "accepted") return "The client accepted the proposal, so this stage follows the agreement and the service setup.";
  if (booking === "live") return "A booking was started, so this stage follows the booking.";
  if (offer === "changes") return "The client asked for changes. Send a new version of the proposal and the stage follows.";
  if (offer === "sent") return "The client has the proposal, so this stage follows their answer.";
  return null;
}

/** Where a deal stands, from its record, and from a person where the record leaves it open. */
export function standing(deal: DealFacts): Standing {
  const kind = boardOf(deal.segment);
  const natural = onRecord(deal);
  const place = kind === "residential" ? onHomes(natural) : natural;
  const held = heldBy(deal);
  const { placed } = deal;
  if (!held && placed && STAGE_OF[placed.at] === deal.stage && placed.milestone === deal.milestone && placed.walkthrough === deal.walkthrough && onBoard(kind, placed.at)) return { place: placed.at, held, byHand: true };
  return { place, held, byHand: false };
}

/** What to keep so a deal a person moves stands where they put it. Nothing, when its record already says so. */
export function placedAt(deal: DealFacts, place: Place): Placed | undefined {
  if (standing({ ...deal, stage: STAGE_OF[place], placed: undefined }).place === place) return undefined;
  return { at: place, ...(deal.milestone ? { milestone: deal.milestone } : {}), ...(deal.walkthrough ? { walkthrough: deal.walkthrough } : {}) };
}

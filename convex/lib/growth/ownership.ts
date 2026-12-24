/**
 * Who sends each message around Selestial's own sales calls, worked out from what is switched on now (docs/sales/
 * message-ownership.md). Four systems could: the calendar (Cal.com), GoHighLevel's workflows on the pipeline, the demo
 * follow-up (convex/demoSequence.ts) and Growth journeys. This names the intended owner and every other one that is live
 * for the same moment, so nothing is ever sent twice without staff seeing it.
 *
 * Selestial can't see inside GoHighLevel or Cal.com: for those it says what they are meant to send, never that they do.
 */
import type { TriggerKind } from "./journeys";

export const MOMENTS = ["confirmation", "reminders", "pre_call", "cancellation", "no_show", "post_call", "checkout", "purchase", "onboarding"] as const;
export type Moment = (typeof MOMENTS)[number];
type Owner = "cal" | "ghl" | "demo_sequence" | "growth" | "product";
export const OWNER_NAMES: Record<Owner, string> = { cal: "Cal.com", ghl: "GoHighLevel", demo_sequence: "Demo follow-up", growth: "Growth journeys", product: "Selestial (product)" };

const MEANT: Record<Moment, { label: string; owner: Owner; steps: string[]; trigger: TriggerKind | null }> = {
  confirmation: { label: "Booking confirmation", owner: "cal", steps: ["confirmation"], trigger: null },
  reminders: { label: "Appointment reminders", owner: "cal", steps: ["reminder_day", "join"], trigger: null },
  pre_call: { label: "Pre-call preparation", owner: "ghl", steps: ["prep"], trigger: "booked" },
  cancellation: { label: "Cancellation and rebooking", owner: "ghl", steps: ["cancellation"], trigger: "cancelled" },
  no_show: { label: "No-show recovery (after the host confirms it)", owner: "ghl", steps: ["no_show"], trigger: "no_show" },
  post_call: { label: "After the call", owner: "ghl", steps: ["recap", "check_in"], trigger: "call_completed" },
  checkout: { label: "Checkout follow-up", owner: "ghl", steps: [], trigger: "checkout_sent" },
  purchase: { label: "Welcome after payment", owner: "product", steps: [], trigger: "paid" },
  onboarding: { label: "Onboarding", owner: "product", steps: [], trigger: null },
};

export type OwnershipFacts = {
  ghlOn: boolean;
  /** The demo follow-up is switched live, and the steps it owns itself (the rest are Cal.com's). */
  demoLive: boolean;
  demoSteps: string[];
  /** Growth automation is live, and the triggers of journeys published and live. */
  growthLive: boolean;
  liveTriggers: string[];
};
export type OwnershipRow = { moment: Moment; label: string; owner: string; alsoLive: string[]; state: "one_owner" | "possible_duplicate" | "nobody"; words: string };

/** Pure. */
export function ownershipMatrix(facts: OwnershipFacts): OwnershipRow[] {
  return MOMENTS.map((moment) => {
    const meant = MEANT[moment];
    const here: Owner[] = [];
    if (facts.demoLive && meant.steps.some((step) => facts.demoSteps.includes(step))) here.push("demo_sequence");
    if (facts.growthLive && meant.trigger && facts.liveTriggers.includes(meant.trigger)) here.push("growth");
    const outside = meant.owner === "ghl" ? facts.ghlOn : true;
    // Cal.com's own copy of a step is switched off by hand in Cal.com when the demo follow-up takes the step.
    const holders = [...(outside ? [meant.owner] : []), ...here];
    const [owner, ...others] = holders;
    if (!owner) return { moment, label: meant.label, owner: "Nobody", alsoLive: [], state: "nobody" as const, words: "GoHighLevel is retired and nothing in Selestial is live for this, so nobody sends it." };
    if (others.length) return { moment, label: meant.label, owner: OWNER_NAMES[owner], alsoLive: others.map((o) => OWNER_NAMES[o]), state: "possible_duplicate" as const, words: `${OWNER_NAMES[owner]} is meant to send this and ${others.map((o) => OWNER_NAMES[o]).join(" and ")} ${others.length > 1 ? "are" : "is"} live for it too. Check ${OWNER_NAMES[owner]}'s own copy is off, or switch the other off.` };
    return { moment, label: meant.label, owner: OWNER_NAMES[owner], alsoLive: [], state: "one_owner" as const, words: owner === "cal" || owner === "ghl" ? `${OWNER_NAMES[owner]} is meant to send this. Selestial sends nothing here and can't see whether ${OWNER_NAMES[owner]} did.` : `${OWNER_NAMES[owner]} sends this.` };
  });
}

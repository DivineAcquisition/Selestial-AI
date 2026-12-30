/** "What happens next" on the booking page. No imports: the page and the server share it. */

/** What a form says about the money after the visit until the company writes its own words. */
export const AFTER_VISIT = "Anything left to pay is invoiced after the visit.";
/** The same, for a customer whose card is held for it. */
export const AFTER_VISIT_HELD = "Once your finished visit is reviewed, what you owe is collected from the hold on your card, up to the amount held. Any of the hold that isn't needed is let go.";

/** The hold is there, or on its way: what is owed is still to be collected from it. */
const TO_COLLECT: ReadonlySet<string> = new Set(["scheduled", "authorizing", "authorized", "expiring", "capture_pending"]);

/**
 * The steps as this customer should read them. Before booking: `agreed`, whether the box for the hold is ticked. After it:
 * `state`, the hold's own state, so a hold that was refused, taken back or let go says "invoiced" again. Only Selestial's own
 * words are changed; a company's own are shown as they wrote them.
 */
export function nextStepsFor<S extends { body: string }>(steps: readonly S[], hold: { agreed?: boolean; state?: string | null }): S[] {
  const held = hold.state ? TO_COLLECT.has(hold.state) : hold.agreed === true;
  return steps.map((step) => (held && step.body === AFTER_VISIT ? { ...step, body: AFTER_VISIT_HELD } : step));
}

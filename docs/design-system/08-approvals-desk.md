# The Approvals desk (December 26)

The Owner's pick: the real things on a desk, and no large agent portrait. Each decision is the thing itself, a text, a price,
a visit, an interview or an offer, and the agent is a name tag above it. Code: `src/components/app/approvals/desk.tsx`; what
is on a sheet comes from `convex/lib/deskPreview.ts` (`shows` on `overview.decisions`).

**The rules**

- A sheet shows the record as prepared, never a rewording. A proposal with no picture shows the agent's own words.
- "A yes means" is always on show, in the approval's own words. The reason, what waiting costs, the run and the objective are one press away under "Why Sales asks".
- Approving takes a held press. The button says what the hold does: send, invite, approve.
- "Change it" opens the full record. "Skip" asks why.
- Each decision is one white box (11-white-glass.md): the thing, what a yes does, and its buttons. Nothing is turned and nothing is boxed inside it.
- The soonest decision, or the one the keyboard is on, wears the violet outline and has the one filled button. Every other held button is the same press without the fill. While several are selected, the bar that decides them has the filled one.
- The page's headline is how many wait. A long queue adds one line with the way into the grouped review.
- Filters appear from five decisions up, or whenever one is on.
- Home and a department's page keep the compact card (`decision-card.tsx`).

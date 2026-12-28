# The Approvals desk (December 26)

The Owner's pick: the real things on a desk, and no large agent portrait. Each decision is the thing itself, a text, a price,
a visit, an interview or an offer, and the agent is a name tag above it. Code: `src/components/app/approvals/desk.tsx`; what
is on a sheet comes from `convex/lib/deskPreview.ts` (`shows` on `overview.decisions`).

**The rules**

- A sheet shows the record as prepared, never a rewording. A proposal with no picture shows the agent's own words on the agent's colours.
- "A yes means" is always on show, in the approval's own words. The reason, what waiting costs, the run and the objective are one press away under "Why Sales asks".
- Approving takes a held press. The button says what the hold does: send, invite, approve.
- "Change it" opens the full record. "Skip" asks why.
- Sheets lie slightly turned on a wide screen and straighten under the pointer. Each kind has its own colour and ink, light in the light theme and deep in the dark one.
- Filters appear from five decisions up, or whenever one is on.
- Home and a department's page keep the compact card (`decision-card.tsx`).

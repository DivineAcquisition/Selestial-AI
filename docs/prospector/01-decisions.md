# Prospector: the Owner's decisions

The audit is `00-audit.md`. Decisions are recorded here as they are made; the build follows them.

## Established before the build (not reopened)

- The agent is **Prospector**, "Your AI commercial acquisition agent".
- Users may select several commercial industries.
- Discovery supports uploaded lists and external data sources.
- Prospector begins useful work automatically after its onboarding; no campaign or workflow has to be built first.
  The strategy can be adjusted afterwards.
- Outreach adapts to the target industry and to the company's actual capabilities.
- The Owner chooses focused research or broader outreach.
- Prospector answers basic questions and qualifies replies; qualified interest transfers to Sales.
- Success is measured by qualified positive replies and booked walkthroughs.
- Automatic execution still depends on confirmed business context, outreach authority, provider readiness,
  entitlement and budget. When sending is blocked, research and preparation continue where permitted.

## Made during the build

| # | Date | Question | Decision |
| --- | --- | --- | --- |
| 1 | 2026-12-07 | Which path sends cold outreach, given Resend (and SendGrid, Postmark, Mailgun) forbid it? | **The company's own mailbox, Google Workspace and Microsoft 365.** Prospector sends from a connected mailbox on a business domain, ideally a dedicated outreach address. Nothing Prospector sends goes through Resend. Microsoft reads replies directly; Google replies arrive through a Selestial reply address until Google approves mailbox reading. |
| 2 | 2026-12-07 | How is business and contact data paid for? | **Both models.** Selestial funds Hunter (discovery, email finding, verification) inside each company's Prospector allowance, metered per company. A company may also connect its own Apollo account (OAuth). Data Axle is added once a licence is signed. Uploaded lists always work. Each provider is an adapter for separate capabilities; none is required for Prospector to run. |
| 3 | 2026-12-07 | Which plans include Prospector, and how is research charged? | **Operate (and existing Expand accounts), charged in Selestial Credits** from the plan's monthly grant, under a Prospector monthly cap the Owner controls. This extends what a credit covers: until now a credit was AI work only and outside services were never converted into credits (`docs/billing/README.md`). Paid lookups and verifications become rate-card tasks of their own, so each cost type is metered separately; their rates go on a new card the Owner approves before anything is charged. Provider cost (in micros) is recorded per call beside the credits, for margins. |
| 4 | 2026-12-07 | Starting limits after onboarding? | **Careful start.** Monthly cap 1,000 credits (of Operate's 5,000). First research batch: 50 businesses. New businesses contacted: 15 per weekday per mailbox, rising to 30 after two weeks while bounces stay low. Two follow-ups, 3 and 7 business days after. One contact per organization active at a time; 90-day cool-down after a sequence ends. Weekdays 8:00–17:00 in the recipient's time zone. All adjustable under Adjust strategy. |
| 5 | 2026-12-07 | When is a reply qualified, and when does Sales take ownership? | **Deeper qualification first.** Prospector hands off once it has: interest (interested, more information, pricing or a walkthrough); the location inside the service area; a need matching a published service; the person's role in the decision; timing; and rough size and frequency. Sales then owns the organization and Prospector stops writing to it. Guard (build detail, not a reopening): a prospect who asks for a person, for pricing or for a walkthrough is handed off at once with the open questions listed, so qualification never stands between a ready buyer and the team; and Prospector asks a bounded number of questions before handing off with what it has. |
| 6 | 2026-12-07 | How are walkthroughs booked after Sales takes over? | **Sales sends a booking link.** The Owner sets walkthrough hours; Sales sends a link (within its permission, starting on Ask me first); the prospect picks a time; it is saved on Calendar as the opportunity's assessment and confirmed by email. Without walkthrough hours it falls back to a task for a person. A walkthrough counts as booked only when it is saved with a time; a request or a sent link never counts. |
| 7 | 2026-12-07 | How do focused research and broader outreach differ? | **Depth and review differ.** Focused: about 10–25 accounts a week, deep research (website, locations, management relationship), a one-off message per account from verified facts, and the Owner approves each first message (Ask me first) until they raise it. Broader: up to the daily limit, lighter research (fit checks plus one relevant verified fact), messages from the per-industry approach, sent automatically within authority (Act and notify me). Verification, fit, frequency, suppression and opt-outs are the same in both. |
| 8 | 2026-12-07 | How are multi-location businesses approached? | **One organization, one thread.** Locations are grouped under their organization. A central buyer (facilities or regional manager, or the management company) is written to once about the locations inside the service area; otherwise one location's manager at a time, never two people at one organization at once. A reply from anyone pauses outreach to the whole organization. A professionally managed property is approached through its management company, not its owner. |
| 9 | 2026-12-07 | Which controls are prominent? | **Essentials up front.** The Overview shows pause and resume, Focused or Broader, target industries, credits used and remaining this month, today's sending limit and mailbox health. Adjust strategy holds service area and exclusions, roles to contact, account size, follow-up timing, cool-down, sending hours, multi-location rules, data sources, the do-not-contact list and approved claims. Approval levels stay in Settings › Agent Controls, linked from Prospector. |

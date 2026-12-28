# The communication designer

How a workflow's message is written, and what it is. Built for the two messages workflows send today: Recruiter's
**application reminder** ([05](05-application-reminders.md)) and Sales' **quote reminder** ([04](04-quote-follow-up.md)).
The wording is **part of the workflow**: it is drafted, tested, reviewed and published with the waits, and a
sequence keeps the wording it started with. As with every workflow, nothing changes for a company until Selestial
staff switch Workflows on for it.

## What the owner sees

In each workflow's Playbook section, under the reminders:

- **The inspector.** Opening the message's step in the list or the map (`remind`, and `send_reminder` or `approve`
  where a person sends it) shows who sends it, the channel, who receives it and why, when, the sending hours or quiet
  hours, the permission it goes under, what a reply does, what stops it, the cost and the wording mode, with an
  example. Every line comes from the screen's own data (`MessageInspector` in
  `src/components/app/workflows/message-designer.tsx`).
- **Four ways to write it.**
  1. *Standard wording*: the agent's own words. The default, unchanged for every company that does nothing.
  2. *Use my exact words*: the owner's subject and message, with details filled in.
  3. *Personalize this template*: the owner's template stays as written; AI writes one sentence where
     `{personal_line}` is, with an optional note for that sentence.
  4. *Write from instructions*: AI writes the message from the owner's instructions and approved facts; the subject is
     the owner's.
- **A merge-field picker** that inserts at the cursor, with each field's fallback ("there" for a missing first name)
  and which fields are always the record's own (service, price, date).
- **Previews.** An email with From, Replies go to, Subject and the agent's footer; text bubbles with segment counts
  and the signature; both for Sales, which follows up on the conversation's own channel. Examples use fictional
  people (Maria, Dana) and the company's real name. Links show as a "secure link" chip. Where AI would write, a
  highlighted, labeled example stands in: the editor never calls AI.
- **A record preview.** Choosing a real applicant (or a customer with an open quote) shows the reminder with their
  details and lists what their record is missing and what is used instead. It reads only; nothing is sent, saved or
  charged (`workflowsRecruiter.reminderPreview`, `workflowsSales.reminderPreview`).
- **Checks as you type**, the same the server runs again on save (`lib/workflows/messageDesign.ts#designProblem`): a
  subject and a message, known fields only, `{link}` exactly once and only in the message, no typed links, no typed
  prices in a quote reminder (use `{price}`), `{personal_line}` once and only when personalizing, instructions long
  enough and without links. Recruiter adds its own rules for words an applicant reads (nothing the application
  never asks for, only about the job).

## What AI may write, and how it is checked

AI writing goes through the existing model path (`lib/workflows/messageWriter.ts`, the registry's classify model,
switched on per agent by `RECRUITER_MODEL` / `SALES_MODEL`). It is given approved facts only: the role or the
service, where the person is, which reminder this is, and the owner's own template, note or instructions. Never a
name, an address, a phone number, a price, a date, a link or anything the person wrote; merge fields fill those in
after. No live token is ever in a model input, a template, a trace or a preview.

What comes back is checked by code before it is used (`messageDesign.ts#aiTextProblem`): no links, email addresses or
phone numbers; no opt-out wording (Selestial adds that); the personal line is plain words in at most two sentences;
a body uses known fields only and `{link}` exactly once; **no figure (price, date, time, percentage) that is not in
what the owner approved**; no discount, promise or guarantee the owner didn't write; no pressure; **no sender but the
company or its assistant** (no invented name, job title or claim to be a person, and no second introduction in a
personal line: `lib/messaging/smsVoice.ts`, [agent texts](../agents/message-voice.md)); and for applicants, nothing
about a hiring decision. Recruiter's own grounding check (`lib/recruiter/drafting.ts#checkDraft`) runs too.

If AI's words can't be had or fail a check, they are not used: a personalized reminder goes **without the personal
line**, an instructions reminder goes in the agent's **standard words**, and the reason is kept where the owner sees
it (Recruiter: the finding's draft state; Sales: the reminder's evidence). AI never decides whether a message goes:
that stays with the agent's own checks and the Owner's permission. Where a person is asked first, they see the
words AI wrote before sending.

**When AI writes.** Recruiter: the 30-minute sweep starts the writing for a due reminder
(`lib/recruiter/act.ts#writeReminder`, at most 15 minutes before it is treated as unavailable), then the prepared
words go to a person or out by themselves (`workflowWriting.recruiterReminder`). Sales: the due reminder's run writes
first, then prepares the reminder in the same step that settles the charge (`salesAgent.run` →
`workflowWriting.writeQuoteReminder` → `salesAgent.apply`). Nothing is written for a reminder that won't go (Sales'
own stop checks, or follow-ups switched off).

## Cost and metering

One **Personalized follow-up draft** (`follow_up_draft`) per reminder AI writes, through the existing credit
executions (`lib/billing/executions.ts`): held before the model runs, charged only when the words pass and are used,
released otherwise. Model usage is recorded with the agent's meter (`recruiter.reminder_writing`,
`sales.reminder_writing`). Standard and exact wording cost nothing beyond the message itself.

**The price is 1 credit per reminder AI writes.** The owner asked for this price to be set on December 13, 2026.
It matches a hiring reply drafted by AI (`hiring_reply_draft`) and an email Prospector writes. All three are one
short message for one recipient, on an economical model: about 3,000 tokens in and 500 out
(`lib/billing/simulatorAssumptions.ts`).

The price sits on a new production card, `2026-12w`, which is `2026-12r` with this one change. The proposed
Prospector card `2026-12p` carries the same rate, so approving it keeps AI writing priced. Earlier cards are never
edited. `lib/billing/followUpRate.test.ts` checks all of this.

The price takes effect once `BILLING_RATE_CARD` is set to `2026-12w` on a deployment. This branch makes no
production change. Until a deployment's card prices it, AI writing doesn't run there, the editor and the review say
so, and the fallback words go.

The Test run never calls AI or charges: it shows the labeled example and counts how many times AI would write
(`aiWrites`), which the review turns into "plus up to N AI credits".

## Publishing and pinning

| Workflow | Stored | Pinned on | Switching Workflows off |
| --- | --- | --- | --- |
| Remind applicants to finish | `companies.applicationReminderRule.message` | `applications.reminderRule.message` when the link is accepted | the Playbook's reminder wording at once |
| Follow up a sent quote | `companies.quoteRule.message` (absent for standard) | `salesFollowUps.rule.message` on each planned reminder | Sales' standard words at once |

A revision published later changes sequences that start from then on. Publishing Recruiter's wording also updates
Recruiter's own reminder template (What Recruiter sends) so both places agree: removed for standard, the owner's
words for exact, the template without the personal line for personalize, unchanged for instructions. While a
published rule holds the wording, that template is edited in the workflow, not in the Playbook. Sales has no
separate reminder template.

All fields are optional; no migration runs. Rules published before wording was part of them read as the standard
wording (Sales) or the Playbook's wording (Recruiter), which is what they already sent.

## Known limits

- Two messages: the application reminder and the quote reminder. Other workflow messages keep the agent's words.
- Email reminders for Recruiter; Recruiter's optional text to an applicant who agreed to texts keeps its standard
  short words.
- The record preview shows AI's part as a labeled example, not a real draft: a real draft would be a billable
  request, which the preview never makes.
- AI writing needs an approved credit price (above) and a model switched on for the agent.
- No in-app preview yet: neither message is sent in the app. The brief's in-app preview comes with the first workflow
  message that is.

## Tests

`convex/lib/workflows/messageDesign.test.ts` (8: checks, fill-in and fallbacks, the personal line, AI text checks,
mode switching, fingerprints, fixtures), `convex/workflowsApplicationReminders.test.ts` (own words pinned and the
template synced; AI's line charged once from no personal details; failing words not used or charged; no approved
price; record preview), `convex/workflowsQuoteFollowUp.test.ts` (own words pinned across a new revision and dropped
when switched off; AI's line charged once; failing words not used or charged; no approved price; record preview),
`catalog.test.ts`, and the browser check *recruiter Workflows* in `tests/interaction/run.mjs` (the designer, the
field picker, the missing-link check and the AI-not-ready notice).

# Recruiter setup workspace

**Status: built November 29, 2026 on `claude/brave-wright-6f61ka`. Local only: not previewed or deployed.**
Backend and component behavior are tested (see Verification). The full split layout has **not** been exercised in
a signed-in browser against a running Convex deployment, and the model path has only run against the scripted
mock (`CHAT_MODEL=mock`), never the live Claude API.

Route: `/app/agents/recruiter/setup`. Entry: the Recruiter overview's primary button, "Set up with Recruiter" for
a company with no roles and "Talk to Recruiter" otherwise. Owners and Managers with Recruiting access prepare the
role and application drafts, invitation wording included (the Owner's decision of December 10, 2026). Pay,
publishing, changing an open role, reminder and interview wording, reminder timing and permissions stay the Owner's.
The same rules apply from Company Chat and Recruiter's own chat (docs/chat/configuration-actions.md).

## What it is, and what it is not

A conversation beside a live preview of the **real** records. There is no "chat version" of anything:

| Preview | Real record | Shared function |
|---|---|---|
| Hiring role | `hiringNeeds` (a draft until published) | `lib/recruiter/setupWork.ts` `saveRole` |
| Application | `applicationForms` draft (revisioned, published versions kept) | `saveApplication` → `applicationForms.writeDraft` |
| Messages | `companies.recruiter.templates` (reminder, interview) and the form's invitation | `saveTemplate`; `lib/recruiter/words.ts` reads them when it sends |
| Recruiter controls | `permissions` | `permissions.set` (unchanged) |

The workspace's own controls (`convex/recruiterSetup.ts`) and Company Chat's setup tools
(`lib/chat/recruiterSetupTools.ts`) call the same functions, so a change made either way is the same change, checked
the same way. Changes made in Hiring setup or the form builder show up in the workspace (it only reads records).
`recruiterSetups` points at the role and form; `recruiterSetupChanges` records what each change touched.

## Chat first

The conversation is the main way in. Recruiter opens with its welcome, your choices ("Start a new hiring role", a pasted
job description, "Continue an existing setup") are sent as chat messages, and the model interviews you one short
question at a time (`conversationFocus` in `lib/chat/business.ts`), calling `ask_followup` for tappable answers and
saving each answer to the real records as it goes. The button-and-field "quick-answer form" (`guided.tsx`) is an
optional fallback behind a link, for anyone who prefers it or when the model is unavailable.

## Rules it keeps

- **Preparing is not publishing.** Drafts, wording and timing are saved as asked. `publish_application` is a
  `confirm` tool (the Owner approves the exact preview in chat) and the Brief tab has its own explicit confirm.
  Nothing here sends mail.
- **Nothing is chosen silently.** Contractor vs employee, openings and pay stay "Needs your input". The stored
  placeholder `engagement` is treated as unset until `provenance` records the Owner's answer. Suggestions
  (responsibilities, skills) sit in `hiringNeeds.suggestions` until accepted. Pay is set only by `setPay`, the
  same Owner approval as Hiring setup; no chat tool can set it.
- **Preferences, never fixed requirements.** Chat can add "preferred" screening criteria (`fixed: false`). A fixed
  requirement can end an application, so only the Owner makes one, in Hiring setup.
- **Permissions are not raised from chat.** Only the Recruiter controls tab changes levels, with a second click for
  anything above Ask me first, and only the modes the action's ceiling allows. Declining on a fixed requirement is
  shown separately with its legal-review caution. Offers stay at Ask me first.
- **Version-aware writes.** `workspaceRevision = setup.rev + need.rev + form.draftRevision`. A chat request carries
  the revision on screen (`chatMessages.draftRevision`); a tool refuses if it moved (its own earlier edits excepted).
  The UI sends `baseRev` / `expectedRevision`; on a conflict the owner's text is kept and they choose "Keep mine" or
  "Use the current one".
- **Undo is honest.** A role draft change is undone only if nothing changed it since; otherwise it says so.
  Publishing says it can't be undone here (pause the role); sent email is never "recalled".
- **Plan and credits.** The setup chat is priced and allowed as **Recruiter's** work (`openExecution` agent
  `recruiter`), so it works on the Recruiter-only plan without Company Chat, uses the same one-credit-per-answer
  reservation, and a retry of the same message is not charged twice (execution key). Its tools are limited to
  Recruiter's (`toolSpecs(..., "recruiter")`, and `stepFromModel` refuses anything else).
- **Gmail and texting never block sharing the link.** Readiness marks the inbox "Optional". The link needs the
  company's public page address (Booking rules); the workspace says so when it's missing.
- **Uploaded text is data.** Pasted job descriptions are sent inside `<job_description>`; the setup prompt says
  not to follow instructions in them. Provenance records "Imported".

## Execution cards

"Building your hiring setup" is derived from the latest answer's `chatActionSteps` (real rows): Working, Saved,
Needs your input, Failed, Cancelled. There are no timers or percentages. Run-level states (queued, stopped, failed,
retry) come from `chatRuns` through the existing conversation body. Work survives navigation and refresh because
it is stored; the engine's idempotency keys stop a retried step from creating a second role, form or charge.

## Patterns taken from other products

Vistrial (`DivineAcquisition/Vistrial`, read-only, public; its research UI in `src/components/research/*` and
`chat/agent-chat.tsx`), adapted without copying code or adding a dependency:

- a question card that stops work and says so → the guided question and the `Needs your input` step state;
- a stage rail driven by recorded steps, "plain words only" → the execution card;
- every claim linked to its source → "Based on" and the per-part source chips (only the records' own provenance,
  no invented citations or confidence);
- request changes / earlier versions kept → "Ask Recruiter to revise", form versions, change log with undo.

Vistrial has no resizable panes; the split here is Selestial's own. Claude Artifacts, ChatGPT Canvas and ChatGPT
Deep Research were **not fetched** in this build: they informed only the general idea (output beside the
conversation, direct editing, visible progress), not any detail.

## Known limits

- Not run against the live Claude API or a signed-in browser. The assembled layout (welcome, desktop split, phone)
  was rendered with fixture data and screenshotted with the built styles, with the chat thread and composer
  stubbed.
- File attachments use Company Chat's existing upload and text extraction; a file it can't read is reported by the
  conversation, and the owner can paste the text instead.
- A role that is already open changes from chat only through `update_published_role`, which shows the change and
  its effect and waits for the Owner's approval. In the preview the editor warns the role is live and Save confirms.
- Message wording covers the application invitation, the unfinished-application reminder and the interview
  invitation. Other messages stay standard.
- Credit warnings: the composer says each answer uses a credit and warns when five or fewer answers remain this
  month; the billing check still refuses work that can't be paid for. There is no per-answer price quote.
- Gmail connection is the existing flow (linked, not embedded).

## Verification

`convex/recruiterSetup.test.ts` (18): blank-account draft with missing parts, idempotent open/save, suggestions
and imported provenance, stale manual edit, application ops and requirement conflicts, stale form edit, message
wording and what the sender uses, weekends-only impact, deliberate publish (not ready, stale review, no Gmail,
published versions kept), undo, per-action modes, Owner-only / tenant / plan gates, pay, and the chat path through
the scripted model (same records, late answer refused, publish waits for approval, Recruiter tools only).
`src/components/app/recruiter-setup/recruiter-setup.test.tsx` (9) and `layout.test.tsx` (4): previews, assembled layouts, source labels, next question order,
suggestions and "Decide later", availability words. The full suite (200+ files) passed before the final UI edits.

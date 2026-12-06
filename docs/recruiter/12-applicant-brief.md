# Applicant Brief

**Upload what you have. Recruiter organizes the details and helps you move the applicant forward.**

Applicant Brief reads the paperwork an owner already has about an applicant (resumes, application
exports, interview notes, certificates, recruiting emails saved as text) and turns it into a short,
editable, source-backed brief with the questions still open and the next useful step. It lives inside
**Recruiter → Applicants**; there is no new sidebar tab.

## Decisions (owner, December 6, 2026)

| Question | Decision |
|---|---|
| Price | **1 credit per file read** (`applicant_document_reading`), on rate card `2026-12b`. Charged only when a file is read; an unreadable, unsupported, sensitive, cancelled or duplicate file, and a retry that recovers the same attempt, are not charged. Takes effect only when `BILLING_RATE_CARD=2026-12b`. Until then reading is refused by the billing layer with its own words, and files can still be stored and details entered by hand. |
| Sensitive files | Tax forms, identity documents, medical information and background-check material are **kept, visible to the Owner only, and not analyzed**: the reading stops at classification, no text is kept, nothing reaches the brief, comparisons, Chat or interview questions. The owner is told to move it to the onboarding/compliance workflow or delete it. |
| Access | **Owners and Managers** add files and read briefs, as they open applicant files today. Office staff see the applicant list, never documents or extracted details. |

## What was reused (audit)

| Need | Existing piece |
|---|---|
| Applicant and application records, stages, contact evidence, facts | `applicants`, `applications` (`convex/lib/recruiter/schema.ts`) |
| Applicant-submitted files | `applicantAttachments` (now readable into a brief on request) |
| The applicant profile | the applicant panel in `src/components/app/screens/recruiter/applicants.tsx`, now with Overview · Documents · Activity |
| Roles and requirements | `hiringNeeds` (availability, coverage areas, skills, experience, equipment, criteria, interview process) |
| Sending | `applications.askApplicant` → `sendInformationRequest` (the existing send gate, consent, sending hours, opt-outs, pause) |
| Application link | `applications.move` → `sendInvitation` |
| Interviews | `applications.decide({ decision: "interview" })` → the existing interview workflow |
| Follow-up tasks | `openTask` (`convex/lib/taskState.ts`) keyed so a retry opens one task |
| Paid AI work | `openExecution` / `reserveExecution` / `finishExecution` (`convex/lib/billing`) |
| Model calls | Anthropic SDK with structured output and server-side fallback, as receipts and photo reviews do; metered through `usageMeter` / `recordMeter` |
| Contextual Chat | the Ask Selestial panel, with the application offered as context (`useOfferChatContext`) and starters that fill the composer; three Recruiter chat tools |
| Google Drive | the existing Google Picker (`drive.file` scope) and Drive connection |
| Retention | `redactApplication` now also removes documents, readings, briefs and their history |

Not present before: no document text extraction for applicant files (they were stored "as bytes and never
parsed"), no virus scanning (none is claimed), no upload progress component, no applicant document
versions.

## How a file becomes a brief

1. **Validate** (`applicantBriefs.registerUpload`): a fresh upload only, at most 10 MB, recorded once per
   `clientKey`. The type is decided from the file's own bytes, never the browser's word: PDF, DOCX, plain
   text, JPG, PNG. Anything else is kept as "Not a supported file" and never sent anywhere.
2. **Read** (`applicantReading.read`, a Node action, one file at a time):
   - TXT is decoded locally; DOCX is unzipped locally (size-capped) and its paragraphs read from
     `word/document.xml`. An encrypted or legacy Office file, an encrypted PDF, an empty file and an image
     too large to send are refused with plain words, before any model or charge.
   - PDFs (text or scanned) and photos are transcribed by Claude page by page; text files are given to
     Claude as text. One structured answer gives the document type, sensitivity, legibility, the people
     in it with their own contact details, the facts about each applicant **with the exact words they came
     from**, and other people named (references, employers, recruiters, emergency contacts) kept apart.
   - The document is data inside `<document>` tags; the system prompt says nothing in it is an instruction.
3. **Check** (`lib/recruiter/documentReading.ts` `verify`): every fact must quote words that are really in
   the text that was read. A fact whose quote is not found is dropped. The passage's position (character
   range, and page where the reading has pages) is computed by Selestial from that text, never taken from
   the model. Protected characteristics and unrelated personal details are refused by field.
4. **Organize** (code): people across files are joined only on the same email or phone. The same name alone
   never joins or merges anyone: it is shown as "may be the same person". Existing applicants are matched
   the same way, with the evidence shown. One file can describe several people, and several files one.
5. **Brief** (code, `lib/recruiter/brief.ts`): items by section, each with its sources; conflicts kept with
   both sources; owner corrections and confirmations never replaced (a new upload that disagrees becomes a
   proposed update to accept or reject); questions and next actions derived from the role and the stage.

States a person sees: Uploading · Ready to read · Reading document · Organizing details · Ready to review ·
Needs attention · Couldn't read this file. A stored file is never described as read.

## Provenance and honesty rules

- **Applicant stated** (resume, application, their own email), **Recorded in interview notes**,
  **Confirmed by owner**, **Needs clarification** (conflict or open question), **Not provided**.
- A submitted certificate is "Submitted · not verified". Employment history is "listed", never "verified".
- Nothing is inferred: availability from employment history, transport from an address, reliability from
  presentation, personality from writing, qualifications from vague words. Experience length is calculated
  only when every listed role has a start and end month; overlaps are counted once; otherwise the brief says
  the total was not calculated.
- **Citations.** Claude's citation feature cannot be combined with structured output, so Selestial does its
  own: the quote is matched against the stored reading. For PDFs and photos that reading is Claude's
  transcription, so the source says "as read by Selestial" and the original opens beside it (PDFs at the
  page). For DOCX and TXT the quote is matched against the file's own text. No highlight, page number or
  citation is shown that was not found in the stored text.
- There is no fit score, ranking or employability number. Missing information becomes a question, never a
  negative judgment.

## Actions

| Action | Behavior |
|---|---|
| Create applicant | From the import review, after the owner confirms the grouping. Stage `received`, contact `missing` with the addresses found as evidence. Nothing is sent. |
| Update applicant | Applies the reviewed additions; confirmed values change only when the owner accepts. |
| Confirm how to reach them | The owner confirms an address from the applicant's own document; recorded like an address entered by hand, then the existing routing applies the owner's permissions. Finding an address is never permission by itself. |
| Prepare follow-up | Drafts the clarification questions as an editable message. Sending is `askApplicant`. |
| Send application link | `applications.move` → the existing invitation send. |
| Prepare interview questions | From the role and the documented experience; protected topics excluded. Nothing is sent. |
| Invite to interview | `applications.decide` → the existing interview workflow (a person's decision). |
| Create follow-up task | A Recruiter task about the application with a due date, keyed so a retry opens one. |
| Prepare onboarding | After the human hiring decision: confirmed details are carried into the application's facts, which the existing handoff copies. |

No offer, decline or hiring decision is ever triggered by uploading or reading.

## Acceptance criteria (tested in `convex/applicantBrief.test.ts`)

Text PDF → source-backed brief; scanned image → reviewable results; unreadable content flagged; several
files → one applicant; ambiguous people unresolved until reviewed; references never become the applicant's
contact; duplicate uploads and retries create no duplicate records or charges; confirmed values preserved;
conflicts visible; applicants without a resume use the same flow; unsupported and sensitive files take their
paths; other roles and other companies are refused; role review uses evidence states with no score;
preparing and drafting send nothing; sending uses the existing workflow; processing survives navigation and
a stuck read is recovered by the sweep.

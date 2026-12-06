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
| Google Drive | the existing Google Picker (`src/lib/app/google-picker.ts`, `drive.file` scope), the company's Drive connection and the Google job queue (`googleJobs`, kind `applicant_file`) |
| Retention | `redactApplication` now also removes documents, readings, briefs and their history |

Not present before: no document text extraction for applicant files (they were stored "as bytes and never
parsed"), no malware scanning anywhere in Selestial, no upload progress component, no applicant document
versions.

## How a file becomes a brief

1. **Validate** (`applicantBriefs.registerUpload`): a fresh upload only, at most 10 MB, recorded once per
   `clientKey`. The type is decided from the file's own bytes, never the browser's word: PDF, DOCX, plain
   text, JPG, PNG. Anything else is kept as "Not a supported file" and never sent anywhere.
   - **From Google Drive** (`applicantBriefs.addFromDrive`, Owners only): files picked in Google's own
     chooser, signed in to the company's connected Google account. A format Selestial doesn't read is
     refused by name before any fetch. Each file is a Google job (`googleExecutors.applicantFile`): its
     details are checked (trash, downloads allowed, 10 MB), its bytes downloaded (a Google Doc exported as
     Word), stored privately and added to the batch by `registerDriveFile`, the same `recordFile` as an
     upload. Until then the batch lists it as "Getting it from Google Drive · not read yet", or why it
     couldn't be fetched, with Try again and Remove. Only GETs reach Google. Nothing is read or charged
     until Prepare.
2. **Read** (`applicantReading.read`, an action in Convex's default runtime, one file at a time, scheduled
   1.5 s apart; never started by the browser):
   - **Malware check** first, where a scanner is set up (`lib/recruiter/fileScan.ts`, the operator's own
     ClamAV behind `scripts/file-scanner`). Clean: read, and the row says "Checked for malware". Malware:
     never read, opened or charged; an uploaded or Drive file is deleted, and a file that is also the
     applicant's attachment or a chat's stays there but can't be opened from the brief. The check failed:
     not read; "Needs attention" with Try again. No scanner: nothing is checked and nothing says so.
   - TXT is decoded locally; DOCX is unzipped locally by Selestial's own size-capped inflate
     (`lib/recruiter/inflate.ts`, RFC 1951; a zip bomb is refused) and its paragraphs read from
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
   - An identical file (same SHA-256) already read in this company is not read again: its reading is copied,
     with nothing sent and nothing charged. A credit is held before the model is called and charged only
     when the file was read; a failure, a refusal, a sensitive file or an empty one is not charged, and a retry
     is a new attempt with its own key, so nothing is charged twice.
4. **Organize** (code): people across files are joined only on the same email or phone. The same name alone
   never joins or merges anyone: it is shown as "may be the same person". Existing applicants are matched
   the same way, with the evidence shown. One file can describe several people, and several files one.
   In a batch for one applicant, a file with nobody in it (sensitive, unreadable, unsupported) stays with
   that applicant. In a batch that made several, it belongs to no one: the batch stays open, saying so,
   until someone removes those files or discards the rest, and a batch left for 30 days is discarded with
   them. No file is kept where no screen reaches it.
5. **Brief** (code, `lib/recruiter/brief.ts`): items by section, each with its sources; conflicts kept with
   both sources; owner corrections and confirmations never replaced (a new upload that disagrees becomes a
   proposed update to accept or reject); questions and next actions derived from the role and the stage.

Each file is linked to each applicant it describes (`applicantDocumentLinks`, one row per person in the
file), so a file with two people feeds two briefs with only that person's facts. A newer version of a file
(same name, or "Newer version" on the profile) replaces the older one in the brief; the older stays in the
history and the two readings can be compared.

A sensitive file's name is shown only to the Owner. When it is removed, the name and the kind of document
are deleted with the bytes, so the removed row and the brief's history (both seen by Managers) say only
"Restricted file".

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
| Confirm how to reach them | `applicantBriefs.confirmContact`: only an address the applicant wrote in their own file. It becomes the application's address (`resolveContactTo`, the same code as a hand-entered address). Permission to email them about recruiting is recorded only when the person also ticks "They applied or asked about work, and gave this address for it", with their name as the evidence. Finding an address is never permission by itself, and every send still passes the existing consent, sending-hours and opt-out checks. |
| Prepare follow-up | Drafts the clarification questions as an editable message. Sending is `askApplicant`. |
| Send application link | `applications.move` → the existing invitation send. |
| Prepare interview questions | From the role and the documented experience; protected topics excluded. Nothing is sent. |
| Invite to interview | `applications.decide` → the existing interview workflow (a person's decision). |
| Create follow-up task | A Recruiter task about the application with a due date, keyed so a retry opens one. |

No offer, decline or hiring decision is ever triggered by uploading or reading.

## Where it is in the product

- **Applicants directory**: "Import applicants" opens the uploader above the list (`?import=new`, then
  `?import=<batch>` so a batch can be come back to). After reading, each person found is shown with the files
  and passages they came from, how they were matched and why; the owner chooses New applicant, Add to existing
  or Decide later, joins two people the same name alone kept apart, or separates a file that is someone else.
  "Apply" creates and adds only what was decided. Batches in progress are listed above the list.
- **Applicant profile**: Overview (the existing sections, with a short brief card), Documents (files and the
  brief side by side on a wide screen; Brief / Files on a phone) and Activity (how Recruiter got here, the
  messages, and every change to the brief). `?open=<id>&tab=documents` addresses it; no new navigation. Office
  staff see no Documents tab and no brief.
- **Recruiter Chat**: `read_applicant_brief`, `correct_applicant_brief` (the person approves the exact change)
  and `prepare_applicant_brief` (the person approves the attached files and their price). The profile offers the
  five starter questions, which open Chat with the applicant attached and the question ready to send. The tools
  refuse in Sales, Marketing, Services and Research conversations and are not offered to Office staff.
- **Uploader**: real upload progress from the browser, per-file remove, retry and cancel, client checks of
  format and size before sending (the server checks the bytes again), the price before reading, a confirmation
  before reading ten or more files. Leaving the page cancels uploads still in flight; files already uploaded
  stay in the batch and reading continues on the server.

## Limits

- **Drive is the Owner's.** With `drive.file`, Google lets Selestial open only files picked while signed in to
  the Google account the company connected, so only Owners see "From Google Drive". The chooser suggests
  that account. A file picked in another account fails with words saying so. Folders aren't offered:
  picking a folder doesn't grant the files in it.
- **Email attachments** arrive on applications through the existing inbox and are read with "Read into the
  brief" on the profile, through the same pipeline.
- **Word in Chat.** Chat now accepts .docx up to 10 MB. Its text is copied out on the server
  (`chatRuns.readWordAttachment`, the same unzip as the brief), and only that text reaches the model, as data.
  Formatting and pictures aren't read. A file read from Chat stays in that conversation's storage: deleting
  the chat deletes the file.
- **Malware checks run when a file is read**, not on upload. Until then an uploaded file is opened only by the
  person who added it or their team, in the browser's own viewer from a private signed address. Selestial
  never runs or renders a file itself.

## Deployment requirements (not verifiable in tests)

- `ANTHROPIC_API_KEY`: without it, files are kept and marked "Reading files isn't available right now", with
  nothing charged. The tests replace the model with `setDocumentReaderForTests`.
- `BILLING_RATE_CARD=2026-12b`: the earlier cards have no price for reading a file, so reading is refused
  with the rate card's words rather than run at an invented price.
- `ACTION_LINK_SECRET` and `CONVEX_SITE_URL`: the signed 40-minute addresses for opening originals. Without
  them the brief still works and says the original can't be opened here.
- Google Drive: `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_PICKER_API_KEY` and
  `NEXT_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER` at build time (the same chooser as Integrations), and Drive
  connected by the Owner. Without them no Drive button is shown. The tests fake Google's API; Google's chooser
  itself runs only in a browser.
- Malware check: `FILE_SCAN_URL` (HTTPS) and `FILE_SCAN_TOKEN` on the Convex deployment, pointing at the
  service in `scripts/file-scanner` (ClamAV, adapter, Caddy; see its README). The adapter was checked against a
  real clamd; the official signature download needs that machine's network.

## Acceptance criteria (tested in `convex/applicantBrief.test.ts`)

Text PDF → source-backed brief; scanned image → reviewable results; unreadable content flagged; several
files → one applicant; ambiguous people unresolved until reviewed; references never become the applicant's
contact; duplicate uploads and retries create no duplicate records or charges; confirmed values preserved;
conflicts visible; applicants without a resume use the same flow; unsupported and sensitive files take their
paths; other roles and other companies are refused; role review uses evidence states with no score;
preparing and drafting send nothing; sending uses the existing workflow; processing survives navigation and
a stuck read is recovered by the sweep; Drive files are fetched once, refused with reasons, and nothing is read
before Prepare; a file with malware is never read or charged and one whose check failed waits. Word in Chat is
tested in `convex/chat.test.ts`, the scanner service in `scripts/file-scanner/server.test.mjs`.

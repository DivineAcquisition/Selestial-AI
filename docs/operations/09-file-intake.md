# File intake: one pipeline for every upload

Code:

- `convex/lib/files/intake.ts`: policies, signatures, statuses, serving.
- `convex/fileChecks.ts`: inspection, scanner, sweep, staff overview.
- `src/components/app/file-check.tsx`: what a person sees.

Tests: `convex/fileIntake.test.ts`.

## What happens to an upload

1. **Declared type and size, at once.** Each path keeps its own stricter rules. On top of them, the shared
   policy refuses:
   - types a browser would run or render as a page, on every path: HTML, SVG, XML, scripts and programs;
   - anything outside the path's policy;
   - empty files and oversized files.
2. **Recorded as "Checking file".** A `fileChecks` row is written in the same transaction that keeps the
   file. It holds:
   - the declared type, size and hash;
   - the path it came through (`source`);
   - whether a link holder uploaded it (`fromLink`).
3. **Inspected.** The first 512 bytes are read and compared with the declared type:
   - a file that is not what it says is **quarantined** (`rejected`), for example an SVG or HTML page
     uploaded as a PNG or CSV;
   - then the scanner runs, if one is configured.
4. **Status.**

   | Status | Shown as | Served? |
   |---|---|---|
   | `checking` | We're checking your document | **Held** until the check finishes (usually seconds) |
   | `not_scanned` | Ready (hover: "not scanned") | Yes |
   | `clean` | Ready | Yes |
   | `scan_failed` | We couldn't finish checking this document | **Held**, with "Try the check again" and "Upload it again" |
   | `rejected` | Not accepted: the file isn't the type it says | **No** |
   | `infected` | Not accepted: the virus check flagged it | **No** |
   | `missing` | Not accepted: the file didn't arrive | **No** |

   The owner chose this "strict, staged" policy on December 12, 2026. Before it, `checking` and `scan_failed`
   files were served.

   - A failed scan is tried again 3 times (after 1, 4 and 10 minutes), held meanwhile, before it is recorded
     `scan_failed`.
   - `fileChecks.retry` lets a member of the company that keeps the file start the check again. It is
     rate-limited to 10 per 10 minutes per company.

   No status says "safe". `clean` is recorded only when a configured scanner answers `clean`.

## Upload paths covered

| Path | Policy | From a link? |
|---|---|---|
| Visit photos (cleaner portal / My Work) | photo | yes |
| Quality link: photos | photo | yes |
| Quality link: files | case_file | yes |
| Walkthrough (assessment) link photos | photo | yes |
| Applicant files | document | yes |
| Cleaner requirement files (W-9, insurance…) | document | yes |
| Cleaner profile photo | web_image | no |
| Booking page images | web_image | no |
| Marketing media | marketing_media | no |
| Marketing research files | document | no |
| Agreement files | document | no |
| Expense receipts | document | no |
| Chat uploads (a generic `application/octet-stream` type is taken here only, and only if the bytes are a known kind) | any_attachment | no |
| Help & Support attachments | any_attachment | no |
| Texting evidence | document | no |
| Data migration files | data_import | no |
| Email attachments received on a company's business email (`emailInbound.attachmentDone`, source `email.attachment`) | document (the receiving side already takes only PDF, images, text, CSV, Word and Excel up to 10 MB) | yes: sent from outside the workspace |
| Applicant Brief imports (`applicantBriefs.ts`) | own pipeline, same scanner | no |
| Company Knowledge uploads (`knowledgeSources.ts`) | knowledge (recordings excepted: never opened by Selestial, fetched by the transcription provider by link) | no |

Applicant Brief (added on `main` alongside this work) checks its files in its own reader
(`convex/applicantReading.ts`, `docs/recruiter/12-applicant-brief.md`): the same malware scanner, its own
content checks and statuses, and signed, expiring file addresses. It does not write a `fileChecks` record.

**Company Knowledge (December 12, 2026).** A Knowledge upload used to be read the moment it arrived: no check
record, no virus check, and the kept original was handed out as a lasting storage address. Now
(`convex/knowledgeClearance.test.ts`):

- `addUpload` admits every non-recording file through `admitFile` with the `knowledge` policy. A web page or
  any other active type is refused at once, as on every other path; saved as PDF or text it reads the same.
- `extract` reads nothing until `clearance()` (in `lib/files/intake.ts`) is `cleared`: a scanner verdict of
  `clean`, or `not_scanned` with matching bytes while no scan is required. It looks again every 20 seconds
  while the check runs and gives up after 30 minutes. `rejected`, `infected`, `missing` and `scan_failed`
  stop the source with the reason and nothing is read, charged or sent to a model.
- `confirmReading` checks clearance again before any credit is reserved.
- The original opens only through a signed `/knowledge-files/` address that expires within 40 minutes. The
  route checks the source again on every request, so removing the source or quarantining the file stops it at
  once. Without `ACTION_LINK_SECRET` and `CONVEX_SITE_URL` no link is offered.
- A Knowledge source stored before this change has no check record ("unchecked") and is read as before.

**Fixed along the way:**

- **Quality link uploads.** The type check read the type the page *said* it sent, and that type was stored
  and served. Both now use the type that was stored.
- **Walkthrough photos and cleaner profile photos.** They took any storage id without checking it was a
  fresh upload kept by no other record. Replacing a profile photo could then delete another record's file.
  Both now use `freshUpload`.
- **Booking page images.** They now refuse a file any other record keeps.

**Not covered:**

- Signed agreement copies fetched from the e-signature provider. They are not uploads, but they are not
  inspected either.
- Files stored before December 6, 2026. They have no check record. They are served as before and shown
  with no status.

## Serving

- **Every read is held to the policy.**
  - `ctx.storage.getUrl` calls in queries and mutations go through `fileUrl`, or through `fileView`, which also
    says why a file is held.
  - Actions that read a file's bytes go through `readStoredFile` (`convex/lib/files/read.ts`). This covers
    sending a file to a model or a provider, or copying it to someone's Drive.
  - A reader that finds a file still `checking` runs that first check itself, once, instead of reading an
    unchecked file.
  - A background reader that still finds the file held waits for it and tries again in 2 minutes: migration
    imports, agreement files, receipts and Knowledge.
- **Paths covered by readStoredFile:**
  - Chat attachments, agent chat pictures and documents, and photo and video review;
  - creative media sources (before any credit is held);
  - migration imports, agreement text extraction, receipt reading, applicant documents;
  - Knowledge files and recordings, and the Google Drive upload.
- **Exempt reads:**
  - the inspection itself, and the first-bytes checks of texting evidence and support attachments, which read a
    file to judge it, not to use it;
  - the rehearsal marker, which Selestial writes itself.
- **Company Knowledge uploads are now recorded too** (`admitFile`, policy `knowledge`, with its type rules and the signature check).
  - A web page is refused at upload, and a file whose bytes aren't the type it was declared as is rejected.
  - Recordings are never admitted or opened by Selestial; ElevenLabs fetches them by a short-lived link.
  - The kept original's link (`originalUrl`) is a signed address, given only once the file is cleared.
- **Files stored before intake existed** have no record and stay served.
  - `fileChecks.checkLegacy` gives them a background type check, started by a staff admin with
    `fileChecks.startLegacyCheck`.
  - It walks stored files a page at a time and skips anything stored in the last 3 hours.
  - It checks only files with an upload type. Generic types and Selestial's own outputs (JSON, audio) are left
    alone.
  - A file whose bytes aren't what its type says is held (`rejected`, policy `legacy`). Every other file is
    recorded `not_scanned`.
  - A held legacy file is **never deleted**: staff review it from the overview.
  - This has not been run on production.
- **The signed routes refuse them too, and never render active content.** `/photos/`, `/quality-files/` and
  `/texting-evidence/` answer 404 for a quarantined file. They answer through `fileResponse`:
  - only raster images, PDFs and video open inline;
  - everything else downloads as `application/octet-stream`;
  - every response is sent with `nosniff`, a sandboxing CSP and no referrer.

  `/support-files/` already did this, and it now checks quarantine as well. Before this, `/photos/` sent
  whatever type was stored with no CSP, so an SVG uploaded as a photo could run script on the backend's
  site domain.

## Who can see link uploads

Files uploaded by link holders (cleaners, applicants, customers on a walkthrough or Quality link) are seen
only by signed-in members of that company who are allowed to see that record. They are never shown back
on a public page, or to another link holder.

**Remaining gap.** Several reads still hand out Convex's permanent file address instead of an expiring
signed one (Company Knowledge's "original file" link, from `main`, is one more):

- applicant files;
- requirement files;
- walkthrough photos;
- agreement files;
- receipts;
- data exports.

These addresses are unguessable, but they do not expire, so one that is forwarded keeps working. Moving
these reads to signed, expiring routes like `/photos/` is the next step.

## Turning on a scanner

There is one scanner for every upload path, shared with Applicant Brief: the ClamAV service in
`scripts/file-scanner` (its README says how to run it on a machine you control), reached with:

| Setting (on the backend) | Value |
|---|---|
| `FILE_SCAN_URL` | `https://<your scanner>/scan` (HTTPS only) |
| `FILE_SCAN_TOKEN` | The scanner's token |

The client is `convex/lib/recruiter/fileScan.ts`. Only an explicit verdict counts: a non-2xx answer, a
timeout, or an answer without `clean: true/false` records `scan_failed`, never `clean`. Running the scanner
is an owner decision; whether it is set on production was not checked in this work (setting names alone
prove nothing).

`FILE_SCAN_REQUIRED=on` (backend) makes a scanner verdict mandatory where a path honours it (Company Knowledge
today): with no scanner, or no verdict, such files are not read at all, and pasted text remains the way in.
It is off by default so nothing changes until the operator decides. Turn it on, with the scanner set, before
unrestricted public signup.

## Retention and retries

`fileChecks.sweep` runs hourly. It:

- deletes the contents of quarantined files after 30 days, keeping the record. Legacy files the type check
  held are never deleted;
- re-runs inspections stuck in `checking` for over 15 minutes.

## Staff view

`api.fileChecks.overview` (staff only) gives:

- counts by status for the last 7 days;
- the newest quarantined and held (`scan_failed`) files, with their source, declared type, detected type and
  reason, and whether each is a legacy file. File contents are never shown.

Staff › Reliability (`/staff/reliability`, `src/components/staff/reliability.tsx`) shows it: whether a scanner
is set up, the week's counts, and each held or refused file with why. It never shows an address to open a
file. "Check older files" starts the legacy type check (`fileChecks.startLegacyCheck`, admins only; safe to
start again).

## Email attachments

An attachment someone emails to a company's business address is kept only if the receiving side allows its
type and size (`convex/emailInbound.ts`). It is then admitted like an upload, as `document`, from outside the
workspace:

- while its check runs, the Inbox shows "(checking…)" beside its name and `managedEmail.openAttachment` gives
  no address;
- a file whose bytes aren't the type it says is quarantined: the Inbox shows "(not accepted)" and it never opens;
- a file intake refuses outright (its type isn't one uploads take) is deleted at once and shown as "not kept".

Attachments kept before this change have no record and are served as legacy files until the legacy check reaches
them. Test: `convex/managedEmail.test.ts`, "holds an emailed attachment until its contents are checked".

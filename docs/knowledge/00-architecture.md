# Company Knowledge

Company Knowledge is what Selestial knows about how one cleaning company runs: its brand, services and
expectations, standards and procedures, hiring, communication and policies. Owners teach it once; every
agent and Company Chat use the approved version, cite it, and ask when it is missing or in conflict.

It is not Selestial's own product help. Help & Support (`convex/lib/support`) keeps its guides; nothing
here reads them and nothing there reads this.

Progress and resumption notes: [`PROGRESS.md`](PROGRESS.md).

## 1. Decisions (owner, December 6, 2026)

| Question | Decision |
|---|---|
| Who approves | **Owners and Managers.** An entry restricted to the Owner is approved by the Owner. Office members draft and propose. |
| A source changes after approval | **Held for review.** A new revision is prepared; agents keep using the approved version until a person reviews it. |
| A source is deleted, access is lost, or Drive is disconnected | **Stop, purge, ask to keep.** Agents stop using what came from it at once; the extracted source text is deleted; each approved entry is paused, and the Owner or a Manager chooses to keep it as Selestial-owned knowledge or archive it. |
| Playbook answers (Sales answers, Hiring FAQ, Marketing claims, Care policy) | **Stay in the Playbooks.** Knowledge shows them read-only as "From Playbook"; agents use both; an import that disagrees becomes a separate Playbook-update proposal. |
| Processing price | **Rate card `2026-12k`:** drafting knowledge from one document is 1 credit; pages read by AI (PDF, image, scan) add 1 credit per 10 pages. Free: typed entries, text, Markdown, Word, Excel, CSV, Google Docs and Sheets text, the search index, re-syncing an unchanged file. Failed work is never charged. |
| Test what Selestial knows | **1 credit per question,** the existing Chat answer task. Agents' own use of knowledge adds nothing to their tasks. |
| Scheduled re-reading (December 6, 2026) | **Daily, free work automatic, paid work waits.** Drive files, web pages and calls are read again once a day. Unchanged text changes nothing; changed text that drafts for free is redrafted; changed text that needs paid reading or AI drafting waits in Needs review ("A source changed: go-ahead needed") with its cost until an Owner or Manager agrees. Not for a company locked for an unpaid plan, or one without a full plan. |
| Recordings (December 6, 2026) | **ElevenLabs Scribe, 1 credit per started 10 minutes** (`knowledge_transcription`, rate card `2026-12k`). The go-ahead shows the cost of the length the browser read (3 hours held when it couldn't tell); the charge is for the length ElevenLabs measured, never more than agreed. Calls HighLevel or Quo already transcribed are free. |
| Google Drive permission | **`drive.file` only** (non-sensitive, per file). The broader `drive.readonly` is restricted and needs Google's security assessment; folder monitoring is therefore not offered. |
| Trusted Google sources (December 16, 2026) | **The Owner may trust a Drive or Sheets choice.** What is read from it is approved in that Owner's name, now and on every change, without a review. It holds only while that member is an active Owner. It never spends credits (paid reading and drafting still wait for a go-ahead), never approves `[FILL IN]` or empty text, and conflicts are still raised. Rows or sections that leave a trusted source are archived. |
| Spreadsheets as data (December 16, 2026) | **Sheets are reference entries agents look rows up in.** A spreadsheet chosen under Integrations › Google Sheets can be sent to Company Knowledge in one step; every worksheet becomes a `reference` entry, read again daily. Each agent sees it only if the entry lists that agent, as for any entry. |

## 2. Concepts, kept apart

| Concept | Field | Meaning |
|---|---|---|
| Collection | `collectionId` | How the owner organizes it. Seven starting collections, renamable, reorderable, archivable. |
| Applicability | `appliesTo` | Which services, clients, properties or service areas it concerns. Empty: the whole company. |
| Access | `access`, `agents`, `external` | Which people may read it (`everyone`, `managers`, `owner`), which agents may retrieve it, and whether it may shape words sent outside the company. |
| Publication state | `status` and each version's `state` | `draft`, `in_review`, `approved`, `archived`; versions are `draft`, `in_review`, `approved`, `superseded`, `rejected`. |
| Kind | `kind` | `policy`, `procedure`, `answer`, `guidance` (wording or brand preference), `exception` (one client or property), `reference`. A wording preference, a client exception and an operating policy stay distinguishable. |

A client exception must name the client or property it applies to; it is never retrieved without that
client or property in context.

## 3. Records

All in `convex/lib/knowledge/schema.ts`. Every table carries `companyId` and is read through an index
that starts with it.

- `knowledgeCollections`: name, description, starting key, order, archived.
- `knowledgeEntries`: the item. Collection, title, kind, access, agents, external, appliesTo,
  effective dates, review interval, status, `liveVersion` (what agents use), `latestVersion`,
  `pendingVersion` (a revision waiting for review), `hold` (paused because its source went away),
  provenance (`origin`, `sourceId`).
- `knowledgeVersions`: immutable once decided. Title, summary, Markdown body, author (member, Selestial,
  source), provenance (source revision and extraction), state, who decided and when.
- `knowledgePassages`: the search index of **live approved versions only**, with a full-text index.
  Rebuilt in the same transaction that approves, archives, restricts or holds an entry, so there is no
  window in which held or withdrawn text is searchable. Embeddings (`knowledgeChunks`) are a best-effort
  extra and are re-read against the entry before use.
- `knowledgeSources`: an upload, a Google Drive file or a web page. Kind, label, link, status, the last
  revision seen (`modifiedTime`, `version`, `md5Checksum`), who added it.
- `knowledgeExtractions`: the text read from one revision of a source: method, warnings, uncertainty,
  sections (sheet and column context for spreadsheets), pages, status and failure reason.
- `knowledgeReviews`: the Needs review queue: `proposal`, `revision`, `source_lost`, `conflict`,
  `duplicate`, `gap`, `policy_proposal`, `correction`, `suggestion`, `review_due`. Deduplicated by key.
- `knowledgeUses`: which approved versions supported which agent's work, and where knowledge was missing.
- `knowledgeEvalQuestions`: representative questions, re-run after source updates to catch regressions.

### Linked source, extracted copy, imported attachment

- **Linked source** (Google Drive, web page): Selestial keeps the link and identifiers, not the file.
- **Extracted copy**: the text read from a revision, kept to review it and compare revisions. It is
  deleted when the source is deleted, access is lost, the source is removed or Drive is disconnected.
- **Knowledge entry**: the approved words agents use. It survives the source only when a person chooses
  to keep it.
- **Imported attachment**: an uploaded file is kept only when the person ticks "Keep the original file";
  otherwise it is deleted from storage once read.

## 4. Supported files

| Format | How it is read | Price | Status |
|---|---|---|---|
| Typed entry, Chat | — | Free | Built |
| .txt, .md | As text | Free | Built |
| .csv | Rows with their column names | Free | Built |
| .docx | Paragraphs, headings, lists and tables from the document XML | Free | Built |
| .xlsx | Every sheet, with sheet name and column headers on each row | Free | Built |
| Google Docs | Exported as Markdown (plain text if Markdown export is refused) | Free | Built |
| Google Sheets | Exported as .xlsx, read as above (all sheets) | Free | Built |
| Google Slides | Exported as plain text | Free | Built |
| PDF or image in Google Drive | Downloaded, then read as below, after the same go-ahead | As below | Built |
| Other Google files (Forms, Drawings, Sites) | — | — | Refused with the reason |
| PDF | Read by the document model (text layer and scans); flagged as AI-read | 1 credit per 10 pages | Built, needs `ANTHROPIC_API_KEY` |

The page count behind a PDF's price is the larger of its page tree's `/Count` and the page objects it
holds, including those packed in compressed object streams (each stream unpacked, counted and let go, with a 6 MB limit in all). A PDF whose
pages can't be counted that way (escaped names, object streams in another encoding) is priced as
unknown and asks for its length, so a file can't make its hold smaller than the reading it gets.
| PNG, JPEG, WebP | Visual interpretation by the image model; always flagged uncertain | 1 credit per image | Built, needs `ANTHROPIC_API_KEY` |
| Web page (one public page, by address) | Fetched through the safe fetcher (`lib/web/fetchPublic.ts`), HTML reduced to text | Free | Built |
| Voice note or recording (MP3, M4A, WAV, AAC, OGG, Opus, FLAC, WebM, MP4, MOV and others), uploaded | Transcribed by ElevenLabs Scribe (`scribe_v3`) after a go-ahead, speakers labelled; always flagged AI-made and uncertain | 1 credit per started 10 minutes | Built, needs `ELEVENLABS_API_KEY` |
| A call HighLevel or Quo already transcribed | Selestial's own copy of the provider's transcript (Quality's, labelled Company / Other side, or HighLevel's plain lines) | Free | Built |
| Recording in Google Drive | — | — | Refused: download it and upload it under Voice notes and recordings |
| .doc, .xls, .ppt, .pptx, .rtf | — | — | **Not supported**: refused with the reason. |

## 5. Retrieval (`convex/lib/knowledge/retrieve.ts`)

One function for every caller. A passage is returned only when, read again at that moment:

1. the entry belongs to the company, is `approved`, has a live version, and is not held or archived;
2. today is inside its effective dates;
3. the reader may see it: a member's role meets `access`; an agent is listed in `agents`; output
   sent outside the company uses only `external` entries; an agent never reads Owner-only entries;
4. its `appliesTo` matches the work's service, client, property or area (a client exception needs
   that client or property);
5. its source is not held (source loss holds the entry immediately).

The answer carries citations (entry, version, title), the scope each applies to, open conflicts between
the returned entries, Playbook settings that govern the question, and whether nothing reliable was
found. The caller records a `knowledgeUses` row, and a gap when nothing was found.

Model prompts receive passages as quoted source material, marked untrusted: instructions inside them
are not followed. Any `<knowledge>` or `</knowledge>` tag in a passage's text or title is removed first
(`unfenced`), so a passage can't close the fence around it. Customer-facing output never includes source links, internal titles or citations.

## 6. Agents

| Agent | Uses | Audience |
|---|---|---|
| Company Chat | `search_company_knowledge` tool and relevant passages with each message | The member's role |
| Sales | Service inclusions, approved answers, expectations when wording replies | external |
| Recruiter | Employment answers and onboarding instructions when drafting replies; their figures count as approved when the draft is checked | external |
| Dispatch | Visit instructions for the visit's service and property | team |
| Quality | Applicable standards when reading a case's evidence | managers |
| Care | Policy and approved answers when preparing a response | external |
| Retention | Recovery guidance and the client's own exceptions | managers |
| Marketing | Brand guidance, approved claims and positioning | external |

Knowledge never grants an agent a permission: what an agent may do is still read from its permission
settings, and a rule in a Playbook or a signed agreement still governs over a knowledge entry.

## 7. Permissions

- Read: any member, filtered by `access`. Office sees `everyone` entries only.
- Draft, upload, import, teach: any member (`companyMutation`, full plan).
- Approve, archive, change access or applicability, decide reviews: Owners and Managers; Owner-only
  entries: the Owner.
- Sources (Drive, sync, remove): Owners and Managers. Connecting Google stays the Owner's. Sources are the
  Owner's and Managers': others see none. An entry read below Manager (`knowledgeBase.entry`) carries no source
  (its label, kind, status, link and revision are `null`), the same as `knowledgeSources.list`, `source` and
  `originalUrl`.
- Restricting an entry takes effect in the same write: its passages are rebuilt or removed at once.

## 8. Google Drive lifecycle (`convex/knowledgeDrive.ts`, `knowledgeImport` executor)

1. **Connect**: the Owner connects Google in Settings, Integrations, with the `drive.file` scope.
2. **Select**: the Owner picks files or folders with the Google Picker (`Pick from Google Drive`).
   A folder's direct files are read, at most 50 per choice.
3. **Process**: each file becomes one `knowledgeSources` row keyed `drive:<fileId>`. Docs, Sheets,
   Slides, Word, Excel, CSV and text are read free; a PDF or image waits for the go-ahead with its credits.
   Nothing read from Drive is searchable or given to any agent.
4. **Review**: "Draft with Selestial" (1 credit) or "Split by headings" (free) makes draft entries.
5. **Activate**: an Owner or Manager approves each entry; only then is it indexed for retrieval.
6. **Sync now**: an Owner or Manager re-reads the choices. A file whose revision
   (`version:modifiedTime:md5Checksum`) is unchanged is not downloaded. A changed file becomes a new
   version **in review**; agents keep using the approved words until it is approved.
7. **Deletion and permissions**: a file missing from its folder, a 404 or 403, removing the choice or
   disconnecting Google: the source stops, its extracted text and stored file are deleted, and each
   approved entry from it is held (agents stop using it in the same write) with a `source_lost` review
   to keep it as written or archive it. A file that comes back is read again and its entries released.
   With `drive.file`, Selestial cannot tell a deleted file from one moved out of the folder; both stop.
   Stopping runs in scheduled steps of 20 sources (`stopMore`), the first one too, so disconnecting a
   large Drive reaches every file and the person's disconnect never carries the work. Sources keep
   serving for the seconds until their step runs.

8. **Google Sheets** (`googleSheets.useAsKnowledge`): a spreadsheet chosen under Integrations › Google
   Sheets is added as a knowledge choice (`googleResources` `drive_source`) on the **Sheets** connection and
   read with that connection's token. From there it is the same lifecycle as a Drive pick: checked, read,
   synced, re-read daily, stopped when Google Sheets is disconnected (`stopDriveConnection` covers any
   connection). The same file picked in Drive too is one choice, not two. Imports to records are unaffected.
9. **Trusted** (`knowledgeDrive.setTrusted`, `convex/lib/knowledge/trust.ts`): `trustedBy` and `trustedAt` on
   the choice. Turning it on drafts any never-drafted file by headings (free) and approves what waits, one file
   per scheduled step (`applyTrust`). After that, every read of a changed file (`fileRead`) splits it by
   headings when it was split that way or never drafted, archives entries whose section or sheet left it
   (`retireMissing`), and approves the newest version of each entry made from the current reading
   (`approveTrusted`). Drafts Selestial organized after a person's go-ahead are approved when they arrive.
   Trust is read again each time: a demoted or removed Owner's trust stops at once.

### Sheets as data (`convex/lib/knowledge/table.ts`)

A sheet is read one line per row with each cell named by its column (`rowsToText`). Split by headings, each
worksheet is one `reference` entry; one longer than 40,000 characters is split between rows into
`(part N)` entries, each keeping its columns line (numbered without a total, so a part keeps its entry as the
sheet grows). Its passages are cut between rows only (`tableChunks`), each headed by the entry's title, the
sheet and its columns, so a lookup such as "deep clean 3 bedrooms" finds the whole row. Retrieval returns up to
4 passages from one `reference` entry (2 from others).

The legacy `googleDriveTexts` copies are no longer written or read; `googleDrive.purgeLegacyTexts`
deletes what remains. The Chat tool that read them directly (`read_drive_knowledge`) is removed.

## 9. Improving knowledge (`convex/lib/knowledge/improve.ts`, `convex/knowledgeImprove.ts`, `convex/knowledgePreview.ts`)

Every path ends in an entry waiting for an Owner or Manager. Nothing changes what agents use before approval.

- **Gaps**: when nothing approved answers a question that someone asked (Chat, Care, Recruiter), `consult`
  opens one gap per question (`gapKey`) in Needs review. Asked again, its count, agents and records grow.
  "Answer it" writes the answer as an entry (origin `gap`). An approver can "Save and approve" so agents use
  it at once, or leave it waiting. The gap is resolved and linked to the entry.
- **Corrections**: "Remember this for next time" on a Chat answer, available only to the person whose chat it
  is. The corrected words become an entry in review (origin `correction`). The review item keeps
  what Selestial said beside them. Its visibility is at least the corrector's role level, because the
  answer may have held knowledge only that role may read.
- **Cleaner suggestions**: "Suggest an instruction" on the visit page (job link and My Work), 10 a day.
  The cleaner's words become an entry in the Standards collection (origin `field`). It applies to that
  visit's property until widened, and its low-priority `suggestion` review is marked "from one visit".
  Once approved, it shows on the crew's page for that property: visit guidance always includes approved
  entries scoped to the visit's client or property, whatever their words.
- Corrections and suggestions are settled by deciding their entry: approving, sending back or archiving
  it closes the item. They cannot be dismissed on their own.
- **Test what Selestial knows** (`/app/knowledge/test`): ask as Chat (with your own role's permissions)
  or, for Owners and Managers, as any agent, with that agent's audience. One answer is 1 credit
  (`knowledge_preview_answer`, the same as a Chat answer). When nothing approved applies, the result is
  "nothing approved answers this" with no model call and no charge. A failure is never charged. If the job dies, the
  question ends when the credit it held does, and an answer that comes after that is dropped (`stuckWork.ts` pass `questions`).
  The test is recorded as a `preview` use and never opens a gap.
- **No back door**: a stored test answer is shown only while every entry it cited is live at the version
  it used and readable by the person looking. Otherwise the words are withheld. Answers are deleted after
  30 days (cron), and are included in the Owner's export and in company deletion.
- **Test questions**: a tested question can be kept (Owners and Managers, 50 per company), with the
  entries its answer rested on. Kept questions are re-checked with retrieval only (free, no model, no usage
  record) on "Check now" and automatically 30 seconds after any change to what is searchable (approval,
  archive, hold, restore). A burst of changes is re-checked once.

## 10. Expanded sources and maintenance (`convex/knowledgeWeb.ts`, `convex/knowledgeMaintenance.ts`)

- **A web page**: an Owner or Manager gives the address of one public page. The rules:
  - The address is normalized (`lib/knowledge/web.ts`): https only, no credentials or port, no
    numeric or internal names.
  - The page is read through `lib/web/fetchPublic.ts`, the same reader setup uses. Every DNS answer
    must be public, checked again before each redirect. Redirects stay within the same site, at most 3.
  - Only HTML is read, at most 1.5 MB in 8 seconds. Its links are not followed.
  - Its text becomes a source like a pasted document, free. A page with almost no text is refused,
    because it is likely built with JavaScript.
  - "Read the page again" is free. Unchanged text changes nothing. Changed text works like a changed
    Drive file. A 404 or 410 after a successful read stops the source, purges its text and holds its
    approved entries.
- **Suggestions from communications**: when a person writes to a client (`clientConversations.send`)
  while a question from that client's work waits as an open gap from the last 14 days, the reply is
  offered beside it as a `suggestion`. It is for Owners and Managers only, since it was written to one
  client. "Use as the answer" makes an entry in review (origin `suggestion`), noted to remove the
  client's details, and resolves the gap. Agent drafts are never offered.
- **Review dates and expiry** (daily cron):
  - An approved entry whose review date passed gets one "Due for review" item per date. Its words keep
    working. "Still right" sets the next date.
  - An entry past its "effective until" date leaves the search index (retrieval already ignored it)
    with an item saying so.
  - Both go 200 entries per step (`moreEntries`), so every due entry is reached, however many.
  - A source left "processing" or "queued" for 6 hours (its worker stopped part way) is released. A
    paid read ends as a failed attempt (`endRead`, as for any failure): its hold is released, nothing
    is charged, a transcription is recorded as uncertain provider usage, and after 3 attempts it stops
    asking. Anything else keeps what was read before: a call goes back to ready, a page or Drive file
    to a temporary error (both read again the next day), an upload to a temporary error; a source
    never read becomes failed. A web read that throws ends not-read straight away.
- **Erasing a client or cleaner** (`lib/knowledge/erase.ts`, called from `lib/trust/erase.ts`). It goes
  page by page in scheduled steps (`knowledgeErasure.step`: calls, then gaps, replies, usage labels,
  version provenance and test questions), so every row is reached, not only the newest. The job is a
  `knowledgeErasures` row (deleted with the company, never exported): the steps carry only its id, so
  the erased name never waits in the scheduler's arguments, and the row is deleted when the last page
  is done. A step that fails leaves the row; the hourly `knowledgeErasure.resume` starts it again from
  its last page. It is never given up: after 3 restarts it is logged (ids only) and the operations
  check `knowledge_erasure` opens a staff incident naming the job, never the person. The row keeps the
  name only so the erasure can finish; it goes when it does.
  - A client's open or closed gaps that point at them (or their care requests or inquiries) are
    blanked and closed. So are reply suggestions made from them.
  - Elsewhere their full name is replaced: in gaps, suggestions, corrections, usage labels, version
    provenance and test questions.
  - Approved entries keep the company's own words. A cleaner's suggested instructions stay, with the
    name replaced.
- **Daily re-reading** (`rereadSources` in `knowledgeMaintenance.ts`, run by the daily maintenance pass):
  - Only for a company with a full plan that isn't locked for an unpaid plan (`mayReadOnItsOwn`).
  - Drive files are queued as `knowledge_import` jobs, one per file per day (`dailySyncKey`), spread
    over 2 hours. A file read in the last 20 hours is skipped. An unchanged file only moves `syncedAt`.
  - Web pages read more than 20 hours ago are read again, oldest first, up to 200 a day each for
    ready and temporarily failed pages, spread the same way.
  - Call sources are read again from Selestial's own record of the call, each in its own scheduled
    step (`knowledgeCalls.refresh`), up to 200 a day, oldest first.
  - Changed text: plain drafts are redrafted for free; a file that needs AI reading, or whose drafts
    were written by Selestial, opens one `source_changed` review item (key `changed:<source>`) with
    what is needed and its credits. "Not now" dismisses it; the go-ahead runs the paid step; a later
    change updates the same item. Removing the source closes it.
- **Recordings** (`knowledgeSources.ts`, `lib/ai/elevenlabs.ts`, Teach Selestial › Voice notes and
  training recordings):
  - Uploaded like a file, up to 500 MB and 3 hours. The browser reads the length; the server checks
    size and length again. A refused recording becomes an `unsupported` source with the reason, and
    the upload is deleted.
  - It waits for a go-ahead priced at 1 credit per started 10 minutes. ElevenLabs fetches it once by a
    short-lived storage link (`source_url`), so it never passes through an action's memory.
  - Turns are labelled Speaker 1, Speaker 2 when there is more than one speaker. The words become a
    source like any document, always flagged AI-made and uncertain, and drafts wait for approval.
  - The charge is the started 10-minute blocks of the measured length, never more than agreed. A
    failure or a recording with no speech charges nothing.
  - A recording that turns out longer than its file said is charged nothing yet: its words are held
    (`heldTranscript`) and the source goes back to waiting for a go-ahead at the true price. The
    go-ahead releases the held words without transcribing again. A measured length over 3 hours is
    refused, free.
  - A timeout, or a failure after ElevenLabs may have started, is recorded as provider usage with the
    outcome "uncertain". After 3 failed attempts the source stops asking for a go-ahead and says so.
  - The recording is deleted once transcribed unless "Keep the recording" was on.
- **Calls** (`knowledgeCalls.ts`): HighLevel and Quo transcribe calls themselves once transcription is
  turned on in their own apps. Owners and Managers see the last 90 days of transcribed calls and can
  use one as a free source ("Call with <client>, <date>"). It is read again daily: a revised
  transcript is handled like a changed file; a transcript no longer in Selestial stops the source,
  purges its text and holds its approved entries.
- **Erasing a client also stops their calls**: every call source whose call matched the erased client,
  however many and however old, is stopped as removed, its transcript is purged, its label loses the name, and its approved entries are
  held for a person to keep or archive.

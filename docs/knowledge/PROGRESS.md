# Company Knowledge: progress

Branch: `claude/company-knowledge-base-ah036i`. Architecture and decisions: [`00-architecture.md`](00-architecture.md).

## Phase 1: Audit and decisions (done, December 6, 2026)

Found before this work:
- `companyKnowledge` (proposed/confirmed/rejected free text, Owner-only confirm), used only by Company Chat
  (newest 60 pasted into every prompt, no citations), plus the `knowledgeChunks` embeddings index.
- Google Drive on `drive.file` with a working Picker (files only), encrypted tokens, a retry-safe job
  queue; Docs/Sheets/text only.
- Defects: unreviewed Drive text readable by Chat (`read_drive_knowledge`); removing a source or
  disconnecting left its text searchable; each refresh inserted duplicate proposals; no revision
  tracking; "Refresh" silently debounced for 10 minutes; exports of shared-drive files lacked
  `supportsAllDrives`.
- No agent read company knowledge. No PDF/Word/OCR/transcription extraction.

Decisions are in the architecture document, section 1.

## Phase 2: Core workspace (done)

Built:
- Records, retrieval and review queue in `convex/lib/knowledge/*`, `convex/knowledgeBase.ts`,
  `convex/knowledgeSources.ts` (uploads, paste, extraction, AI-read go-ahead, drafting, removal).
- Workspace at `/app/knowledge` (sidebar: Company › Library › Knowledge since December 9, 2026): All knowledge (called Library until then), Needs review, Agent usage,
  Sources, entry page with versions and approval, Teach Selestial (write, upload, paste, templates;
  Chat, web and voice explained), the support matrix.
- Rate card `2026-12k` with the three knowledge tasks.

Verified by tests: `convex/knowledgeBase.test.ts` (15), `convex/lib/knowledge/extract.test.ts` (10),
`src/components/app/knowledge/knowledge.test.tsx` (9), navigation tests; full suite 3,198 passed.

Not verified: AI drafting and PDF/image reading against the live model (needs `ANTHROPIC_API_KEY`);
the pages in a browser.

## Phase 3: Google Drive (done)

Built: the lifecycle in architecture section 8; `Sync now`; per-file revisions; held revisions;
stop-purge-hold on deletion, 403, removal and disconnect; PDFs in Drive wait for the go-ahead;
`read_drive_knowledge` removed; `googleDriveTexts` no longer written.

Verified by tests (`convex/knowledgeDrive.test.ts`, 6, with Google faked): the whole journey from a
folder with a Doc, a Sheet and a PDF through approval, unchanged and changed syncs, deletion, restore,
disconnect, a lost file, removing a choice, and Office being refused.

Open:
- `googleDrive.purgeLegacyTexts` and `knowledge.purgeLegacyChunks` must be run once after deploying
  (`npx convex run googleDrive:purgeLegacyTexts` and `npx convex run knowledge:purgeLegacyChunks`).
- Not verified against the real Google APIs or the Picker in a browser.

## Phase 4: Agents (done)

Built:
- One way in for everyone: `consult` in `convex/lib/knowledge/use.ts` retrieves with the reader's
  permissions, records the use (entry ids and versions, purpose, a link to the record; never the words),
  and opens or grows a gap in Needs review when nothing approved answers a question someone asked.
  `convex/knowledgeAgents.ts` exposes it to agents whose work runs in actions.
- Company Chat: `search_company_knowledge` (citations [K1], Playbook facts, conflicts, "nothing approved")
  and `propose_company_knowledge` (a draft the person opens and sends for approval). Chat's old Memory,
  its `knowledge` query and `decideKnowledge` are gone; old memory moves into Company Knowledge on first
  use and its old search copies are deleted (`knowledge.purgeLegacyChunks`). Company documents search
  now covers drafts only.
- Sales: approved knowledge reaches the reply wording; the wording check still refuses any figure the
  draft did not have.
- Recruiter: hiring knowledge reaches applicant replies; approved knowledge counts as approved text for
  the reply check; an unanswerable applicant question opens a blocking gap.
- Marketing: brand and service knowledge reaches drafts and plans, adding no claims.
- Quality: approved standards are given to the reader as context, marked "not evidence".
- Retention: guidance that applies is added to the recovery case once, for the person handling it.
- Care: a general client question gets approved knowledge that may answer it on the care case, for the
  person replying; it is never sent to the client by itself. Nothing found opens a blocking gap.
- Dispatch: the cleaner's visit page (link and My Work) shows "Company standards for this visit", read
  live each time, so archived or restricted entries disappear at once. Recorded when the cleaner accepts.
- Hiring starter collection is now readable by everyone and usable externally by Recruiter and Chat.

Verified by tests: chat, ai, knowledgeBase, marketing, clientCare, dispatchCore, qualityAgent,
recruiterFindings, salesAgentSafety, retentionAgent; full suite 3,220 passed.

Limits:
- Sales sends customer questions to a person, so knowledge only shapes automated wording.
- Care, Retention and Quality give knowledge to people or as context; they never send it on their own.
- Not verified against the live model.

## Phase 5: Improvement (done)

Built (architecture section 9):
- Gaps answered inline in Needs review ("Answer it", then "Save and approve" or "Save for approval").
- "Remember this for next time" on Chat answers: a correction in review, beside what Selestial said.
- "Suggest an instruction" on the cleaner's visit page (job link and My Work): a low-priority suggestion,
  scoped to that property, shown to the crew there once approved.
- Test what Selestial knows at `/app/knowledge/test`, linked from the workspace header: 1 credit per
  answer, free when nothing approved applies, never charged on failure; stored answers withheld once their
  knowledge changes or is restricted, deleted after 30 days.
- Kept test questions, re-checked for free on demand and after knowledge changes.

Verified by tests: `convex/knowledgePreview.test.ts` (6), `convex/knowledgeImprove.test.ts` (6, including
the cleaner's link journey to the crew page), `knowledge.test.tsx` (Test page), dispatchCore.

Not verified: the preview answer against the live model; the Chat correction form and the visit page's
suggestion card in a browser (no component test renders Chat's thread).

## Phase 6: Expanded sources and maintenance (done)

Built (architecture section 10):
- A web page as a source (Teach Selestial, "A web page"), with the safe reader now shared with setup
  (`lib/web/fetchPublic.ts`), and "Read the page again" on its source page.
- Suggestions from communications: a person's reply to a client offered beside that client's open
  question, for Owners and Managers, with "Use as the answer".
- Daily review-date and expiry sweep; "Still right" on Due for review items.
- Erasing a client blanks and closes the gaps and reply suggestions made from their words, and
  replaces their name in other knowledge records. Erasing a cleaner replaces their name.

Verified by tests: `convex/knowledgeWeb.test.ts` (5: address rules; read, draft and approve; unchanged,
changed and gone re-reads; private address, off-site redirect, non-HTML and script-only pages; Office
refused), `convex/knowledgeMaintenance.test.ts` (2), `clientConversations.test.ts` (reply suggestion; erasure blanks it and the gap),
`setupWebsite.test.ts` unchanged after the move.

Not verified: reading real websites (all network calls were faked); the pages in a browser.

## Phase 7: Daily re-reading, recordings and calls (done, December 6, 2026)

Decided by the Owner: daily re-reading; free work runs on its own, paid work waits for a go-ahead in
Needs review; recordings transcribed by ElevenLabs Scribe at 1 credit per started 10 minutes; calls
HighLevel or Quo already transcribed are free.

Built (architecture sections 1, 4 and 10):
- Daily re-reading of Drive files, web pages and calls, for companies with a full plan that aren't
  locked; `source_changed` review items ("Changed sources") with the go-ahead and its cost.
- Voice notes and training recordings: upload, go-ahead with the cost of the length, ElevenLabs Scribe
  (`lib/ai/elevenlabs.ts`, registry capability `transcribe`), charged for the measured length and never
  more than agreed; too big or too long refused with the upload deleted.
- Calls from HighLevel or Quo as free sources (`knowledgeCalls.ts`), read again daily; erasing the
  client on a call stops its source and purges the transcript.
- Rate card task `knowledge_transcription` (1 credit in `2026-12k`).

Verified by tests: `convex/knowledgeVoice.test.ts` (9: transcript shaping; go-ahead, failure free,
charged by length; capped at what was agreed; unknown length holds 3 hours and no speech is free;
over 3 hours refused and deleted; calls listed to managers only and used for free; no transcript
refused; revised and gone transcripts; erasure), the daily tests in `knowledgeDrive.test.ts` and
`knowledgeWeb.test.ts`.

Not verified: ElevenLabs was never called live (it is faked in tests); the request follows its API
reference as of December 6, 2026. The pages in a browser.

To turn on: set `ELEVENLABS_API_KEY` on the Convex deployment, and `BILLING_RATE_CARD=2026-12k` for
the knowledge prices to be charged.

Open:
- A recording in Google Drive is refused with a pointer to upload it; Drive recordings aren't
  transcribed.
- The go-ahead's length comes from the browser. A file the browser can't measure holds 3 hours (18
  credits) until the real length is known.

## Review fixes (December 6, 2026)

From the review of the merged knowledge base:
- PDF pages counted inside compressed object streams; a PDF that can't be counted is priced as unknown.
- A recording longer than its file said: words held, nothing charged, go-ahead at the true price
  releases them without transcribing again. Timeouts recorded as uncertain provider usage; 3 failed
  attempts stop the retries. A file's size is checked before it is read into memory.
- Erasure from Company Knowledge goes page by page through every row (`knowledgeErasure.step`).
- Drive stopping on disconnect or deselect goes 200 sources per step.
- Daily pass: review dates and expiry paged; calls re-read in their own steps; web pages and calls
  chosen oldest first by kind; sources stuck "processing" for 6 hours released.
- A web read that throws ends not-read. `<knowledge>` tags are stripped from passages given to models.

Verified by tests: `extract.test.ts` (hidden pages, other encodings, escapes, a decompression bomb),
`knowledgeVoice.test.ts` (held and released, over 3 hours, timeout metered and capped, 5,200 usage rows
erased), `knowledgeDrive.test.ts` (450 sources stopped), `knowledgeMaintenance.test.ts` (450 due
entries), `knowledgeWeb.test.ts` (a throwing reader, a stuck read released), `retrieve.test.ts`.

Open, for the Owner to decide: how long `knowledgeUses` rows are kept (they are kept indefinitely now).

## Second review fixes (December 6, 2026)

From the release-verification review of #233:
- Erasure: every call source with the erased client is stopped, in pages, however many sources the
  company has (it was the oldest 2,000). The job is a `knowledgeErasures` row; steps carry only its id;
  an hourly pass resumes a job whose step failed and logs it (ids only) after 3 restarts.
- Drive stopping: 20 sources per step, every step scheduled, so a disconnect never carries the work.
- PDF counting: object streams are counted one at a time with a 6 MB unpacking limit; an indirect
  `/Length` is no longer read as a number.
- Stuck sources: a paid read is released through the same path as any failure (attempt counted,
  transcription metered as uncertain); calls go back to ready; sources stuck "queued" are released too.
- Held words for a longer recording are deleted when it fails for good.
- The `<knowledge>` fence escapes its title, kind and scope attributes.
- From the re-review: an erasure that keeps failing opens a staff incident (`knowledge_erasure`) and is
  retried until it finishes; a released transcription whose words were already held isn't metered
  again; a stuck free read keeps an earlier reading that is still there.

Verified by tests: `knowledgeVoice.test.ts` (44 calls behind 2,100 other sources, the name absent from
the scheduler, a stalled job resumed, a stuck transcription released, a stuck call back to ready),
`extract.test.ts` (indirect `/Length`), `retrieve.test.ts` (scope escaped), `knowledgeDrive.test.ts`.

## Google Sheets as a source, trusted sources and sheet lookups (December 16, 2026)

- Sheets → Knowledge: `googleSheets.useAsKnowledge` (Owner) adds a chosen spreadsheet as a knowledge choice on
  the Sheets connection; the Integrations › Google Sheets card shows its knowledge status with "Use as
  knowledge", "Use without review" and "Stop using as knowledge". Sync now, the overview and the daily re-read
  cover Drive and Sheets choices (`knowledgeConnections`, `knowledgeChoices`).
- Trusted sources: `knowledgeDrive.setTrusted` (Owner, never support), `lib/knowledge/trust.ts`. The Company
  Knowledge Drive panel lists both kinds with a "Use without review" switch for the Owner.
- Sheet lookups: `lib/knowledge/table.ts` (row-aware passages, large sheets in parts); sheets become
  `reference` entries; up to 4 passages per reference entry in retrieval. `archiveEntry` may run as the system.

Verified by tests: `knowledgeSheets.test.ts` (sent from Sheets and read with its token, trusted rows live and
kept current, a daily re-read, parts archived when a sheet shrinks, untrusted and demoted-Owner changes wait,
disconnect stops it), `knowledgeDrive.test.ts` (a trusted folder: free drafts live, the PDF still waits,
`[FILL IN]` never approved), `lib/knowledge/table.test.ts`.

## How to resume

1. `npm ci`, then `npx vitest run convex/knowledge*.test.ts src/components/app/knowledge`.
2. Read the phase status above and the open items under each.

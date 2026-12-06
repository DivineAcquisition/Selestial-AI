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
- Workspace at `/app/knowledge` (sidebar: Company, "Knowledge"): Library, Needs review, Agent usage,
  Sources, entry page with versions and approval, Teach Selestial (write, upload, paste, templates;
  Chat, web and voice explained), the support matrix.
- Rate card `2026-12k` with the three knowledge tasks.

Verified by tests: `convex/knowledgeBase.test.ts` (15), `convex/lib/knowledge/extract.test.ts` (10),
`src/components/app/knowledge/knowledge.test.tsx` (9), navigation tests; full suite 3,198 passed.

Not verified: AI drafting and PDF/image reading against the live model (needs `ANTHROPIC_API_KEY`);
the pages in a browser.

## Phase 3: Google Drive (done, except scheduled sync)

Built: the lifecycle in architecture section 8; `Sync now`; per-file revisions; held revisions;
stop-purge-hold on deletion, 403, removal and disconnect; PDFs in Drive wait for the go-ahead;
`read_drive_knowledge` removed; `googleDriveTexts` no longer written.

Verified by tests (`convex/knowledgeDrive.test.ts`, 6, with Google faked): the whole journey from a
folder with a Doc, a Sheet and a PDF through approval, unchanged and changed syncs, deletion, restore,
disconnect, a lost file, removing a choice, and Office being refused.

Open:
- No scheduled sync: Drive is re-read only on "Sync now" or a new choice.
- `purgeLegacyTexts` exists but is not yet run for existing companies.
- Not verified against the real Google APIs or the Picker in a browser.

## Phase 4: Agents

Status: not started.

## Phase 5: Improvement

Status: not started.

## Phase 6: Expanded sources

Status: not started.

## How to resume

1. `npm ci`, then `npx vitest run convex/knowledge*.test.ts src/components/app/knowledge`.
2. Read the phase status above and the open items under each.

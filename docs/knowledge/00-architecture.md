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
| Google Drive permission | **`drive.file` only** (non-sensitive, per file). The broader `drive.readonly` is restricted and needs Google's security assessment; folder monitoring is therefore not offered. |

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
| PNG, JPEG, WebP | Visual interpretation by the image model; always flagged uncertain | 1 credit per image | Built, needs `ANTHROPIC_API_KEY` |
| Web page | Fetched through the safe fetcher, HTML reduced to headings and text | Free | Phase 6 |
| .doc, .xls, .ppt, .pptx, .rtf, audio, video | — | — | **Not supported**: refused with the reason. No transcription provider is connected. |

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
are not followed. Customer-facing output never includes source links, internal titles or citations.

## 6. Agents

| Agent | Uses | Audience |
|---|---|---|
| Company Chat | `search_company_knowledge` tool and relevant passages with each message | The member's role |
| Sales | Service inclusions, approved answers, expectations when wording replies | external |
| Recruiter | Employment answers and onboarding instructions when drafting replies | external, Recruiter-only entries |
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
- Sources (Drive, sync, remove): Owners and Managers. Connecting Google stays the Owner's.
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

The legacy `googleDriveTexts` copies are no longer written or read; `googleDrive.purgeLegacyTexts`
deletes what remains. The Chat tool that read them directly (`read_drive_knowledge`) is removed.

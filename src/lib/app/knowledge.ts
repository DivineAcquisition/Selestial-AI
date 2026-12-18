/**
 * How the Company knowledge workspace words and groups things. The facts (states, access, who may approve)
 * come from Convex (convex/knowledgeBase.ts, convex/knowledgeSources.ts); this file only says how they are
 * shown, so a screen never invents a state of its own.
 */
export const KNOWLEDGE_ROOT = "/app/knowledge";

/** The workspace's navigation, in order. All knowledge is the item's own page ("Library" is the sidebar group above Knowledge and Agreements). */
export const KNOWLEDGE_TABS = [
  { id: "library", label: "All knowledge", href: KNOWLEDGE_ROOT },
  { id: "review", label: "Needs review", href: `${KNOWLEDGE_ROOT}/review` },
  { id: "usage", label: "Agent usage", href: `${KNOWLEDGE_ROOT}/usage` },
  { id: "sources", label: "Sources", href: `${KNOWLEDGE_ROOT}/sources` },
  { id: "decisions", label: "Decision review", href: `${KNOWLEDGE_ROOT}/decisions` },
] as const;

export const entryPath = (id: string) => `${KNOWLEDGE_ROOT}/${id}`;
export const TEST_PATH = `${KNOWLEDGE_ROOT}/test`;
export const sourcePath = (id: string) => `${KNOWLEDGE_ROOT}/sources/${id}`;
export const teachPath = (mode?: TeachMode) => (mode ? `${KNOWLEDGE_ROOT}/new?mode=${mode}` : `${KNOWLEDGE_ROOT}/new`);

/** Where a Playbook setting that a document mentions is changed. Knowledge never changes it itself. */
export const PLAYBOOK_PATHS: Record<string, string> = {
  "care.changeNoticeHours": "/app/agents/customer-care/care-setup",
  "care.lateChangeFeeCents": "/app/agents/customer-care/care-setup",
};

export type Tone = "neutral" | "info" | "warning" | "success" | "error";

/** The ways to teach Selestial, in the order they are offered. `ready` false: shown, with why it can't be used yet. */
export const TEACH_MODES = [
  { id: "write", label: "Write it yourself", hint: "Type a policy, procedure or answer. It stays a draft until an Owner or Manager approves it.", managers: false },
  { id: "chat", label: "Chat with Selestial", hint: "Explain it in your own words; Selestial writes a draft you can edit before it goes to review.", managers: false },
  { id: "upload", label: "Upload a file", hint: "Word, Excel, CSV, text, Markdown, web pages, PDFs and photos of documents.", managers: true },
  { id: "paste", label: "Paste text", hint: "Paste a handbook section, an email or notes. Reading it is free.", managers: true },
  { id: "drive", label: "Google Drive", hint: "Choose Docs, Sheets and files. Selestial keeps them in step when they change.", managers: true },
  { id: "web", label: "A web page", hint: "Your own site's FAQ or policies page.", managers: true },
  { id: "templates", label: "Industry templates", hint: "Common cleaning-company starting points. Fill in the blanks; nothing is approved for you.", managers: false },
  { id: "voice", label: "Voice notes and training recordings", hint: "Upload a recording to have it transcribed (1 credit per 10 minutes), or use a call HighLevel or Quo already transcribed (free).", managers: true },
] as const;
export type TeachMode = (typeof TEACH_MODES)[number]["id"];

export const STATE_FILTERS = [
  { id: "all", label: "All" },
  { id: "approved", label: "Approved" },
  { id: "attention", label: "Needs attention" },
  { id: "draft", label: "Drafts" },
  { id: "archived", label: "Archived" },
] as const;
export type StateFilter = (typeof STATE_FILTERS)[number]["id"];

export const REVIEW_FILTERS = [
  { id: "", label: "Everything" },
  { id: "proposal", label: "New entries" },
  { id: "revision", label: "Changes" },
  { id: "source_lost", label: "Sources gone" },
  { id: "conflict", label: "Conflicts" },
  { id: "duplicate", label: "Duplicates" },
  { id: "gap", label: "Unanswered questions" },
  { id: "policy_proposal", label: "Playbook differences" },
  { id: "correction", label: "Corrections" },
  { id: "suggestion", label: "Suggestions" },
  { id: "review_due", label: "Due for review" },
  { id: "source_changed", label: "Changed sources" },
] as const;

export const SOURCE_TONE: Record<string, Tone> = {
  queued: "info",
  processing: "info",
  awaiting_confirmation: "warning",
  ready: "success",
  failed: "error",
  unsupported: "error",
  temporary_error: "warning",
  removed: "neutral",
  access_lost: "error",
  deleted: "error",
  disconnected: "warning",
  auth_expired: "warning",
};

export const OUTCOME: Record<string, { label: string; tone: Tone }> = {
  supported: { label: "Answered from knowledge", tone: "success" },
  missing: { label: "Nothing approved to use", tone: "warning" },
  conflict: { label: "Entries disagreed", tone: "error" },
};

export const when = (at: number | null | undefined, timezone: string) => (at ? new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" }).format(new Date(at)) : "—");

export const whenTime = (at: number | null | undefined, timezone: string) => (at ? new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at)) : "—");

/** A date input's yyyy-mm-dd, read as the start of that day in the company's time zone, close enough for a policy's start or end. */
export function dayToTime(day: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const at = Date.parse(`${day}T12:00:00Z`);
  return Number.isFinite(at) ? at : null;
}

export const timeToDay = (at: number | null | undefined) => (at ? new Date(at).toISOString().slice(0, 10) : "");

/** Size in words a person reads: 12 KB, 3.4 MB. */
export function sizeWords(bytes: number | null | undefined): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** File types the upload control offers. The server checks the bytes again; this only helps the picker. */
/** Recordings transcribed for Company Knowledge (convex/lib/knowledge/extract.ts keeps the same limits). */
export const RECORDING_ACCEPT = "audio/*,video/*,.mp3,.m4a,.wav,.aac,.ogg,.opus,.flac,.webm,.mp4,.m4v,.mov,.avi,.mkv,.3gp,.amr";
export const RECORDING_MAX_BYTES = 500 * 1024 * 1024;
export const RECORDING_MAX_SECONDS = 3 * 60 * 60;
/** 1 credit per started 10 minutes (rate card 2026-12k, knowledge_transcription). */
export const recordingCredits = (seconds: number) => Math.max(1, Math.ceil(seconds / 600));

export const UPLOAD_ACCEPT = ".docx,.xlsx,.csv,.txt,.md,.markdown,.html,.htm,.pdf,.png,.jpg,.jpeg,.webp,.gif";

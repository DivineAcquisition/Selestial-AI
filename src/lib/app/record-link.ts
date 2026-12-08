/**
 * Shareable record links: one address per record, `<list>?open=<id>`, the same rule Applicants uses.
 *
 * The list page opens the record beside the list on a wide screen and under it on a narrow one. A value
 * with a colon (`job:<id>`, `approval:<id>`, `task:<id>`) belongs to the shared detail sheet
 * (detail-panel.tsx), so a list never claims it. Older names for the same thing (`?case=`, `?request=`,
 * `?client=`, `?cleaner=`, `?opp=`, `?job=`) are still read so links already shared keep opening; the
 * page writes `?open=` from then on.
 */

export const OPEN_PARAM = "open";

/** Convex ids are lowercase letters and digits. Anything else is not a record this page can open. */
const RECORD_ID = /^[a-z0-9]{8,64}$/i;

export function isRecordId(value: string | null | undefined): value is string {
  return typeof value === "string" && RECORD_ID.test(value);
}

type Params = { get(name: string): string | null };

/** The record a list page should open: `?open=` first, then the page's older name for it. */
export function openIdFrom(params: Params, legacy?: string): string | null {
  const open = params.get(OPEN_PARAM);
  if (isRecordId(open)) return open;
  const old = legacy ? params.get(legacy) : null;
  return isRecordId(old) ? old : null;
}

/**
 * The query string with `id` open (or closed when null), every other parameter kept, the older name
 * dropped. A colon value belonging to the shared detail sheet is replaced only when a record is opened.
 */
export function withOpen(search: string, id: string | null, options: { legacy?: string; panelKeys?: readonly string[] } = {}): string {
  const next = new URLSearchParams(search);
  if (options.legacy) next.delete(options.legacy);
  const current = next.get(OPEN_PARAM);
  // A panel's own section (`tab`, `section`) belongs to the record it was open on.
  if (id !== current) for (const key of options.panelKeys ?? []) next.delete(key);
  if (id) next.set(OPEN_PARAM, id);
  else if (isRecordId(current)) next.delete(OPEN_PARAM);
  return next.toString();
}

/** Where each kind of record opens. Home, overviews and chat link here so a card opens its record. */
export const RECORD_LISTS = {
  opportunity: "/app/agents/sales/pipeline",
  job: "/app/agents/dispatch/dispatch-board",
  qualityCase: "/app/agents/quality/cases",
  careRequest: "/app/agents/customer-care/requests",
  client: "/app/clients",
  cleaner: "/app/cleaners",
  applicant: "/app/agents/recruiter/applicants",
} as const;

export type RecordKind = keyof typeof RECORD_LISTS;

export function recordHref(kind: RecordKind, id: string): string {
  return `${RECORD_LISTS[kind]}?${OPEN_PARAM}=${encodeURIComponent(id)}`;
}

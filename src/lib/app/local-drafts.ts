/**
 * What this browser keeps of unsaved edits (docs/reliability/00-tracker.md, Batch 07). A short local copy covers
 * offline gaps; the lasting copy is the server draft (convex/drafts.ts). Local copies are kept per person and
 * company, never hold credentials or payment details, and are removed when the person signs out on this device.
 */
export const LOCAL_DRAFT_PREFIX = "selestial.draft.";

/** The key for one person's local copy of one form in one company. */
export function localDraftKey(form: string, userId: string | undefined, companyId: string): string {
  return `${LOCAL_DRAFT_PREFIX}${form}.${userId ?? "anyone"}.${companyId}`;
}

/** Removes every local draft copy on this browser (sign-out). Returns how many were removed. */
export function clearLocalDrafts(store: Pick<Storage, "length" | "key" | "removeItem"> | null): number {
  if (!store) return 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      // The setup flow's earlier key, from before drafts were kept per person, goes too.
      if (key && (key.startsWith(LOCAL_DRAFT_PREFIX) || key.startsWith("selestial.setup.pending."))) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
    return keys.length;
  } catch {
    return 0;
  }
}

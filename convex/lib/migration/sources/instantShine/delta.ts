/**
 * What changed in Instant Shine between two exports, record by record. Pure.
 *
 * Staging a newer export never duplicates anything: rows already imported link by their namespaced id. But a
 * link alone would hide a change (a visit moved to another day), so the review shows every difference here:
 *  - new: in Instant Shine now, not in the last export. Staged and reviewed like any row.
 *  - changed: in both, with different staged values. The import keeps what is in Selestial (an owner's edits
 *    are never overwritten); the Owner decides, record by record, whether to take Instant Shine's version.
 *  - removed: in the last export, not in this one. Nothing in Selestial is deleted because of it.
 */
import type { Adapted, Kind } from "./adapt";

export type DeltaEntry = { sourceId: string; kind: Kind; label: string };
export type Delta = { added: DeltaEntry[]; changed: DeltaEntry[]; removed: DeltaEntry[]; unchanged: number };

export function compareExports(previous: Pick<Adapted, "fingerprints">, current: Pick<Adapted, "fingerprints">): Delta {
  const out: Delta = { added: [], changed: [], removed: [], unchanged: 0 };
  const before = previous.fingerprints ?? {};
  const after = current.fingerprints ?? {};
  for (const [sourceId, now] of Object.entries(after)) {
    const then = before[sourceId];
    if (!then) out.added.push({ sourceId, kind: now.kind, label: now.label });
    else if (then.hash !== now.hash) out.changed.push({ sourceId, kind: now.kind, label: now.label });
    else out.unchanged += 1;
  }
  for (const [sourceId, then] of Object.entries(before)) if (!after[sourceId]) out.removed.push({ sourceId, kind: then.kind, label: then.label });
  const order = (a: DeltaEntry, b: DeltaEntry) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label);
  out.added.sort(order);
  out.changed.sort(order);
  out.removed.sort(order);
  return out;
}

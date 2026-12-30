/**
 * The body of POST /api/demo-video/progress. Parsed from raw text so sendBeacon's JSON Blob and a
 * normal fetch both work. Unknown fields, oversized bodies and bad ids are refused.
 */
import { parseContactId, parseIntervals, type WatchInterval } from "../../../convex/lib/demoVideo/intervals";

export const MAX_PROGRESS_BYTES = 8 * 1024;

export type ProgressPayload = { cid: string; intervals: WatchInterval[] };

export function parseProgressBody(raw: string): ProgressPayload | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_PROGRESS_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const keys = Object.keys(parsed);
  if (keys.length !== 2 || !keys.includes("cid") || !keys.includes("intervals")) return null;
  const cid = parseContactId((parsed as { cid: unknown }).cid);
  const intervals = parseIntervals((parsed as { intervals: unknown }).intervals);
  if (!cid || !intervals) return null;
  return { cid, intervals };
}

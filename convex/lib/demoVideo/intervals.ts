/**
 * Unique watch coverage of the Selestial demo video. Seeking over a stretch, or watching the same
 * seconds twice, never counts twice: ranges are merged, then seconds and percent come from that union.
 *
 * Shared by the page (src/components/demo/tracked-demo-video.tsx) and the backend writer
 * (convex/demoVideo.ts). Pure: no I/O.
 */

/** Length of the current /demo cut (v2). ffprobe reports 298.07s; coverage is measured against 298. */
export const DEMO_VIDEO_DURATION_SECONDS = 298;
export const DEMO_VIDEO_MARKS = [25, 50, 75, 100] as const;
export type DemoVideoMark = (typeof DEMO_VIDEO_MARKS)[number];

export type WatchInterval = { start: number; end: number };

/** Adjacent ranges closer than this are treated as one, so timeupdate jitter does not fragment coverage. */
const JOIN_GAP_SECONDS = 0.35;
export const MAX_INTERVALS = 64;

const CONTACT_ID = /^[A-Za-z0-9]{8,64}$/;

/** A GoHighLevel contact id as it appears in ?cid=, or null when it is missing, an array, or an unreplaced merge tag. */
export function parseContactId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || /\{\{.*\}\}/.test(text)) return null;
  return CONTACT_ID.test(text) ? text : null;
}

export function clampInterval(start: number, end: number, duration = DEMO_VIDEO_DURATION_SECONDS): WatchInterval | null {
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(duration) || duration <= 0) return null;
  const from = Math.max(0, Math.min(duration, start));
  const to = Math.max(0, Math.min(duration, end));
  return to > from ? { start: from, end: to } : null;
}

/** Merge overlapping or nearly touching ranges. Order in does not matter. */
export function mergeIntervals(intervals: readonly WatchInterval[], duration = DEMO_VIDEO_DURATION_SECONDS): WatchInterval[] {
  const cleaned: WatchInterval[] = [];
  for (const row of intervals) {
    const next = clampInterval(row.start, row.end, duration);
    if (next) cleaned.push(next);
  }
  cleaned.sort((a, b) => a.start - b.start || a.end - b.end);
  const out: WatchInterval[] = [];
  for (const row of cleaned) {
    const last = out[out.length - 1];
    if (!last || row.start > last.end + JOIN_GAP_SECONDS) out.push({ start: row.start, end: row.end });
    else last.end = Math.max(last.end, row.end);
  }
  return out;
}

export function uniqueSeconds(intervals: readonly WatchInterval[], duration = DEMO_VIDEO_DURATION_SECONDS): number {
  const merged = mergeIntervals(intervals, duration);
  let seconds = 0;
  for (const row of merged) seconds += row.end - row.start;
  return Math.min(duration, Math.max(0, seconds));
}

/** Whole percent of unique coverage. 99% or more counts as 100 so rounding at the last frames still completes. */
export function maxPercent(seconds: number, duration = DEMO_VIDEO_DURATION_SECONDS): number {
  if (!(duration > 0) || !Number.isFinite(seconds) || seconds <= 0) return 0;
  const pct = (Math.min(duration, seconds) / duration) * 100;
  if (pct >= 99) return 100;
  return Math.min(100, Math.max(0, Math.floor(pct)));
}

export function marksReached(percent: number): DemoVideoMark[] {
  if (!Number.isFinite(percent)) return [];
  return DEMO_VIDEO_MARKS.filter((mark) => percent >= mark);
}

export function tagsForMarks(marks: readonly DemoVideoMark[]): string[] {
  return marks.map((mark) => `demo-video-${mark}`);
}

/** True when `next` covers more unique seconds than `previous` (never a decrease). */
export function progressIncreased(previousSeconds: number, nextSeconds: number): boolean {
  return nextSeconds > previousSeconds + 0.05;
}

/**
 * Incoming payload intervals: a bounded list of finite ranges inside the video. Unknown shapes are rejected
 * rather than coerced, so a beacon cannot smuggle extra fields into storage.
 */
export function parseIntervals(value: unknown, duration = DEMO_VIDEO_DURATION_SECONDS): WatchInterval[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_INTERVALS) return null;
  const out: WatchInterval[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const keys = Object.keys(row);
    if (keys.length !== 2 || !keys.includes("start") || !keys.includes("end")) return null;
    const start = (row as { start: unknown }).start;
    const end = (row as { end: unknown }).end;
    if (typeof start !== "number" || typeof end !== "number") return null;
    const clamped = clampInterval(start, end, duration);
    if (!clamped) return null;
    // A range that started past the end, or ended before it began, is refused rather than clamped into a fake watch.
    if (start < 0 || end > duration + 0.5 || end <= start) return null;
    out.push(clamped);
  }
  return mergeIntervals(out, duration);
}

export function intervalsFromPlayed(played: Pick<TimeRanges, "length" | "start" | "end">, duration = DEMO_VIDEO_DURATION_SECONDS): WatchInterval[] {
  const raw: WatchInterval[] = [];
  for (let i = 0; i < played.length; i += 1) raw.push({ start: played.start(i), end: played.end(i) });
  return mergeIntervals(raw, duration);
}

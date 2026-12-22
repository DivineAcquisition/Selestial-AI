/** How much of a video was watched, for src/components/media/welcome-video.tsx. Seconds skipped over never count. */
export const WATCH_MARKS = [25, 50, 75, 90] as const;
export type WatchMark = (typeof WATCH_MARKS)[number];

/** The marks a watched share (0 to 1) has passed. */
export function marksReached(share: number): WatchMark[] {
  return Number.isFinite(share) ? WATCH_MARKS.filter((mark) => share * 100 >= mark) : [];
}

/** The share of a <video> that was played, from the ranges the browser keeps (they never overlap). */
export function playedShare(played: Pick<TimeRanges, "length" | "start" | "end">, duration: number): number {
  if (!(duration > 0) || !Number.isFinite(duration)) return 0;
  let seconds = 0;
  for (let i = 0; i < played.length; i += 1) seconds += played.end(i) - played.start(i);
  return Math.min(1, seconds / duration);
}

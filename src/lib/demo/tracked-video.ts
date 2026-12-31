/**
 * Public URLs and playback choices for the tracked demo video on /demo. The 720p file is also the film on /ai-team and
 * behind "Watch Demo" (./video.ts AI_TEAM_VSL), whose captions in public/videos follow this cut.
 * Files live on the public Vercel Blob store (selestial-tutorials), versioned so a later cut can sit beside this one.
 */
export const DEMO_VIDEO_1080_URL = "https://xwucmtbkqpspavpz.public.blob.vercel-storage.com/demo-video/v2/demo-1080.mp4";
export const DEMO_VIDEO_720_URL = "https://xwucmtbkqpspavpz.public.blob.vercel-storage.com/demo-video/v2/demo-720.mp4";
export const DEMO_VIDEO_POSTER_URL = "https://xwucmtbkqpspavpz.public.blob.vercel-storage.com/demo-video/v2/poster.jpg";

export const DEMO_VIDEO_PROGRESS_PATH = "/api/demo-video/progress";
export const DEMO_VIDEO_STORAGE_PREFIX = "selestial.demo-video.v2:";

/** Prefer 720p on a narrow screen, Save-Data, or a slow connection; otherwise 1080p. */
export function prefer720p(input: { width?: number; saveData?: boolean; effectiveType?: string } = {}): boolean {
  if (input.saveData) return true;
  const type = input.effectiveType?.toLowerCase() ?? "";
  if (type === "slow-2g" || type === "2g" || type === "3g") return true;
  return typeof input.width === "number" && input.width > 0 && input.width < 800;
}

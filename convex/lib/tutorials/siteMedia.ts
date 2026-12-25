import type { Media } from "./catalog";

/** A video served from this site: public/tutorials/<id>/v<version>/, made by videos/lessons/export.mjs. */
export function siteMedia(id: string, version: number, durationSeconds: number): Media & { transcript: string } {
  const at = `/tutorials/${id}/v${version}`;
  return { version, video: `${at}/tutorial.mp4`, poster: `${at}/poster.jpg`, captions: `${at}/captions.vtt`, transcript: `${at}/transcript.txt`, durationSeconds };
}

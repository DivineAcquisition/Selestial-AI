/**
 * Getting-started lessons that are waiting for review: a new video for a guide that already exists. Only staff
 * see them (tutorials.staffList). Nothing here is in the catalog, which owners' screens read, so a lesson can
 * never reach an owner by mistake, and the published video and its words stay as they are.
 *
 * To put one live, move its words and media into the guide's own entry (catalog.ts or setup.ts) and take it out of
 * this list. Words and video go together: the transcript an owner reads is what the video says.
 *
 * The videos are made in videos/lessons. Titles, tasks and transcripts for customers: docs/tutorials/lessons.
 */
import type { Media } from "./catalog";

export type Lesson = {
  /** Its place in the ten getting-started lessons. */
  number: number;
  title: string;
  /** What the owner does in their own account afterwards. */
  task: string;
  /** Where the lesson starts, in the app. */
  start: { label: string; href: string };
  /** The day it was recorded and checked in the app. */
  checkedOn: string;
  media: Media & { transcript: string };
};

const media = (id: string, version: number, durationSeconds: number): Lesson["media"] => {
  const at = `/tutorials/${id}/v${version}`;
  return { version, video: `${at}/tutorial.mp4`, poster: `${at}/poster.jpg`, captions: `${at}/captions.vtt`, transcript: `${at}/transcript.txt`, durationSeconds };
};

/** By the id of the guide each one is for. Lessons 1 and 2 are live: they are in catalog.ts. */
export const LESSONS_FOR_REVIEW: Record<string, Lesson> = {
  "setup-clients": {
    number: 3,
    title: "Bring in clients, properties and upcoming cleans",
    task: "Pick one customer you know, and check they arrived once, at the right address, with the right next visit.",
    start: { label: "Clients", href: "/app/clients" },
    checkedOn: "2026-12-25",
    media: media("setup-clients", 1, 215.4),
  },
  "setup-cleaners": {
    number: 4,
    title: "Get a cleaner ready for their first assignment",
    task: "Open one visit that has no cleaner, and say exactly what's in the way and where you'd fix it.",
    start: { label: "Cleaners", href: "/app/cleaners" },
    checkedOn: "2026-12-25",
    media: media("setup-cleaners", 1, 195.2),
  },
};

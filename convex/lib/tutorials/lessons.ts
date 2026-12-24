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

/** By the id of the guide each one would replace the video of. */
export const LESSONS_FOR_REVIEW: Record<string, Lesson> = {
  "setup-company": {
    number: 1,
    title: "Set up your company and find your first result",
    task: "Reopen the first item Selestial saved, and name the next decision it needs.",
    start: { label: "Home", href: "/app" },
    checkedOn: "2026-12-24",
    media: media("setup-company", 2, 222.2),
  },
  "setup-services": {
    number: 2,
    title: "Build a service and check what a customer will pay",
    task: "Match one price you already charge, then find any charge that doesn't belong.",
    start: { label: "Services", href: "/app/services" },
    checkedOn: "2026-12-24",
    media: media("setup-services", 2, 210.1),
  },
};

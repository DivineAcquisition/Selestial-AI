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
import { siteMedia } from "./siteMedia";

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

/** By the id of the guide each one is for. Lessons 1 to 6 are live: they are in catalog.ts and setup.ts. */
export const LESSONS_FOR_REVIEW: Record<string, Lesson> = {
  "setup-booking-form": {
    number: 7,
    title: "Test your booking form like a customer",
    task: "Send yourself a test booking, start to finish. Then say what the customer and your office will each see next.",
    start: { label: "Sales, Booking Forms", href: "/app/agents/sales/booking-forms" },
    checkedOn: "2026-12-27",
    media: siteMedia("setup-booking-form", 1, 235.5),
  },
  "setup-first-booking": {
    number: 8,
    title: "Turn a quote request into a booked clean",
    task: "Take one request from first message to your calendar. Then check it's there once, and whether it still needs a cleaner.",
    start: { label: "Sales, Internal Booking", href: "/app/agents/sales/internal-booking" },
    checkedOn: "2026-12-27",
    media: siteMedia("setup-first-booking", 1, 204.6),
  },
};

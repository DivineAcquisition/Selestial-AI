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

/** By the id of the guide each one is for. Lessons 1 to 4 are live: they are in catalog.ts and setup.ts. */
export const LESSONS_FOR_REVIEW: Record<string, Lesson> = {
  "setup-communication": {
    number: 5,
    title: "Set up email and phone for customer conversations",
    task: "Say whether your email and your texting can send, and which address customers see. Then find one customer conversation.",
    start: { label: "Settings, Email & texting", href: "/app/settings/messaging" },
    checkedOn: "2026-12-26",
    media: siteMedia("setup-communication", 1, 210),
  },
  "setup-agents": {
    number: 6,
    title: "Decide what your AI team can do without asking",
    task: "Put one agent action on Ask me first. Then find your next decision on Home or in Approvals.",
    start: { label: "Settings, Agent permissions", href: "/app/settings/agents" },
    checkedOn: "2026-12-26",
    media: siteMedia("setup-agents", 1, 170),
  },
};

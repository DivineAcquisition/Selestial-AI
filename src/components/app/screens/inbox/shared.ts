import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../../../convex/_generated/api";

/** What the Inbox's two queries return (convex/inbox.ts), named once for every part of the screen. */
export type Overview = NonNullable<FunctionReturnType<typeof api.inbox.overview>>;
export type Row = Overview["rows"][number];
export type View = Overview["views"][number]["view"];
export type SavedReply = Overview["replies"][number];
export type Thread = NonNullable<FunctionReturnType<typeof api.inbox.thread>>;
export type Item = Thread["items"][number];
export type TextItem = Extract<Item, { kind: "text" }>;
export type NoteItem = Extract<Item, { kind: "note" }>;
export type Draft = Thread["drafts"][number];
export type Assist = Thread["assists"][number];
export type ContextRecord = Thread["context"][number];

export const PROVIDER_WORDS = { quo: "Quo", highlevel: "HighLevel", native: "Selestial number" } as const;

export const KIND_WORDS: Record<string, string> = { customer: "Client", cleaner: "Cleaner", applicant: "Applicant", lead: "Lead", prospect: "Prospect" };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "now", "4m", "3h", "Tue", "Mar 4": the list's short time, the way a phone's messages app shows it. */
export function shortAgo(at: number, now: number): string {
  const gap = Math.max(0, now - at);
  if (gap < MINUTE) return "now";
  if (gap < HOUR) return `${Math.floor(gap / MINUTE)}m`;
  if (gap < DAY && new Date(at).getDate() === new Date(now).getDate()) return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (gap < 6 * DAY) return new Date(at).toLocaleDateString([], { weekday: "short" });
  return new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
}

/** How long a person has been waiting, in words: "12 min", "3 h", "2 days". */
export function waited(since: number, now: number): string {
  const gap = Math.max(0, now - since);
  if (gap < HOUR) return `${Math.max(1, Math.round(gap / MINUTE))} min`;
  if (gap < DAY) return `${Math.round(gap / HOUR)} h`;
  const days = Math.round(gap / DAY);
  return `${days} day${days === 1 ? "" : "s"}`;
}

export function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** The day a run of messages belongs to: "Today", "Yesterday", "Monday, March 3". */
export function dayLabel(at: number, now: number): string {
  const day = new Date(at);
  const today = new Date(now);
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((start(today) - start(day)) / DAY);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return day.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", ...(day.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}

export function dayKey(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function fullTime(at: number): string {
  return new Date(at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Up to two letters for an avatar. A phone number gets "#". */
export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\s'-]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "#";
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "")).toUpperCase();
}

const AVATAR_TONES = [
  "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  "bg-teal-500/15 text-teal-700 dark:text-teal-300",
];

/** The same person always gets the same tint, so a face is found again by colour. */
export function avatarTone(key: string): string {
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length] ?? AVATAR_TONES[0]!;
}

/** Readable phone number for a US E.164 address; anything else as written. */
export function phone(address: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(address);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : address;
}

export function money(cents: number): string {
  return (cents / 100).toLocaleString([], { style: "currency", currency: "USD" });
}

/** Snooze choices a person picks from, worked out from now in their own time. */
export function snoozeChoices(now: number): { label: string; until: number }[] {
  const at = (days: number, hour: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d.getTime();
  };
  const later = now + 3 * HOUR;
  const tomorrow = at(1, 8);
  const d = new Date(now);
  const toMonday = ((8 - d.getDay()) % 7) || 7;
  return [
    { label: `Later today (${clock(later)})`, until: later },
    { label: "Tomorrow morning", until: tomorrow },
    { label: "Next Monday", until: at(toMonday, 8) },
    { label: "In a week", until: at(7, 8) },
  ];
}

/** True when a key press belongs to a field the person is typing in, so shortcuts leave it alone. */
export function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.getAttribute("role") === "combobox";
}

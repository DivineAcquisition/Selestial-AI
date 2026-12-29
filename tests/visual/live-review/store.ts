/**
 * What the review remembers while it runs, shared by its three options. Each option is drawn in its own frame so its
 * phone, tablet and desktop layouts are the real ones; the frame around them owns this state and passes it on, so
 * changing option, width or role keeps the same job selected. Nothing leaves the page.
 */
import { useSyncExternalStore } from "react";

import type { Role } from "../../../src/components/app/company";
import { NO_FILTERS, type Filters, type ViewMode } from "../../../src/components/app/screens/dispatch/live/logic";
import { HERO, START, type Scenario } from "./data";

export type Design = "a" | "b" | "c";
export type Tab = "visit" | "progress" | "quality" | "activity";
export type Shared = { selected: string | null; last: string; scenario: Scenario; role: Role; dark: boolean; view: ViewMode; filters: Filters; expanded: boolean; tab: Tab };
export const FIRST: Shared = { selected: HERO, last: HERO, scenario: START, role: "owner", dark: false, view: "map", filters: NO_FILTERS, expanded: false, tab: "visit" };

type Config = { design: Design; /** Which frame changed the state last. A frame that did not never takes the keyboard. */ quiet: boolean };
type Local = Shared & Config & { said: string | null };

const params = new URLSearchParams(window.location.search);
const injected = (window as Window & { __frame?: Partial<Config & Shared> }).__frame;
/** The frame a design is drawn in; null in the review page around them. */
export const FRAME: Design | null = injected?.design ?? ((["a", "b", "c"] as const).find((d) => d === params.get("frame")) ?? null);

const asked: Partial<Shared> = {
  ...(params.has("job") ? { selected: params.get("job") || null } : {}),
  ...(params.get("view") ? { view: params.get("view") as ViewMode } : {}),
  ...(params.get("role") ? { role: params.get("role") as Role } : {}),
  ...(params.get("dark") ? { dark: true } : {}),
  ...(params.get("expanded") ? { expanded: true } : {}),
  ...(params.get("updated") ? { scenario: { ...START, updated: true } } : {}),
};

let state: Local = { ...FIRST, ...asked, ...injected, design: FRAME ?? "a", quiet: false, said: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export function change(next: Partial<Shared>) {
  state = { ...state, ...next, quiet: false, ...(next.selected ? { last: next.selected } : {}) };
  emit();
  if (FRAME && window.parent !== window) window.parent.postMessage({ review: "change", design: FRAME, next }, "*");
}
export function say(words: string | null) {
  state = { ...state, said: words };
  emit();
}
/** From the page around the frame: the same state, drawn here without taking the keyboard. */
export function receive(next: Partial<Shared>) {
  state = { ...state, ...next, quiet: true };
  emit();
}
export const read = () => state;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useReview = () => useSyncExternalStore(subscribe, read, read);
export { subscribe };

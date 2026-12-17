"use client";

import { useEffect, useSyncExternalStore } from "react";

import { MoonIcon, SunIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

import { DARK_QUERY, THEME_KEY, THEME_OWNED } from "./script";

/**
 * Light or dark for the signed-in workspace on this device. Light is the default; dark is the `.dark` theme in
 * globals.css; "system" follows the device's own setting and changes with it. The choice is kept in this browser
 * only, like density and motion beside it in Settings, and puts `.dark` on <html> while the workspace is open.
 *
 * The public site, the sign-in desk and the cleaner and staff portals are outside it and keep their own look. A
 * class this module did not set (the visual harness, an always-dark wrapper) is left alone: `data-theme-set` marks
 * the one it owns.
 */
const modes = {
  light: { label: "Light", detail: "The white workspace." },
  dark: { label: "Dark", detail: "Easier on the eyes at night and in dim rooms." },
  system: { label: "Match this device", detail: "Follows your device’s light or dark setting." },
};
export type ThemeChoice = keyof typeof modes;
const event = "selestial:theme";
const query = DARK_QUERY;
const OWNED = THEME_OWNED;

export function parseTheme(value: string | null): ThemeChoice {
  return value === "dark" || value === "system" ? value : "light";
}

export function resolveDark(choice: ThemeChoice, systemDark: boolean): boolean {
  return choice === "dark" || (choice === "system" && systemDark);
}

/* Where storage is blocked the choice lasts for this page's life only. */
let unsaved: ThemeChoice | null = null;

function read(): ThemeChoice {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY));
  } catch {
    return unsaved ?? "light";
  }
}

function subscribe(change: () => void) {
  function onStorage(e: StorageEvent) {
    if (e.key == null || e.key === THEME_KEY) change();
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener(event, change);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(event, change);
  };
}

function subscribeSystem(change: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(subscribe, read, () => "light");
}

/** True when the workspace is showing the dark theme by this person's choice. */
export function useDarkTheme(): boolean {
  const choice = useThemeChoice();
  const systemDark = useSyncExternalStore(subscribeSystem, () => window.matchMedia(query).matches, () => false);
  return resolveDark(choice, systemDark);
}

/** Returns false when this browser would not keep the choice (private mode, storage blocked). */
export function saveTheme(next: ThemeChoice): boolean {
  let kept = true;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    kept = false;
    unsaved = next;
  }
  window.dispatchEvent(new Event(event));
  return kept;
}

function release(root: HTMLElement) {
  if (!root.hasAttribute(OWNED)) return;
  root.classList.remove("dark");
  root.removeAttribute(OWNED);
}

/** Applies the saved theme to the page while the workspace is open. Rendered once, in the /app layout. */
export function ThemePreferences() {
  const dark = useDarkTheme();
  useEffect(() => {
    const root = document.documentElement;
    if (!dark) {
      release(root);
      return;
    }
    if (!root.classList.contains("dark")) {
      root.classList.add("dark");
      root.setAttribute(OWNED, "");
    }
    // The phone's browser bar follows the page instead of staying white.
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const before = meta?.content;
    if (meta) meta.content = getComputedStyle(document.body).backgroundColor || "#0b0a10";
    return () => {
      release(root);
      if (meta && before != null) meta.content = before;
    };
  }, [dark]);
  return null;
}

/** The header's quick switch between light and dark. It saves an explicit choice, leaving "match this device". */
export function ThemeToggle({ className }: { className?: string }) {
  const dark = useDarkTheme();
  const label = dark ? "Switch to light theme" : "Switch to dark theme";
  const Icon = dark ? SunIcon : MoonIcon;
  return (
    <button
      type="button"
      onClick={() => saveTheme(dark ? "light" : "dark")}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-strong transition-colors hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500",
        className,
      )}
    >
      <Icon className="size-4" aria-hidden />
    </button>
  );
}

export function ThemeOptions() {
  const choice = useThemeChoice();
  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-semibold text-strong">Theme on this device</legend>
      <div className="mt-2 grid gap-2 @xl:grid-cols-3">
        {(Object.keys(modes) as ThemeChoice[]).map((value) => (
          <label
            key={value}
            className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card p-4 has-checked:border-brand-500 has-checked:bg-brand-500/5"
          >
            <input
              type="radio"
              className="mt-1 accent-brand-500"
              name="theme"
              value={value}
              checked={choice === value}
              onChange={() => saveTheme(value)}
            />
            <span className="text-xs text-muted-foreground">
              <span className="mb-1 block text-sm font-medium text-strong">{modes[value].label}</span>
              {modes[value].detail}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

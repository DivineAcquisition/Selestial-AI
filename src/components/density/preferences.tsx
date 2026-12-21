"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * How tightly the workspace is laid out on this device. Comfortable is the default; compact tightens navigation
 * rows, table rows, card padding, control heights and Inbox rows (the --density-* tokens in globals.css). The choice
 * is kept in this browser only, like the motion preference beside it in Settings, and sets data-density on <html>.
 */
const modes = {
  comfortable: "Roomier rows and controls. Easier to scan and to hit.",
  compact: "Tighter rows and controls, so more fits on a screen.",
};
export type Density = keyof typeof modes;
const key = "selestial.density.v1";
const event = "selestial:density";

export function parseDensity(value: string | null): Density {
  return value === "compact" ? "compact" : "comfortable";
}

/* Where storage is blocked the choice lasts for this page's life only. */
let unsaved: Density | null = null;

function read(): Density {
  try {
    return parseDensity(localStorage.getItem(key));
  } catch {
    return unsaved ?? "comfortable";
  }
}

function subscribe(change: () => void) {
  function onStorage(e: StorageEvent) {
    if (e.key == null || e.key === key) change();
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener(event, change);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(event, change);
  };
}

export function useDensity(): Density {
  return useSyncExternalStore(subscribe, read, () => "comfortable");
}

/** Applies the saved density to the page. Rendered once, inside the signed-in workspace's providers. */
export function DensityPreferences() {
  const density = useDensity();
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.density = density;
    return () => {
      delete root.dataset.density;
    };
  }, [density]);
  return null;
}

/** Returns false when this browser would not keep the choice (private mode, storage blocked). */
export function saveDensity(next: Density): boolean {
  let kept = true;
  try {
    localStorage.setItem(key, next);
  } catch {
    kept = false;
    unsaved = next;
  }
  window.dispatchEvent(new Event(event));
  return kept;
}

export function DensityOptions() {
  const density = useDensity();
  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-semibold text-strong">Density on this device</legend>
      <div className="mt-2 grid gap-2 @xl:grid-cols-2">
        {(Object.keys(modes) as Density[]).map((value) => (
          <label
            key={value}
            className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card p-4 has-checked:border-brand-500 has-checked:bg-brand-500/5"
          >
            <input
              type="radio"
              className="mt-1 accent-brand-500"
              name="density"
              value={value}
              checked={density === value}
              onChange={() => saveDensity(value)}
            />
            <span className="text-xs text-muted-foreground">
              <span className="mb-1 block text-sm font-medium capitalize text-strong">{value}</span>
              {modes[value]}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

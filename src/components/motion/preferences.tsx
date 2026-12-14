"use client";

import { MotionConfig } from "motion/react";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

const modes = {
  standard: "Show progress and highlight new activity.",
  calm: "Keep short transitions and quiet the activity indicators.",
  reduced: "Show changes without decorative movement.",
};
type Mode = keyof typeof modes;
const key = "selestial.motion.v1";
const query = "(prefers-reduced-motion: reduce)";

export function parseMode(value: string | null): Mode {
  return value === "calm" || value === "reduced" ? value : "standard";
}

function observe(change: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

const Preferences = createContext<{
  mode: Mode;
  system: boolean;
  save: (mode: Mode) => void;
  temporary: boolean;
}>({ mode: "standard", system: false, save: () => {}, temporary: false });

export function useCalm() {
  const { system, mode } = useContext(Preferences);
  return system || mode !== "standard";
}

export function MotionPreferences({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>("standard");
  const [temporary, setTemporary] = useState(false);
  const system = useSyncExternalStore(
    observe,
    () => window.matchMedia(query).matches,
    () => true,
  );
  const effective = system ? "reduced" : mode;

  useEffect(() => {
    function read(event?: StorageEvent) {
      if (event?.key != null && event.key !== key) return;
      try {
        setMode(parseMode(localStorage.getItem(key)));
      } catch {
        setTemporary(true);
      }
    }
    read();
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.motion = effective;
    root.dataset.calm = String(effective !== "standard");
    return () => {
      delete root.dataset.motion;
      delete root.dataset.calm;
    };
  }, [effective]);

  function save(next: Mode) {
    setMode(next);
    try {
      localStorage.setItem(key, next);
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }

  return (
    <Preferences.Provider value={{ mode, system, temporary, save }}>
      <MotionConfig
        reducedMotion={effective === "standard" ? "user" : "always"}
      >
        {children}
      </MotionConfig>
    </Preferences.Provider>
  );
}

export function MotionOptions() {
  const { mode, system, save, temporary } = useContext(Preferences);
  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-semibold text-strong">
        Motion on this device
      </legend>
      <div className="mt-2 grid gap-2 @xl:grid-cols-3">
        {(Object.keys(modes) as Mode[]).map((value) => (
          <label
            key={value}
            className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card p-4 has-checked:border-brand-500 has-checked:bg-brand-500/5"
          >
            <input
              type="radio"
              className="mt-1 accent-brand-500"
              name="motion"
              value={value}
              checked={mode === value}
              onChange={() => save(value)}
            />
            <span className="text-xs text-muted-foreground">
              <span className="mb-1 block text-sm font-medium capitalize text-strong">
                {value}
              </span>
              {modes[value]}
            </span>
          </label>
        ))}
      </div>
      {system && (
        <p className="mt-2 text-xs text-muted-foreground">
          Your device currently overrides this preference with reduced motion.
        </p>
      )}
      {temporary && (
        <p role="status">
          Storage is unavailable. Changes apply only to this session.
        </p>
      )}
    </fieldset>
  );
}

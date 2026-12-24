"use client";

/**
 * Recording mode for the presenter demo (docs/presenter/05-content-studio.md): a clean, framed capture of the real
 * product for a screen recorder. It is not a video editor: it only decides what the browser shows while someone
 * records (which parts of the workspace are hidden, the interface size, a frame guide for the output size, cursor
 * and click emphasis, reduced motion, a phone-sized preview). Settings are kept per browser.
 *
 * Everything here is display only: hiding a control changes nothing the backend allows.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import type { RecordingPreset } from "../../../../convex/lib/presenter/scenes";

export const HIDEABLE = [
  { key: "banner", label: "Demo strip and notices", hint: "The \"Demo workspace\" strip and any notice under the header." },
  { key: "sidebar", label: "Navigation sidebar", hint: "The page widens to fill the room." },
  { key: "notices", label: "Notification bell", hint: "" },
  { key: "dock", label: "Agent chat button", hint: "The round button at the bottom of the screen." },
  { key: "assistant", label: "Ask button", hint: "" },
  { key: "user", label: "Account menu", hint: "Your name and picture in the header." },
] as const;
export type Hideable = (typeof HIDEABLE)[number]["key"];

export const FRAMES = [
  { key: "1920x1080", w: 1920, h: 1080, label: "1920 × 1080", use: "16:9 landscape: YouTube, websites, decks" },
  { key: "1080x1920", w: 1080, h: 1920, label: "1080 × 1920", use: "9:16 vertical: Reels, Shorts, TikTok" },
  { key: "1080x1350", w: 1080, h: 1350, label: "1080 × 1350", use: "4:5 portrait: Instagram and LinkedIn feed" },
  { key: "1080x1080", w: 1080, h: 1080, label: "1080 × 1080", use: "1:1 square" },
  { key: "2560x1440", w: 2560, h: 1440, label: "2560 × 1440", use: "16:9 at 1440p" },
  { key: "3840x2160", w: 3840, h: 2160, label: "3840 × 2160", use: "16:9 at 4K" },
] as const;
export type FrameKey = (typeof FRAMES)[number]["key"];

export const SCALES = [0.9, 1, 1.1, 1.25, 1.5] as const;

export type RecordingSettings = {
  /** Recording now: the studio is hidden and the settings below apply. */
  on: boolean;
  preset: RecordingPreset;
  hide: Hideable[];
  frame: FrameKey | null;
  scale: number;
  cursor: boolean;
  clicks: boolean;
  reducedMotion: boolean;
  stage: "desktop" | "mobile";
};

type Look = Omit<RecordingSettings, "on" | "preset">;

export const PRESETS: Record<RecordingPreset, { label: string; description: string; look: Look }> = {
  full: { label: "Full workspace", description: "The product as an Owner sees it. Only the studio and the bell are hidden.", look: { hide: ["notices"], frame: "1920x1080", scale: 1, cursor: false, clicks: false, reducedMotion: false, stage: "desktop" } },
  focus: { label: "Focus", description: "The page alone: no sidebar, bell, console or Ask button, a little larger.", look: { hide: ["sidebar", "notices", "dock", "assistant"], frame: "1920x1080", scale: 1.1, cursor: false, clicks: false, reducedMotion: false, stage: "desktop" } },
  agent: { label: "Agent", description: "An agent's pages with the navigation kept, the cursor easy to follow.", look: { hide: ["notices", "assistant"], frame: "1920x1080", scale: 1, cursor: true, clicks: true, reducedMotion: false, stage: "desktop" } },
  conversation: { label: "Conversation", description: "A thread or inbox, larger, with nothing beside it.", look: { hide: ["sidebar", "notices", "dock", "assistant"], frame: "1080x1350", scale: 1.1, cursor: false, clicks: false, reducedMotion: false, stage: "desktop" } },
  mobile: { label: "Mobile preview", description: "The current page in a phone-sized frame, for vertical video and cleaner or client pages.", look: { hide: ["notices"], frame: "1080x1920", scale: 1, cursor: false, clicks: true, reducedMotion: false, stage: "mobile" } },
  clean: { label: "Clean capture", description: "Everything that isn't the product's page is hidden, the demo strip too.", look: { hide: ["banner", "sidebar", "notices", "dock", "assistant", "user"], frame: null, scale: 1, cursor: false, clicks: false, reducedMotion: true, stage: "desktop" } },
  tutorial: { label: "Tutorial", description: "Cursor and clicks emphasised, a little larger, for step-by-step guides.", look: { hide: ["notices"], frame: "1920x1080", scale: 1.1, cursor: true, clicks: true, reducedMotion: false, stage: "desktop" } },
  presentation: { label: "Presentation", description: "Large type for a projector or a call; clicks shown.", look: { hide: ["notices", "user"], frame: null, scale: 1.25, cursor: false, clicks: true, reducedMotion: true, stage: "desktop" } },
};

export const PRESET_ORDER: RecordingPreset[] = ["full", "focus", "agent", "conversation", "mobile", "clean", "tutorial", "presentation"];

// ── Kept per browser ─────────────────────────────────────────────────────────────────────────────

const KEY = "selestial.presenter.recording.v2";
const DEFAULTS: RecordingSettings = { on: false, preset: "full", ...PRESETS.full.look };
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: RecordingSettings } = { raw: null, value: DEFAULTS };

function read(): RecordingSettings {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    raw = null;
  }
  if (raw === cache.raw) return cache.value;
  let value = DEFAULTS;
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<RecordingSettings>) : {};
    value = {
      ...DEFAULTS,
      ...parsed,
      hide: Array.isArray(parsed.hide) ? parsed.hide.filter((key): key is Hideable => HIDEABLE.some((row) => row.key === key)) : DEFAULTS.hide,
      frame: FRAMES.some((row) => row.key === parsed.frame) ? (parsed.frame as FrameKey) : parsed.frame === null ? null : DEFAULTS.frame,
      scale: SCALES.includes(parsed.scale as (typeof SCALES)[number]) ? (parsed.scale as number) : 1,
      preset: parsed.preset && parsed.preset in PRESETS ? parsed.preset : DEFAULTS.preset,
    };
  } catch {
    value = DEFAULTS;
  }
  cache = { raw, value };
  return value;
}

function write(next: RecordingSettings) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Not kept across visits, but it changes now.
    cache = { raw: "__memory__", value: next };
  }
  for (const listener of listeners) listener();
}

export function useRecordingSettings(): [RecordingSettings, (change: Partial<RecordingSettings>) => void] {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      window.addEventListener("storage", listener);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", listener);
      };
    },
    read,
    () => DEFAULTS,
  );
  const update = useCallback((change: Partial<RecordingSettings>) => write({ ...read(), ...change }), []);
  return [value, update];
}

/** Whether a recording is on now, and the way to turn it off or on (the strip, the studio, Shift+Alt+P). */
export function useRecording(): [boolean, (on: boolean) => void] {
  const [settings, update] = useRecordingSettings();
  return [settings.on, useCallback((on: boolean) => update({ on }), [update])];
}

export function applyPreset(preset: RecordingPreset): Partial<RecordingSettings> {
  return { preset, ...PRESETS[preset].look };
}

// ── What a recording changes on screen ──────────────────────────────────────────────────────────

function inFrame(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Always mounted for a presenter. Applies the settings while recording, and listens for Shift+Alt+P. Inside the
 * phone preview's own frame it applies the hiding and the click marks only, never another phone or frame guide.
 */
export function RecordingEffects() {
  const [settings, update] = useRecordingSettings();
  const [framed] = useState(() => (typeof window === "undefined" ? false : inFrame()));
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.shiftKey && event.altKey && event.code === "KeyP") update({ on: !read().on });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [update]);
  useEffect(() => {
    const root = document.documentElement;
    if (!settings.on) return;
    root.setAttribute("data-rec-hide", settings.hide.join(" "));
    if (settings.scale !== 1) {
      root.setAttribute("data-rec-scale", "");
      root.style.fontSize = `${settings.scale * 100}%`;
    }
    if (settings.reducedMotion) root.setAttribute("data-rec-motion", "reduced");
    return () => {
      root.removeAttribute("data-rec-hide");
      root.removeAttribute("data-rec-scale");
      root.removeAttribute("data-rec-motion");
      root.style.fontSize = "";
    };
  }, [settings.on, settings.hide, settings.scale, settings.reducedMotion]);
  if (!settings.on || typeof document === "undefined") return null;
  return createPortal(
    <>
      {settings.clicks ? <ClickMarks /> : null}
      {settings.cursor ? <CursorRing /> : null}
      {!framed && settings.frame && settings.stage === "desktop" ? <FrameGuide frame={settings.frame} /> : null}
      {!framed && settings.stage === "mobile" ? <MobileStage /> : null}
      {!framed && settings.hide.includes("banner") ? <ExitCorner onExit={() => update({ on: false })} /> : null}
    </>,
    document.body,
  );
}

function useViewport() {
  const [size, setSize] = useState(() => ({ w: typeof window === "undefined" ? 1280 : window.innerWidth, h: typeof window === "undefined" ? 800 : window.innerHeight, dpr: typeof window === "undefined" ? 1 : window.devicePixelRatio || 1 }));
  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return size;
}

/** The largest area of the output's shape that fits the window; outside it is dimmed. */
export function fitFrame(viewport: { w: number; h: number }, frame: { w: number; h: number }) {
  const scale = Math.min(viewport.w / frame.w, viewport.h / frame.h);
  const w = Math.floor(frame.w * scale);
  const h = Math.floor(frame.h * scale);
  return { w, h, x: Math.floor((viewport.w - w) / 2), y: Math.floor((viewport.h - h) / 2) };
}

function FrameGuide({ frame }: { frame: FrameKey }) {
  const viewport = useViewport();
  const spec = FRAMES.find((row) => row.key === frame)!;
  const box = fitFrame(viewport, spec);
  const captured = { w: Math.round(box.w * viewport.dpr), h: Math.round(box.h * viewport.dpr) };
  const exact = captured.w >= spec.w && captured.h >= spec.h;
  const shade = "pointer-events-none fixed bg-black/35";
  return (
    <div aria-hidden className="z-[2147483000]">
      <div className={shade} style={{ left: 0, top: 0, width: "100%", height: box.y }} />
      <div className={shade} style={{ left: 0, top: box.y + box.h, width: "100%", bottom: 0 }} />
      <div className={shade} style={{ left: 0, top: box.y, width: box.x, height: box.h }} />
      <div className={shade} style={{ left: box.x + box.w, top: box.y, right: 0, height: box.h }} />
      <div className="pointer-events-none fixed border-2 border-dashed border-[#6838EF]" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />
      <div className="pointer-events-none fixed rounded-md bg-[#5126C7] px-2 py-1 text-[11px] font-medium text-white shadow" style={{ left: box.x + 8, top: box.y + 8 }}>
        {spec.label} guide · this area captures at {captured.w} × {captured.h}
        {exact ? "" : " (smaller than the output: enlarge the window or lower the interface size)"}
      </div>
    </div>
  );
}

function CursorRing() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const onMove = (event: PointerEvent) => setAt({ x: event.clientX, y: event.clientY });
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);
  if (!at) return null;
  return <div aria-hidden className="pointer-events-none fixed z-[2147483100] size-9 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#6838EF] bg-[#6838EF]/15" style={{ left: at.x, top: at.y }} />;
}

function ClickMarks() {
  const [marks, setMarks] = useState<{ id: number; x: number; y: number }[]>([]);
  useEffect(() => {
    let next = 0;
    const onDown = (event: PointerEvent) => {
      const id = (next += 1);
      setMarks((rows) => [...rows.slice(-5), { id, x: event.clientX, y: event.clientY }]);
      window.setTimeout(() => setMarks((rows) => rows.filter((row) => row.id !== id)), 650);
    };
    window.addEventListener("pointerdown", onDown, { passive: true, capture: true });
    return () => window.removeEventListener("pointerdown", onDown, { capture: true });
  }, []);
  return (
    <>
      {marks.map((mark) => (
        <span key={mark.id} aria-hidden className="pointer-events-none fixed z-[2147483100] size-12 rounded-full border-[3px] border-[#6838EF] bg-[#EEE8FF]/40" style={{ left: mark.x, top: mark.y, animation: "rec-click 600ms ease-out forwards" }} />
      ))}
    </>
  );
}

/** The current page at phone size (390 × 844 CSS pixels, a common modern phone), framed on a quiet backdrop. */
function MobileStage() {
  const viewport = useViewport();
  const [src] = useState(() => window.location.pathname + window.location.search);
  const phone = { w: 390, h: 844 };
  const scale = Math.min(1, (viewport.h - 96) / phone.h, (viewport.w - 48) / phone.w);
  return (
    <div className="fixed inset-0 z-[2147482000] flex flex-col items-center justify-center gap-3 bg-[#F8F9FC]">
      <div style={{ width: phone.w * scale, height: phone.h * scale }}>
        <iframe
          title="Phone-sized preview"
          src={src}
          className="origin-top-left rounded-[2.25rem] border-[10px] border-[#1b0e45] bg-white shadow-2xl"
          style={{ width: phone.w + 20, height: phone.h + 20, transform: `scale(${scale})` }}
        />
      </div>
      <p className="text-xs text-[#5126C7]">Phone-sized preview (390 × 844). Use the page inside the phone; Shift+Alt+P ends recording.</p>
    </div>
  );
}

/** With the demo strip hidden, a corner control that only appears on hover or keyboard focus ends the recording. */
function ExitCorner({ onExit }: { onExit: () => void }) {
  return (
    <button type="button" onClick={onExit} className="fixed bottom-1 left-1 z-[2147483200] rounded-md bg-[#5126C7] px-2 py-1 text-[11px] font-medium text-white opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100">
      End recording (Shift+Alt+P)
    </button>
  );
}

"use client";

/**
 * One video player for Selestial's pages (configured in src/lib/demo/video.ts).
 *
 *   - Wistia, the existing media host: its own accessible player (keyboard controls, captions menu), loaded
 *     only on the page that shows it. A file: the browser's native controls, with caption tracks.
 *   - A fixed 16:9 box from the first paint, so nothing below moves when the player arrives.
 *   - Never autoplays. Loading and failure are said in words; the rest of the page keeps working.
 *   - With no video configured, the `fallback` is shown instead: no play button that does nothing.
 *   - Watch time: `onProgress` reports each mark in WATCH_MARKS once, counting only seconds that were played, so
 *     skipping ahead doesn't count. `onComplete` is the video reaching its end, even after a skip.
 *   - Wistia follows the visitor's Analytics choice (src/lib/consent). Without it Wistia still counts plays and
 *     watch time, but keeps no visitor id in the browser and no history of one viewer.
 */
import { createElement, useCallback, useEffect, useRef, useState } from "react";

import { useConsent } from "@/components/consent/store";
import { allowed } from "@/lib/consent/model";
import type { VideoSource } from "@/lib/demo/video";
import { marksReached, playedShare, type WatchMark } from "@/lib/media/watch";
import { cn } from "@/lib/utils";

const loaded = new Map<string, Promise<void>>();

/** Adds a script once per page, however many players ask for it. */
function script(src: string, module = false): Promise<void> {
  const known = loaded.get(src);
  if (known) return known;
  const promise = new Promise<void>((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = src;
    tag.async = true;
    if (module) tag.type = "module";
    tag.onload = () => resolve();
    tag.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(tag);
  });
  loaded.set(src, promise);
  promise.catch(() => loaded.delete(src));
  return promise;
}

type Props = {
  source: VideoSource;
  /** Shown when no video is configured. */
  fallback: React.ReactNode;
  onStart?: () => void;
  onProgress?: (percent: WatchMark) => void;
  onComplete?: () => void;
  className?: string;
};

type WistiaWindow = Window & { wistiaOptions?: Record<string, unknown>; _wq?: ((wistia: { consent: (allow: boolean) => void }) => void)[] };

/** Gives Wistia the visitor's Analytics choice, before its script loads and again whenever the choice changes. */
function useWistiaConsent() {
  const { ready, choice, gpc } = useConsent();
  useEffect(() => {
    if (!ready) return;
    const win = window as WistiaWindow;
    const allow = allowed("analytics", choice, gpc, Date.now());
    win._wq = win._wq ?? [];
    win._wq.push((wistia) => wistia.consent(allow));
  }, [ready, choice, gpc]);
}

/** Calls `onProgress` once for each mark the watched share (0 to 1) has passed. */
function useWatchMarks(onProgress?: (percent: WatchMark) => void) {
  const reached = useRef(new Set<WatchMark>());
  return useCallback(
    (share: number) => {
      for (const mark of marksReached(share)) {
        if (reached.current.has(mark)) continue;
        reached.current.add(mark);
        onProgress?.(mark);
      }
    },
    [onProgress],
  );
}

export function WelcomeVideo({ source, fallback, onStart, onProgress, onComplete, className }: Props) {
  if (source.kind === "none") return <>{fallback}</>;
  return (
    <figure className={cn("grid gap-3", className)}>
      {source.kind === "wistia" ? <WistiaPlayer source={source} onStart={onStart} onProgress={onProgress} onComplete={onComplete} /> : <FilePlayer source={source} onStart={onStart} onProgress={onProgress} onComplete={onComplete} />}
      {source.transcript?.length ? (
        <details className="group rounded-xl border border-border bg-white px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium text-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">Read the transcript</summary>
          <div className="mt-2 grid gap-2 text-muted-foreground">
            {source.transcript.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </div>
        </details>
      ) : null}
    </figure>
  );
}

function Frame({ children, label, portrait = false }: { children: React.ReactNode; label: string; portrait?: boolean }) {
  return (
    <div role="region" aria-label={label} className={cn(portrait ? "aspect-[9/16]" : "aspect-video", "relative w-full overflow-hidden rounded-2xl border border-border bg-[#f8f9fc] shadow-[0_24px_60px_-40px_rgba(33,26,53,0.45)]")}>
      {children}
    </div>
  );
}

function Problem({ children }: { children: React.ReactNode }) {
  return (
    <div role="status" className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-muted-foreground">
      <p className="max-w-sm">{children}</p>
    </div>
  );
}

function WistiaPlayer({ source, onStart, onProgress, onComplete }: { source: Extract<VideoSource, { kind: "wistia" }> } & Pick<Props, "onStart" | "onProgress" | "onComplete">) {
  const { title, portrait = false, poster, chapters } = source;
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const started = useRef(false);
  const watched = useWatchMarks(onProgress);
  const id = source.mediaId.replace(/[^a-z0-9]/gi, "");
  useWistiaConsent();

  useEffect(() => {
    let alive = true;
    if (chapters === false) {
      const win = window as WistiaWindow;
      win.wistiaOptions = { ...win.wistiaOptions, [id]: { plugin: { chapters: { on: false } } } };
    }
    Promise.all([script("https://fast.wistia.com/player.js"), script(`https://fast.wistia.com/embed/${id}.js`, true)])
      .then(() => customElements.whenDefined("wistia-player"))
      .then(() => alive && setState("ready"))
      .catch(() => alive && setState("failed"));
    const timer = window.setTimeout(() => alive && setState((now) => (now === "loading" ? "failed" : now)), 20000);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [id, chapters]);

  // Only once the player is defined: it can't remove a listener added before that, so each event would count twice.
  useEffect(() => {
    const player = state === "ready" ? box.current?.querySelector("wistia-player") : null;
    if (!player) return;
    const play = () => {
      if (started.current) return;
      started.current = true;
      onStart?.();
    };
    const progress = () => watched((player as Element & { percentWatched?: number }).percentWatched ?? 0);
    const end = () => onComplete?.();
    player.addEventListener("play", play);
    player.addEventListener("percent-watched-change", progress);
    player.addEventListener("ended", end);
    return () => {
      player.removeEventListener("play", play);
      player.removeEventListener("percent-watched-change", progress);
      player.removeEventListener("ended", end);
    };
  }, [state, onStart, onComplete, watched]);

  return (
    <Frame label={title} portrait={portrait}>
      {/*
        Wistia's pre-initialization style, scoped to this one media id: until <wistia-player> is defined it shows
        the swatch, centered and contained, blurred 5px, holding the 16:9 space (the frame is already 16:9, so
        the 56.25% padding fallback is only needed outside it). Once defined, the player draws itself. With our own
        poster, that shows instead, sharp, so the thumbnail is there from the first paint.
      */}
      <style>{`wistia-player[media-id='${id}']:not(:defined){background:center / contain no-repeat url('${poster ?? `https://fast.wistia.com/embed/medias/${id}/swatch`}');display:block;${poster ? "" : "filter:blur(5px);"}height:100%}`}</style>
      <div ref={box} className="absolute inset-0">
        {createElement("wistia-player", { "media-id": id, aspect: portrait ? "0.5625" : "1.7777777777777777", title, ...(poster ? { poster } : {}), class: "block h-full w-full" })}
      </div>
      {state === "loading" ? (
        <div role="status" className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-white/90 to-transparent px-4 pt-8 pb-3 text-center text-xs text-muted-foreground">
          Loading the video…
        </div>
      ) : null}
      {state === "failed" ? <Problem>The video couldn’t load. Check your connection or try again later. Everything else on this page works without it.</Problem> : null}
    </Frame>
  );
}

function FilePlayer({ source, onStart, onProgress, onComplete }: { source: Extract<VideoSource, { kind: "file" }> } & Pick<Props, "onStart" | "onProgress" | "onComplete">) {
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  const watched = useWatchMarks(onProgress);
  return (
    <Frame label={source.title}>
      {failed ? (
        <Problem>The video couldn’t play. Try again later. Everything else on this page works without it.</Problem>
      ) : (
        <video
          className="absolute inset-0 h-full w-full bg-black object-contain"
          controls
          playsInline
          preload="metadata"
          poster={source.poster}
          aria-label={source.title}
          onPlay={() => {
            if (started.current) return;
            started.current = true;
            onStart?.();
          }}
          onTimeUpdate={(event) => watched(playedShare(event.currentTarget.played, event.currentTarget.duration))}
          onEnded={() => onComplete?.()}
          onError={() => setFailed(true)}
        >
          <source src={source.src} onError={() => setFailed(true)} />
          {(source.captions ?? []).map((track, index) => (
            <track key={track.src} kind="captions" src={track.src} srcLang={track.srclang} label={track.label} default={index === 0} />
          ))}
        </video>
      )}
    </Frame>
  );
}

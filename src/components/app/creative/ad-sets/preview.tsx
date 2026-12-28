"use client";

/** An ad as it will come out: drawn by the same code that makes the file. A video plays here, with its real footage, before anything is made. */
import { useEffect, useRef, useState } from "react";

import { Pause, Play } from "@/components/icons";
import { drawMoment, drawStill, type Ad, type Picture } from "@/lib/app/creative/draw";
import { clipTime } from "@/lib/app/creative/make";
import { cn } from "@/lib/utils";

import { SIZE_SPECS } from "../../../../../convex/lib/marketing/creative/catalog";
import { sceneSeconds, videoSeconds } from "../../../../../convex/lib/marketing/creative/content";
import { focusRing } from "./shared";

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const shape = (ad: Ad) => ({ aspectRatio: `${SIZE_SPECS[ad.size].width} / ${SIZE_SPECS[ad.size].height}` });
const canvasClass = "block h-auto w-full";

/** The words that don't fit, said next to the picture they don't fit in. */
export function Misfit({ over, size }: { over: string[]; size: Ad["size"] }) {
  return over.length ? (
    <p role="status" className="rounded-xl bg-warning/12 px-3 py-2 text-sm text-strong">
      {[...new Set(over)].join(", ")} {over.length > 1 ? "don't" : "doesn't"} fit in the {SIZE_SPECS[size].label.toLowerCase()} size. Use fewer words.
    </p>
  ) : null;
}

/** One picture: a still ad, a card, or one moment of a video. `scale` draws a small one small, for a page with many. */
export function StillPreview({ ad, card = 0, scene, scale = 1, label, className, onFit }: { ad: Ad; card?: number; scene?: number; scale?: number; label: string; className?: string; onFit?: (over: string[]) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const tell = useRef(onFit);
  useEffect(() => {
    tell.current = onFit;
  });
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    const moment = scene === undefined ? null : ad.content.scenes[scene];
    const over = moment ? drawMoment(context, ad, moment, sceneSeconds(moment) * 0.92, sceneSeconds(moment), null) : drawStill(context, ad, card);
    tell.current?.(over);
  }, [ad, card, scene, scale]);
  return <canvas ref={canvas} width={SIZE_SPECS[ad.size].width * scale} height={SIZE_SPECS[ad.size].height * scale} role="img" aria-label={label} style={shape(ad)} className={cn(canvasClass, className)} />;
}

/** The cards in order, swiped or stepped through with the buttons. */
export function CarouselPreview({ ad, label, onFit }: { ad: Ad; label: string; onFit?: (over: string[]) => void }) {
  const [at, setAt] = useState(0);
  const row = useRef<HTMLDivElement>(null);
  const seen = useRef(new Map<number, string[]>());
  const cards = ad.content.cards.length;
  const go = (to: number) => row.current?.children[to]?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", inline: "start", block: "nearest" });
  return (
    <div role="group" aria-roledescription="carousel" aria-label={label} className="relative min-w-0">
      <div ref={row} tabIndex={0} aria-label="Cards. Use the arrow keys to move." onScroll={(event) => setAt(Math.round(event.currentTarget.scrollLeft / Math.max(1, event.currentTarget.clientWidth)))} className={cn("flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]", focusRing)}>
        {ad.content.cards.map((c, i) => (
          <div key={c.id} className="w-full shrink-0 snap-start">
            <StillPreview
              ad={ad}
              card={i}
              label={`Card ${i + 1} of ${cards}: ${c.title}`}
              onFit={(over) => {
                seen.current.set(i, over);
                onFit?.([...seen.current.values()].flat());
              }}
            />
          </div>
        ))}
      </div>
      <div className="flex items-center justify-center gap-0.5 bg-card py-1">
        {ad.content.cards.map((c, i) => (
          <button key={c.id} type="button" aria-label={`Card ${i + 1}`} aria-current={i === at ? "true" : undefined} onClick={() => go(i)} className={cn("grid size-11 place-items-center rounded-full sm:size-8", focusRing)}>
            <span aria-hidden className={cn("block rounded-full transition-all motion-reduce:transition-none", i === at ? "h-2 w-5 bg-brand-500" : "size-2 bg-muted-foreground/45")} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Which scene is on at a moment, and how far into it. */
export function sceneAt(ad: Ad, at: number) {
  let begins = 0;
  const { scenes } = ad.content;
  for (const [i, scene] of scenes.entries()) {
    const length = sceneSeconds(scene);
    if (at < begins + length || i === scenes.length - 1) return { scene, index: i, into: Math.min(length, Math.max(0, at - begins)), length };
    begins += length;
  }
  return null;
}

/**
 * Plays an ad that hasn't been made yet. Footage plays from the person's own file, muted unless the ad keeps its sound.
 * It never starts by itself, and with reduced motion it opens on a still frame like everything else.
 */
export function MotionPreview({ ad, clips, label, onFit, compact, autoplay }: { ad: Ad; clips: ReadonlyMap<string, string>; label: string; onFit?: (over: string[]) => void; compact?: boolean; /** For a tapped example only. */ autoplay?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const total = Math.max(0.1, videoSeconds(ad.content.scenes));
  // Opens where the first scene's words are all there, not on an empty frame.
  const opening = ad.content.scenes[0] ? sceneSeconds(ad.content.scenes[0]) * 0.8 : 0;
  const [at, setAt] = useState(autoplay ? 0 : opening);
  const [playing, setPlaying] = useState(autoplay ?? false);
  const now = useRef(at);
  const state = useRef({ ad, clips, onFit });
  useEffect(() => {
    state.current = { ad, clips, onFit };
  });

  /** Draws a moment, with whatever frame its footage has ready. */
  const draw = useRef((moment: number) => {
    const { ad: latest } = state.current;
    const context = canvas.current?.getContext("2d");
    const found = sceneAt(latest, moment);
    if (!context || !found) return;
    const video = found.scene.assetId ? videos.current.get(found.scene.assetId) : undefined;
    const clip: Picture | null = video && video.readyState >= 2 && video.videoWidth ? { image: video, width: video.videoWidth, height: video.videoHeight } : null;
    drawMoment(context, latest, found.scene, found.into, found.length, clip);
  });
  const clipKey = [...clips].map(([id, url]) => `${id}=${url}`).join("|");
  useEffect(() => {
    const held = videos.current;
    for (const [id, url] of state.current.clips) {
      const video = document.createElement("video");
      Object.assign(video, { src: url, muted: true, playsInline: true, preload: "auto", crossOrigin: "anonymous" });
      video.addEventListener("seeked", () => draw.current(now.current));
      video.addEventListener("loadeddata", () => {
        const found = sceneAt(state.current.ad, now.current);
        if (found?.scene.assetId === id) video.currentTime = clipTime(found.scene, found.into);
      });
      held.set(id, video);
    }
    return () => {
      for (const video of held.values()) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      held.clear();
    };
  }, [clipKey]);

  // Every scene is measured once at rest, so words that don't fit are said without playing it through.
  useEffect(() => {
    const spare = document.createElement("canvas");
    Object.assign(spare, { width: SIZE_SPECS[ad.size].width, height: SIZE_SPECS[ad.size].height });
    const context = spare.getContext("2d")!;
    state.current.onFit?.(ad.content.scenes.flatMap((s) => drawMoment(context, ad, s, sceneSeconds(s) * 0.98, sceneSeconds(s), null)));
    draw.current(now.current);
  }, [ad]);

  useEffect(() => {
    if (!playing) {
      for (const video of videos.current.values()) video.pause();
      return;
    }
    let frame = 0;
    let last = performance.now();
    const step = (time: number) => {
      const moment = now.current + Math.min(0.25, (time - last) / 1000);
      last = time;
      if (moment >= total) {
        now.current = total;
        setAt(total);
        setPlaying(false);
        draw.current(total);
        return;
      }
      now.current = moment;
      const found = sceneAt(state.current.ad, moment);
      for (const [id, video] of videos.current) {
        if (found?.scene.assetId !== id) {
          if (!video.paused) video.pause();
          continue;
        }
        const want = clipTime(found.scene, found.into);
        video.playbackRate = Math.min(8, Math.max(0.25, found.scene.speed ?? 1));
        video.muted = !state.current.ad.content.sound || (found.scene.speed ?? 1) !== 1;
        if (Math.abs(video.currentTime - want) > 0.35) video.currentTime = want;
        if (video.paused) void video.play().catch(() => undefined);
      }
      draw.current(moment);
      setAt(moment);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, total]);

  const seek = (to: number) => {
    now.current = to;
    setAt(to);
    const found = sceneAt(ad, to);
    const video = found?.scene.assetId ? videos.current.get(found.scene.assetId) : undefined;
    if (found && video) video.currentTime = clipTime(found.scene, found.into);
    draw.current(to);
  };
  return (
    <div role="group" aria-label={label} className="min-w-0">
      <canvas ref={canvas} width={SIZE_SPECS[ad.size].width} height={SIZE_SPECS[ad.size].height} role="img" aria-label={`${label}, at ${clock(at)}`} style={shape(ad)} className={canvasClass} />
      <div className={cn("flex items-center gap-1 bg-card pr-3", compact && "pr-2")}>
        <button type="button" aria-label={playing ? "Pause" : "Play"} onClick={() => (playing ? setPlaying(false) : (at >= total - 0.05 && seek(0), setPlaying(true)))} className={cn("grid size-11 shrink-0 place-items-center rounded-xl text-strong hover:bg-state-hover", focusRing)}>
          {playing ? <Pause className="size-4.5" aria-hidden /> : <Play className="size-4.5" aria-hidden />}
        </button>
        <input type="range" min={0} max={total} step={0.05} value={Math.min(at, total)} aria-label="Move through the video" aria-valuetext={`${clock(at)} of ${clock(total)}`} onChange={(event) => (setPlaying(false), seek(Number(event.target.value)))} className="h-11 min-w-0 flex-1 accent-brand-500" />
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {clock(at)} / {clock(total)}
        </span>
      </div>
    </div>
  );
}

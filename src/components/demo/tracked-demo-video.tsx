"use client";

/**
 * Native player for /demo. Nothing is sent until playback actually starts, so a mail scanner that only
 * loads the page records nothing. Unique played ranges are merged; seeking and rewatching do not inflate.
 * Tracking failures never stop the video.
 */
import { useEffect, useRef } from "react";

import {
  DEMO_VIDEO_DURATION_SECONDS,
  intervalsFromPlayed,
  marksReached,
  maxPercent,
  mergeIntervals,
  parseContactId,
  uniqueSeconds,
  type WatchInterval,
} from "../../../convex/lib/demoVideo/intervals";
import { DEMO_VIDEO_1080_URL, DEMO_VIDEO_720_URL, DEMO_VIDEO_POSTER_URL, DEMO_VIDEO_PROGRESS_PATH, DEMO_VIDEO_STORAGE_PREFIX, prefer720p } from "@/lib/demo/tracked-video";

const SEND_EVERY_MS = 10_000;

function storedIntervals(cid: string): WatchInterval[] {
  try {
    const raw = localStorage.getItem(DEMO_VIDEO_STORAGE_PREFIX + cid);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? mergeIntervals(parsed as WatchInterval[]) : [];
  } catch {
    return [];
  }
}

function saveIntervals(cid: string, intervals: WatchInterval[]) {
  try {
    localStorage.setItem(DEMO_VIDEO_STORAGE_PREFIX + cid, JSON.stringify(intervals));
  } catch {
    // Private mode: playback still works.
  }
}

function postProgress(cid: string, intervals: WatchInterval[], beacon: boolean) {
  const body = JSON.stringify({ cid, intervals });
  try {
    if (beacon && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon(DEMO_VIDEO_PROGRESS_PATH, blob)) return;
    }
  } catch {
    // Fall through to fetch.
  }
  void fetch(DEMO_VIDEO_PROGRESS_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    keepalive: true,
    credentials: "same-origin",
  }).catch(() => undefined);
}

function pickSource(): string {
  if (typeof window === "undefined") return DEMO_VIDEO_1080_URL;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return prefer720p({ width: window.innerWidth, saveData: connection?.saveData, effectiveType: connection?.effectiveType }) ? DEMO_VIDEO_720_URL : DEMO_VIDEO_1080_URL;
}

export function TrackedDemoVideo({ cid }: { cid: string | null }) {
  const contactId = parseContactId(cid);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playedOnce = useRef(false);
  const lastSentAt = useRef(0);
  const lastMarks = useRef<number[]>([]);
  const coverage = useRef<WatchInterval[]>([]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("cid")) return;
    url.searchParams.delete("cid");
    const next = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, "", next);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (contactId) coverage.current = storedIntervals(contactId);
    const preferred = pickSource();
    if (!video.src.includes(preferred.split("/").pop() ?? preferred)) video.src = preferred;

    const snapshot = () => {
      const live = intervalsFromPlayed(video.played, DEMO_VIDEO_DURATION_SECONDS);
      coverage.current = mergeIntervals([...coverage.current, ...live]);
      if (contactId) saveIntervals(contactId, coverage.current);
      return coverage.current;
    };

    const send = (immediate: boolean, beacon = false) => {
      if (!contactId || !playedOnce.current) return;
      const intervals = snapshot();
      if (intervals.length === 0) return;
      const now = Date.now();
      if (!immediate && now - lastSentAt.current < SEND_EVERY_MS) return;
      lastSentAt.current = now;
      postProgress(contactId, intervals, beacon);
    };

    const onPlay = () => {
      playedOnce.current = true;
      snapshot();
    };
    const onTime = () => {
      if (!playedOnce.current) return;
      const intervals = snapshot();
      const percent = maxPercent(uniqueSeconds(intervals));
      const marks = marksReached(percent);
      const crossed = marks.some((mark) => !lastMarks.current.includes(mark));
      lastMarks.current = marks;
      send(crossed);
    };
    const onPause = () => send(true);
    const onEnded = () => send(true);
    const onHide = () => {
      if (document.visibilityState === "hidden") send(true, true);
    };
    const onPageHide = () => send(true, true);
    const onError = () => {
      if (!video.src.includes(DEMO_VIDEO_720_URL)) video.src = DEMO_VIDEO_720_URL;
    };

    video.addEventListener("play", onPlay);
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("pause", onPause);
    video.addEventListener("ended", onEnded);
    video.addEventListener("error", onError);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      send(true, true);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("error", onError);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [contactId]);

  return (
    <video
      ref={videoRef}
      className="aspect-video w-full rounded-2xl bg-black"
      controls
      playsInline
      preload="metadata"
      poster={DEMO_VIDEO_POSTER_URL}
      src={DEMO_VIDEO_1080_URL}
      aria-label="Selestial demo video"
    >
      Your browser cannot play this video.
    </video>
  );
}

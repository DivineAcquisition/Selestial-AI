"use client";

/**
 * Where a conversation is read. It opens where the person left it (the end, the first time), follows new words only while
 * they are at the end, and otherwise says there is something new instead of moving the page under them.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useChat } from "@/components/app/chat/chat-context";
import { ArrowDown } from "@/components/icons";

/** Close enough to the end to count as reading the latest. */
const NEAR = 96;

export function Reading({ slot, ready, banner, onBanner, children }: { slot: string; /** The messages are on the page, so a place in them means something. */ ready: boolean; banner: React.ReactNode; /** Whether who this is with is still in view at the top. */ onBanner?: (shown: boolean) => void; children: React.ReactNode }) {
  const { drafts } = useChat();
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  const [away, setAway] = useState(false);

  const toEnd = useCallback(() => {
    const box = scroller.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, []);
  useLayoutEffect(() => {
    if (!ready || placed.current || !scroller.current) return;
    placed.current = true;
    const kept = drafts.scroll.get(slot);
    if (typeof kept === "number") scroller.current.scrollTop = kept;
    else toEnd();
  }, [drafts, ready, slot, toEnd]);
  useEffect(() => {
    if (!content.current) return;
    // New words, a picture that loads or a card that opens: stay at the end if that is where the person is.
    const seen = new ResizeObserver(() => {
      if (placed.current && drafts.scroll.get(slot) !== undefined && typeof drafts.scroll.get(slot) === "number") return;
      if (placed.current) toEnd();
    });
    seen.observe(content.current);
    return () => seen.disconnect();
  }, [drafts, slot, toEnd]);
  useEffect(() => {
    if (!onBanner || !head.current) return;
    const seen = new IntersectionObserver(([entry]) => onBanner(entry.isIntersecting), { root: scroller.current });
    seen.observe(head.current);
    return () => seen.disconnect();
  }, [onBanner]);

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        data-reading
        className="h-full overflow-y-auto overscroll-contain px-4 sm:px-6"
        onScroll={(event) => {
          if (!placed.current) return;
          const box = event.currentTarget;
          const near = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR;
          drafts.scroll.set(slot, near ? "end" : box.scrollTop);
          setAway(!near);
        }}
      >
        <div ref={content} className="mx-auto w-full max-w-(--chat-reading) pb-6">
          <div ref={head}>{banner}</div>
          {children}
        </div>
      </div>
      {away ? (
        <button type="button" onClick={toEnd} className="glass-control absolute bottom-3 left-1/2 inline-flex h-9 -translate-x-1/2 items-center gap-1.5 px-3.5 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:h-11">
          <ArrowDown className="size-4" aria-hidden /> Latest
        </button>
      ) : null}
    </div>
  );
}

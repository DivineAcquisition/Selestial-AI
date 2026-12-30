"use client";

/**
 * Where a conversation is read. It opens where the person left it (the end, the first time), follows new words only while
 * they are at the end, and otherwise says there is something new instead of moving the page under them. Following is a
 * glide, so lines slide up as they are written; a touch of the wheel upward takes the page back at once.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useChat } from "@/components/app/chat/chat-context";
import { ArrowDown } from "@/components/icons";
import { useCalm } from "@/components/motion/preferences";

/** Close enough to the end to count as reading the latest. */
const NEAR = 96;
/** How quickly the page catches up with its end: most of the way in this many milliseconds. */
const GLIDE = 70;

export function Reading({ slot, ready, banner, onBanner, children }: { slot: string; /** The messages are on the page, so a place in them means something. */ ready: boolean; banner: React.ReactNode; /** Whether who this is with is still in view at the top. */ onBanner?: (shown: boolean) => void; children: React.ReactNode }) {
  const { drafts } = useChat();
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  const [away, setAway] = useState(false);

  const calm = useCalm();
  /** The next frame of the glide under way. */
  const glide = useRef<number | null>(null);
  /** Where this last put the page itself. Only a page above it was moved by the person. */
  const put = useRef(0);
  const stay = useCallback(() => {
    if (glide.current !== null) cancelAnimationFrame(glide.current);
    glide.current = null;
  }, []);
  const toEnd = useCallback(() => {
    const box = scroller.current;
    if (!box) return;
    stay();
    box.scrollTop = box.scrollHeight;
    put.current = box.scrollTop;
  }, [stay]);
  const follow = useCallback(() => {
    const box = scroller.current;
    if (!box || glide.current !== null) return;
    const left = () => box.scrollHeight - box.clientHeight - box.scrollTop;
    const land = () => {
      toEnd();
      drafts.scroll.set(slot, "end");
      setAway(false);
    };
    // Nobody sees a page in the background move, and a long way is a jump, not a ride.
    if (calm || document.hidden || left() > box.clientHeight * 1.5) return land();
    let before = performance.now();
    const step = (now: number) => {
      const rest = left();
      if (rest <= 1) return land();
      box.scrollTop += Math.max(1, rest * (1 - Math.exp(-Math.max(0, now - before) / GLIDE)));
      put.current = box.scrollTop;
      before = now;
      glide.current = requestAnimationFrame(step);
    };
    put.current = box.scrollTop;
    glide.current = requestAnimationFrame(step);
  }, [calm, drafts, slot, toEnd]);
  useEffect(() => stay, [stay]);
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
      if (placed.current) follow();
    });
    seen.observe(content.current);
    return () => seen.disconnect();
  }, [drafts, follow, slot]);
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
          // Following moves the page too, and more words may have come before the browser says so: only going back up is the
          // person leaving the end, and it ends the glide.
          const following = typeof drafts.scroll.get(slot) !== "number";
          if ((glide.current !== null || following) && box.scrollTop >= put.current - 1) {
            if (following) drafts.scroll.set(slot, "end");
            return;
          }
          stay();
          // From here on, up is above where they are now, not above where the page was last put.
          put.current = box.scrollTop;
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
        <button type="button" onClick={follow} className="chat-enter glass-control absolute bottom-3 left-1/2 inline-flex h-9 -translate-x-1/2 items-center gap-1.5 px-3.5 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:h-11">
          <ArrowDown className="size-4" aria-hidden /> Latest
        </button>
      ) : null}
    </div>
  );
}

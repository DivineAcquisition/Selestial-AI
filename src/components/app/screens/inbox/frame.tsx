"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * The Inbox's frame, shared by Texts and Email: the list, the open conversation and its details, laid out from the
 * room the page actually has (@container/main, after the sidebar, gutters and any open chat panel), never from the
 * width of the screen.
 *
 *   below 48rem   one pane: the list, or the open conversation (?c= / ?thread= in the address)
 *   48 to 68rem   the list and the conversation; details open in a sheet
 *   68rem and up  all three.
 *
 * The side tracks follow the page's width within fixed bounds (list 280-336px at a quarter of the page, details
 * 260-320px at 23%), so the conversation keeps most of the room and nothing jumps at a breakpoint.
 *
 * Only the list, the messages and the details scroll; each channel keeps its own queries, mutations and composer.
 * The frame owns the list's scroller so a phone's Back returns to the list where it was left.
 */
export function InboxFrame({
  header,
  listHeader,
  list,
  listLabel,
  thread,
  threadLabel,
  details,
  showThread,
  className,
}: {
  /** The page heading, at the top of the list pane: the frame is the whole page, as in a messaging app. */
  header: React.ReactNode;
  /** Under the heading: the queue and search. Doesn't scroll. */
  listHeader: React.ReactNode;
  list: React.ReactNode;
  listLabel: string;
  thread: React.ReactNode;
  threadLabel: string;
  /** The details pane on a wide page. Below 68rem the screen opens the same content in a sheet. */
  details: React.ReactNode;
  /** A conversation is chosen in the address: on a phone it takes the screen in place of the list. */
  showThread: boolean;
  className?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const kept = useRef(0);

  // display:none drops a scroller's position; put the list back where the person left it when it shows again.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && !showThread && kept.current > 0 && el.scrollTop === 0) el.scrollTop = kept.current;
  }, [showThread]);

  return (
    <div
      data-inbox-frame
      className={cn(
        // The page from under the header to above the agent chat button: the app's own measures, once, here.
        "flex h-[calc(100dvh-var(--app-chrome-height)-var(--app-bottom-bar)-var(--app-dock-clearance)-1.25rem)] min-h-[26rem] min-w-0 flex-col sm:h-[calc(100dvh-var(--app-chrome-height)-var(--app-bottom-bar)-var(--app-dock-clearance)-1.5rem)]",
        className,
      )}
    >
      <div
        className={cn(
          "grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)] overflow-hidden",
          "rounded-2xl border border-[var(--panel-border)] bg-card shadow-(--elevation-xs)",
          "grid-cols-[minmax(0,1fr)] @3xl/main:grid-cols-[clamp(17.5rem,25cqi,21rem)_minmax(0,1fr)]",
          "@[68rem]/main:grid-cols-[clamp(17.5rem,25cqi,21rem)_minmax(0,1fr)_clamp(16.25rem,23cqi,20rem)]",
        )}
      >
        <section aria-label={listLabel} className={cn("min-h-0 min-w-0 flex-col border-[var(--panel-border)] @3xl/main:flex @3xl/main:border-e", showThread ? "hidden" : "flex")}>
          <div className="grid shrink-0 gap-2.5 px-3 pt-3 pb-2.5">
            {header}
            {listHeader}
          </div>
          <div
            ref={scroller}
            onScroll={(event) => {
              // Read while the list is on screen: once hidden its position reads 0.
              if (event.currentTarget.offsetParent !== null) kept.current = event.currentTarget.scrollTop;
            }}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2"
          >
            {list}
          </div>
        </section>

        <section aria-label={threadLabel} className={cn("@container/thread min-h-0 min-w-0 flex-col @3xl/main:flex", showThread ? "flex" : "hidden")}>
          {thread}
        </section>

        <aside aria-label="Details" className="hidden min-h-0 min-w-0 overflow-y-auto overscroll-contain border-s border-[var(--panel-border)] @[68rem]/main:block">
          {details}
        </aside>
      </div>
    </div>
  );
}

/**
 * Whether an element is drawn on the page and the tab is in front: false while its pane is display:none (a phone
 * showing the list, a narrow page without the details column) or the tab is in the background. A conversation that
 * isn't shown is never marked read and never announces anyone's presence.
 */
export function useShown(ref: React.RefObject<HTMLElement | null>): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setShown(el.offsetParent !== null && document.visibilityState === "visible");
    check();
    // A pane toggling display changes its intersection, and a resize can move it in or out of the layout.
    const seen = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(check);
    seen?.observe(el);
    const sized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    sized?.observe(el);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("resize", check);
    return () => {
      seen?.disconnect();
      sized?.disconnect();
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("resize", check);
    };
  }, [ref]);
  return shown;
}

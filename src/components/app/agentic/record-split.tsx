"use client";

/**
 * A list with one record open beside it, the rule Applicants set: from a content width of 56rem (`@4xl`)
 * the record sits beside the list, stays in view while the page scrolls and scrolls inside itself; below
 * that it opens under the list and is scrolled to. The record is in the address (`?open=<id>`), so the
 * same link opens it from Home, an overview, chat or a message, and Back closes it.
 */
import { useRouter, useSearchParams } from "next/navigation";
import { Component, useCallback, useEffect, useRef, type ReactNode } from "react";

import { Check, LinkIcon, X, ChevronLeft } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { isUnavailable } from "@/components/app/recovery";
import { openIdFrom, recordHref, withOpen, type RecordKind } from "@/lib/app/record-link";
import { cn } from "@/lib/utils";
import { useCopy } from "@/lib/app/clipboard";

/**
 * The record open on a list page, and how to open or close one. Opening adds one step to go back from;
 * moving between records and closing do not pile more on. `legacy` is the page's older parameter name,
 * still read so links already shared keep working. `panelKeys` are the panel's own section parameters,
 * dropped when another record opens.
 */
export function useOpenRecord(options: { legacy?: string; panelKeys?: readonly string[] } = {}) {
  const params = useSearchParams();
  const openId = openIdFrom(params, options.legacy);
  const { legacy, panelKeys } = options;
  const keys = panelKeys?.join(",");
  const set = useCallback(
    (id: string | null) => {
      const url = new URL(window.location.href);
      const had = openIdFrom(url.searchParams, legacy) !== null;
      const query = withOpen(url.search, id, { legacy, panelKeys: keys ? keys.split(",") : [] });
      const next = `${url.pathname}${query ? `?${query}` : ""}${url.hash}`;
      if (id && !had) window.history.pushState(null, "", next);
      else window.history.replaceState(null, "", next);
    },
    [legacy, keys],
  );
  return { openId, open: useCallback((id: string) => set(id), [set]), close: useCallback(() => set(null), [set]) };
}

/** Opens a record at its own address (`<list>?open=<id>`), for a card on an overview or Home. */
export function useRecordLink(kind: RecordKind) {
  const router = useRouter();
  return useCallback((id: string) => router.push(recordHref(kind, id)), [router, kind]);
}

function CopyRecordLink() {
  const { state, copied, copy } = useCopy();
  return (
    <button
      type="button"
      onClick={() => void copy(window.location.href)}
      className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
    >
      {copied ? <Check className="size-3.5" aria-hidden /> : <LinkIcon className="size-3.5" aria-hidden />}
      {state === "failed" ? "Couldn’t copy" : copied ? "Link copied" : "Copy a link to this"}
    </button>
  );
}

/** A record that does not open says so plainly, and never takes the list down with it. */
export class RecordGuard extends Component<{ children: ReactNode; /** Left out where what it stands in has its own way to close. */ onClose?: () => void }, { failed: boolean; gone: boolean }> {
  state = { failed: false, gone: true };
  static getDerivedStateFromError(error: unknown) {
    return { failed: true, gone: isUnavailable(error) };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="grid gap-3 p-5">
        <p className="text-base font-semibold text-strong">{this.state.gone ? "This record cannot be opened" : "This record couldn’t load"}</p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {this.state.gone ? "It may have been removed, the link may be incomplete, or it may belong to a company you are not signed in to." : "Check your connection and try again."}
        </p>
        <div className="flex gap-2">
          {this.state.gone ? null : (
            <Button variant="outline" size="sm" onClick={() => this.setState({ failed: false, gone: true })}>
              Try again
            </Button>
          )}
          {this.props.onClose ? (
            <Button variant="outline" size="sm" onClick={this.props.onClose}>
              Close
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
}

/**
 * For a record that takes the whole page on a phone: opening it starts at its top with focus in it, and closing it goes
 * back to where the list was, on the row that opened it (`data-conversation`, or whatever the list put focus on).
 */
function usePhoneReturn(on: boolean, openId: string | null, aside: React.RefObject<HTMLElement | null>) {
  const from = useRef<{ top: number; id: string | null }>({ top: 0, id: null });
  useEffect(() => {
    if (!on) return;
    if (!openId) {
      const note = () => (from.current.top = window.scrollY);
      const { id, top } = from.current;
      if (id) {
        const row = document.querySelector<HTMLElement>(`[data-conversation="${CSS.escape(id)}"]`);
        window.scrollTo({ top });
        row?.focus({ preventScroll: true });
        from.current.id = null;
      }
      window.addEventListener("scroll", note, { passive: true });
      return () => window.removeEventListener("scroll", note);
    }
    from.current.id = openId;
    const node = aside.current;
    // Beside the list there is nothing to move: the list keeps its place and its focus.
    if (!node || (node.previousElementSibling as HTMLElement | null)?.offsetParent !== null) return;
    window.scrollTo({ top: 0 });
    node.focus({ preventScroll: true });
  }, [on, openId, aside]);
}

/**
 * The list, and beside it (or under it) the open record. `label` names the record for assistive
 * technology ("Client", "Visit"). `wide` gives the record more room than the list, for records with
 * their own columns, such as a case's evidence. The record is drawn in its own size container
 * (`@container/record`), so its layout follows the panel's width, not the window's.
 */
export function RecordSplit({ openId, label, list, record, onClose, wide = false, back, phoneBack }: { openId: string | null; label: string; list: ReactNode; record: ReactNode; onClose: () => void; wide?: boolean; /** The list's name, for a record that takes the whole page and leads back to it, such as "Pipeline". */ back?: string; /** The list's name, for a record that takes the whole page only where there is no room beside the list, such as a discussion on a phone. Closing it returns to the same place in the list. */ phoneBack?: string }) {
  const aside = useRef<HTMLElement>(null);
  usePhoneReturn(Boolean(phoneBack), openId, aside);
  useEffect(() => {
    const node = aside.current;
    if (!openId || !node || back || phoneBack) return;
    // Under the list (a narrow screen), bring the record into view; beside it, it already is.
    const { top } = node.getBoundingClientRect();
    if (top > window.innerHeight * 0.8 || top < 0) {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      node.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    }
  }, [openId, back, phoneBack]);
  if (openId && back)
    return (
      <section aria-label={label} data-testid="record-panel" className="min-w-0">
        <div className="mb-3 flex items-center justify-between gap-2">
          <button type="button" onClick={onClose} className="-ml-1 inline-flex min-h-9 items-center gap-1 rounded-lg pr-2 text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            <ChevronLeft aria-hidden className="size-4" /> {back}
          </button>
          <CopyRecordLink />
        </div>
        <div className="@container/record min-w-0 [overflow-wrap:anywhere]">
          <RecordGuard key={openId} onClose={onClose}>
            {record}
          </RecordGuard>
        </div>
      </section>
    );
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-5", openId ? (wide ? "@4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]" : "@4xl/main:grid-cols-[minmax(0,1fr)_minmax(22rem,30rem)]") : "")}>
      <div className={cn("min-w-0", openId && phoneBack && "hidden @4xl/main:block")}>{list}</div>
      {openId ? (
        <aside ref={aside} tabIndex={phoneBack ? -1 : undefined} aria-label={label} data-testid="record-panel" className={cn("min-w-0 scroll-mt-20 overflow-hidden rounded-2xl border border-border bg-background @4xl/main:sticky @4xl/main:top-20 @4xl/main:max-h-[calc(100dvh-6rem)] @4xl/main:overflow-y-auto", phoneBack && "outline-none")}>
          <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-background/95 px-3 py-1.5 backdrop-blur">
            {phoneBack ? (
              <button type="button" onClick={onClose} className="-ml-1 inline-flex min-h-11 items-center gap-1 rounded-lg pr-2 text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 @4xl/main:hidden">
                <ChevronLeft aria-hidden className="size-4" /> {phoneBack}
              </button>
            ) : null}
            <CopyRecordLink />
            <Button size="xs" variant="ghost" onClick={onClose} aria-label={`Close the ${label.toLowerCase()}`} className={phoneBack ? "hidden @4xl/main:inline-flex" : undefined}>
              <X aria-hidden /> Close
            </Button>
          </div>
          <div className="@container/record min-w-0 [overflow-wrap:anywhere]">
            <RecordGuard key={openId} onClose={onClose}>
              {record}
            </RecordGuard>
          </div>
        </aside>
      ) : null}
    </div>
  );
}

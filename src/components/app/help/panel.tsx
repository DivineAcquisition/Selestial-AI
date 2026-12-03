"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { useCompany } from "@/components/app/company";
import { useLayoutVariable } from "@/components/app/layout";
import { ArrowLeft, ArrowUpRight, LifeBuoy, X } from "@/components/icons";

import { HelpBoundary } from "./boundary";
import { useHelp, type HelpView } from "./context";
import { HelpBody, useHelpOverview, viewTitle } from "./hub";

export const onHelpPage = (pathname: string) => pathname === "/app/help" || pathname.startsWith("/app/help/");

/** The full-size address for what the panel shows, so "Open full size" lands on the same thing. */
export function helpHref(view: HelpView): string {
  if (view.name === "request") return `/app/help/requests/${view.id}`;
  if (view.name === "home") return "/app/help";
  return `/app/help?tab=${view.name}`;
}

/**
 * Help & Support beside the page. The page underneath stays as it was: nothing typed there is lost, and the
 * panel remembers where it was until it is closed. On a phone it fills the screen.
 */
// Below Tailwind's sm breakpoint the panel fills the screen (its classes below).
const PHONE = "(max-width: 39.99rem)";
const subscribePhone = (change: () => void) => {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};

export function HelpPanel() {
  const help = useHelp();
  // Full screen, the page behind can't be seen, so the panel behaves as a modal: focus and screen readers stay in it.
  const fullScreen = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches, () => false);
  const pathname = usePathname();
  const router = useRouter();
  const panel = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const open = Boolean(help?.open) && !onHelpPage(pathname);
  useLayoutVariable("--app-panel-width", panel, open, (element) => (element.getBoundingClientRect().width >= window.innerWidth ? 0 : element.getBoundingClientRect().width));

  // Moving to a new view moves focus to its heading, so a screen reader hears where it is.
  const viewKey = help ? `${help.view.name}:${"id" in help.view ? help.view.id : ""}` : "";
  useEffect(() => {
    if (!open) return;
    // After this frame's other focus moves (closing Ask Selestial returns focus to its button).
    const frame = requestAnimationFrame(() => heading.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, viewKey]);

  if (!help || !open) return null;
  const { view, show, closeHelp } = help;
  return (
    <div
      id="help-support"
      ref={panel}
      // Beside the page it is a complementary region; filling a phone's screen it is a modal dialog.
      role={fullScreen ? "dialog" : "complementary"}
      aria-modal={fullScreen || undefined}
      aria-label="Help & Support"
      className="live-enter fixed inset-0 z-panel flex flex-col bg-background sm:inset-y-0 sm:right-0 sm:left-auto sm:w-[27rem] sm:border-l sm:border-border sm:shadow-[-24px_0_60px_-30px_rgba(27,14,69,0.45)]"
      onKeyDown={(event) => {
        if (event.key === "Tab" && fullScreen && panel.current) {
          const stops = [...panel.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((element) => element.getClientRects().length);
          const first = stops[0];
          const last = stops.at(-1);
          if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }
        if (event.key === "Escape" && !event.defaultPrevented) {
          const target = event.target as HTMLElement;
          const inner = target.closest("[role=menu],[role=listbox],[role=dialog]");
          if (inner && inner !== panel.current) return;
          closeHelp();
        }
      }}
    >
      <header className="flex items-center gap-1.5 border-b border-border px-3 py-3">
        {view.name !== "home" ? (
          <button type="button" onClick={() => show(view.name === "request" ? { name: "requests" } : { name: "home" })} aria-label="Back" className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            <ArrowLeft className="size-4" aria-hidden />
          </button>
        ) : (
          <LifeBuoy className="mx-1 size-4.5 text-brand-300" aria-hidden />
        )}
        <h2 ref={heading} tabIndex={-1} className="min-w-0 flex-1 truncate font-heading text-base tracking-tight text-strong outline-none">
          {viewTitle(view)}
        </h2>
        <Link href={helpHref(view)} onClick={closeHelp} aria-label="Open Help & Support full size" className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          <ArrowUpRight className="size-4" aria-hidden />
        </Link>
        <button type="button" onClick={closeHelp} aria-label="Close Help & Support" className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          <X className="size-4" aria-hidden />
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-4 pb-4">
        <HelpBoundary compact>
          <PanelBody
            view={view}
            go={show}
            onGuides={() => {
              closeHelp();
              router.push("/app/help?tab=guides");
            }}
            page={pathname}
          />
        </HelpBoundary>
      </div>
    </div>
  );
}

function PanelBody({ view, go, onGuides, page }: { view: HelpView; go: (view: HelpView) => void; onGuides: () => void; page: string }) {
  const { companyId, role } = useCompany();
  const overview = useHelpOverview(companyId);
  return <HelpBody companyId={companyId} overview={overview} view={view} go={go} isOwner={role === "owner"} role={role} compact page={page} onGuides={onGuides} />;
}

/** The count on the sidebar's Help & Support: replies not yet read and requests waiting on this person. */
export function useHelpAttention(): number {
  const { companyId } = useCompany();
  const overview = useHelpOverview(companyId);
  return overview?.attention ?? 0;
}

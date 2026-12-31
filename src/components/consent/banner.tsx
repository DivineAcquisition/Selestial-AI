"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { acknowledgeNotice, closeWithoutChoosing, OPEN, openPreferences, saveChoice, setBannerShowing, useConsent } from "@/components/consent/store";
import { X } from "@/components/icons";
import { allowed } from "@/lib/consent/model";
import type { TrackingTool } from "@/lib/consent/tools";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/selection";

const button = "inline-flex h-11 items-center justify-center rounded-xl border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";
const quiet = cn(button, "glass-button text-[#211a35]");
/** In the banner on a phone: three equal buttons on one line, so the page's own buttons stay in reach above it. */
const slim = "max-sm:px-1.5 max-sm:text-xs max-sm:leading-tight";
const bar = "fixed inset-x-2 bottom-2 z-[60] mx-auto max-w-3xl glass-card rounded-2xl p-2.5 text-[#211a35] shadow-[0_24px_60px_-24px_rgba(33,26,53,0.45)] sm:inset-x-3 sm:bottom-3 sm:p-5 lg:max-w-5xl lg:p-4";

/** While the banner shows, the page keeps its height free at the foot (globals.css --consent-space), so whatever it covers can be scrolled clear. */
function useOwnSpace(showing: boolean) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!showing || !box) return;
    const root = document.documentElement;
    const measure = () => {
      const room = `${Math.ceil(window.innerHeight - box.getBoundingClientRect().top)}px`;
      root.style.setProperty("--consent-space", room);
      // A field or link reached by keyboard stops above the banner, not underneath it.
      root.style.scrollPaddingBottom = room;
    };
    measure();
    setBannerShowing(true);
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => {
      watch.disconnect();
      root.style.removeProperty("--consent-space");
      root.style.removeProperty("scroll-padding-bottom");
      setBannerShowing(false);
    };
  }, [showing]);
  return ref;
}

/**
 * The cookie banner and the preferences dialog. Accepting and rejecting are equally easy: same size, side
 * by side, one click each. "Accept optional" carries the brand gradient; "Reject optional" and "Manage
 * preferences" are outlined (the owner's decision of December 1, 2026, made knowing EU and California rules
 * can treat a highlighted Accept as steering; docs/foundation/04-trust.md). Closing is not accepting. The
 * On a phone the banner is one short line over one row of buttons, and the page keeps its height free at the foot. The
 * dialog can always be reopened from the footer's "Cookie preferences".
 */
export function ConsentControls({ tools }: { tools: TrackingTool[] }) {
  const snap = useConsent();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const configured = tools.filter((tool) => tool.id);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN, show);
    return () => window.removeEventListener(OPEN, show);
  }, []);

  const save = (analytics: boolean, advertising: boolean) => {
    const ok = saveChoice(analytics, advertising);
    setFailed(!ok);
    if (ok) setOpen(false);
  };

  // With an optional tool set up, a real choice is asked for. With none, the banner says so plainly (only essential
  // cookies are used) until the visitor acknowledges it; there is nothing optional to accept or reject.
  const asking = configured.length > 0;
  const showBanner = snap.ready && !snap.closed && !open && (asking ? !snap.current : !snap.noticeSeen);

  const space = useOwnSpace(showBanner);
  const kinds = `analytics${configured.some((tool) => tool.category === "advertising") ? " and advertising" : ""}`;

  return (
    <>
      {showBanner && !asking ? (
        <section ref={space} role="region" aria-label="Cookie notice" className={bar}>
          <div className="flex flex-col gap-2 sm:flex-row sm:gap-3 sm:items-center">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold max-sm:sr-only">Cookies on this site</h2>
              <p className="px-1 text-xs leading-snug text-muted-foreground sm:mt-1 sm:px-0 sm:text-sm sm:leading-relaxed">
                We use only essential cookies, which keep the site working and secure. <span className="max-sm:hidden">No analytics or advertising cookies run here. If we ever add them, we&apos;ll ask you first. </span>
                <a href="/cookies" className="font-medium text-[#5126c7] underline-offset-4 hover:underline">
                  Cookie details
                </a>
              </p>
            </div>
            <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex">
              <button type="button" className={quiet} onClick={openPreferences}>
                Preferences
              </button>
              <button type="button" className={cn(button, "icon-gradient border-[#5126c7]/40")} onClick={acknowledgeNotice}>
                OK
              </button>
            </div>
          </div>
        </section>
      ) : null}
      {showBanner && asking ? (
        <section ref={space} role="region" aria-label="Cookie choices" className={cn(bar, "lg:flex lg:flex-wrap lg:items-center lg:gap-x-5")}>
          <div className="flex items-center gap-1 sm:items-start sm:gap-3 lg:min-w-0 lg:flex-1">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold max-sm:sr-only">Your choice on cookies</h2>
              <p className="px-1 text-xs leading-snug text-muted-foreground sm:mt-1 sm:px-0 sm:text-sm sm:leading-relaxed">
                <span className="sm:hidden">Optional {kinds} tools stay off until you choose. </span>
                <span className="max-sm:hidden">Essential cookies keep this site working. With your permission we also use {kinds} tools. Nothing optional runs until you choose. </span>
                <a href="/cookies" className="font-medium text-[#5126c7] underline-offset-4 hover:underline">
                  Cookies and tracking
                </a>
              </p>
              {snap.gpc ? <p className="mt-1 text-xs text-[#3f1d9e]">Your browser sent a Global Privacy Control signal. We treat it as opting out: advertising stays off.</p> : null}
            </div>
            <button type="button" onClick={closeWithoutChoosing} className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-[#f1f3f8] focus-visible:outline-2 focus-visible:outline-[#6838ef]">
              <X className="size-4" aria-hidden />
              <span className="sr-only">Close without choosing. Optional cookies stay off.</span>
            </button>
          </div>
          <div className="mt-1.5 grid grid-cols-3 gap-1.5 sm:mt-4 sm:gap-2 lg:mt-0">
            <button type="button" className={cn(button, slim, "icon-gradient border-[#5126c7]/40")} onClick={() => save(true, true)}>
              Accept optional
            </button>
            <button type="button" className={cn(quiet, slim)} onClick={() => save(false, false)}>
              Reject optional
            </button>
            <button type="button" className={cn(quiet, slim)} onClick={openPreferences}>
              Manage<span className="max-sm:sr-only">&nbsp;preferences</span>
            </button>
          </div>
          {failed ? (
            <p role="alert" className="mt-2 text-xs text-red-700 lg:basis-full">
              This browser did not let us save your choice. Optional cookies stay off.
            </p>
          ) : null}
        </section>
      ) : null}
      {open ? <Preferences tools={tools} onClose={() => setOpen(false)} onSave={save} failed={failed} /> : null}
    </>
  );
}

function Preferences({ tools, onClose, onSave, failed }: { tools: TrackingTool[]; onClose: () => void; onSave: (analytics: boolean, advertising: boolean) => void; failed: boolean }) {
  const snap = useConsent();
  const [analytics, setAnalytics] = useState(() => allowed("analytics", snap.choice, snap.gpc, Date.now()));
  const [advertising, setAdvertising] = useState(() => allowed("advertising", snap.choice, snap.gpc, Date.now()));
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    opener.current = document.activeElement;
    panel.current?.querySelector<HTMLElement>("input:not([disabled]), button")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key !== "Tab" || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>("button, input:not([disabled]), a[href]")];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      (opener.current as HTMLElement | null)?.focus?.();
    };
  }, [onClose]);

  const group = (category: "analytics" | "advertising") => tools.filter((tool) => tool.category === category);
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-[#211a35]/50 p-3 sm:items-center" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="consent-title" className="max-h-[88vh] w-full max-w-lg overflow-y-auto glass-card rounded-2xl p-5 text-[#211a35] sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 id="consent-title" className="font-heading text-xl tracking-tight">
            Cookie preferences
          </h2>
          <button type="button" onClick={onClose} className="-mt-2 -mr-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-[#f1f3f8] focus-visible:outline-2 focus-visible:outline-[#6838ef]">
            <X className="size-4" aria-hidden />
            <span className="sr-only">Close without saving</span>
          </button>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">Your choice applies to this browser and lasts twelve months, or until you change it here.</p>
        {snap.gpc ? <p className="mt-3 rounded-xl border border-[#d9cfff] bg-[#eee8ff] px-3 py-2 text-sm text-[#3f1d9e]">Your browser sent a Global Privacy Control signal. Advertising stays off. You can still turn analytics on yourself.</p> : null}
        <Category title="Essential" body="Keep the site working and remember this choice. Always on." checked locked tools={[]} />
        <Category title="Analytics" body="Help us see which pages are read." checked={analytics} onChange={setAnalytics} tools={group("analytics")} />
        <Category title="Advertising" body="Measure whether our ads lead to visits and sign-ups." checked={advertising && !snap.gpc} onChange={setAdvertising} locked={snap.gpc} lockedNote={snap.gpc ? "Off because of your Global Privacy Control signal." : undefined} tools={group("advertising")} />
        <div className="mt-5 grid gap-2 sm:grid-cols-3">
          <button type="button" className={cn(button, "icon-gradient border-[#5126c7]/40")} onClick={() => onSave(analytics, advertising && !snap.gpc)}>
            Save choices
          </button>
          <button type="button" className={quiet} onClick={() => onSave(true, !snap.gpc)}>
            Accept optional
          </button>
          <button type="button" className={quiet} onClick={() => onSave(false, false)}>
            Reject optional
          </button>
        </div>
        {failed ? (
          <p role="alert" className="mt-2 text-xs text-red-700">
            This browser did not let us save your choice. Optional cookies stay off.
          </p>
        ) : null}
        <p className="mt-4 text-xs text-muted-foreground">
          Full details: <a href="/cookies" className="font-medium text-[#5126c7] underline-offset-4 hover:underline">Cookies and tracking</a>
        </p>
      </div>
    </div>
  );
}

function Category({ title, body, checked, onChange, locked, lockedNote, tools }: { title: string; body: string; checked: boolean; onChange?: (value: boolean) => void; locked?: boolean; lockedNote?: string; tools: TrackingTool[] }) {
  const id = `consent-${title.toLowerCase()}`;
  const configured = tools.filter((tool) => tool.id);
  return (
    <div className="mt-4 rounded-xl border border-border p-3.5">
      <div className="flex items-start justify-between gap-3">
        <label htmlFor={id} className="min-w-0">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="block text-sm text-muted-foreground">{body}</span>
        </label>
        <Switch id={id} checked={checked} disabled={locked} onChange={(value) => onChange?.(value)} className="mt-1" />
      </div>
      {lockedNote ? <p className="mt-1 text-xs text-[#3f1d9e]">{lockedNote}</p> : null}
      {tools.length > 0 ? (
        <ul className="mt-2 grid gap-1 text-xs text-muted-foreground">
          {tools.map((tool) => (
            <li key={tool.key}>
              <span className="font-medium text-[#211a35]">{tool.name}</span> ({tool.company}){tool.id ? "" : " — not in use on this site"}
            </li>
          ))}
        </ul>
      ) : null}
      {tools.length > 0 && configured.length === 0 ? <p className="mt-1 text-xs text-muted-foreground">None of these is in use on this site right now.</p> : null}
    </div>
  );
}

/** The footer link that reopens the choices at any time. */
export function CookiePreferencesLink({ className }: { className?: string }) {
  return (
    <button type="button" onClick={openPreferences} className={className}>
      Cookie preferences
    </button>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";

import { acknowledgeNotice, closeWithoutChoosing, OPEN, openPreferences, saveChoice, useConsent } from "@/components/consent/store";
import { X } from "@/components/icons";
import { allowed } from "@/lib/consent/model";
import type { TrackingTool } from "@/lib/consent/tools";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/selection";

const button = "inline-flex h-11 items-center justify-center rounded-xl border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";
const quiet = cn(button, "glass-button text-[#211a35]");
/**
 * At the bottom of the screen and over the page, so nothing moves when it appears: in the page's flow it pushed the page
 * down as people reached for a button. Short on a phone, where it would otherwise cover the first button, and under the
 * header and its open menu (z-40 and up).
 */
const banner = "fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 mx-auto max-w-3xl glass-card rounded-2xl p-3.5 text-[#211a35] shadow-[0_24px_60px_-24px_rgba(33,26,53,0.45)] sm:p-5";
const close = "flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-[#f1f3f8] focus-visible:outline-2 focus-visible:outline-[#6838ef]";

/**
 * The cookie banner and the preferences dialog. Accepting and rejecting are equally easy: same size, side
 * by side, one click each. "Accept optional" carries the brand gradient; "Reject optional" and "Manage
 * preferences" are outlined (the owner's decision of December 1, 2026, made knowing EU and California rules
 * can treat a highlighted Accept as steering; docs/foundation/04-trust.md). Closing is not accepting. The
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

  return (
    <>
      {/* The website's chat bubble (ghl-chat-widget.tsx) sits in the same corner, above everything, and covered "Reject optional". It waits for the answer. */}
      {showBanner || open ? <style>{"chat-widget{display:none!important}"}</style> : null}
      {showBanner && !asking ? (
        <section role="region" aria-label="Cookie notice" className={banner}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">Cookies on this site</h2>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                We use only essential cookies, which keep the site working and secure. No analytics or advertising cookies run here. If we ever add them, we&apos;ll ask you first.{" "}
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
        <section role="region" aria-label="Cookie choices" className={banner}>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">Your choice on cookies</h2>
              <p className="mt-1 text-[13px] leading-snug text-muted-foreground sm:text-sm sm:leading-relaxed">
                Essential cookies keep this site working. With your permission we also use analytics{configured.some((tool) => tool.category === "advertising") ? " and advertising" : ""} tools. Nothing optional runs until you choose.{" "}
                <a href="/cookies" className="font-medium text-[#5126c7] underline-offset-4 hover:underline">
                  Cookies and tracking
                </a>
                <span className="sm:hidden">
                  {" · "}
                  <button type="button" className="font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[#6838ef]" onClick={openPreferences}>
                    Manage preferences
                  </button>
                </span>
              </p>
              {snap.gpc ? <p className="mt-1 text-xs text-[#3f1d9e]">Your browser sent a Global Privacy Control signal. We treat it as opting out: advertising stays off.</p> : null}
            </div>
            <button type="button" onClick={closeWithoutChoosing} className={close}>
              <X className="size-4" aria-hidden />
              <span className="sr-only">Close without choosing. Optional cookies stay off.</span>
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:mt-4 sm:grid-cols-3">
            <button type="button" className={cn(button, "icon-gradient border-[#5126c7]/40")} onClick={() => save(true, true)}>
              Accept optional
            </button>
            <button type="button" className={quiet} onClick={() => save(false, false)}>
              Reject optional
            </button>
            <button type="button" className={cn(quiet, "max-sm:hidden")} onClick={openPreferences}>
              Manage preferences
            </button>
          </div>
          {failed ? (
            <p role="alert" className="mt-2 text-xs text-red-700">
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
          <button type="button" onClick={onClose} className={close}>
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

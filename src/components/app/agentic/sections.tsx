"use client";

/**
 * One layout for every agent's Playbook: the everyday sections first, then "Detailed controls" set
 * clearly apart (timing and limits, conditions and exceptions, permissions, connections). One section
 * shows at a time, so a long rule set is never one long page. The others stay mounted but hidden, so an
 * edit in progress in one section is not lost by looking at another. The open section is in the address
 * (`#section`), so it can be linked to, survives a reload and works with Back.
 */
import { useEffect, useId, useRef, useState } from "react";

import { Settings2 as SlidersHorizontal } from "@/components/icons";
import { cn } from "@/lib/utils";

export type PlaybookSection = {
  id: string;
  label: string;
  /** Everyday sections lead; detailed ones sit under "Detailed controls". */
  group?: "everyday" | "detailed";
  /** A short marker after the label, such as a count or "Changed". Words, never colour alone. */
  badge?: React.ReactNode;
  content: React.ReactNode;
};

function readHash(ids: readonly string[]): string | null {
  if (typeof window === "undefined") return null;
  const hash = decodeURIComponent(window.location.hash.replace(/^#/, ""));
  return ids.includes(hash) ? hash : null;
}

export function PlaybookSections({ sections, label = "Playbook sections", initial, className }: { sections: readonly PlaybookSection[]; label?: string; /** The section to open when the address names none, e.g. after a connection returns. */ initial?: string; className?: string }) {
  const ids = sections.map((section) => section.id);
  const first = initial && ids.includes(initial) ? initial : (ids[0] ?? "");
  const [active, setActive] = useState<string>(first);
  const base = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const signature = ids.join("|");

  useEffect(() => {
    const sync = () => {
      const fromHash = readHash(signature.split("|"));
      if (fromHash) setActive(fromHash);
      // Back to the address the page opened on, which names no section: the section it opened with.
      else if (!window.location.hash) setActive(first);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [signature, first]);

  const choose = (id: string, focus = false) => {
    setActive(id);
    // pushState keeps Back working between sections without scrolling to an anchor.
    if (typeof window !== "undefined" && window.location.hash !== `#${id}`) window.history.pushState(null, "", `#${id}`);
    const node = tabs.current[ids.indexOf(id)];
    if (focus) node?.focus();
    // On a phone the strip scrolls sideways: keep the chosen tab in view. Nothing moves where the tabs wrap.
    const strip = node?.closest('[role="tablist"]');
    if (node && strip && strip.scrollWidth > strip.clientWidth) node.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const everyday = sections.filter((section) => section.group !== "detailed");
  const detailed = sections.filter((section) => section.group === "detailed");
  const current = sections.find((section) => section.id === active) ?? sections[0];
  const ordered = [...everyday, ...detailed];

  const onKey = (event: React.KeyboardEvent, id: string) => {
    const at = ordered.findIndex((section) => section.id === id);
    const next = event.key === "ArrowRight" || event.key === "ArrowDown" ? at + 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? ordered.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const target = ordered[(next + ordered.length) % ordered.length];
    choose(target.id, true);
  };

  const tab = (section: PlaybookSection) => {
    const index = ids.indexOf(section.id);
    const selected = section.id === current?.id;
    return (
      <button
        key={section.id}
        ref={(node) => {
          tabs.current[index] = node;
        }}
        type="button"
        role="tab"
        id={`${base}-tab-${section.id}`}
        aria-selected={selected}
        aria-controls={`${base}-panel-${section.id}`}
        tabIndex={selected ? 0 : -1}
        onClick={() => choose(section.id)}
        onKeyDown={(event) => onKey(event, section.id)}
        className={cn(
          "inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 type-nav whitespace-nowrap transition-colors duration-(--duration-fast) ease-standard focus-visible:outline-2 focus-visible:outline-brand-500 motion-reduce:transition-none",
          selected ? "bg-brand-soft font-semibold text-brand-pressed dark:text-brand-200" : "text-muted-foreground hover:bg-state-hover hover:text-strong",
        )}
      >
        {section.label}
        {section.badge ? <span className="text-xs font-normal text-muted-foreground">{section.badge}</span> : null}
      </button>
    );
  };

  return (
    <div className={cn("grid min-w-0 gap-4", className)}>
      {/*
        From a tablet up the tabs wrap rather than scroll: every section stays in view (a sideways strip hid the last
        tabs at 1366px). On a phone, wrapping made four ragged rows, so there they are one row that scrolls sideways,
        and the chosen tab is brought into view. The detailed tabs stay together behind their label.
      */}
      <div role="tablist" aria-label={label} aria-orientation="horizontal" className="flex min-w-0 items-center gap-x-1 gap-y-1.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] max-sm:[mask-image:linear-gradient(to_right,black_88%,transparent)] sm:flex-wrap sm:overflow-visible [&::-webkit-scrollbar]:hidden">
        {everyday.map(tab)}
        {detailed.length ? (
          <span className="flex shrink-0 items-center gap-1 sm:min-w-0 sm:shrink sm:flex-wrap">
            <span aria-hidden className="mx-1 hidden h-5 w-px shrink-0 bg-border sm:block" />
            <span className="inline-flex shrink-0 items-center gap-1 px-1 type-meta font-medium text-fg-tertiary">
              <SlidersHorizontal aria-hidden className="size-3.5" /> Detailed controls
            </span>
            {detailed.map(tab)}
          </span>
        ) : null}
      </div>
      {sections.map((section) => (
        <div
          key={section.id}
          role="tabpanel"
          id={`${base}-panel-${section.id}`}
          aria-labelledby={`${base}-tab-${section.id}`}
          hidden={section.id !== current?.id}
          tabIndex={0}
          className="min-w-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500/50"
        >
          {section.content}
        </div>
      ))}
    </div>
  );
}

/** A short block at the top of a Playbook: what the agent does today, in a few lines, and what comes to you. */
export function HowItWorks({ does, comesToYou, status }: { does: readonly string[]; comesToYou: readonly string[]; status?: React.ReactNode }) {
  return (
    <section aria-label="How it works now" className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-2 sm:p-5">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-strong">What it does for you</h2>
        <ul className="mt-1.5 grid gap-1 text-sm text-muted-foreground">
          {does.map((line) => (
            <li key={line} className="flex gap-2">
              <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-500" />
              {line}
            </li>
          ))}
        </ul>
      </div>
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-strong">What always comes to you</h2>
        <ul className="mt-1.5 grid gap-1 text-sm text-muted-foreground">
          {comesToYou.map((line) => (
            <li key={line} className="flex gap-2">
              <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full border border-strong" />
              {line}
            </li>
          ))}
        </ul>
      </div>
      {status ? <div className="sm:col-span-2">{status}</div> : null}
    </section>
  );
}

/** A section's heading inside a Playbook panel: one short title and, at most, one short line. */
export function SectionIntro({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="font-heading text-base tracking-tight text-strong">{title}</h2>
        {children ? <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{children}</p> : null}
      </div>
      {action}
    </div>
  );
}

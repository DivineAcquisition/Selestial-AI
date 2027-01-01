"use client";

/**
 * One layout for every agent's Playbook (docs/design-system/12-agent-pages.md), always in this order: whose it is and the way
 * back; what stops it, if anything; what it does as a line of steps; a press for each part of its rules people change most,
 * with the finer parts behind "More settings"; and, folded at the end, what it does and what comes to you. A part opens on its
 * own, with the others in a row above it.
 *
 * The parts are tabs whichever way they are drawn, so the arrow keys, Home and End move between them. They stay mounted, so
 * an edit in progress in one is not lost by looking at another. The open one is in the address (`#section`), so it can be
 * linked to, survives a reload and works with Back.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import Link from "next/link";

import { ChevronLeft, ChevronRight, FileText, Settings2 as SlidersHorizontal, type LucideIcon } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { linkTo } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

import { AGENT_NAME, AgentAvatar, type AgentId } from "../agent";
import { IconTile, RoundPress } from "../agreements/look";
import { BIG, PRESS, WHITE } from "../glass";
import { OpenButton } from "../open-button";
import { WorkflowTimeline, type PlaybookFlow } from "./timeline";

export type PlaybookSection = {
  id: string;
  /** Other names an address may use for it, such as something inside it that is linked to. */
  aliases?: readonly string[];
  label: string;
  /** Everyday sections are doors; detailed ones sit behind "More settings". */
  group?: "everyday" | "detailed";
  icon?: LucideIcon;
  /** What it says right now, or what is behind it, on its door. */
  detail?: React.ReactNode;
  /** A short marker after the label, such as a count or "Changed". Words, never colour alone. */
  badge?: React.ReactNode;
  /** The badge is something to fix or decide, so the door marks it. */
  attention?: boolean;
  content?: React.ReactNode;
  /** The agent's own lines of steps. The first section carries them: they are what the Playbook opens on. */
  flows?: readonly PlaybookFlow[];
};

/** The section the address names. `names` holds each section's id, then its other names after a slash. */
function readHash(names: readonly string[]): string | null {
  if (typeof window === "undefined") return null;
  const hash = decodeURIComponent(window.location.hash.replace(/^#/, ""));
  if (!hash) return null;
  return names.map((name) => name.split("/")).find((parts) => parts.includes(hash))?.[0] ?? null;
}

/** Presses in full rows: three or six sit three across, anything else two by two. */
const doorRows = (count: number) => cn("grid gap-3", count > 1 && "@2xl/main:grid-cols-2", count % 3 === 0 && "@3xl/main:grid-cols-3");
const doorLook = cn("flex h-full w-full min-w-0 items-center gap-3.5 rounded-2xl px-4 py-3.5 text-left", PRESS);

function DoorFace({ icon, title, detail, flag, aside, expanded }: { icon: LucideIcon; title: string; detail?: React.ReactNode; flag?: string | null; aside?: React.ReactNode; expanded?: boolean }) {
  return (
    <>
      <IconTile icon={icon} />
      <span className="min-w-0 flex-1">
        <span data-door-title className="block text-base leading-tight font-semibold tracking-[-0.02em] text-strong">{title}</span>
        {/* What needs a person is said in place of what is there now: one line, in violet. */}
        {flag ? <span className="mt-0.5 block text-sm leading-snug font-semibold text-brand-300">{flag}</span> : <span className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted-foreground">{detail}</span>}
      </span>
      {aside}
      <ChevronRight className={cn("size-4 shrink-0 text-brand-300 transition-transform motion-reduce:transition-none", expanded && "rotate-90")} aria-hidden />
    </>
  );
}

/** The top of an agent's Playbook: the way back, whose it is, and what this page says. */
export function PlaybookHeader({ agent, title, onBack, actions, className }: { agent: AgentId; /** The open part. Left out: the Playbook itself. */ title?: React.ReactNode; onBack?: () => void; actions?: React.ReactNode; className?: string }) {
  const name = AGENT_NAME[agent];
  return (
    <header className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-3", className)}>
      <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
        {onBack ? <RoundPress icon={ChevronLeft} label="Back to the Playbook" onPress={onBack} /> : <RoundPress icon={ChevronLeft} label={`Back to ${name}`} href={linkTo(agent)!} />}
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <AgentAvatar agent={agent} size="sm" /> {name} Playbook
          </p>
          <h1 className={cn("mt-1.5", BIG)}>{title ?? `How ${name} works.`}</h1>
        </div>
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** A Playbook before its rules have come. */
export function PlaybookWaiting({ agent }: { agent: AgentId }) {
  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-5">
      <PlaybookHeader agent={agent} />
      <div aria-busy="true" aria-label={`Loading ${AGENT_NAME[agent]}’s Playbook`} className="grid gap-4">
        <Skeleton className="h-64 rounded-3xl" />
        <Skeleton className="h-20 rounded-2xl" />
      </div>
    </div>
  );
}

export function PlaybookSections({ agent, sections, label = `${AGENT_NAME[agent]}’s Playbook`, initial, how, status, notice, className }: { agent: AgentId; sections: readonly PlaybookSection[]; label?: string; /** The section to open when the address names none, e.g. after a connection returns. */ initial?: string; /** What the agent does and what comes to a person (`HowItWorks`), folded at the end. */ how?: React.ReactNode; /** One line under the headline: what stops it, or who confirmed it. */ status?: React.ReactNode; /** Something to decide before the presses. */ notice?: React.ReactNode; className?: string }) {
  const ids = sections.map((section) => section.id);
  const first = initial && ids.includes(initial) ? initial : (ids[0] ?? "");
  const [active, setActive] = useState<string>(first);
  const [more, setMore] = useState(false);
  const base = useId();
  const root = useRef<HTMLDivElement>(null);
  const tabs = useRef<(HTMLElement | null)[]>([]);
  const refocus = useRef<string | null>(null);
  const signature = sections.map((section) => [section.id, ...(section.aliases ?? [])].join("/")).join("|");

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

  useLayoutEffect(() => {
    if (refocus.current === null) return;
    tabs.current[signature.split("|").findIndex((names) => names.split("/")[0] === refocus.current)]?.focus();
    refocus.current = null;
  });

  const choose = (id: string, focus = false) => {
    // A door low on the page opens at the top of its part, and so does the way back.
    if (window.scrollY > 0 && (id === ids[0]) !== (active === ids[0])) window.requestAnimationFrame(() => root.current?.scrollIntoView({ block: "start" }));
    setActive(id);
    // Back on the Playbook's own page, the finer parts are put away again.
    if (id === ids[0]) setMore(false);
    // pushState keeps Back working between sections without scrolling to an anchor.
    if (typeof window !== "undefined" && window.location.hash !== `#${id}`) window.history.pushState(null, "", `#${id}`);
    const node = tabs.current[ids.indexOf(id)];
    // A part behind "More settings" shows with the next paint, so focus follows it there.
    if (focus) refocus.current = id;
    // On a phone the strip scrolls sideways: keep the chosen tab in view. Nothing moves where the tabs wrap.
    const strip = node?.closest('[role="tablist"]');
    if (node && strip && strip.scrollWidth > strip.clientWidth) node.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const everyday = sections.filter((section) => section.group !== "detailed");
  const detailed = sections.filter((section) => section.group === "detailed");
  const current = sections.find((section) => section.id === active) ?? sections[0];
  const ordered = [...everyday, ...detailed];
  // One finer part is a door like the rest; two or more wait behind "More settings", which opens by itself when one of
  // them is reached another way: by keyboard, a link or Back.
  const folded = detailed.length > 1;
  const inside = detailed.some((section) => section.id === current?.id);
  const showMore = !folded || more || inside;
  const needs = detailed.find((section) => section.attention && typeof section.badge === "string");

  const onKey = (event: React.KeyboardEvent, id: string) => {
    const at = ordered.findIndex((section) => section.id === id);
    const next = event.key === "ArrowRight" || event.key === "ArrowDown" ? at + 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? ordered.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const target = ordered[(next + ordered.length) % ordered.length];
    choose(target.id, true);
  };

  const home = sections[0];
  const atHome = current?.id === home?.id;

  const tab = (section: PlaybookSection) => {
    const index = ids.indexOf(section.id);
    const selected = section.id === current?.id;
    const door = atHome && !selected;
    return (
      <OpenButton
        key={section.id}
        ref={(node) => {
          tabs.current[index] = node;
        }}
        role="tab"
        id={`${base}-tab-${section.id}`}
        aria-selected={selected}
        aria-controls={`${base}-panel-${section.id}`}
        tabIndex={selected ? 0 : -1}
        onClick={() => choose(section.id)}
        onKeyDown={(event) => onKey(event, section.id)}
        className={
          door
            ? doorLook
            : cn(
                "inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl px-3.5 type-nav whitespace-nowrap transition-colors duration-(--duration-fast) ease-standard focus-visible:outline-2 focus-visible:outline-brand-500 motion-reduce:transition-none",
                selected ? "bg-brand-soft font-semibold text-brand-pressed dark:text-brand-200" : "text-muted-foreground hover:bg-state-hover hover:text-strong",
                // The Playbook opens on this one, so its tab shows only to someone moving by keyboard.
                atHome && "sr-only focus-visible:not-sr-only focus-visible:inline-flex",
              )
        }
      >
        {door ? (
          <DoorFace icon={section.icon ?? FileText} title={section.label} detail={section.detail} flag={section.attention && typeof section.badge === "string" ? section.badge : null} aside={section.badge && !section.attention ? <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand-300">{section.badge}</span> : null} />
        ) : (
          <>
            <span data-door-title>{section.label}</span>
            {section.badge ? <span className="text-xs font-normal text-muted-foreground">{section.badge}</span> : null}
          </>
        )}
      </OpenButton>
    );
  };
  const moreId = `${base}-more`;
  const moreButton = folded ? (
    <OpenButton
      aria-expanded={showMore}
      aria-controls={moreId}
      disabled={inside}
      onClick={() => setMore(!more)}
      className={atHome ? cn(doorLook, "disabled:opacity-100") : "inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl px-3.5 type-nav whitespace-nowrap text-muted-foreground hover:bg-state-hover hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 disabled:hidden"}
    >
      {atHome ? (
        <DoorFace icon={SlidersHorizontal} title="More settings" detail={detailed.map((section) => section.label).join(", ")} flag={needs ? (needs.badge as string) : null} expanded={showMore} />
      ) : (
        <>
          <SlidersHorizontal aria-hidden className="size-3.5" /> More settings
        </>
      )}
    </OpenButton>
  ) : null;

  return (
    <div ref={root} data-agent-playbook={agent} className={cn("flex min-w-0 scroll-mt-24 flex-col", className)}>
      <PlaybookHeader agent={agent} title={atHome ? undefined : current?.label} onBack={atHome ? undefined : () => choose(home.id, true)} className="order-1 mb-5" />
      {status ? <div className={cn("order-2 mb-4 grid gap-3 empty:hidden", !atHome && "hidden")}>{status}</div> : null}
      {/*
        One tab list, drawn as doors on the Playbook's own page and as a row above an open section. From a tablet up the
        row wraps rather than scrolls; on a phone it is one row that scrolls sideways, with the open one kept in view.
      */}
      <div
        role="tablist"
        aria-label={label}
        aria-orientation="horizontal"
        className={
          atHome
            ? "order-5 mt-4 grid min-w-0 gap-3"
            : "order-3 mb-4 flex min-w-0 items-center gap-x-1 gap-y-1.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] max-sm:[mask-image:linear-gradient(to_right,black_88%,transparent)] sm:flex-wrap sm:overflow-visible [&::-webkit-scrollbar]:hidden"
        }
      >
        <div role="presentation" className={atHome ? doorRows(everyday.length - 1 + (folded ? 1 : detailed.length)) : "contents"}>
          {everyday.map(tab)}
          {folded ? moreButton : detailed.map(tab)}
        </div>
        {folded ? (
          <div role="presentation" id={moreId} hidden={!showMore} className={showMore ? (atHome ? doorRows(detailed.length) : "contents") : undefined}>
            {detailed.map(tab)}
          </div>
        ) : null}
      </div>
      {notice ? <div className={cn("order-4 mt-4 grid gap-4 empty:hidden", !atHome && "hidden")}>{notice}</div> : null}
      {sections.map((section) => (
        <div
          key={section.id}
          role="tabpanel"
          id={`${base}-panel-${section.id}`}
          aria-labelledby={`${base}-tab-${section.id}`}
          hidden={section.id !== current?.id}
          tabIndex={0}
          className="order-3 min-w-0 rounded-3xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500/50"
        >
          {section.flows?.length ? <WorkflowTimeline flows={section.flows} /> : null}
          {section.content}
        </div>
      ))}
      {how ? <div className={cn("order-6 mt-4", !atHome && "hidden")}>{how}</div> : null}
    </div>
  );
}

/** What the agent does today, in a few lines, and what always comes to a person: one press at the end of the page. */
export function HowItWorks({ does, comesToYou }: { does: readonly string[]; comesToYou: readonly string[] }) {
  const list = (title: string, lines: readonly string[], mark: string) => (
    <div className="min-w-0">
      <h2 className="text-sm font-semibold text-strong">{title}</h2>
      <ul className="mt-1.5 grid gap-1 text-sm text-muted-foreground">
        {lines.map((line) => (
          <li key={line} className="flex gap-2">
            <span aria-hidden className={cn("mt-2 size-1.5 shrink-0 rounded-full", mark)} />
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <details className={cn("group rounded-2xl", WHITE)}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 text-sm font-semibold text-strong focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
        What it does, and what comes to you
        <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
      </summary>
      <div className="grid gap-4 px-4 pb-4 sm:grid-cols-2">
        {list("What it does for you", does, "bg-brand-500/40")}
        {list("What always comes to you", comesToYou, "bg-brand-500")}
        <p className="text-sm sm:col-span-2">
          <Link className="font-medium text-brand-300 hover:underline" href="/app/settings/agents">
            Agent Controls: what it may do without asking
          </Link>
        </p>
      </div>
    </details>
  );
}

/** What a section is for, in one short line, under its name. A title only where the section holds several parts. */
export function SectionIntro({ title, children, action }: { title?: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        {title ? <h2 className="font-heading text-base tracking-tight text-strong">{title}</h2> : null}
        {children ? <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{children}</p> : null}
      </div>
      {action}
    </div>
  );
}

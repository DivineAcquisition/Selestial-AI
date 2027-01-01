"use client";

import Link from "next/link";
import { useId, useRef, useState, useSyncExternalStore } from "react";

import { PaletteButton } from "@/components/app/command-palette";
import { AgentOverviewBand, AgentOverviewCards } from "@/components/app/agent-overview";
import { Hand, Menu, PanelLeftIcon, ScheduleIcon } from "@/components/icons";
import { PageHeader as SharedPageHeader, useLayoutVariable } from "@/components/app/layout";
import { useSidebarCollapse } from "@/components/app/sidebar-state";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Tooltip } from "@/components/ui/tooltip";
import { ThemeToggle } from "@/components/theme/preferences";
import { linkTo } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

/**
 * The frame every signed-in page sits in. The sidebar is drawn from the navigation definition
 * (src/components/app/sidebar.tsx): fixed on a desk, where it can be collapsed to a strip of icons, and a
 * drawer on a phone that closes once a destination is chosen. Approvals and the Calendar are one click away from anywhere.
 */
export function AppShell({
  company,
  decisionCount,
  sidebar,
  userSlot,
  banner,
  dock,
  assistant,
  notices,
  panel,
  children,
}: {
  company: string;
  decisionCount?: number;
  /** The sidebar. It is given a function to call when a destination is chosen, which closes the drawer. */
  sidebar: (onNavigate?: () => void) => React.ReactNode;
  userSlot?: React.ReactNode;
  banner?: React.ReactNode;
  /** The agent chat button, floating over every page. */
  dock?: React.ReactNode;
  /** "Ask Selestial" in the header. */
  assistant?: React.ReactNode;
  /** The in-app notification inbox in the header. */
  notices?: React.ReactNode;
  /** The chat panel, which stays open across pages. */
  panel?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [menu, setMenu] = useState(false);
  const folding = useSidebarCollapse();
  const sidebarId = useId();
  const approvals = linkTo("approvals");
  // The company-wide Calendar. Dispatch › Schedule stays the staffing view, reached from Calendar and Dispatch.
  const schedule = linkTo("calendar");
  const chrome = useRef<HTMLDivElement>(null);
  // Sticky toolbars, inspectors and the Settings menu start below the header and any banner under it.
  useLayoutVariable("--app-chrome-height", chrome);
  return (
    // data-app-text scopes the operator type, colour and edge tokens (globals.css, "The operator application").
    // data-operator scopes Violet Glass (violet-glass.css): the shell has it, and so does full-screen setup (gate.tsx).
    // data-sidebar narrows --app-sidebar-width for everything placed beside the sidebar, not only the sidebar itself.
    <div data-app-text data-operator data-sidebar={folding?.collapsed ? "collapsed" : "open"} data-menu-open={menu ? "" : undefined} className="glass-canvas flex min-h-dvh">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:inline-flex focus:h-9 focus:items-center focus:rounded-lg focus:bg-primary focus:px-3.5 focus:text-[13px] focus:font-medium focus:text-primary-foreground">
        Skip to content
      </a>
      <aside id={sidebarId} data-rec="sidebar" aria-label="Navigation" className="sticky top-0 hidden h-dvh w-(--app-sidebar-width) glass-nav shrink-0 overflow-hidden border-r transition-[width] duration-(--duration-normal) ease-standard motion-reduce:transition-none lg:block">
        {sidebar()}
      </aside>

      <Sheet open={menu} onOpenChange={setMenu}>
        <SheetPopup side="left" className="glass-nav-solid max-w-[min(19rem,calc(100vw-3rem))]" showCloseButton={false}>
          <SheetTitle className="sr-only">Menu</SheetTitle>
          {menu ? sidebar(() => setMenu(false)) : null}
        </SheetPopup>
      </Sheet>

      {/* With the chat panel open beside the page on a wide screen, the page makes room for it instead of sitting under it. */}
      <div className="flex min-w-0 flex-1 flex-col xl:pr-(--app-panel-width)">
        <div ref={chrome} data-app-chrome className="sticky top-0 z-header">
          <header className="flex h-(--app-header-height) items-center gap-2 glass-bar border-b px-app-gutter">
            <button type="button" onClick={() => setMenu(true)} aria-label="Open menu" className="-ml-1 inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-strong hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500 lg:hidden">
              <Menu className="size-5" aria-hidden />
            </button>
            {folding ? (
              <Tooltip label={folding.collapsed ? "Expand sidebar" : "Collapse sidebar"} side="bottom">
                <button type="button" onClick={folding.toggle} aria-label={folding.collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!folding.collapsed} aria-controls={sidebarId} className="-ml-1.5 hidden size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 lg:inline-flex">
                  <PanelLeftIcon className="size-[18px]" aria-hidden />
                </button>
              </Tooltip>
            ) : null}
            <span title={company} className="min-w-0 truncate text-sm font-semibold text-strong max-sm:sr-only lg:hidden">
              {company}
            </span>
            <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
              <PaletteButton className={cn(HEADER_LINK, ICON_ON_PHONE)} />
              <span data-rec="assistant" className="contents">{assistant}</span>
              <span data-rec="notices" className="contents">{notices}</span>
              {schedule ? (
                <Link href={schedule} aria-label="Calendar" className={cn(HEADER_LINK, ICON_ON_PHONE, "max-[22rem]:hidden")}>
                  <ScheduleIcon className="size-4" aria-hidden />
                  <span className="max-sm:hidden">Calendar</span>
                </Link>
              ) : null}
              {approvals ? (
                <Link
                  href={approvals}
                  aria-label={`Approvals, ${decisionCount ?? 0} waiting`}
                  className={cn(HEADER_LINK, ICON_ON_PHONE)}
                >
                  <Hand className="size-4" aria-hidden />
                  <span className="max-sm:hidden">Approvals</span>
                  <span
                    className={cn(
                      "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 type-meta",
                      // On a phone it sits on the icon, as the notification count does, and only when there is something to count.
                      decisionCount ? "bg-brand-soft text-brand-pressed dark:text-brand-200 max-sm:absolute max-sm:-top-1 max-sm:-right-1 max-sm:h-4.5 max-sm:min-w-4.5 max-sm:bg-brand-500 max-sm:px-1 max-sm:text-2xs max-sm:text-white" : "bg-surface-secondary text-fg-tertiary max-sm:hidden",
                    )}
                    aria-hidden
                  >
                    {decisionCount ?? 0}
                  </span>
                </Link>
              ) : null}
              <ThemeToggle className="max-sm:hidden" />
              <span data-rec="user" className="contents">{userSlot}</span>
            </div>
          </header>
          <div data-rec="banner">{banner}</div>
        </div>
        {/*
          The bottom keeps room for the agent chat button, and for a bar fixed to the bottom when a page has one.
          The page is a size container (@container/main): a layout chooses its columns from the room left
          after the sidebar and any open panel, not from the width of the screen.
        */}
        <main id="content" className="@container/main mx-auto w-full max-w-(--app-width-wide) flex-1 has-data-[page=full]:max-w-none px-app-gutter pt-5 pb-[calc(var(--app-dock-clearance)+var(--app-bottom-bar))] sm:pt-6">{children}</main>
      </div>
      {/* A page that fills the screen (the workflow editor) has its own bar at the foot, where the agent chat button would sit. */}
      <div data-rec="dock" className="contents in-[:has([data-page=full])]:hidden in-data-[menu-open]:hidden">{dock}</div>
      {panel}
    </div>
  );
}

/*
 * The header's links (Calendar, Approvals) are quiet glass capsules (glass-control), one family with the assistant,
 * notification and theme buttons beside them: waiting decisions are a lavender count beside the word rather than an
 * orange button, so the header never shouts.
 */
const HEADER_LINK =
  "glass-control relative inline-flex h-9 items-center gap-1.5 px-3 type-button text-strong pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1 focus-visible:outline-2 focus-visible:outline-brand-500";

/** On a phone the header's links are their icons (each keeps its name for a screen reader), so the account menu at the end is never pushed off the screen. */
const ICON_ON_PHONE = "max-sm:w-9 max-sm:justify-center max-sm:px-0";

/** A page's title, purpose and actions. The shared header (layout.tsx) with the space every page puts under it. */
export function PageHeader({ title, lead, actions, eyebrow, crumbs }: { title: string; lead?: string; actions?: React.ReactNode; eyebrow?: React.ReactNode; crumbs?: readonly { label: string; href?: string | null }[] }) {
  return (
    <>
      <ReturnBanner />
      <AgentOverviewBand />
      <SharedPageHeader title={title} lead={lead} actions={actions} eyebrow={eyebrow} crumbs={crumbs} className="mb-5" />
      <AgentOverviewCards />
    </>
  );
}

/**
 * "Back to …" when a guided step sent the person here to fix something (`?return=/app/…`). Only a path inside the app
 * is honoured, never another site. Read after the page has drawn, so a statically rendered page stays static.
 */
export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value || value.length > 300 || !value.startsWith("/app/") || value.startsWith("//") || /[\\\s]/.test(value)) return null;
  return value;
}

const noSubscribe = () => () => undefined;

export function ReturnBanner() {
  const search = useSyncExternalStore(
    noSubscribe,
    () => window.location.search,
    () => "",
  );
  const back = safeReturnPath(new URLSearchParams(search).get("return"));
  if (!back) return null;
  return (
    <p className="mb-3 rounded-xl border border-brand-500/30 bg-brand-500/[0.06] px-3.5 py-2 text-sm text-foreground">
      When you&apos;re done here,{" "}
      <Link className="font-medium text-brand-300 hover:underline" href={back}>
        go back to where you were
      </Link>
      . It checks again when you return.
    </p>
  );
}

export function Panel({ title, action, children, className, flush }: { title?: string; action?: React.ReactNode; children: React.ReactNode; className?: string; flush?: boolean }) {
  return (
    // data-surface lets content inside drop a frame of its own (an empty state), so a box never sits in a box.
    <section data-surface="panel" className={cn("min-w-0 rounded-2xl border border-border bg-card shadow-[var(--glass-lift,0_0_#0000)]", className)}>
      {title || action ? (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
          {title ? <h2 className="font-heading text-base tracking-tight text-strong">{title}</h2> : <span />}
          {action}
        </header>
      ) : null}
      <div className={cn("min-w-0 [overflow-wrap:anywhere]", flush ? "" : "p-4 sm:p-5")}>{children}</div>
    </section>
  );
}

/**
 * A section whose content is already cards or tiles: a heading on the page, not another box around them, so a
 * card never sits inside a card. Use Panel when the content is rows or a form that needs a surface of its own.
 */
export function PageSection({ title, meta, lead, action, children, className }: { title: string; meta?: React.ReactNode; lead?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("min-w-0", className)}>
      <header className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 id={id} className="flex items-baseline gap-2 font-heading type-section text-strong">
            {title}
            {meta ? <span className="font-sans type-meta font-normal text-muted-foreground tabular-nums">{meta}</span> : null}
          </h2>
          {lead ? <p className="mt-0.5 max-w-3xl text-sm text-pretty text-muted-foreground">{lead}</p> : null}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** For a part of the product that does not exist yet. It says so, and says what will be there. */
export function NotBuilt({ title, body, points }: { title: string; body: string; points?: string[] }) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-card px-5 py-10 text-center sm:px-10">
      <p className="text-base font-semibold text-strong">{title}</p>
      <p className="mx-auto mt-1.5 max-w-xl text-sm leading-relaxed text-muted-foreground">{body}</p>
      {points ? (
        <ul className="mx-auto mt-4 grid max-w-md gap-1 text-left text-sm text-muted-foreground">
          {points.map((point) => (
            <li key={point} className="flex gap-2">
              <span aria-hidden>·</span>
              {point}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

"use client";

/**
 * What Prospector's five views share (docs/prospector/08-five-views.md): its name, the credits left, More, the five places, and above
 * the list the one thing that can't wait. The views are on for a company when the server says so (`company.prospectorViews`); every
 * function behind them checks that again.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";

import { MoreMenu } from "@/components/app/agent-operations/layout";
import { useCompany } from "@/components/app/company";
import { BIG, FOCUS, WHITE } from "@/components/app/glass";
import { useInSight } from "@/components/app/records/in-sight";
import { Bookmark, Coins, Compass, Flag, MessagesSquare, SendIcon, X, type LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { ACCOUNTS_PATH, PROSPECTOR_PATH } from "../shared";
import { CreditsDialog } from "./credits";
import { WatchesSheet } from "./watches";

export type ViewId = "discover" | "opportunities" | "accounts" | "campaigns" | "replies";
export const OPPORTUNITIES_PATH = `${PROSPECTOR_PATH}/opportunities`;
export const CAMPAIGNS_PATH = `${PROSPECTOR_PATH}/campaigns`;
export const REPLIES_PATH = `${PROSPECTOR_PATH}/conversations`;
export const SOURCES_PATH = `${PROSPECTOR_PATH}/sources`;

const PLACES: { id: ViewId; label: string; path: string; icon: LucideIcon }[] = [
  { id: "discover", label: "Discover", path: PROSPECTOR_PATH, icon: Compass },
  { id: "opportunities", label: "Opportunities", path: OPPORTUNITIES_PATH, icon: Flag },
  { id: "accounts", label: "Accounts", path: ACCOUNTS_PATH, icon: Bookmark },
  { id: "campaigns", label: "Campaigns", path: CAMPAIGNS_PATH, icon: SendIcon },
  { id: "replies", label: "Replies", path: REPLIES_PATH, icon: MessagesSquare },
];

export type Shell = FunctionReturnType<typeof api.prospectorDiscover.shell>;
type Opens = { shell: Shell | undefined; watches: () => void; credits: () => void };
const ShellContext = createContext<Opens | null>(null);
/** The frame's own answer, and the two things it opens over the page. */
export function useShell(): Opens {
  const value = useContext(ShellContext);
  if (!value) throw new Error("useShell needs a ViewsFrame");
  return value;
}

/** What a person put away on this device, by what it was about: a new reply or a new failure is another one, and shows. */
function usePutAway(company: string): [string | null, (key: string) => void] {
  const name = `selestial:prospector-strip:${company}`;
  const [here, setHere] = useState<string | null>(null);
  const kept = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return window.localStorage.getItem(name);
      } catch {
        return null;
      }
    },
    () => null,
  );
  return [
    here ?? kept,
    (key) => {
      setHere(key);
      try {
        window.localStorage.setItem(name, key);
      } catch {
        /* Private windows keep it for this page only. */
      }
    },
  ];
}

function Strip({ strip }: { strip: NonNullable<Shell["strip"]> }) {
  const { companyId } = useCompany();
  const [away, putAway] = usePutAway(companyId);
  if (away === strip.key) return null;
  return (
    <section aria-label="What can’t wait" data-strip={strip.tone} className={cn("flex min-w-0 items-center gap-3 rounded-2xl py-2 pr-2 pl-4", WHITE)}>
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", strip.tone === "stop" ? "bg-destructive" : "bg-brand-500")} />
      <p className="min-w-0 flex-1 text-sm leading-snug">
        <span className="font-semibold text-strong">{strip.title}</span>
        {strip.words ? <span className="text-muted-foreground max-sm:hidden"> {strip.words}</span> : null}
      </p>
      <Link href={strip.href} className={cn("inline-flex min-h-11 shrink-0 items-center rounded-lg px-3 text-sm font-semibold text-brand-600 hover:underline sm:min-h-9 dark:text-brand-300", FOCUS)}>
        {strip.press}
      </Link>
      <button type="button" onClick={() => putAway(strip.key)} aria-label={`Put away: ${strip.title}`} className={cn("grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-state-hover hover:text-strong sm:size-9", FOCUS)}>
        <X aria-hidden className="size-4" />
      </button>
    </section>
  );
}

function CreditsButton({ credits, onPress }: { credits: NonNullable<Shell["credits"]>; onPress: () => void }) {
  const of = credits.wallet ? credits.wallet.available + credits.wallet.held : credits.cap;
  const share = of ? Math.max(0, Math.min(1, credits.remaining / of)) : 0;
  const words = credits.wallet ? `${credits.remaining.toLocaleString()} Prospector credits left` : `${credits.remaining.toLocaleString()} of ${credits.cap.toLocaleString()} Prospector credits left this month`;
  return (
    <button type="button" onClick={onPress} data-testid="prospector-credits" aria-label={`${words}. See what was used`} className={cn("inline-flex h-11 items-center gap-2 rounded-lg border border-control bg-card px-3 text-sm font-medium text-strong hover:bg-state-hover sm:h-control-sm", FOCUS)}>
      <Coins aria-hidden className="size-4 text-brand-300" />
      <span className="tabular-nums">{credits.remaining.toLocaleString()}</span>
      <span className="text-muted-foreground max-sm:hidden">credits left</span>
      <span aria-hidden className="h-1.5 w-9 overflow-hidden rounded-full bg-brand-500/15 max-sm:hidden">
        <span className="block h-full rounded-full bg-brand-500" style={{ width: `${Math.round(share * 100)}%` }} />
      </span>
    </button>
  );
}

function Places({ view, shell }: { view: ViewId; shell: Shell | undefined }) {
  const strip = useInSight<HTMLElement>(view);
  return (
    <nav ref={strip} aria-label="Prospector" className="overflow-x-auto shadow-[inset_0_-1px_0_var(--color-border)] [scrollbar-width:none]">
      <ul className="flex w-max min-w-full gap-1 sm:gap-2">
        {PLACES.map(({ id, label, path, icon: Icon }) => {
          const on = id === view;
          const n = id === "opportunities" ? shell?.counts.opportunities : id === "replies" ? shell?.counts.replies : undefined;
          return (
            <li key={id}>
              <Link href={path} aria-current={on ? "page" : undefined} className={cn("flex min-h-11 items-center gap-2 border-b-2 px-2.5 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:px-3", on ? "border-brand-500 text-strong" : "border-transparent text-muted-foreground hover:text-strong")}>
                <Icon aria-hidden className={cn("size-4.5 max-sm:hidden", on && "text-brand-300")} />
                {label}
                {n ? <span className="rounded-full bg-brand-soft px-1.5 py-0.5 text-xs leading-none font-semibold text-state-selected-ink tabular-nums">{n > 99 ? "99+" : n}<span className="sr-only"> waiting</span></span> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function ViewsFrame({ view, children }: { view: ViewId; children: ReactNode }) {
  const { companyId } = useCompany();
  const shell = useQuery(api.prospectorDiscover.shell, { companyId });
  const [open, setOpen] = useState<"watches" | "credits" | null>(null);
  const more = [
    { label: "Watches", hint: "What Prospector looks for on its own", onSelect: () => setOpen("watches") },
    { label: "Sources & coverage", hint: "Where businesses, bids and contacts come from", href: SOURCES_PATH },
    { label: "Activity & receipts", hint: "What was done, and what it cost", href: `${PROSPECTOR_PATH}?view=activity` },
  ];
  const tools = [
    { label: "Playbook", href: `${PROSPECTOR_PATH}/playbook` },
    { label: "Help", href: `${PROSPECTOR_PATH}/guide` },
  ];
  return (
    <ShellContext.Provider value={{ shell, watches: () => setOpen("watches"), credits: () => setOpen("credits") }}>
      <div data-prospector-view={view} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {/* The same on all five, so moving between them moves nothing. Which one this is, the tab says, and the page's own title. */}
          <h1 className={BIG}>
            Prospector<span className="sr-only">, {PLACES.find((place) => place.id === view)!.label}</span>
          </h1>
          <div className="flex items-center gap-2">
            {shell?.credits ? <CreditsButton credits={shell.credits} onPress={() => setOpen("credits")} /> : null}
            <MoreMenu name="Prospector" items={more} tools={tools} />
          </div>
        </header>
        <Places view={view} shell={shell} />
        {shell?.strip ? <Strip strip={shell.strip} /> : null}
        {children}
      </div>
      <WatchesSheet open={open === "watches"} onClose={() => setOpen(null)} />
      <CreditsDialog open={open === "credits"} onClose={() => setOpen(null)} credits={shell?.credits ?? null} />
    </ShellContext.Provider>
  );
}

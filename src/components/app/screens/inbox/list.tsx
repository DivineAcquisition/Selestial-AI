"use client";

import { forwardRef } from "react";

import { Clock, Search, SparklesIcon, TriangleAlert } from "@/components/icons";
import { cn } from "@/lib/utils";

import { avatarTone, initials, phone, shortAgo, waited, type Overview, type Row, type View } from "./shared";

/** Views whose count is a call to act: shown loud. The rest are places to look. */
const LOUD: ReadonlySet<View> = new Set(["needs_you", "review"]);

/** The views, as a vertical rail on a wide screen and a row of chips above the list on a narrow one. */
export function ViewRail({ views, counts, view, onView, layout }: { views: Overview["views"]; counts: Overview["counts"]; view: View; onView: (view: View) => void; layout: "rail" | "chips" }) {
  if (layout === "chips") {
    return (
      <nav aria-label="Inbox views" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        {views.map(({ view: id, label }) => (
          <button
            key={id}
            type="button"
            onClick={() => onView(id)}
            aria-current={id === view ? "page" : undefined}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500",
              id === view ? "border-brand-500/50 bg-brand-500/10 text-strong" : "border-border bg-card text-muted-foreground hover:text-strong",
            )}
          >
            {label}
            <Count n={counts[id]} loud={LOUD.has(id)} active={id === view} />
          </button>
        ))}
      </nav>
    );
  }
  return (
    <nav aria-label="Inbox views" className="grid content-start gap-0.5">
      {views.map(({ view: id, label }) => (
        <button
          key={id}
          type="button"
          onClick={() => onView(id)}
          aria-current={id === view ? "page" : undefined}
          className={cn(
            "flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-brand-500",
            id === view ? "bg-brand-500/10 font-medium text-strong" : "text-muted-foreground hover:bg-muted hover:text-strong",
            (id === "snoozed" || id === "done") && "mt-0",
            id === "snoozed" && "mt-3",
          )}
        >
          <span className="truncate">{label}</span>
          <Count n={counts[id]} loud={LOUD.has(id)} active={id === view} />
        </button>
      ))}
    </nav>
  );
}

function Count({ n, loud, active }: { n: number; loud: boolean; active: boolean }) {
  if (!n) return null;
  return <span className={cn("min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 tabular-nums", loud ? "bg-brand-500 text-white" : active ? "bg-brand-500/15 text-strong" : "bg-muted text-muted-foreground")}>{n > 99 ? "99+" : n}</span>;
}

export function SearchBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="relative block">
      <span className="sr-only">Search conversations</span>
      <Search aria-hidden className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        id="inbox-search"
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search names, numbers, words"
        className="h-9 w-full rounded-lg border border-border bg-card ps-8 pe-8 text-sm text-strong placeholder:text-muted-foreground/70 focus-visible:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500/30"
      />
      <kbd className="pointer-events-none absolute end-2 top-1/2 hidden -translate-y-1/2 rounded border border-border px-1 text-[10px] text-muted-foreground sm:block">/</kbd>
    </label>
  );
}

/** One conversation in the list: who, the last words, and what it is waiting for. */
export const ConversationRow = forwardRef<HTMLButtonElement, { row: Row; selected: boolean; now: number; onOpen: () => void }>(function ConversationRow({ row, selected, now, onOpen }, ref) {
  const typing = row.here.find((h) => h.typing);
  const late = row.waitingSince !== null && now - row.waitingSince > 15 * 60_000;
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-current={selected ? "true" : undefined}
      data-conversation={row.conversationId}
      className={cn(
        "group relative grid w-full grid-cols-[auto_1fr] gap-x-3 rounded-xl px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand-500/50",
        selected ? "bg-brand-500/[0.08] ring-1 ring-brand-500/25" : "hover:bg-muted/70",
      )}
    >
      {row.unread ? <span aria-hidden className="absolute start-1 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-brand-500" /> : null}
      <Avatar name={row.known ? row.name : ""} seed={row.address} here={row.here.length > 0} />
      <span className="min-w-0">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn("truncate text-sm text-strong", row.unread ? "font-semibold" : "font-medium")}>
            {row.known ? row.name : phone(row.address)}
            {row.unread ? <span className="sr-only"> (unread)</span> : null}
          </span>
          <span className={cn("shrink-0 text-[11px] tabular-nums", row.unread ? "font-medium text-brand-300" : "text-muted-foreground")}>{shortAgo(row.lastAt, now)}</span>
        </span>
        <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
          {typing ? (
            <span className="italic text-brand-300">{typing.name} is typing…</span>
          ) : row.preview ? (
            <>
              {row.preview.direction === "out" ? <span className={cn("me-1", "failed" in row.preview && row.preview.failed ? "text-destructive-foreground" : "")}>{"failed" in row.preview && row.preview.failed ? "Not delivered:" : "You:"}</span> : null}
              {row.preview.text || "Photo"}
            </>
          ) : (
            "No texts yet"
          )}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-1">
          {row.waitingSince !== null && !row.done ? (
            <Chip tone={late ? "warning" : "neutral"}>
              <Clock aria-hidden className="size-3" />
              Waiting {waited(row.waitingSince, now)}
            </Chip>
          ) : null}
          {row.drafts > 0 ? (
            <Chip tone="brand">
              <SparklesIcon aria-hidden className="size-3" />
              {row.drafts === 1 ? "Draft to OK" : `${row.drafts} drafts to OK`}
            </Chip>
          ) : null}
          {row.mentionsMe ? <Chip tone="brand">@ you</Chip> : null}
          <Chip tone={row.owner === "review" ? "warning" : "neutral"}>{row.ownerIsMe ? "You" : row.owner === "agents" ? (row.agentsPaused ? "Agents paused" : "Agents") : row.owner === "external" ? "Quo" : row.owner === "review" ? "Needs review" : row.ownerWords}</Chip>
          {row.snoozedUntil ? <Chip tone="neutral">Snoozed</Chip> : null}
          {row.optedOut ? <Chip tone="bad">Opted out</Chip> : null}
          {row.blocked ? (
            <Chip tone="warning">
              <TriangleAlert aria-hidden className="size-3" />
              <span className="sr-only">{row.blocked}</span>
              Can&apos;t send
            </Chip>
          ) : null}
        </span>
      </span>
    </button>
  );
});

const CHIP_TONES = {
  neutral: "bg-muted text-muted-foreground",
  brand: "bg-brand-500/10 text-brand-300",
  warning: "bg-warning/10 text-warning-foreground",
  bad: "bg-destructive/10 text-destructive-foreground",
  good: "bg-success/10 text-success-foreground",
} as const;

export function Chip({ tone, children, className }: { tone: keyof typeof CHIP_TONES; children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-px text-[11px] font-medium leading-4", CHIP_TONES[tone], className)}>{children}</span>;
}

export function Avatar({ name, seed, here, size = "md" }: { name: string; seed: string; here?: boolean; size?: "sm" | "md" | "lg" }) {
  return (
    <span className={cn("relative grid shrink-0 place-items-center rounded-full font-semibold", avatarTone(seed), size === "sm" ? "size-6 text-[10px]" : size === "lg" ? "size-11 text-sm" : "size-9 text-xs")} aria-hidden>
      {name ? initials(name) : "#"}
      {here ? <span className="absolute -end-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-card bg-success" /> : null}
    </span>
  );
}

/** The list, filtered to a view and a search. Search looks in every open conversation, whatever the view. */
export function visibleRows(rows: Row[], view: View, query: string): Row[] {
  const q = query.trim().toLowerCase();
  if (q) {
    const digits = q.replace(/\D/g, "");
    return rows.filter((r) => r.name.toLowerCase().includes(q) || (digits.length >= 3 && r.address.includes(digits)) || (r.preview?.text ?? "").toLowerCase().includes(q));
  }
  const shown = rows.filter((r) => (r.views as string[]).includes(view));
  // Needs you: the longest wait first. Everything else: the newest first.
  if (view === "needs_you") return [...shown].sort((a, b) => (a.waitingSince ?? a.lastAt) - (b.waitingSince ?? b.lastAt));
  return shown;
}

export const EMPTY_WORDS: Record<View, string> = {
  needs_you: "Nothing is waiting on you. Every person who wrote has an answer, and no agent draft needs your OK.",
  mine: "No conversations are yours right now. Sending a reply takes a conversation for you.",
  agents: "No conversations are with the agents right now.",
  review: "Nothing needs review.",
  external: "No conversations are answered in Quo.",
  snoozed: "Nothing is snoozed. Snooze a conversation to hide it until a time you choose.",
  done: "Nothing is marked done yet.",
  opted_out: "Nobody has opted out of texts.",
  all: "No open conversations.",
};

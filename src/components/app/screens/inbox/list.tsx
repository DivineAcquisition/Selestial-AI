"use client";

import { Menu } from "@base-ui/react/menu";
import { forwardRef } from "react";

import { Check, ChevronDown, Clock, Search, SparklesIcon, TriangleAlert } from "@/components/icons";
import { overlayCollisionPadding } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { avatarTone, initials, phone, shortAgo, waited, type Overview, type Row, type View } from "./shared";

/** Views whose count is a call to act: shown loud. The rest are places to look. */
const LOUD: ReadonlySet<View> = new Set(["needs_you", "review"]);

/**
 * The queue being read, with its count, above the search. Every view is one keyboard-operable menu away (arrow keys,
 * Enter, Escape), in the same order and with the same counts as before; there is no column of views to take width
 * from the conversation. While a search is typed the list is every view's, and the trigger says so.
 */
export function QueueMenu({ views, counts, view, onView, searching }: { views: Overview["views"]; counts: Overview["counts"]; view: View; onView: (view: View) => void; searching: boolean }) {
  const label = views.find((v) => v.view === view)?.label ?? "Conversations";
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={searching ? `Search results across every view. Views: ${label} chosen` : `View: ${label}, ${counts[view]} conversation${counts[view] === 1 ? "" : "s"}. Choose another view`}
        className="group inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-lg px-2 text-left text-sm font-semibold text-strong transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500/60 data-[popup-open]:bg-muted"
      >
        <span className="truncate">{searching ? "Search: every view" : label}</span>
        {!searching ? <Count n={counts[view]} loud={LOUD.has(view)} active /> : null}
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-data-[popup-open]:rotate-180 motion-reduce:transition-none" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={4} collisionPadding={overlayCollisionPadding()} className="z-popover">
          <Menu.Popup className="min-w-56 origin-[var(--transform-origin)] rounded-xl border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg shadow-black/10 outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none">
            <Menu.RadioGroup value={view} onValueChange={(next) => onView(next as View)}>
              {views.map(({ view: id, label: words }) => (
                <Menu.RadioItem
                  key={id}
                  value={id}
                  closeOnClick
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left outline-none data-[highlighted]:bg-muted",
                    (id === "snoozed") && "mt-1 border-t border-border pt-2",
                    id === view ? "font-medium text-strong" : "text-muted-foreground",
                  )}
                >
                  <span className="grid size-4 shrink-0 place-items-center">
                    <Menu.RadioItemIndicator>
                      <Check aria-hidden className="size-3.5 text-brand-300" />
                    </Menu.RadioItemIndicator>
                  </span>
                  <span className="flex-1 truncate">{words}</span>
                  <Count n={counts[id]} loud={LOUD.has(id)} active={id === view} />
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function Count({ n, loud, active }: { n: number; loud: boolean; active: boolean }) {
  if (!n) return null;
  return <span className={cn("min-w-5 shrink-0 rounded-full px-1.5 text-center text-2xs leading-5 font-medium tabular-nums", loud ? "bg-brand-500 text-white" : active ? "bg-brand-500/15 text-strong" : "bg-muted text-muted-foreground")}>{n > 99 ? "99+" : n}</span>;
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
        className="h-9 w-full rounded-lg border border-transparent bg-(--inbox-fill) ps-8 pe-8 text-base text-strong transition-colors duration-150 placeholder:text-muted-foreground hover:border-field focus-visible:border-brand-500/60 focus-visible:bg-card focus-visible:outline-2 focus-visible:outline-brand-500/25 motion-reduce:transition-none sm:text-[13px]"
      />
      <kbd className="pointer-events-none absolute end-2 top-1/2 hidden -translate-y-1/2 rounded border border-border bg-card px-1 text-2xs text-muted-foreground sm:block">/</kbd>
    </label>
  );
}

type Reason = { label: string; tone: keyof typeof CHIP_TONES; icon?: "clock" | "alert" | "draft" };

/**
 * The one thing a row leads with, in a fixed order: what stops sending, then a text that didn't go, then an agent's
 * draft to OK, then a mention, then a person waiting. The rest is in the row's spoken description, the open
 * conversation and its details; the composer still names every send restriction.
 */
export function rowReason(row: Row, now: number): Reason | null {
  if (row.optedOut) return { label: "Opted out", tone: "bad" };
  if (row.blocked) return { label: "Can’t send", tone: "warning", icon: "alert" };
  if (row.preview && "failed" in row.preview && row.preview.failed) return { label: "Not delivered", tone: "bad", icon: "alert" };
  if (row.drafts > 0) return { label: row.drafts === 1 ? "Draft to OK" : `${row.drafts} drafts to OK`, tone: "brand", icon: "draft" };
  if (row.mentionsMe) return { label: "@ you", tone: "brand" };
  if (row.waitingSince !== null && !row.done) return { label: `Waiting ${waited(row.waitingSince, now)}`, tone: now - row.waitingSince > 15 * 60_000 ? "warning" : "neutral", icon: "clock" };
  return null;
}

/** Who answers a row, in a word, as the list query says it (no agent or role it doesn't name). */
function ownerOf(row: Row): string {
  if (row.ownerIsMe) return "You";
  if (row.owner === "agents") return row.agentsPaused ? "Agents paused" : "Agents";
  if (row.owner === "external") return row.provider === "highlevel" ? "HighLevel" : "Quo";
  if (row.owner === "review") return "Needs review";
  return row.ownerWords;
}

/** Everything a row knows, said once for a screen reader: the visible row shows only the leading reason. */
function describe(row: Row, now: number): string {
  const parts: string[] = [];
  if (row.unread) parts.push("unread");
  if (row.optedOut) parts.push("opted out");
  if (row.blocked) parts.push(`can’t send: ${row.blocked}`);
  if (row.preview && "failed" in row.preview && row.preview.failed) parts.push("last text not delivered");
  if (row.drafts > 0) parts.push(row.drafts === 1 ? "an agent draft to OK" : `${row.drafts} agent drafts to OK`);
  if (row.mentionsMe) parts.push("you were mentioned");
  if (row.waitingSince !== null && !row.done) parts.push(`waiting ${waited(row.waitingSince, now)}`);
  if (row.snoozedUntil) parts.push("snoozed");
  parts.push(`answered by ${ownerOf(row)}`);
  if (row.here.length) parts.push(`${row.here.map((h) => h.name).join(", ")} ${row.here.length === 1 ? "has" : "have"} it open`);
  return parts.join(", ");
}

/**
 * One conversation in the list: who, when, the last words, and the one reason it may need a person. Unread, selected
 * and waiting are separate marks (a dot and weight, a fill, a chip), so any of them can show with the others.
 */
export const ConversationRow = forwardRef<HTMLButtonElement, { row: Row; selected: boolean; now: number; onOpen: () => void; implicit?: boolean }>(function ConversationRow({ row, selected, now, onOpen, implicit = false }, ref) {
  const typing = row.here.find((h) => h.typing);
  const reason = rowReason(row, now);
  const failed = row.preview && "failed" in row.preview && row.preview.failed;
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-current={selected ? "true" : undefined}
      data-conversation={row.conversationId}
      data-unread={row.unread || undefined}
      className={cn(
        "group relative grid min-h-(--density-inbox-row) w-full grid-cols-[auto_minmax(0,1fr)] content-center gap-x-3 rounded-2xl px-3 py-3 text-left outline-none transition-colors duration-(--duration-fast) ease-standard focus-visible:ring-2 focus-visible:ring-brand-500/60 motion-reduce:transition-none",
        // Chosen: Soft Lavender, the one selected colour; hover is neutral. On a phone with none open, none is.
        selected
          ? implicit
            ? "ring-1 ring-(--panel-border) hover:bg-(--inbox-hover) @3xl/main:bg-(--inbox-selected) @3xl/main:ring-2 @3xl/main:ring-brand-500/60"
            : "bg-(--inbox-selected) ring-2 ring-brand-500/60"
          : "bg-card ring-1 ring-(--panel-border) hover:bg-(--inbox-hover)",
      )}
    >
      <Avatar name={row.known ? row.name : ""} seed={row.address} here={row.here.length > 0} />
      <span className="min-w-0">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn("flex min-w-0 items-center gap-1.5 text-sm leading-5 text-strong", row.unread ? "font-semibold" : "font-medium")}>
            {row.unread ? <span aria-hidden className="size-2 shrink-0 rounded-full bg-brand-500" /> : null}
            <span className="truncate">{row.known ? row.name : phone(row.address)}</span>
          </span>
          <span data-row-time className={cn("shrink-0 type-meta", row.unread ? "font-semibold text-strong" : "text-fg-tertiary")}>{shortAgo(row.lastAt, now)}</span>
        </span>
        <span className={cn("mt-0.5 line-clamp-2 text-xs leading-relaxed", row.unread ? "text-strong/80" : "text-muted-foreground")}>
          {typing ? (
            <span className="italic text-brand-300">{typing.name} is typing…</span>
          ) : row.preview ? (
            <>
              {row.preview.direction === "out" ? <span className={cn("me-1", failed ? "font-medium text-destructive-foreground" : "")}>{failed ? "Not delivered:" : "You:"}</span> : null}
              {row.preview.text || "Photo"}
            </>
          ) : (
            "No texts yet"
          )}
        </span>
        {reason ? (
          <span className="mt-1.5 flex items-center gap-1.5" aria-hidden>
            <Chip tone={reason.tone}>
              {reason.icon === "clock" ? <Clock aria-hidden className="size-3" /> : reason.icon === "alert" ? <TriangleAlert aria-hidden className="size-3" /> : reason.icon === "draft" ? <SparklesIcon aria-hidden className="size-3" /> : null}
              {reason.label}
            </Chip>
          </span>
        ) : null}
        <span className="sr-only">{`, ${describe(row, now)}`}</span>
      </span>
    </button>
  );
});

// Solid soft fills, so a chip reads the same on white and on the selected row's lavender.
const CHIP_TONES = {
  neutral: "bg-muted text-muted-foreground",
  brand: "bg-brand-soft text-state-selected-ink",
  warning: "bg-status-warning-soft text-warning-foreground",
  bad: "bg-status-danger-soft text-destructive-foreground",
  good: "bg-status-success-soft text-success-foreground",
} as const;

export function Chip({ tone, children, className }: { tone: keyof typeof CHIP_TONES; children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-px text-2xs font-medium leading-4", CHIP_TONES[tone], className)}>{children}</span>;
}

export function Avatar({ name, seed, here, size = "md" }: { name: string; seed: string; here?: boolean; size?: "sm" | "md" | "lg" }) {
  return (
    <span className={cn("relative grid shrink-0 place-items-center rounded-full font-semibold", avatarTone(seed), size === "sm" ? "size-6 text-2xs" : size === "lg" ? "size-12 text-sm" : "size-[2.375rem] text-xs")} aria-hidden>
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
  external: "No conversations are answered in Quo or HighLevel.",
  snoozed: "Nothing is snoozed. Snooze a conversation to hide it until a time you choose.",
  done: "Nothing is marked done yet.",
  opted_out: "Nobody has opted out of texts.",
  all: "No open conversations.",
};

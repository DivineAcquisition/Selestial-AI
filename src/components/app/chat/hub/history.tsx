"use client";

/**
 * Chat's history: every conversation this person has, with Selestial AI and with each agent, in one list. What the agents
 * posted for the team is a separate group with its readers named, never mixed in.
 */
import { useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useId, useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { ChevronDown, PinIcon, Plus, Search, Users, X } from "@/components/icons";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { groupByDay, rowTime } from "@/lib/app/chat/history";
import { chatLink, CHAT_ROOT, isRecipient, type Recipient } from "@/lib/app/chat/links";
import { useDebounced } from "@/lib/app/use-debounced";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { ConversationMenu } from "./menu";
import { Face, Hue, nameOf, type Who } from "./recipients";

export type Row = FunctionReturnType<typeof api.chatHistory.list>["rows"][number];
type Page = FunctionReturnType<typeof api.chatHistory.list>;
type Shelf = "active" | "archived";

const PAGE = 30;
/** As much as a page already on screen may grow to before it is cut in two (convex/chatHistory.ts REREAD_MAX). */
const REREAD = 200;

export const rowHref = (row: Pick<Row, "source" | "id" | "recipient">) =>
  chatLink(row.source === "general" ? { kind: "general", id: row.id } : row.source === "agent" ? { kind: "agent", id: row.id } : { kind: "updates", agent: row.recipient as Exclude<Recipient, "selestial"> });

/**
 * The list in pages that stay live. Each page is everything between two places, so a conversation that moves to the top
 * leaves no gap behind it (convex/lib/chat/history.ts). A page keeps what it showed while it is asked again.
 */
function usePages(who: Recipient | null, shelf: Shelf, skip: boolean) {
  const { companyId } = useCompany();
  const [edges, setEdges] = useState<(string | null)[]>([null]);
  const [held, setHeld] = useState<Record<string, Page>>({});
  const queries = useMemo(
    () =>
      skip
        ? {}
        : Object.fromEntries(
            edges.map((cursor, index) => {
              const until = edges[index + 1];
              return [String(index), { query: api.chatHistory.list, args: { companyId, shelf, cursor, limit: until ? REREAD : PAGE, ...(who ? { with: who } : {}), ...(until ? { until } : {}) } }];
            }),
          ),
    [companyId, edges, shelf, skip, who],
  );
  const answers = useQueries(queries) as Record<string, Page | Error | undefined>;
  const pages = edges.map((cursor, index) => {
    const answer = answers[String(index)];
    if (answer instanceof Error) throw answer;
    return answer ?? held[cursor ?? "top"];
  });
  const fresh = edges.flatMap((cursor, index) => {
    const answer = answers[String(index)];
    return answer && !(answer instanceof Error) && held[cursor ?? "top"] !== answer ? [[cursor ?? "top", answer] as const] : [];
  });
  if (fresh.length) setHeld((before) => ({ ...before, ...Object.fromEntries(fresh) }));
  // A page that grew past what one read returns is cut where it stopped, and the rest becomes a page of its own.
  const full = edges.findIndex((_, index) => index < edges.length - 1 && answers[String(index)] && (answers[String(index)] as Page).cursor !== null);
  if (full >= 0) setEdges([...edges.slice(0, full + 1), (answers[String(full)] as Page).cursor, ...edges.slice(full + 1)]);
  const last = pages.at(-1);
  const seen = new Set<string>();
  const rows = pages.flatMap((page) => page?.rows ?? []).filter((row) => (seen.has(row.key) ? false : (seen.add(row.key), true)));
  return { rows, loading: pages[0] === undefined, loadingMore: pages.length > 1 && last === undefined, more: Boolean(last?.cursor), loadMore: () => last?.cursor && setEdges((before) => (before.includes(last.cursor) ? before : [...before, last.cursor])) };
}

const STATE_WORDS: Partial<Record<NonNullable<Row["state"]>, { words: string; tone: string }>> = {
  working: { words: "Working", tone: "text-brand-600" },
  waiting: { words: "Needs your approval", tone: "text-warning-foreground" },
  needs_input: { words: "Has a question", tone: "text-warning-foreground" },
  failed: { words: "Didn't finish", tone: "text-destructive-foreground" },
  stopped: { words: "Stopped", tone: "text-muted-foreground" },
};

function Conversation({ row, open, now, onOpen, onGone }: { row: Row; open: boolean; now: number | null; onOpen?: () => void; onGone: (row: Row) => void }) {
  const { timezone } = useCompany();
  const state = row.state ? STATE_WORDS[row.state] : null;
  return (
    <li className={cn("group/row relative flex items-center rounded-xl", open ? "glass-lens" : "hover:bg-state-hover")} data-conversation={row.key}>
      <Link href={rowHref(row)} onClick={onOpen} aria-current={open ? "page" : undefined} className="flex min-h-14 min-w-0 flex-1 items-center gap-2.5 rounded-xl py-2 pr-2.5 pl-2.5 pointer-coarse:pr-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
        <Face who={row.recipient} size="md" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={cn("min-w-0 flex-1 truncate text-sm", open || row.unread ? "font-semibold" : "font-medium", open ? "text-state-selected-ink" : "text-strong")}>{row.title}</span>
            {now ? (
              <time dateTime={new Date(row.lastAt).toISOString()} className="shrink-0 text-xs text-muted-foreground tabular-nums pointer-fine:group-hover/row:invisible pointer-fine:group-focus-within/row:invisible">
                {rowTime(row.lastAt, now, timezone)}
              </time>
            ) : null}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Hue who={row.recipient} />
            <span className="shrink-0">{row.name}</span>
            {state ? <span className={cn("min-w-0 truncate font-medium", state.tone)}>· {state.words}</span> : null}
            {row.unread && !open ? <span className="ml-auto shrink-0 rounded-full bg-brand-soft px-1.5 text-2xs font-semibold text-brand-pressed dark:text-brand-200">New</span> : null}
          </span>
        </span>
      </Link>
      <ConversationMenu subject={row} onGone={() => onGone(row)} className="pointer-coarse:mr-1 pointer-fine:absolute pointer-fine:top-0.5 pointer-fine:right-1 pointer-fine:opacity-0 pointer-fine:group-focus-within/row:opacity-100 pointer-fine:group-hover/row:opacity-100 pointer-fine:data-[popup-open]:opacity-100" />
    </li>
  );
}

function Group({ label, icon, children }: { label: string; icon?: React.ReactNode; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid gap-0.5">
      <h3 id={id} className="flex items-center gap-1.5 px-2.5 pt-3 pb-1 text-xs font-semibold text-muted-foreground">
        {icon}
        {label}
      </h3>
      <ul className="grid gap-0.5">{children}</ul>
    </section>
  );
}

/** What each agent posted for the team. Who reads it is said on it; what is new is this person's own. */
function SharedUpdates({ who, open, onOpen, now }: { who: Recipient | null; open: string | null; onOpen?: () => void; now: number | null }) {
  const { companyId, timezone } = useCompany();
  const all = useQuery(api.chatHistory.updates, { companyId });
  const rows = (all ?? []).filter((row) => !who || row.recipient === who);
  const fresh = rows.filter((row) => row.unread).length;
  const current = rows.some((row) => rowHref(row) === open);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const id = useId();
  if (!rows.length) return null;
  const shown = chosen ?? current;
  return (
    <section aria-labelledby={`${id}-name`} className="mt-3 rounded-xl border border-(--glass-line) bg-card/60" data-shared-updates>
      <h3>
        <button type="button" aria-expanded={shown} aria-controls={id} onClick={() => setChosen(!shown)} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
          <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span id={`${id}-name`} className="min-w-0 flex-1 text-sm font-medium text-strong">
            Shared updates
          </span>
          {fresh ? <span className="rounded-full bg-brand-soft px-1.5 text-2xs font-semibold text-brand-pressed dark:text-brand-200">{fresh} new</span> : null}
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", shown && "rotate-180")} aria-hidden />
        </button>
      </h3>
      {shown ? (
        <div id={id} className="px-1 pb-1">
          <p className="px-2 pb-1.5 text-xs text-muted-foreground">What agents did or asked on their own. Not private: others on your team read these too.</p>
          <ul className="grid gap-0.5">
            {rows.map((row) => {
              const here = rowHref(row) === open;
              return (
                <li key={row.key}>
                  <Link href={rowHref(row)} onClick={onOpen} aria-current={here ? "page" : undefined} className={cn("flex min-h-12 items-center gap-2.5 rounded-lg px-2 py-1.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500", here ? "glass-lens" : "hover:bg-state-hover")}>
                    <Face who={row.recipient} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-strong">{row.name} updates</span>
                      <span className="block text-xs text-muted-foreground">Read by {row.audience}</span>
                    </span>
                    <span className="grid shrink-0 justify-items-end gap-0.5 text-xs text-muted-foreground">
                      {now ? rowTime(row.lastAt, now, timezone) : ""}
                      {row.unread ? <span className="rounded-full bg-brand-soft px-1.5 text-2xs font-semibold text-brand-pressed dark:text-brand-200">New</span> : null}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function List({ who, shelf, open, onOpen, onGone, now }: { who: Recipient | null; shelf: Shelf; open: string | null; onOpen?: () => void; onGone: (row: Row) => void; now: number | null }) {
  const { companyId, timezone } = useCompany();
  const pins = useQuery(api.chatHistory.pinned, shelf === "active" ? { companyId, ...(who ? { with: who } : {}) } : "skip");
  const { rows, loading, loadingMore, more, loadMore } = usePages(who, shelf, false);
  if (loading || (shelf === "active" && pins === undefined))
    return (
      <div className="grid gap-2 px-1 pt-3" role="status" aria-label="Loading your conversations">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-12 rounded-xl" />
        ))}
      </div>
    );
  const top = pins ?? [];
  const kept = new Set(top.map((row) => row.key));
  const groups = now ? groupByDay(rows.filter((row) => !kept.has(row.key)), now, timezone) : [];
  const line = (row: Row) => <Conversation key={row.key} row={row} open={rowHref(row) === open} now={now} onOpen={onOpen} onGone={onGone} />;
  return (
    <>
      {top.length ? (
        <Group label="Pinned" icon={<PinIcon className="size-3.5" aria-hidden />}>
          {top.map(line)}
        </Group>
      ) : null}
      {shelf === "active" ? <SharedUpdates who={who} open={open} onOpen={onOpen} now={now} /> : null}
      {groups.map((group) => (
        <Group key={group.label} label={group.label}>
          {group.rows.map(line)}
        </Group>
      ))}
      {!rows.length && !top.length ? <p className="px-3 py-8 text-center text-sm text-muted-foreground">{shelf === "archived" ? "Nothing archived." : who ? `No conversations with ${nameOf(who)} yet.` : "Your conversations show here."}</p> : null}
      {more || loadingMore ? (
        <Button variant="ghost" size="sm" loading={loadingMore} onClick={loadMore} className="mt-2 w-full">
          Show older
        </Button>
      ) : null}
    </>
  );
}

function Results({ term, who, shelf, open, onOpen, onGone, onAll, now }: { term: string; who: Recipient | null; shelf: Shelf; open: string | null; onOpen?: () => void; onGone: (row: Row) => void; onAll: (who: Recipient) => void; now: number | null }) {
  const { companyId } = useCompany();
  const found = useQuery(api.chatHistory.search, { companyId, query: term, shelf, ...(who ? { with: who } : {}) });
  if (!found) return <p role="status" className="px-3 py-6 text-center text-sm text-muted-foreground">Searching…</p>;
  return (
    <>
      <p role="status" className="px-2.5 pt-3 pb-1 text-xs font-semibold text-muted-foreground">
        {found.rows.length === 0 ? `Nothing matches “${term}”.` : found.more ? `The ${found.rows.length} latest matches` : `${found.rows.length} ${found.rows.length === 1 ? "match" : "matches"}`}
      </p>
      <ul className="grid gap-0.5">
        {found.rows.map((row) => (
          <Conversation key={row.key} row={row} open={rowHref(row) === open} now={now} onOpen={onOpen} onGone={onGone} />
        ))}
      </ul>
      {found.more && found.named && !who ? (
        <Button variant="ghost" size="sm" onClick={() => onAll(found.named!)} className="mt-2 w-full">
          Show every conversation with {nameOf(found.named)}
        </Button>
      ) : found.more ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">Add a word to narrow this down.</p>
      ) : null}
    </>
  );
}

/** `open` is the address on screen. `onOpen` closes the phone's drawer once something is chosen. */
export function History({ open, people, initial, onOpen, onGone, closing }: { open: string | null; people: Who[] | undefined; initial?: Recipient | null; onOpen?: () => void; onGone: (row: Row) => void; /** The drawer's own way to close, in place of the space it would take. */ closing?: React.ReactNode }) {
  const now = useNow();
  const [query, setQuery] = useState("");
  const [who, setWho] = useState<Recipient | null>(initial ?? null);
  const [shelf, setShelf] = useState<Shelf>("active");
  const term = useDebounced(query.trim(), 200);
  const shared = { open, onOpen, onGone, now };
  return (
    <nav aria-label="Conversations" className="flex min-h-0 flex-1 flex-col">
      <div className="grid gap-2 px-3 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <Link href={CHAT_ROOT} onClick={onOpen} className={cn(buttonVariants({ variant: "outline" }), "flex-1 justify-start")}>
            <Plus className="size-4" aria-hidden /> New chat
          </Link>
          {closing}
        </div>
        <label className="flex h-10 items-center gap-2 rounded-lg border border-field bg-(--field-bg) px-2.5 focus-within:border-brand-500 pointer-coarse:h-11">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="sr-only">Search by topic or agent</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by topic or agent" autoComplete="off" className="w-full min-w-0 bg-transparent text-base text-strong outline-none placeholder:text-placeholder sm:text-sm [&::-webkit-search-cancel-button]:hidden" />
          {query ? (
            <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="-mr-1 inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
              <X className="size-4" aria-hidden />
            </button>
          ) : null}
        </label>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <label className="relative block">
            <span className="sr-only">Conversations with</span>
            <select value={who ?? ""} onChange={(event) => setWho(isRecipient(event.target.value) ? event.target.value : null)} className="h-9 w-full appearance-none rounded-lg border border-field bg-(--field-bg) pr-8 pl-2.5 text-sm text-strong focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:h-11">
              <option value="">With everyone</option>
              {(people ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          </label>
          <button type="button" aria-pressed={shelf === "archived"} onClick={() => setShelf(shelf === "archived" ? "active" : "archived")} className={cn("h-9 rounded-lg border px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:h-11", shelf === "archived" ? "border-brand-500/40 bg-state-selected font-medium text-state-selected-ink" : "border-field text-muted-foreground hover:text-strong")}>
            Archived
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        {term ? (
          <Results key={`${term}:${who}:${shelf}`} term={term} who={who} shelf={shelf} {...shared} onAll={(next) => { setQuery(""); setWho(next); }} />
        ) : (
          <List key={`${who}:${shelf}`} who={who} shelf={shelf} {...shared} />
        )}
      </div>
    </nav>
  );
}

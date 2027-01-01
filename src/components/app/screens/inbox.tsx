"use client";

import { MessagesArt } from "@/components/brand/illustrations";
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AskAbout } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { EmailInbox } from "@/components/app/screens/email-inbox";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { MessagesSquare } from "@/components/icons";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { messageOf } from "@/lib/app/request-error";
import { useQuietly } from "@/lib/app/report-failure";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Composer, type ComposerHandle } from "./inbox/composer";
import { Details } from "./inbox/details";
import { InboxFrame, useShown } from "./inbox/frame";
import { ConversationRow, EMPTY_WORDS, QueueMenu, SearchBox, visibleRows } from "./inbox/list";
import { snoozeChoices, typingIn, type Overview, type View } from "./inbox/shared";
import { Banners, ThreadHeader, Timeline, type Settled } from "./inbox/thread";

const ASK = "Which conversations are waiting on us, and what should I reply first?";
const VIEW_IDS = new Set<string>(["needs_you", "mine", "agents", "review", "external", "snoozed", "done", "opted_out", "all"]);

type Tab = "texts" | "email";

/** Texts or Email, kept in the address (?tab=email) like the rest of the Inbox's place. A two-part switch. */
function InboxTabs({ tab }: { tab: Tab }) {
  const choose = (next: Tab) => {
    const url = new URL(window.location.href);
    if (next === "email") url.searchParams.set("tab", "email");
    else url.searchParams.delete("tab");
    url.searchParams.delete("thread");
    window.history.replaceState(null, "", url.toString());
  };
  return (
    <div role="tablist" aria-label="Conversations" className={cn(trayGroup, "shrink-0")}>
      {(["texts", "email"] as const).map((value) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={tab === value}
          onClick={() => choose(value)}
          className={cn(
            "h-7 rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-brand-500/60 motion-reduce:transition-none",
            tab === value ? trayOn : "text-muted-foreground hover:text-strong",
          )}
        >
          {value === "texts" ? "Texts" : "Email"}
        </button>
      ))}
    </div>
  );
}

/**
 * The Inbox's heading, at the top of the list pane: the name, Texts or Email, and the verified count with the way to
 * ask Selestial AI. The frame takes the whole page, so the conversations keep the room a page title used to take.
 */
function InboxHeader({ count, tab, ask }: { count?: string | null; tab: Tab; ask: string }) {
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg leading-6 font-semibold tracking-[-0.01em] text-strong">Inbox</h1>
        <InboxTabs tab={tab} />
      </div>
      <div className="flex min-h-5 items-center justify-between gap-2 text-xs text-muted-foreground">
        {count ? <p className="min-w-0 font-heading text-xl leading-tight font-semibold tracking-tight text-balance text-strong">{count}</p> : <span />}
        <AskAbout prompt={ask} label="Ask AI" variant="link" className="shrink-0 self-end" />
      </div>
    </div>
  );
}

/**
 * The Inbox: text conversations, and business email conversations (?tab=email; ?thread= opens one, which is where
 * the "An email needs a person" notice links). Both are drawn in the same frame (./inbox/frame.tsx); each keeps its
 * own records, actions and composer.
 */
export function ConversationsScreen() {
  const params = useSearchParams();
  const tab: Tab = params.get("tab") === "email" ? "email" : "texts";
  if (tab === "email") {
    return (
      <EmailInbox
        header={<InboxHeader tab="email" ask="Which email conversations are waiting on us, and what should I reply first?" />}
      />
    );
  }
  return <TextConversations />;
}

/**
 * Texts: every text conversation, whichever number carries it. Three panes on a wide screen (the list, the
 * conversation, and who the person is), one at a time on a phone. The open conversation and the view are in the
 * address (?c=, ?view=), so a link opens the same place and the phone's Back returns to the list.
 */
function TextConversations() {
  const { companyId } = useCompany();
  const overview = useQuery(api.inbox.overview, { companyId });
  const params = useSearchParams();
  const now = useNow();
  const explicit = params.get("c") as Id<"smsConversations"> | null;
  const asked = params.get("view");
  const [chosen, setView] = useState<View | null>(asked && VIEW_IDS.has(asked) ? (asked as View) : null);
  const [query, setQuery] = useState("");
  // A keyboard shortcut that didn't go through says so; before, the conversation simply stayed put (audit finding 07).
  const [shortcutProblem, setShortcutProblem] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const composer = useRef<ComposerHandle>(null);

  // Until a person picks a view, open on the one that has something in it: "Needs you" when anything waits.
  const view: View = chosen ?? (overview && overview.counts.needs_you === 0 ? "all" : "needs_you");

  const rows = useMemo(() => (overview ? visibleRows(overview.rows, view, query) : []), [overview, view, query]);
  const current = explicit ?? rows[0]?.conversationId ?? null;

  const go = useCallback(
    (next: { c?: string | null; view?: View }, push = false) => {
      const url = new URL(window.location.href);
      if (next.c !== undefined) {
        if (next.c) url.searchParams.set("c", next.c);
        else url.searchParams.delete("c");
      }
      if (next.view) url.searchParams.set("view", next.view);
      window.history[push ? "pushState" : "replaceState"](null, "", url.toString());
    },
    [],
  );
  // Opening from the list pushes the address (?c=), so the phone's Back returns to the list; moving between
  // conversations afterwards replaces it. The thread's own Back pops that entry when this page pushed it.
  const explicitPushed = useRef(false);
  const open = useCallback(
    (id: string) => {
      if (!explicit) explicitPushed.current = true;
      go({ c: id }, !explicit);
    },
    [go, explicit],
  );
  useEffect(() => {
    if (!explicit) explicitPushed.current = false;
  }, [explicit]);
  const chooseView = useCallback(
    (next: View) => {
      setView(next);
      setQuery("");
      go({ view: next });
    },
    [go],
  );

  const markDone = useMutation(api.inbox.markDone);
  const snooze = useMutation(api.inbox.snooze);

  // Keyboard: J/K move, R reply, N note, E done, S snooze, / search. Never while typing in a field.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (typingIn(event.target)) {
        if (event.key === "Escape" && (event.target as HTMLElement).id === "inbox-search") {
          setQuery("");
          (event.target as HTMLElement).blur();
        }
        return;
      }
      if (document.querySelector("[data-slot=sheet-popup], [role=menu], [role=dialog]")) return;
      const at = rows.findIndex((r) => r.conversationId === current);
      const key = event.key.toLowerCase();
      if (key === "j" || key === "k") {
        const next = rows[Math.min(rows.length - 1, Math.max(0, at + (key === "j" ? 1 : -1)))];
        if (next) {
          event.preventDefault();
          go({ c: next.conversationId });
          document.querySelector<HTMLElement>(`[data-conversation="${next.conversationId}"]`)?.scrollIntoView({ block: "nearest" });
        }
      } else if (key === "r" || key === "n") {
        event.preventDefault();
        composer.current?.focus(key === "n" ? "note" : "reply");
      } else if (key === "/") {
        event.preventDefault();
        document.getElementById("inbox-search")?.focus();
      } else if ((key === "e" || key === "s") && current) {
        event.preventDefault();
        const following = rows[at + 1] ?? rows[at - 1] ?? null;
        const work = key === "e" ? markDone({ companyId, conversationId: current }) : snooze({ companyId, conversationId: current, until: snoozeChoices(Date.now())[1]!.until });
        setShortcutProblem(null);
        void work.then(() => go({ c: following?.conversationId ?? null })).catch((caught: unknown) => setShortcutProblem(`${key === "e" ? "Not marked done" : "Not snoozed"}: ${messageOf(caught)}`));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, current, go, companyId, markDone, snooze]);

  const needYou = overview?.counts.needs_you ?? 0;
  const header = (
    <InboxHeader
      count={overview && overview.rows.length > 0 ? (needYou ? `${needYou === 1 ? "One person is" : `${needYou} people are`} waiting for you.` : "Nobody’s waiting for you.") : null}
      tab="texts"
      ask={ASK}
    />
  );

  if (overview === undefined) {
    return (
      <>
        <div className="mb-3 max-w-[19rem]">{header}</div>
        <div className="grid h-[calc(100dvh-var(--app-chrome-height)-var(--app-bottom-bar)-var(--app-dock-clearance)-6rem)] min-h-[20rem] gap-3 @3xl/main:grid-cols-[19rem_minmax(0,1fr)]">
          <Skeleton className="rounded-2xl" />
          <Skeleton className="hidden rounded-2xl @3xl/main:block" />
        </div>
      </>
    );
  }

  if (overview.rows.length === 0) {
    return (
      <>
        <div className="mb-3 max-w-[19rem]">{header}</div>
        <Panel>
          <div className="grid justify-items-center gap-2 py-10 text-center">
            <MessagesSquare aria-hidden className="size-8 text-brand-500 dark:text-brand-300" />
            <p className="max-w-md text-sm text-muted-foreground">No text conversations yet. They appear here as soon as a text is sent or received, from your Selestial number or a connected Quo number.</p>
            <Link href="/app/settings/connected-apps" className="text-sm font-medium text-strong underline-offset-2 hover:underline">
              Set up texting in Connected apps
            </Link>
          </div>
        </Panel>
      </>
    );
  }

  const showThread = Boolean(explicit);
  const searching = query.trim().length > 0;
  return (
    <>
      {shortcutProblem ? (
        <p role="status" className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-[#e2d9ff] dark:border-border bg-surface-canvas px-3 py-2 text-xs text-strong">
          <span>{shortcutProblem}</span>
          <button type="button" onClick={() => setShortcutProblem(null)} className="font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            Dismiss
          </button>
        </p>
      ) : null}
      <InboxFrame
        header={header}
        showThread={showThread}
        listLabel="Conversations"
        listHeader={
          <div className="grid gap-2">
            <QueueMenu views={overview.views} counts={overview.counts} view={view} onView={chooseView} searching={searching} />
            <SearchBox value={query} onChange={setQuery} />
          </div>
        }
        list={
          <>
            {searching ? <p className="px-2 pt-1 pb-2 text-2xs text-muted-foreground" aria-live="polite">{rows.length === 0 ? "No conversation matches, in any view." : `${rows.length} match${rows.length === 1 ? "" : "es"} across every view`}</p> : null}
            {!searching && rows.length === 0 ? (
              <div className="grid justify-items-center gap-2 px-3 py-8 text-center">
                <MessagesArt className="size-20" />
                <p className="text-sm text-muted-foreground">{EMPTY_WORDS[view]}</p>
              </div>
            ) : null}
            <ul className="grid gap-2 px-1 pt-0.5">
              {rows.map((row) => (
                <li key={row.conversationId}>
                  <ConversationRow row={row} now={now} selected={row.conversationId === current} implicit={!explicit} onOpen={() => open(row.conversationId)} />
                </li>
              ))}
            </ul>
          </>
        }
        threadLabel="Conversation"
        thread={
          current ? (
            <ThreadPane key={current} conversationId={current} overview={overview} now={now} composer={composer} onBack={() => (explicitPushed.current ? window.history.back() : go({ c: null }))} detailsOpen={detailsOpen} onDetails={() => setDetailsOpen((o) => !o)} />
          ) : (
            <p className="m-auto p-8 text-center text-sm text-muted-foreground">Choose a conversation.</p>
          )
        }
        details={current ? <DetailsLoader conversationId={current} overview={overview} /> : null}
      />

      <Sheet open={detailsOpen} onOpenChange={setDetailsOpen}>
        <SheetPopup side="right" className="overflow-y-auto">
          <SheetTitle className="sr-only">Details</SheetTitle>
          {current ? <DetailsLoader conversationId={current} overview={overview} /> : null}
        </SheetPopup>
      </Sheet>
    </>
  );
}

function DetailsLoader({ conversationId, overview }: { conversationId: Id<"smsConversations">; overview: Overview }) {
  const { companyId } = useCompany();
  const thread = useQuery(api.inbox.thread, { companyId, conversationId });
  if (thread === undefined) return <Skeleton className="m-4 h-64 rounded-xl" />;
  if (thread === null) return null;
  return <Details thread={thread} overview={overview} />;
}

/**
 * One open conversation. While it is open and actually on screen (not behind the list on a phone, not in a background
 * tab) it is marked read as texts arrive, and the team sees who has it open and who is writing, refreshed every 20
 * seconds. A conversation that is mounted but hidden does neither.
 */
function ThreadPane({ conversationId, overview, now, composer, onBack, onDetails, detailsOpen }: { conversationId: Id<"smsConversations">; overview: Overview; now: number; composer: React.RefObject<ComposerHandle | null>; onBack: () => void; onDetails: () => void; detailsOpen: boolean }) {
  const quietly = useQuietly();
  const { companyId } = useCompany();
  const thread = useQuery(api.inbox.thread, { companyId, conversationId });
  const markRead = useMutation(api.inbox.markRead);
  const heartbeat = useMutation(api.inbox.heartbeat);
  const leave = useMutation(api.inbox.leave);
  const pane = useRef<HTMLDivElement>(null);
  const shown = useShown(pane);
  const typing = useRef(false);
  // Drafts this person has just decided (approved, skipped, or replaced by their own words): gone from the thread at
  // once, before the query catches up, so nothing offers to send them a second time.
  const [settled, setSettled] = useState<Settled>(() => new Map());
  const settle = useCallback((approvalId: string, how: "approved" | "skipped" | "replaced") => setSettled((before) => new Map(before).set(approvalId, how)), []);
  // The draft being edited in the composer, if any: its card can't be approved meanwhile.
  const [editing, setEditing] = useState<string | null>(null);

  const lastIn = thread?.items.reduce((at, i) => (i.kind === "text" && i.direction === "in" ? Math.max(at, i.at) : at), 0) ?? 0;
  useEffect(() => {
    if (!thread || !shown) return;
    if (lastIn > thread.readAt || thread.readAt === 0) quietly(markRead({ companyId, conversationId }), "inbox.read");
  }, [thread, shown, lastIn, companyId, conversationId, markRead, quietly]);

  useEffect(() => {
    if (!shown) return;
    const beat = () => {
      if (document.visibilityState !== "visible") return;
      quietly(heartbeat({ companyId, conversationId, typing: typing.current }), "inbox.presence");
    };
    beat();
    const timer = setInterval(beat, 20_000);
    return () => {
      clearInterval(timer);
      quietly(leave({ companyId, conversationId }), "inbox.presence");
    };
  }, [shown, companyId, conversationId, heartbeat, leave, quietly]);

  const onTyping = useCallback(
    (next: boolean) => {
      if (typing.current === next) return;
      typing.current = next;
      if (shown) quietly(heartbeat({ companyId, conversationId, typing: next }), "inbox.presence");
    },
    [heartbeat, companyId, conversationId, quietly, shown],
  );

  return (
    <div ref={pane} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {thread === undefined ? (
        <div className="grid flex-1 content-start gap-3 p-4">
          <Skeleton className="h-10 w-1/2 rounded-lg" />
          <Skeleton className="h-16 w-2/3 rounded-2xl" />
          <Skeleton className="ms-auto h-12 w-1/2 rounded-2xl" />
        </div>
      ) : thread === null ? (
        <p className="m-auto p-8 text-center text-sm text-muted-foreground">This conversation isn’t available. It may have been removed, or you no longer have access to it.</p>
      ) : (
        <>
          <ThreadHeader thread={thread} me={overview.me} now={now} onBack={onBack} onDetails={onDetails} detailsOpen={detailsOpen} />
          <Timeline thread={thread} now={now} settled={settled} editing={editing} onSettled={settle} onEditDraft={(draft) => composer.current?.edit(draft)} onUse={(text) => composer.current?.fill(text)} />
          <Banners thread={thread} />
          <Composer ref={composer} thread={thread} overview={overview} settled={settled} onTyping={onTyping} onSettled={settle} onEditing={setEditing} />
        </>
      )}
    </div>
  );
}

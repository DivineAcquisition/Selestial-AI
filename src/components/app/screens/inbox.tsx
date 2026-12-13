"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AskAbout } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { EmailInbox } from "@/components/app/screens/email-inbox";
import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { MessagesSquare } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { messageOf } from "@/lib/app/request-error";
import { useQuietly } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Composer, type ComposerHandle } from "./inbox/composer";
import { Details } from "./inbox/details";
import { ConversationRow, EMPTY_WORDS, SearchBox, ViewRail, visibleRows } from "./inbox/list";
import { snoozeChoices, typingIn, type Overview, type View } from "./inbox/shared";
import { Banners, ThreadHeader, Timeline } from "./inbox/thread";

const ASK = "Which conversations are waiting on us, and what should I reply first?";
const VIEW_IDS = new Set<string>(["needs_you", "mine", "agents", "review", "external", "snoozed", "done", "opted_out", "all"]);

type Tab = "texts" | "email";

/** Texts or Email, kept in the address (?tab=email) like the rest of the Inbox's place. */
function InboxTabs({ tab }: { tab: Tab }) {
  const choose = (next: Tab) => {
    const url = new URL(window.location.href);
    if (next === "email") url.searchParams.set("tab", "email");
    else url.searchParams.delete("tab");
    url.searchParams.delete("thread");
    window.history.replaceState(null, "", url.toString());
  };
  return (
    <div role="tablist" aria-label="Conversations" className="flex gap-1">
      {(["texts", "email"] as const).map((value) => (
        <Button key={value} role="tab" size="sm" variant={tab === value ? "secondary" : "ghost"} aria-selected={tab === value} onClick={() => choose(value)}>
          {value === "texts" ? "Texts" : "Email"}
        </Button>
      ))}
    </div>
  );
}

/**
 * The Inbox: text conversations, and business email conversations (?tab=email; ?thread= opens one, which is where
 * the "An email needs a person" notice links).
 */
export function ConversationsScreen() {
  const params = useSearchParams();
  const tab: Tab = params.get("tab") === "email" ? "email" : "texts";
  if (tab === "email") {
    const thread = params.get("thread");
    return (
      <>
        <PageHeader
          title="Inbox"
          lead="Every business email conversation: what your agents sent, what came back, and who answers each one. Take over whenever you want; agents stop writing the moment you do."
          actions={
            <>
              <InboxTabs tab="email" />
              <AskAbout prompt="Which email conversations are waiting on us, and what should I reply first?" />
            </>
          }
        />
        <EmailInbox key={thread ?? "all"} initialThread={thread} />
      </>
    );
  }
  return <TextConversations tabs={<InboxTabs tab="texts" />} />;
}

/**
 * Texts: every text conversation, whichever number carries it. Three panes on a wide screen (the list, the
 * conversation, and who the person is), one at a time on a phone. The open conversation and the view are in the
 * address (?c=, ?view=), so a link opens the same place and the phone's Back returns to the list.
 */
function TextConversations({ tabs }: { tabs: React.ReactNode }) {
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
  const list = useRef<HTMLDivElement>(null);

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
  const open = useCallback((id: string) => go({ c: id }, !explicit), [go, explicit]);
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
          list.current?.querySelector<HTMLElement>(`[data-conversation="${next.conversationId}"]`)?.scrollIntoView({ block: "nearest" });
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

  const header = (
    <PageHeader
      title="Inbox"
      lead="Every text conversation, from your Selestial number or a connected Quo number. Agents answer until you take over."
      actions={
        <>
          {tabs}
          <AskAbout prompt={ASK} />
        </>
      }
    />
  );

  if (overview === undefined) {
    return (
      <>
        {header}
        <div className="grid h-[var(--inbox-h)] gap-3 [--inbox-h:calc(100dvh-var(--app-chrome-height)-var(--app-dock-clearance)-9rem)] @3xl/main:grid-cols-[20rem_1fr]">
          <Skeleton className="rounded-2xl" />
          <Skeleton className="hidden rounded-2xl @3xl/main:block" />
        </div>
      </>
    );
  }

  if (overview.rows.length === 0) {
    return (
      <>
        {header}
        <Panel>
          <div className="grid justify-items-center gap-2 py-10 text-center">
            <MessagesSquare aria-hidden className="size-8 text-brand-500" />
            <p className="max-w-md text-sm text-muted-foreground">No text conversations yet. They appear here as soon as a text is sent or received, from your Selestial number or a connected Quo number.</p>
            <Link href="/app/settings/integrations" className="text-sm font-medium text-strong underline-offset-2 hover:underline">
              Set up texting in Integrations
            </Link>
          </div>
        </Panel>
      </>
    );
  }

  const showThread = Boolean(explicit);
  return (
    <>
      {/* On a phone an open conversation gets the whole screen; the list's Back brings the heading back. */}
      <div className={cn(showThread && "hidden @3xl/main:block")}>{header}</div>
      {shortcutProblem ? (
        <p role="status" className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-[#e2d9ff] bg-[#f8f9fc] px-3 py-2 text-xs text-strong">
          <span>{shortcutProblem}</span>
          <button type="button" onClick={() => setShortcutProblem(null)} className="font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            Dismiss
          </button>
        </p>
      ) : null}
      <div
        className={cn(
          "grid h-[var(--inbox-h)] min-h-[28rem] overflow-hidden rounded-2xl border border-border bg-card shadow-xs",
          showThread ? "[--inbox-h:calc(100dvh-var(--app-chrome-height)-var(--app-bottom-bar)-var(--app-dock-clearance)-2.5rem)]" : "[--inbox-h:calc(100dvh-var(--app-chrome-height)-var(--app-bottom-bar)-var(--app-dock-clearance)-8.5rem)]",
          " @3xl/main:[--inbox-h:calc(100dvh-var(--app-chrome-height)-var(--app-dock-clearance)-10rem)]",
          "@3xl/main:grid-cols-[19rem_minmax(0,1fr)] @[68rem]/main:grid-cols-[19rem_minmax(0,1fr)_17rem] @[84rem]/main:grid-cols-[11rem_20rem_minmax(0,1fr)_18rem]",
        )}
      >
        <aside className="hidden border-e border-border p-2 @[84rem]/main:block" aria-label="Views">
          <ViewRail views={overview.views} counts={overview.counts} view={query ? "all" : view} onView={chooseView} layout="rail" />
        </aside>

        <section className={cn("flex min-h-0 flex-col border-border @3xl/main:flex @3xl/main:border-e", showThread ? "hidden" : "flex")} aria-label="Conversations">
          <div className="grid gap-2 border-b border-border p-2.5">
            <SearchBox value={query} onChange={setQuery} />
            <div className="@[84rem]/main:hidden">
              <ViewRail views={overview.views} counts={overview.counts} view={view} onView={chooseView} layout="chips" />
            </div>
          </div>
          <div ref={list} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
            {query ? <p className="px-2 pt-1 pb-2 text-[11px] text-muted-foreground">{rows.length === 0 ? "No conversation matches." : `${rows.length} match${rows.length === 1 ? "" : "es"} in every view`}</p> : null}
            {!query && rows.length === 0 ? <p className="px-3 py-8 text-center text-sm text-muted-foreground">{EMPTY_WORDS[view]}</p> : null}
            <ul className="grid gap-0.5">
              {rows.map((row) => (
                <li key={row.conversationId}>
                  <ConversationRow row={row} now={now} selected={row.conversationId === current} onOpen={() => open(row.conversationId)} />
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className={cn("min-h-0 flex-col @3xl/main:flex", showThread ? "flex" : "hidden")} aria-label="Conversation">
          {current ? (
            <ThreadPane key={current} conversationId={current} overview={overview} now={now} composer={composer} onBack={() => go({ c: null })} detailsOpen={detailsOpen} onDetails={() => setDetailsOpen((o) => !o)} />
          ) : (
            <p className="m-auto p-8 text-center text-sm text-muted-foreground">Choose a conversation.</p>
          )}
        </section>

        <aside className="hidden min-h-0 overflow-y-auto border-s border-border @[68rem]/main:block" aria-label="Details">
          {current ? <DetailsLoader conversationId={current} overview={overview} /> : null}
        </aside>
      </div>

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
 * One open conversation. While it is open (and on screen) it is marked read as texts arrive, and the team sees who has
 * it open and who is writing, refreshed every 20 seconds.
 */
function ThreadPane({ conversationId, overview, now, composer, onBack, onDetails, detailsOpen }: { conversationId: Id<"smsConversations">; overview: Overview; now: number; composer: React.RefObject<ComposerHandle | null>; onBack: () => void; onDetails: () => void; detailsOpen: boolean }) {
  const quietly = useQuietly();
  const { companyId } = useCompany();
  const thread = useQuery(api.inbox.thread, { companyId, conversationId });
  const markRead = useMutation(api.inbox.markRead);
  const heartbeat = useMutation(api.inbox.heartbeat);
  const leave = useMutation(api.inbox.leave);
  const pane = useRef<HTMLDivElement>(null);
  const typing = useRef(false);

  const lastIn = thread?.items.reduce((at, i) => (i.kind === "text" && i.direction === "in" ? Math.max(at, i.at) : at), 0) ?? 0;
  useEffect(() => {
    // Only a conversation a person can see is read: on a phone the list can be showing instead.
    if (!thread || pane.current?.offsetParent === null || document.visibilityState !== "visible") return;
    if (lastIn > thread.readAt || thread.readAt === 0) quietly(markRead({ companyId, conversationId }), "inbox.read");
  }, [thread, lastIn, companyId, conversationId, markRead, quietly]);

  useEffect(() => {
    const beat = () => {
      if (pane.current?.offsetParent === null || document.visibilityState !== "visible") return;
      quietly(heartbeat({ companyId, conversationId, typing: typing.current }), "inbox.presence");
    };
    beat();
    const timer = setInterval(beat, 20_000);
    return () => {
      clearInterval(timer);
      quietly(leave({ companyId, conversationId }), "inbox.presence");
    };
  }, [companyId, conversationId, heartbeat, leave, quietly]);

  const onTyping = useCallback(
    (next: boolean) => {
      if (typing.current === next) return;
      typing.current = next;
      quietly(heartbeat({ companyId, conversationId, typing: next }), "inbox.presence");
    },
    [heartbeat, companyId, conversationId, quietly],
  );

  if (thread === undefined) {
    return (
      <div ref={pane} className="grid flex-1 content-start gap-3 p-4">
        <Skeleton className="h-10 w-1/2 rounded-lg" />
        <Skeleton className="h-16 w-2/3 rounded-2xl" />
        <Skeleton className="ms-auto h-12 w-1/2 rounded-2xl" />
      </div>
    );
  }
  if (thread === null) {
    return (
      <div ref={pane} className="m-auto p-8 text-center text-sm text-muted-foreground">
        This conversation isn’t available.
      </div>
    );
  }
  return (
    <div ref={pane} className="flex min-h-0 flex-1 flex-col">
      <ThreadHeader thread={thread} now={now} onBack={onBack} onDetails={onDetails} detailsOpen={detailsOpen} />
      <Timeline thread={thread} now={now} onEditDraft={(draft) => composer.current?.edit(draft)} onUse={(text) => composer.current?.fill(text)} />
      <Banners thread={thread} />
      <Composer ref={composer} thread={thread} overview={overview} onTyping={onTyping} />
    </div>
  );
}

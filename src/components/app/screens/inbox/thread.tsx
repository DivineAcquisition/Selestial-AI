"use client";

import { useMutation } from "convex/react";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { AGENT_NAME, AgentAvatar, type AgentId } from "@/components/app/agent";
import { agentWash } from "@/components/app/agent-panel";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ArrowDown, ArrowLeft, BotIcon, BriefcaseBusiness, CalendarIcon, CheckCircle2, Clock, ExternalLink, FileImage, FileText, LinkIcon, Lock, PanelLeftIcon, Phone, ReceiptIcon, RotateCcw, SparklesIcon, Trash, TriangleAlert, X, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { formatUnits } from "../../../../../convex/lib/messagingBilling/money";
import { Avatar, Chip } from "./list";
import { clock, dayKey, dayLabel, fullTime, KIND_WORDS, phone, PROVIDER_WORDS, snoozeChoices, type Assist, type Draft, type NoteItem, type TextItem, type Thread } from "./shared";
import { ActionMenu } from "@/components/app/clients/menu";
import { WHITE } from "@/components/app/white-glass";

// ── Header ──────────────────────────────────────────────────────────────────────────────────────

const AGENT_OF_KIND: Record<string, AgentId> = { applicant: "recruiter", cleaner: "dispatch", customer: "customer-care" };
const agentNamed = (name: string) => (Object.keys(AGENT_NAME) as AgentId[]).find((id) => AGENT_NAME[id] === name) ?? null;

/** Whose colours a conversation wears: the agent with a reply waiting here, else the last one to write, else the one who looks after this kind of person. */
export function agentHere(thread: Pick<Thread, "drafts" | "items" | "people">): AgentId {
  const wrote = thread.items.findLast((item) => item.kind === "text" && item.byKind === "agent");
  return agentNamed(thread.drafts[0]?.agent ?? "") ?? (wrote?.kind === "text" ? agentNamed(wrote.by ?? "") : null) ?? AGENT_OF_KIND[thread.people[0]?.kind ?? ""] ?? "customer-care";
}

/** Who answers this person: the agents or you, one press either way. The reason, and handing it to a teammate, are in the details. */
function WhoAnswers({ thread, me, agent }: { thread: Thread; me: Id<"members"> | string; agent: AgentId }) {
  const { companyId } = useCompany();
  const takeOver = useMutation(api.smsConversations.takeOver);
  const back = useMutation(api.smsConversations.returnToAgents);
  const { busy, error, run } = useRun();
  const conversationId = thread.conversationId;
  const agents = thread.owner.kind === "agents" && !thread.agentsPaused;
  const mine = thread.owner.kind === "member" && thread.owner.memberId === me;
  const part = "inline-flex min-h-9 items-center gap-2 rounded-full pe-3.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-current disabled:opacity-60";
  return (
    <div className="grid shrink-0 justify-items-end gap-1">
      <div role="group" aria-label="Who answers" className="inline-flex items-center rounded-full bg-white/55 p-1 text-[#1d1533] dark:bg-black/30 dark:text-strong">
        <button type="button" aria-pressed={agents} disabled={busy || agents} onClick={() => void run(() => back({ companyId, conversationId }))} className={cn(part, "ps-1 disabled:opacity-100", agents && "bg-white shadow-sm dark:bg-white/18")}>
          <AgentAvatar agent={agent} size="sm" />
          Agents
        </button>
        <button type="button" aria-pressed={mine} disabled={busy || mine} onClick={() => void run(() => takeOver({ companyId, conversationId }))} className={cn(part, "ps-3.5 disabled:opacity-100", mine && "bg-white shadow-sm dark:bg-white/18")}>
          Me
        </button>
      </div>
      <FormError message={error} />
    </div>
  );
}

export function ThreadHeader({ thread, me, now, onBack, onDetails, detailsOpen }: { thread: Thread; /** The signed-in member. */ me: string; now: number; onBack: () => void; onDetails: () => void; detailsOpen: boolean }) {
  const { companyId } = useCompany();
  const done = useMutation(api.inbox.markDone);
  const snooze = useMutation(api.inbox.snooze);
  const reopen = useMutation(api.inbox.reopen);
  const { busy, error, run } = useRun();
  const conversationId = thread.conversationId;
  const closed = thread.doneAt !== null || thread.snoozedUntil !== null;
  const kinds = [...new Set(thread.people.map((p) => KIND_WORDS[p.kind] ?? p.kind))];
  const known = thread.people.length > 0;
  const agent = agentHere(thread);
  return (
    // In the agent's own colours, light or deep with the theme, so every word on them takes their ink.
    <header data-thread-agent={agent} className="shrink-0 px-3 py-3 sm:px-5" style={agentWash(agent)}>
      <div className="flex items-center gap-2 @lg/thread:gap-3">
        <Button variant="ghost" size="icon-sm" className="-ms-2 text-current hover:bg-white/40 dark:hover:bg-white/10 @3xl/main:hidden" onClick={onBack} aria-label="Back to conversations">
          <ArrowLeft />
        </Button>
        <span className="shrink-0 rounded-full bg-card @max-sm/thread:hidden">
          <Avatar name={known ? thread.name : ""} seed={thread.address} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-heading text-lg leading-6 font-semibold tracking-tight @lg/thread:text-xl">{known ? thread.name : phone(thread.address)}</h2>
          <p className="mt-0.5 truncate text-xs" title={`${known ? `${phone(thread.address)} · ${kinds.join(", ")}` : "Not on any record"} · ${thread.channel === "rcs" ? "RCS" : "SMS"} via ${PROVIDER_WORDS[thread.provider]} · Answered by ${thread.ownerWords}`}>
            <span className="font-semibold">Answered by {thread.ownerWords}</span>
            <span aria-hidden> · </span>
            {thread.channel === "rcs" ? "RCS" : "SMS"} via {PROVIDER_WORDS[thread.provider]}
            <span aria-hidden> · </span>
            {known ? kinds.join(", ") : "Not on any record"}
            <span className="hidden @2xl/thread:inline">{known ? ` · ${phone(thread.address)}` : ""}</span>
          </p>
        </div>
        {thread.here.length > 0 ? (
          <span className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-white/60 dark:bg-black/30 px-2 py-0.5 text-2xs font-medium @2xl/thread:inline-flex" title={thread.here.map((h) => h.name).join(", ")}>
            <span aria-hidden className="size-1.5 rounded-full bg-success" />
            {thread.here.length === 1 ? `${thread.here[0]!.name} is here` : `${thread.here.length} teammates here`}
          </span>
        ) : null}
        <div className="hidden @2xl/thread:block">
          <WhoAnswers thread={thread} me={me} agent={agent} />
        </div>
        <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Conversation actions">
          {closed ? (
            <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => reopen({ companyId, conversationId }))}>
              <RotateCcw aria-hidden />
              <span className="hidden @lg/thread:inline">Reopen</span>
            </Button>
          ) : (
            <>
              <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => done({ companyId, conversationId }))} aria-keyshortcuts="e" title="Mark done (E)" aria-label="Mark done">
                <CheckCircle2 aria-hidden />
                <span className="hidden @lg/thread:inline">Done</span>
              </Button>
              <ActionMenu
                label="Snooze until"
                trigger={
                  <span className="inline-flex items-center gap-1.5 text-sm" title="Snooze (S)">
                    <Clock aria-hidden className="size-4" />
                    <span className="hidden @lg/thread:inline">Snooze</span>
                  </span>
                }
                className="h-8 border border-[var(--control-border)] bg-card px-2.5 text-strong"
                actions={snoozeChoices(now).map((c) => ({ label: c.label, onSelect: () => void run(() => snooze({ companyId, conversationId, until: c.until })) }))}
              />
            </>
          )}
          <Button variant="ghost" size="icon-sm" className="text-current hover:bg-white/40 dark:hover:bg-white/10 @[68rem]/main:hidden" onClick={onDetails} aria-label="Details" aria-expanded={detailsOpen}>
            <PanelLeftIcon className="rotate-180" />
          </Button>
        </div>
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-3 text-sm font-semibold @2xl/thread:hidden">
        Who answers?
        <WhoAnswers thread={thread} me={me} agent={agent} />
      </div>
      {thread.doneAt !== null ? <p className="mt-1.5 text-xs">Marked done. A new text from them opens it again.</p> : null}
      {thread.snoozedUntil !== null ? <p className="mt-1.5 text-xs">Snoozed until {fullTime(thread.snoozedUntil)}. A new text from them brings it back sooner.</p> : null}
      <FormError message={error} />
    </header>
  );
}

/** What stops or changes sending, said once above the composer. */
export function Banners({ thread }: { thread: Thread }) {
  return (
    <>
      {thread.optedOut ? (
        <p role="status" className="mx-3 mb-2 flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive-foreground sm:mx-4">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
          They texted STOP, so nothing can be sent to this number until they text START.
        </p>
      ) : null}
      {thread.blocked ? (
        <p role="status" className="mx-3 mb-2 flex items-start gap-2 rounded-lg bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-xs text-strong sm:mx-4">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>
            {thread.blocked}{" "}
            {thread.provider === "quo" ? (
              <Link href="/app/settings/connected-apps/quo" className="font-medium underline-offset-2 hover:underline">
                Open the Quo connection
              </Link>
            ) : null}
          </span>
        </p>
      ) : null}
    </>
  );
}

// ── The conversation ────────────────────────────────────────────────────────────────────────────

/** How a draft left the thread on this screen: decided on its card, or replaced by a person's own words. */
export type Settled = ReadonlyMap<string, "approved" | "skipped" | "replaced">;

/** Within this many pixels of the bottom, the reader is "at the latest" and new texts are followed. */
const FOLLOW_PX = 80;

/**
 * Texts and notes in time order, a day heading where the day changes, and texts from the same side in a run grouped
 * so the meta line shows once. Agent drafts waiting for an OK sit at the end, where the next text would go.
 *
 * One scroll controller: it opens at the newest text and follows new ones, photos that load late and a composer
 * that grows, only while the reader is at the bottom. Scrolled up, their place is kept and "Jump to latest" says how
 * many texts arrived since.
 */
export function Timeline({ thread, now, settled, editing, onSettled, onEditDraft, onUse }: { thread: Thread; now: number; settled: Settled; editing: string | null; onSettled: (approvalId: string, how: "approved" | "skipped") => void; onEditDraft: (draft: Draft) => void; onUse: (text: string) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLOListElement>(null);
  const stick = useRef(true);
  const seen = useRef(thread.items.length);
  const [unseen, setUnseen] = useState(0);
  const typing = thread.here.filter((h) => h.typing);
  const drafts = thread.drafts.filter((d) => settled.get(d.approvalId) !== "replaced");
  const count = thread.items.length + drafts.length + thread.assists.length + typing.length;

  const toLatest = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    stick.current = true;
    seen.current = thread.items.length;
    setUnseen(0);
  }, [thread.items.length]);

  // Something new in the thread: follow it if the reader is at the bottom, otherwise count it for "Jump to latest".
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (stick.current) {
      el.scrollTop = el.scrollHeight;
      seen.current = thread.items.length;
    } else if (thread.items.length > seen.current) {
      setUnseen(thread.items.length - seen.current);
    }
  }, [count, thread.items.length]);

  // The content or the room changes size (a photo loads, the composer grows, the keyboard opens): stay at the bottom
  // if that is where the reader was.
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const keep = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    keep.observe(el);
    if (content.current) keep.observe(content.current);
    return () => keep.disconnect();
  }, []);

  const firstUnread = thread.items.find((i) => i.kind === "text" && i.direction === "in" && i.at > thread.readAt)?.id ?? null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        data-timeline
        onScroll={(event) => {
          const el = event.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_PX;
          if (stick.current && unseen) {
            seen.current = thread.items.length;
            setUnseen(0);
          }
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-5"
      >
        <ol ref={content} className="mx-auto grid max-w-3xl gap-0.5" aria-label="Messages and notes">
          {thread.items.length === 0 ? <li className="py-10 text-center text-sm text-muted-foreground">No texts yet. Write the first one below.</li> : null}
          {thread.items.map((item, index) => {
            const prev = thread.items[index - 1];
            const next = thread.items[index + 1];
            const newDay = !prev || dayKey(prev.at) !== dayKey(item.at);
            const same = (a: typeof item | undefined, b: typeof item) => a && a.kind === "text" && b.kind === "text" && a.direction === b.direction && a.by === b.by && Math.abs(b.at - a.at) < 5 * 60_000 && dayKey(a.at) === dayKey(b.at);
            const startsRun = !same(prev, item);
            const endsRun = !next || !same(next, item) || (next.kind === "text" && dayKey(next.at) !== dayKey(item.at));
            return (
              <Fragment key={item.id}>
                {newDay ? (
                  <li className="my-3 flex justify-center" aria-label={dayLabel(item.at, now)}>
                    <span className="rounded-full border border-[var(--panel-border)] bg-card px-2.5 py-0.5 text-2xs font-medium text-muted-foreground">{dayLabel(item.at, now)}</span>
                  </li>
                ) : null}
                {item.id === firstUnread ? (
                  <li className="my-2 flex items-center gap-2 text-2xs font-medium text-muted-foreground" aria-label="New since you last looked">
                    <span className="h-px flex-1 bg-[var(--panel-border)]" />
                    New
                    <span className="h-px flex-1 bg-[var(--panel-border)]" />
                  </li>
                ) : null}
                {item.kind === "note" ? <Note note={item} canRemove={item.mine || thread.canDecide} /> : <Bubble item={item} conversationId={thread.conversationId} startsRun={startsRun} endsRun={endsRun} />}
              </Fragment>
            );
          })}
          {typing.length > 0 ? (
            <li className="mt-2 flex items-center gap-2 justify-self-end text-xs text-muted-foreground" aria-live="polite">
              <span className="flex gap-0.5 rounded-full bg-brand-500/10 px-2.5 py-2" aria-hidden>
                {[0, 1, 2].map((i) => (
                  <span key={i} className="size-1.5 animate-bounce rounded-full bg-brand-500/60 motion-reduce:animate-none" style={{ animationDelay: `${i * 120}ms` }} />
                ))}
              </span>
              {typing.map((t) => t.name).join(", ")} {typing.length === 1 ? "is" : "are"} writing a reply
            </li>
          ) : null}
          {drafts.map((draft) => (
            <DraftCard key={draft.approvalId} draft={draft} thread={thread} editing={editing === draft.approvalId} onSettled={onSettled} onEdit={() => onEditDraft(draft)} />
          ))}
          {thread.assists[0] ? <AssistCard assist={thread.assists[0]} onUse={onUse} /> : null}
        </ol>
      </div>
      {unseen > 0 ? (
        <button
          type="button"
          onClick={toLatest}
          className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--control-border)] bg-card px-3 py-1.5 text-xs font-medium text-strong shadow-md transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          <ArrowDown aria-hidden className="size-3.5" />
          Jump to latest
          <span className="rounded-full bg-brand-500 px-1.5 text-2xs leading-4 text-white tabular-nums">{unseen}</span>
          <span className="sr-only">{unseen === 1 ? " (1 new message)" : ` (${unseen} new messages)`}</span>
        </button>
      ) : null}
    </div>
  );
}

const STATUS_TONE: Record<string, string> = {
  good: "text-success-foreground",
  bad: "text-destructive-foreground",
  warning: "text-warning-foreground",
  progress: "text-muted-foreground",
  neutral: "text-muted-foreground",
};

function Bubble({ item, conversationId, startsRun, endsRun }: { item: TextItem; conversationId: Id<"smsConversations">; startsRun: boolean; endsRun: boolean }) {
  const { companyId } = useCompany();
  const send = useMutation(api.inbox.send);
  const { busy, error, run } = useRun();
  const incoming = item.direction === "in";
  const agent = item.byKind === "agent";
  const system = item.byKind === "system";
  // Written by a person on the team; agents' texts and Selestial's own automatic ones are "automated".
  const human = !incoming && !agent && !system;
  const failed = item.status?.tone === "bad";
  const hasBody = item.body.trim().length > 0;
  return (
    <li data-bubble={incoming ? "in" : human ? "human" : "automated"} className={cn("grid max-w-[min(85%,34rem)] gap-1", incoming ? "justify-self-start" : "justify-self-end justify-items-end", startsRun ? "mt-3" : "mt-0.5")}>
      {startsRun && !incoming ? (
        <span className={cn("flex items-center gap-1 px-1 text-2xs font-medium", human ? "text-muted-foreground" : "text-brand-300")}>
          {agent ? <BotIcon aria-hidden className="size-3" /> : system ? <SparklesIcon aria-hidden className="size-3" /> : null}
          {agent ? `${item.by} agent` : system ? `${item.by} · automatic` : item.by}
        </span>
      ) : null}
      {item.photos.length > 0 ? <Photos photos={item.photos} incoming={incoming} /> : null}
      {hasBody ? (
        <div
          className={cn(
            "rounded-2xl px-3.5 pt-2 pb-1.5 type-body [overflow-wrap:anywhere]",
            incoming && "bg-(--inbox-fill) text-strong",
            // A person's reply: solid Deep Plum, white text. An agent's or Selestial's own: Soft Lavender, named above.
            human && "bg-[#211a35] text-white dark:bg-[#3a2f63]",
            !incoming && !human && "bg-[#eee8ff] text-[#211a35] dark:bg-brand-500/[0.18] dark:text-strong",
            failed && "ring-2 ring-destructive/50",
            incoming ? (endsRun ? "rounded-bl-md" : "") : endsRun ? "rounded-br-md" : "",
          )}
        >
          <p className="whitespace-pre-wrap">
            {item.call ? <Phone aria-hidden className="mr-1.5 inline size-3.5 align-[-0.15em]" /> : null}
            <span className="sr-only">{item.call ? "Phone call: " : incoming ? "They wrote: " : `${agent ? `${item.by} agent` : item.by} sent: `}</span>
            {item.body}
          </p>
          {/* The time sits inside the bubble, at its foot, as a messaging app shows it; a delivery that went wrong says so outside. */}
          <span className={cn("mt-0.5 flex justify-end gap-1 text-2xs tabular-nums", incoming ? "text-muted-foreground" : human ? "text-[#c9c4d6]" : "text-[#5c5378] dark:text-muted-foreground")}>
            <time dateTime={new Date(item.at).toISOString()} title={fullTime(item.at)}>
              {clock(item.at)}
            </time>
            {item.status && !failed ? <span>· {item.status.label}</span> : null}
          </span>
        </div>
      ) : null}
      {item.card ? <RecordCard card={item.card} /> : null}
      {!hasBody || failed ? (
        <span className={cn("flex flex-wrap items-center gap-x-1.5 px-1 text-2xs tabular-nums", incoming ? "" : "justify-end")}>
          {!hasBody ? (
            <time dateTime={new Date(item.at).toISOString()} title={fullTime(item.at)} className="text-muted-foreground">
              {clock(item.at)}
            </time>
          ) : null}
          {item.status && (failed || !hasBody) ? <span className={cn(STATUS_TONE[item.status.tone] ?? "text-muted-foreground", failed && "font-medium")}>{!hasBody ? "· " : ""}{item.status.label}</span> : null}
        </span>
      ) : null}
      {item.problem ? <span className="max-w-full px-1 text-2xs text-warning-foreground">{item.problem}</span> : null}
      {item.retry ? (
        <span className="flex items-center gap-2 px-1">
          <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => send({ companyId, conversationId, body: item.body, clientKey: `retry-${item.id}` }))}>
            <RotateCcw aria-hidden />
            Send again
          </Button>
          <FormError message={error} />
        </span>
      ) : null}
    </li>
  );
}

const CARD_TONE: Record<string, "neutral" | "brand" | "good" | "warning" | "bad"> = { neutral: "neutral", info: "brand", good: "good", warning: "warning", bad: "bad" };

/** How each kind of record reads at a glance: its mark and tint. The words are the record's own (cards.ts). */
const CARD_KIND: Record<string, { icon: LucideIcon; tile: string }> = {
  visit: { icon: CalendarIcon, tile: "bg-brand-500/10 text-brand-300" },
  offer: { icon: BriefcaseBusiness, tile: "bg-sky-500/10 text-sky-700 dark:text-sky-300" },
  payment: { icon: ReceiptIcon, tile: "bg-amber-500/15 text-amber-800 dark:text-amber-300" },
  booking: { icon: CheckCircle2, tile: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  quote: { icon: FileText, tile: "bg-violet-500/10 text-violet-700 dark:text-violet-300" },
  link: { icon: LinkIcon, tile: "bg-muted text-muted-foreground" },
};

/**
 * The record a business text was about, as it stands now: the visit, the offer, the invoice, the booking, the quote.
 * The day and time or the amount leads, the record's state sits beside it, then its one link. Everything shown is the
 * record's own structured data (convex/lib/inbox/cards.ts); nothing is read out of a text's words.
 */
function RecordCard({ card }: { card: NonNullable<TextItem["card"]> }) {
  const kind = CARD_KIND[card.kind] ?? CARD_KIND.link!;
  const Icon = kind.icon;
  return (
    <div data-card-kind={card.kind} className="w-[19rem] max-w-full overflow-hidden rounded-xl border border-[var(--panel-border)] bg-card text-left">
      <div className="flex gap-3 p-3">
        <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-lg", kind.tile)}>
          <Icon aria-hidden className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-2xs font-medium text-muted-foreground">{card.label}</p>
          <p className="mt-0.5 text-sm leading-5 font-semibold text-strong tabular-nums [overflow-wrap:anywhere]">{card.title}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <Chip tone={CARD_TONE[card.tone] ?? "neutral"}>{card.state}</Chip>
            {card.detail ? <span className="text-xs text-muted-foreground">{card.detail}</span> : null}
          </p>
        </div>
      </div>
      {card.open ? (
        <Link href={card.open.path} className="flex items-center justify-between gap-2 border-t border-[var(--panel-border)] px-3 py-2 text-xs font-medium text-brand-300 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
          {card.open.label}
          <ExternalLink aria-hidden className="size-3" />
        </Link>
      ) : null}
    </div>
  );
}
function Photos({ photos, incoming }: { photos: TextItem["photos"]; incoming: boolean }) {
  return (
    <div className={cn("grid gap-1", photos.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
      {photos.map((photo) =>
        photo.url ? (
          <a key={photo.id} href={photo.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-2xl border border-border focus-visible:outline-2 focus-visible:outline-brand-500">
            {/* eslint-disable-next-line @next/next/no-img-element -- a signed file URL, sized by the bubble */}
            <img src={photo.url} alt={incoming ? "Photo they sent" : "Photo sent"} loading="lazy" className="max-h-72 w-full max-w-64 object-cover" />
          </a>
        ) : (
          <span key={photo.id} className="flex h-24 w-48 max-w-full flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-border bg-muted/50 px-3 text-center text-2xs text-muted-foreground">
            <FileImage aria-hidden className="size-4" />
            {photo.state === "fetching" ? "Getting the photo…" : photo.state === "refused" ? (photo.reason ?? "This file wasn't kept.") : "Photo not available"}
          </span>
        ),
      )}
    </div>
  );
}

/** A note: for the team only, never sent. A lock and a warm tint set it apart from every text. Names after @ are highlighted. */
function Note({ note, canRemove }: { note: NoteItem; canRemove: boolean }) {
  const { companyId } = useCompany();
  const remove = useMutation(api.inbox.deleteNote);
  const { busy, error, run } = useRun();
  const firsts = note.mentions.map((n) => n.split(/\s+/)[0]!.toLowerCase());
  const parts = note.body.split(/(@[\p{L}][\p{L}'-]*)/u);
  return (
    <li data-note className="group my-2 w-full max-w-xl justify-self-center rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-3 py-2">
      <div className="mb-0.5 flex items-center justify-between gap-2 text-2xs text-amber-800 dark:text-amber-300">
        <span className="inline-flex items-center gap-1 font-medium">
          <Lock aria-hidden className="size-3" />
          Note from {note.by} · only your team sees this
        </span>
        <span className="flex items-center gap-1 tabular-nums">
          <time dateTime={new Date(note.at).toISOString()} title={fullTime(note.at)}>
            {clock(note.at)}
          </time>
          {canRemove ? (
            <button type="button" disabled={busy} onClick={() => void run(() => remove({ companyId, noteId: note.id as Id<"inboxNotes"> }))} aria-label="Remove note" className="rounded p-0.5 opacity-60 hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100">
              <Trash className="size-3" aria-hidden />
            </button>
          ) : null}
        </span>
      </div>
      <p className="type-body whitespace-pre-wrap text-strong [overflow-wrap:anywhere]">
        {parts.map((part, i) =>
          part.startsWith("@") && firsts.includes(part.slice(1).toLowerCase()) ? (
            <mark key={i} className="rounded bg-brand-500/15 px-0.5 font-medium text-brand-300">
              {part}
            </mark>
          ) : (
            <Fragment key={i}>{part}</Fragment>
          ),
        )}
      </p>
      <FormError message={error} />
    </li>
  );
}
/**
 * An agent's reply waiting for a person's OK, right where it would be sent, and drawn unlike any sent text: a dashed
 * edge, "Waiting for OK", and none of the bubble colours. An Owner or Manager approves it (the agent sends it), edits
 * it first (their own words go instead, and the draft is skipped in the same step), or skips it. Everyone else sees it
 * read-only.
 */
function DraftCard({ draft, thread, editing, onSettled, onEdit }: { draft: Draft; thread: Thread; editing: boolean; onSettled: (approvalId: string, how: "approved" | "skipped") => void; onEdit: () => void }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.inbox.decideDraft);
  const { busy, error, run } = useRun();
  const [done, setDone] = useState<string | null>(null);
  const agent = agentNamed(draft.agent) ?? "customer-care";
  const cost = thread.pricePerSegment !== null ? draft.segments * thread.pricePerSegment : null;
  return (
    <li data-draft={draft.approvalId} className="mt-4 w-full max-w-[36rem] justify-self-end rounded-3xl p-[2.5px] shadow-[0_24px_50px_-34px_rgb(43_24_102/.6)]" style={agentWash(agent)} aria-label={`Draft from the ${draft.agent} agent`}>
      <div className="rounded-[1.35rem] bg-card p-4 text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2 text-2xs">
        <span className="inline-flex items-center gap-2.5 text-sm font-semibold text-strong">
          <AgentAvatar agent={agent} size="sm" />
          {draft.agent} wrote this.{thread.canDecide && !done ? " Send it?" : ""}
        </span>
        <span className={cn("rounded-full px-2 py-px font-medium", done ? "bg-muted text-muted-foreground" : "bg-warning/10 text-warning-foreground")}>{done ? "Decided" : editing ? "Editing below" : "Waiting for OK"}</span>
      </div>
      {draft.summary ? <p className="mt-2 text-xs text-muted-foreground">{draft.summary}</p> : null}
      <p className="mt-2.5 text-[1.0625rem] leading-relaxed whitespace-pre-wrap text-strong [overflow-wrap:anywhere]">{draft.body}</p>
      <p className="mt-1.5 text-2xs text-muted-foreground tabular-nums">
        {draft.segments} segment{draft.segments === 1 ? "" : "s"}
        {cost !== null ? ` · about ${formatUnits(cost)} to send` : ""} · not sent
      </p>
      {done ? (
        <p className="mt-2 text-xs text-muted-foreground" aria-live="polite">
          {done}
        </p>
      ) : thread.canDecide ? (
        <>
          {editing ? <p className="mt-2 text-xs text-muted-foreground">You’re editing this draft below. Send your version there, or stop editing to decide this one.</p> : null}
          <div className="mt-3.5 flex flex-wrap gap-2">
            <Button
              variant="primary"
              className="min-h-11"
              loading={busy}
              disabled={editing}
              onClick={() =>
                void run(async () => {
                  await decide({ companyId, approvalId: draft.approvalId as Id<"approvals">, decision: "approved" });
                  onSettled(draft.approvalId, "approved");
                  setDone("Approved. The agent sends it now.");
                })
              }
            >
              Send it
            </Button>
            <Button variant="outline" className="min-h-11" disabled={busy || editing} onClick={onEdit}>
              Change it
            </Button>
            <Button
              variant="ghost"
              className="min-h-11"
              disabled={busy || editing}
              onClick={() =>
                void run(async () => {
                  await decide({ companyId, approvalId: draft.approvalId as Id<"approvals">, decision: "skipped" });
                  onSettled(draft.approvalId, "skipped");
                  setDone("Skipped. Nothing was sent.");
                })
              }
            >
              Skip
            </Button>
          </div>
        </>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">Waiting for an Owner or Manager to OK it.</p>
      )}
      <FormError message={error} />
      </div>
    </li>
  );
}

/** The newest writing help asked for here: words to use or ignore. Nothing is sent from it. */
function AssistCard({ assist, onUse }: { assist: Assist; onUse: (text: string) => void }) {
  const [hidden, setHidden] = useState<string | null>(null);
  if (hidden === assist.id) return null;
  const summary = assist.kind === "summary";
  return (
    <li className={cn("mt-4 w-full max-w-[min(90%,34rem)] justify-self-center rounded-2xl p-3", WHITE)} aria-live="polite">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-2xs">
        <span className="inline-flex items-center gap-1 font-medium text-brand-300">
          <SparklesIcon aria-hidden className="size-3" />
          {assist.label}
        </span>
        <button type="button" onClick={() => setHidden(assist.id)} aria-label="Dismiss" className="rounded p-0.5 text-muted-foreground hover:text-strong">
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      {assist.state === "running" ? (
        <div className="grid gap-1.5" aria-label="Writing" data-working>
          <span className="h-3 w-11/12 animate-pulse rounded bg-brand-500/15" />
          <span className="h-3 w-8/12 animate-pulse rounded bg-brand-500/15" />
        </div>
      ) : assist.state === "done" && assist.text ? (
        <>
          <p className="whitespace-pre-wrap text-sm text-strong [overflow-wrap:anywhere]">{assist.text}</p>
          {!summary ? (
            <div className="mt-2 flex gap-1.5">
              <Button size="xs" variant="secondary" onClick={() => onUse(assist.text!)}>
                Use this
              </Button>
              <span className="self-center text-2xs text-muted-foreground">You can change it before sending.</span>
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{assist.problem ?? "Writing help didn't answer this time. Nothing was charged."}</p>
      )}
    </li>
  );
}

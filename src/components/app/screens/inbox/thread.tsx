"use client";

import { useMutation } from "convex/react";
import Link from "next/link";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ArrowLeft, BotIcon, CheckCircle2, Clock, ExternalLink, FileImage, NotebookPenIcon, PanelLeftIcon, RotateCcw, SparklesIcon, Trash, TriangleAlert, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Avatar, Chip } from "./list";
import { clock, dayKey, dayLabel, fullTime, KIND_WORDS, phone, PROVIDER_WORDS, snoozeChoices, type Assist, type Draft, type NoteItem, type TextItem, type Thread } from "./shared";
import { ActionMenu } from "@/components/app/clients/menu";

// ── Header ──────────────────────────────────────────────────────────────────────────────────────

export function ThreadHeader({ thread, now, onBack, onDetails, detailsOpen }: { thread: Thread; now: number; onBack: () => void; onDetails: () => void; detailsOpen: boolean }) {
  const { companyId } = useCompany();
  const done = useMutation(api.inbox.markDone);
  const snooze = useMutation(api.inbox.snooze);
  const reopen = useMutation(api.inbox.reopen);
  const { busy, error, run } = useRun();
  const conversationId = thread.conversationId;
  const closed = thread.doneAt !== null || thread.snoozedUntil !== null;
  const kinds = [...new Set(thread.people.map((p) => KIND_WORDS[p.kind] ?? p.kind))];
  return (
    <header className="border-b border-border px-3 py-2.5 sm:px-4">
      <div className="flex items-center gap-2.5">
        <Button variant="ghost" size="icon-sm" className="@3xl/main:hidden" onClick={onBack} aria-label="Back to conversations">
          <ArrowLeft />
        </Button>
        <Avatar name={thread.people.length ? thread.name : ""} seed={thread.address} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-heading text-base leading-tight text-strong">{thread.people.length ? thread.name : phone(thread.address)}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {thread.people.length ? `${phone(thread.address)} · ${kinds.join(", ")}` : "Not on any record"} · {thread.channel === "rcs" ? "RCS" : "SMS"} via {PROVIDER_WORDS[thread.provider]}
          </p>
        </div>
        {thread.here.length > 0 ? (
          <span className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success-foreground @5xl/main:inline-flex" title={thread.here.map((h) => h.name).join(", ")}>
            <span aria-hidden className="size-1.5 rounded-full bg-success" />
            {thread.here.length === 1 ? `${thread.here[0]!.name} is here` : `${thread.here.length} teammates here`}
          </span>
        ) : null}
        <div className="flex items-center gap-1">
          {closed ? (
            <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => reopen({ companyId, conversationId }))}>
              <RotateCcw aria-hidden />
              <span className="hidden sm:inline">Reopen</span>
            </Button>
          ) : (
            <>
              <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => done({ companyId, conversationId }))} aria-keyshortcuts="e" title="Mark done (E)">
                <CheckCircle2 aria-hidden />
                <span className="hidden sm:inline">Done</span>
              </Button>
              <ActionMenu
                label="Snooze until"
                trigger={
                  <span className="inline-flex items-center gap-1.5 text-sm" title="Snooze (S)">
                    <Clock aria-hidden className="size-4" />
                    <span className="hidden sm:inline">Snooze</span>
                  </span>
                }
                className="h-8 border border-overlay/[0.12] px-2.5"
                actions={snoozeChoices(now).map((c) => ({ label: c.label, onSelect: () => void run(() => snooze({ companyId, conversationId, until: c.until })) }))}
              />
            </>
          )}
          <Button variant="ghost" size="icon-sm" className="@[68rem]/main:hidden" onClick={onDetails} aria-label="Details" aria-expanded={detailsOpen}>
            <PanelLeftIcon className="rotate-180" />
          </Button>
        </div>
      </div>
      {thread.doneAt !== null ? <p className="mt-2 text-xs text-muted-foreground">Marked done. A new text from them opens it again.</p> : null}
      {thread.snoozedUntil !== null ? <p className="mt-2 text-xs text-muted-foreground">Snoozed until {fullTime(thread.snoozedUntil)}. A new text from them brings it back sooner.</p> : null}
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
        <p role="status" className="mx-3 mb-2 flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning-foreground sm:mx-4">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>
            {thread.blocked}{" "}
            {thread.provider === "quo" ? (
              <Link href="/app/settings/integrations/quo" className="font-medium underline-offset-2 hover:underline">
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

/**
 * Texts and notes in time order, a day heading where the day changes, and texts from the same side in a run grouped
 * so the meta line shows once. Agent drafts waiting for an OK sit at the end, where the next text would go.
 */
export function Timeline({ thread, now, onEditDraft, onUse }: { thread: Thread; now: number; onEditDraft: (draft: Draft) => void; onUse: (text: string) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const count = thread.items.length + thread.drafts.length + thread.assists.length;
  const typing = thread.here.filter((h) => h.typing);

  // Open at the newest text; follow new ones only while the person is already at the bottom.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [count, thread.conversationId, typing.length]);
  useEffect(() => {
    stick.current = true;
  }, [thread.conversationId]);

  const firstUnread = thread.items.find((i) => i.kind === "text" && i.direction === "in" && i.at > thread.readAt)?.id ?? null;

  return (
    <div
      ref={scroller}
      onScroll={(event) => {
        const el = event.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-5"
    >
      <ol className="mx-auto grid max-w-3xl gap-0.5" aria-label="Messages and notes">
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
                  <span className="rounded-full border border-border bg-card/90 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground backdrop-blur">{dayLabel(item.at, now)}</span>
                </li>
              ) : null}
              {item.id === firstUnread ? (
                <li className="my-2 flex items-center gap-2 text-[11px] font-medium text-brand-300" aria-label="New since you last looked">
                  <span className="h-px flex-1 bg-brand-500/30" />
                  New
                  <span className="h-px flex-1 bg-brand-500/30" />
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
        {thread.drafts.map((draft) => (
          <DraftCard key={draft.approvalId} draft={draft} thread={thread} onEdit={() => onEditDraft(draft)} />
        ))}
        {thread.assists[0] ? <AssistCard assist={thread.assists[0]} onUse={onUse} /> : null}
      </ol>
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
  const failed = item.status?.tone === "bad";
  const hasBody = item.body.trim().length > 0;
  return (
    <li className={cn("grid max-w-[min(85%,34rem)] gap-1", incoming ? "justify-self-start" : "justify-self-end justify-items-end", startsRun ? "mt-3" : "mt-0.5")}>
      {startsRun && !incoming ? (
        <span className="flex items-center gap-1 px-1 text-[11px] font-medium text-muted-foreground">
          {agent ? <BotIcon aria-hidden className="size-3" /> : null}
          {agent ? `${item.by} agent` : item.by}
        </span>
      ) : null}
      {item.photos.length > 0 ? <Photos photos={item.photos} incoming={incoming} /> : null}
      {hasBody ? (
        <div
          className={cn(
            "rounded-2xl px-3.5 py-2 text-[15px] leading-snug [overflow-wrap:anywhere] sm:text-sm",
            incoming && "bg-muted text-strong",
            !incoming && !agent && !system && "bg-gradient-to-b from-[#7a4ff2] to-[#6838ef] text-white shadow-sm",
            agent && "border border-brand-500/25 bg-brand-500/[0.07] text-strong",
            system && "border border-border bg-card text-strong",
            failed && "ring-2 ring-destructive/40",
            incoming ? (endsRun ? "rounded-bl-md" : "") : endsRun ? "rounded-br-md" : "",
          )}
        >
          <p className="whitespace-pre-wrap">
            <span className="sr-only">{incoming ? "They wrote: " : `${item.by} sent: `}</span>
            {item.body}
          </p>
        </div>
      ) : null}
      {item.card ? <RecordCard card={item.card} /> : null}
      {endsRun || failed || item.problem ? (
        <span className={cn("flex flex-wrap items-center gap-x-1.5 px-1 text-[11px]", incoming ? "" : "justify-end")}>
          <time dateTime={new Date(item.at).toISOString()} title={fullTime(item.at)} className="text-muted-foreground">
            {clock(item.at)}
          </time>
          {item.status ? <span className={STATUS_TONE[item.status.tone] ?? "text-muted-foreground"}>· {item.status.label}</span> : null}
        </span>
      ) : null}
      {item.problem ? <span className="max-w-full px-1 text-[11px] text-warning-foreground">{item.problem}</span> : null}
      {item.retry ? (
        <span className="flex items-center gap-2 px-1">
          <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => send({ companyId, conversationId, body: item.body, clientKey: crypto.randomUUID() }))}>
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

/** The record a business text was about, as it stands now: the visit, the offer, the invoice. */
function RecordCard({ card }: { card: NonNullable<TextItem["card"]> }) {
  return (
    <div className="w-72 max-w-full rounded-xl border border-border bg-card p-3 text-left shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{card.label}</span>
        <Chip tone={CARD_TONE[card.tone] ?? "neutral"}>{card.state}</Chip>
      </div>
      <p className="mt-1 text-sm font-semibold text-strong">{card.title}</p>
      {card.detail ? <p className="text-xs text-muted-foreground">{card.detail}</p> : null}
      {card.open ? (
        <Link href={card.open.path} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-brand-300 underline-offset-2 hover:underline">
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
          <span key={photo.id} className="flex h-24 w-48 max-w-full flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-border bg-muted/50 px-3 text-center text-[11px] text-muted-foreground">
            <FileImage aria-hidden className="size-4" />
            {photo.state === "fetching" ? "Getting the photo…" : photo.state === "refused" ? (photo.reason ?? "This file wasn't kept.") : "Photo not available"}
          </span>
        ),
      )}
    </div>
  );
}

/** A note: for the team only, never sent. Names after @ are highlighted. */
function Note({ note, canRemove }: { note: NoteItem; canRemove: boolean }) {
  const { companyId } = useCompany();
  const remove = useMutation(api.inbox.deleteNote);
  const { busy, error, run } = useRun();
  const firsts = note.mentions.map((n) => n.split(/\s+/)[0]!.toLowerCase());
  const parts = note.body.split(/(@[\p{L}][\p{L}'-]*)/u);
  return (
    <li className="group my-2 w-full max-w-xl justify-self-center rounded-xl border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2 text-sm">
      <div className="mb-0.5 flex items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-300">
        <span className="inline-flex items-center gap-1 font-medium">
          <NotebookPenIcon aria-hidden className="size-3" />
          Note from {note.by} · only your team sees this
        </span>
        <span className="flex items-center gap-1">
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
      <p className="whitespace-pre-wrap text-strong [overflow-wrap:anywhere]">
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

/** An agent's reply waiting for a person's OK, right where it would be sent. */
function DraftCard({ draft, thread, onEdit }: { draft: Draft; thread: Thread; onEdit: () => void }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.inbox.decideDraft);
  const { busy, error, run } = useRun();
  const [done, setDone] = useState<string | null>(null);
  return (
    <li className="mt-4 w-full max-w-[min(90%,34rem)] justify-self-end rounded-2xl border border-dashed border-brand-500/45 bg-brand-500/[0.05] p-3" aria-label={`Draft from the ${draft.agent} agent`}>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1 font-medium text-brand-300">
          <SparklesIcon aria-hidden className="size-3" />
          {draft.agent} agent drafted a reply
        </span>
        <span className="text-muted-foreground">
          {draft.segments} segment{draft.segments === 1 ? "" : "s"} · not sent
        </span>
      </div>
      {draft.summary ? <p className="mb-1 text-xs text-muted-foreground">{draft.summary}</p> : null}
      <p className="whitespace-pre-wrap rounded-xl bg-card px-3 py-2 text-sm text-strong [overflow-wrap:anywhere]">{draft.body}</p>
      {done ? (
        <p className="mt-2 text-xs text-muted-foreground" aria-live="polite">
          {done}
        </p>
      ) : thread.canDecide ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button
            size="xs"
            variant="primary"
            loading={busy}
            onClick={() =>
              void run(async () => {
                await decide({ companyId, approvalId: draft.approvalId as Id<"approvals">, decision: "approved" });
                setDone("Approved. The agent sends it now.");
              })
            }
          >
            Approve and send
          </Button>
          <Button size="xs" variant="outline" disabled={busy} onClick={onEdit}>
            Edit first
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await decide({ companyId, approvalId: draft.approvalId as Id<"approvals">, decision: "skipped" });
                setDone("Skipped. Nothing was sent.");
              })
            }
          >
            Skip
          </Button>
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">Waiting for an Owner or Manager to OK it.</p>
      )}
      <FormError message={error} />
    </li>
  );
}

/** The newest writing help asked for here: words to use or ignore. Nothing is sent from it. */
function AssistCard({ assist, onUse }: { assist: Assist; onUse: (text: string) => void }) {
  const [hidden, setHidden] = useState<string | null>(null);
  if (hidden === assist.id) return null;
  const summary = assist.kind === "summary";
  return (
    <li className="mt-4 w-full max-w-[min(90%,34rem)] justify-self-center rounded-2xl border border-brand-500/25 bg-gradient-to-b from-brand-500/[0.06] to-transparent p-3" aria-live="polite">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1 font-medium text-brand-300">
          <SparklesIcon aria-hidden className="size-3" />
          {assist.label}
        </span>
        <button type="button" onClick={() => setHidden(assist.id)} aria-label="Dismiss" className="rounded p-0.5 text-muted-foreground hover:text-strong">
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      {assist.state === "running" ? (
        <div className="grid gap-1.5" aria-label="Writing">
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
              <span className="self-center text-[11px] text-muted-foreground">You can change it before sending.</span>
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{assist.problem ?? "Writing help didn't answer this time. Nothing was charged."}</p>
      )}
    </li>
  );
}

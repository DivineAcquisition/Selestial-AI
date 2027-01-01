"use client";

/**
 * The pieces every view of agents' shared work is built from: the page, the card in a chat and the section on a record.
 * They draw the record as it is; none of them starts anything on its own.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useId, useState } from "react";

import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { StatusPill } from "@/components/app/agentic/status";
import { useCompany } from "@/components/app/company";
import { FormError, TextArea, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, Hand, Hourglass, PauseCircleIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ago, until, whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { conversationHref, holderWords, statusLook, type ConversationRow, type Waiting } from "./words";

/** The agents taking part, overlapping. The names are read out once, beside them. */
export function Faces({ agents, size = "sm" }: { agents: readonly string[]; size?: "xs" | "sm" }) {
  return (
    <span className="flex shrink-0 items-center" aria-hidden>
      {agents.slice(0, 4).map((agent, index) => (
        <span key={agent} className={cn("inline-flex rounded-full ring-2 ring-card", index > 0 && "-ml-2")}>
          <AgentAvatar agent={agent as AgentId} size={size} />
        </span>
      ))}
      {agents.length > 4 ? <span className="ml-1 text-2xs text-muted-foreground tabular-nums">+{agents.length - 4}</span> : null}
    </span>
  );
}

export function ConversationStatus({ row, className }: { row: Pick<ConversationRow, "status" | "holder">; className?: string }) {
  const look = statusLook(row);
  const icon = row.status === "paused" ? PauseCircleIcon : row.status === "waiting" ? Hourglass : undefined;
  return <StatusPill tone={look.tone} label={look.label} {...(icon ? { icon } : {})} className={cn("whitespace-nowrap", className)} />;
}

/** The time left, and that it has passed when it has. Nothing is shown for work that is over. */
export function Deadline({ row }: { row: Pick<ConversationRow, "dueAt" | "status"> }) {
  const { timezone } = useCompany();
  const now = useNow();
  if (!now || row.dueAt === null || ["resolved", "cancelled", "paused"].includes(row.status)) return null;
  const left = until(row.dueAt, now);
  return (
    <span title={whenLabel(row.dueAt, now, timezone)} className={left.late ? "font-medium text-warning-foreground" : undefined}>
      {left.late ? left.text : `Due ${left.text}`}
    </span>
  );
}

const rowLook = "group grid w-full gap-1.5 rounded-2xl border bg-card p-3.5 text-left focus-visible:outline-2 focus-visible:outline-brand-500";

function RowBody({ row }: { row: ConversationRow }) {
  const { timezone } = useCompany();
  const now = useNow();
  return (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2.5">
          <Faces agents={row.participants} />
          <span className="line-clamp-2 min-w-0 text-sm font-medium text-strong">{row.subject}</span>
        </span>
        <ConversationStatus row={row} className="shrink-0" />
      </span>
      {row.preview ? <span className="line-clamp-2 text-sm text-muted-foreground">{row.preview}</span> : null}
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground [&>*:not(:last-child)]:after:ml-2 [&>*:not(:last-child)]:after:font-normal [&>*:not(:last-child)]:after:text-muted-foreground [&>*:not(:last-child)]:after:content-['·']">
        <span className={cn("font-medium", row.status === "needs_you" && row.holder.you ? "text-warning-foreground" : "text-strong")}>{holderWords(row)}</span>
        <Deadline row={row} />
        {row.record ? <span className="truncate">{row.record.label}</span> : null}
        {row.whose ? <span>{row.whose}&rsquo;s chat</span> : null}
        <span>{now ? `Updated ${ago(row.lastAt, now, timezone)}` : ""}</span>
      </span>
    </>
  );
}

/** One conversation in the page's list. `data-conversation` brings focus back to it when the record closes. */
export function ConversationButton({ row, selected, onOpen }: { row: ConversationRow; selected: boolean; onOpen: (id: string) => void }) {
  return (
    <button type="button" data-conversation={row.id} aria-current={selected ? "true" : undefined} onClick={() => onOpen(row.id)} className={cn(rowLook, selected ? "border-brand-500/60 bg-brand-500/5" : "border-border hover:border-brand-500/50")}>
      <RowBody row={row} />
    </button>
  );
}

/** The same row on a record or in a panel, leading to the page. */
export function ConversationLink({ row }: { row: ConversationRow }) {
  return (
    <Link href={conversationHref(row.id)} data-conversation={row.id} className={cn(rowLook, "border-border hover:border-brand-500/50")}>
      <RowBody row={row} />
    </Link>
  );
}

/**
 * The one detail an agent needs from a person, with the box to give it. It answers exactly the question shown, on the version
 * shown; it approves nothing. Someone who may not answer sees who can.
 */
export function AnswerQuestion({ conversationId, waiting, compact = false }: { conversationId: Id<"agentConversations">; waiting: Waiting; compact?: boolean }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const id = useId();
  const send = useMutation(api.agentCollabWork.answer);
  const { busy, error, run } = useRun();
  const [text, setText] = useState("");
  const [stopped, setStopped] = useState<string | null>(null);
  const late = now > 0 && waiting.dueAt < now;
  return (
    <form
      className="grid gap-2.5 rounded-2xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!text.trim()) return;
        void run(async () => {
          const out = await send({ companyId, conversationId, requestId: waiting.requestId, revision: waiting.revision, text: text.trim() });
          setText("");
          setStopped(out?.going === false ? out.why : null);
        });
      }}
    >
      <p className="flex items-start gap-2 text-sm font-medium text-strong" id={`${id}-question`}>
        <Hand aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
        <span className="wrap-anywhere">{waiting.question}</span>
      </p>
      {compact ? null : <p className="text-xs text-muted-foreground">{waiting.reason}</p>}
      {waiting.mayAnswer ? (
        <>
          <label className="grid gap-1.5">
            <span className="sr-only">Your answer</span>
            <TextArea rows={2} value={text} onChange={(event) => setText(event.target.value)} maxLength={1000} aria-describedby={`${id}-question ${id}-note`} placeholder={`Your answer about the ${waiting.field}`} className="min-h-14" />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!text.trim()}>
              Send answer
            </Button>
            <span id={`${id}-note`} className="text-xs text-muted-foreground">
              Goes to {waiting.needs} only. It approves nothing.
              {now ? ` ${late ? "This was due" : "Needed by"} ${whenLabel(waiting.dueAt, now, timezone)}.` : ""}
            </span>
          </div>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">The person who asked answers this.</p>
      )}
      {stopped ? <p className="text-sm text-strong">Your answer is kept, but the work can&rsquo;t go on now: {stopped}</p> : null}
      <FormError message={error} />
    </form>
  );
}

/** A small link that reads as one press, used at the end of a card. */
export function OpenConversation({ id, label = "Open the agent conversation" }: { id: string; label?: string }) {
  return (
    <Link href={conversationHref(id)} className="group inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
      {label}
      <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}

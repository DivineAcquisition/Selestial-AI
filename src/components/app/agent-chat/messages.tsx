"use client";

/**
 * One conversation with an agent, or its updates: what the person said, and for each message the run that answers it, with
 * its steps, what its tools showed, any approval and the answer (run.tsx). It only draws the record.
 */
import { useState } from "react";

import { AgentAvatar, AGENT_NAME } from "@/components/app/agent";
import { ConversationCard } from "@/components/app/agent-collab/card";
import { useCompany } from "@/components/app/company";
import { FileHold } from "@/components/app/file-hold";
import { useNow } from "@/components/app/use-now";
import { FileText, MapPin, Paperclip } from "@/components/icons";
import { Arrivals, Arrive } from "@/components/motion/arrive";
import { Button } from "@/components/ui/button";
import { saidAt } from "@/lib/app/chat/history";

import type { Agent } from "../../../../convex/lib/statuses";
import { Lightbox } from "./display";
import { RunBlock, type ThreadView } from "./run";

type Message = ThreadView["messages"][number];

export function Time({ at }: { at: number }) {
  const { timezone } = useCompany();
  const now = useNow();
  if (!now) return null;
  return (
    <time dateTime={new Date(at).toISOString()} className="text-xs text-muted-foreground tabular-nums">
      {saidAt(at, now, timezone)}
    </time>
  );
}

/** Above a long conversation: the way to what came before, or that it goes further back than a chat shows. */
export function Earlier({ state, loading, onShow }: { state: "more" | "older" | null | undefined; loading?: boolean; onShow?: () => void }) {
  if (!state) return null;
  return (
    <div className="flex justify-center pt-4">
      {state === "more" && onShow ? (
        <Button size="sm" variant="ghost" onClick={onShow} disabled={loading}>
          {loading ? "Loading…" : "Show earlier messages"}
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">This chat goes further back than is shown here.</p>
      )}
    </div>
  );
}

function Said({ message }: { message: Message }) {
  const [open, setOpen] = useState<number | null>(null);
  const { companyId } = useCompany();
  // Work Selestial AI handed over in the person's name is theirs, but not their words.
  const handed = message.via === "selestial";
  const text = handed ? message.text.replace(/^Selestial AI: /, "") : message.text;
  return (
    <Arrive className="chat-from-me ml-auto flex max-w-[min(36rem,88%)] flex-col items-end gap-1.5">
      <p className="flex items-baseline gap-2 text-xs">
        <span className="font-semibold text-strong">{handed ? "Selestial AI, for you" : "You"}</span>
        <Time at={message.createdAt} />
      </p>
      {message.held.map((file) => (
        <FileHold key={file.storageId} file={file} companyId={companyId} />
      ))}
      {message.images.length ? (
        <div className="flex flex-wrap justify-end gap-1.5">
          {message.images.map((url, index) => (
            <button key={url} type="button" onClick={() => setOpen(index)} className="overflow-hidden rounded-xl border border-border focus-visible:outline-2 focus-visible:outline-brand-500" aria-label={`Open picture ${index + 1}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a signed storage address */}
              <img src={url} alt="" className="size-24 object-cover" />
            </button>
          ))}
        </div>
      ) : null}
      {message.files.length ? (
        <ul className="flex flex-wrap justify-end gap-1.5">
          {message.files.map((file, index) => (
            <li key={file.url}>
              <a href={file.url} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded-xl white-box px-3 text-sm text-strong hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500">
                <FileText className="size-3.5 text-muted-foreground" aria-hidden />
                {file.contentType === "application/pdf" ? "PDF" : file.contentType.startsWith("text/") ? "Text file" : "Word file"} {message.files.length > 1 ? index + 1 : ""}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {text ? <p className="chat-said px-4 py-2.5 text-base leading-relaxed whitespace-pre-wrap wrap-anywhere">{text}</p> : null}
      {message.contextRefs.length || message.context ? (
        <ul className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Sent with this message">
          {message.contextRefs.map((ref) => (
            <li key={`${ref.table}:${ref.id}`} className="inline-flex items-center gap-1">
              <Paperclip className="size-3" aria-hidden /> {ref.label}
            </li>
          ))}
          {message.context ? (
            <li className="inline-flex items-center gap-1">
              <MapPin className="size-3" aria-hidden /> {message.context.label ?? message.context.path}
            </li>
          ) : null}
        </ul>
      ) : null}
      {open !== null ? <Lightbox urls={message.images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} /> : null}
    </Arrive>
  );
}

function Reply({ agent, at, working = false, children }: { agent: Agent; at: number | null; /** A light goes round its face while it is at work. */ working?: boolean; children: React.ReactNode }) {
  return (
    <Arrive className="flex gap-3">
      <span className="chat-face" data-activity={working ? "working" : "idle"}>
        <AgentAvatar agent={agent} size="md" className="max-sm:size-7" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="mb-1.5 flex min-h-7 items-center gap-2 text-sm">
          <span className="font-semibold text-strong">{AGENT_NAME[agent]}</span>
          {at ? <Time at={at} /> : null}
        </p>
        {children}
      </div>
    </Arrive>
  );
}

const STATUS: Record<string, string> = { queued: "is starting on it.", running: "is working on it.", waiting_approval: "needs your approval.", waiting_reply: "is waiting for another agent.", done: "has answered.", failed: "couldn't finish.", stopped: "stopped." };

/** The agents' shared work a message belongs to, when it does. */
const sharedOf = (message: Message): string | null => message.collabId ?? message.run?.collabId ?? null;

export function AgentMessages({ view, loading, onEarlier }: { view: ThreadView; /** Earlier messages are on their way. */ loading?: boolean; onEarlier?: () => void }) {
  const last = view.messages.findLast((message) => message.run)?.run;
  // One card for each piece of shared work, under the latest thing said about it: never the same one twice in a chat.
  const latest = new Map(view.messages.flatMap((message) => (sharedOf(message) ? [[sharedOf(message)!, message.id] as const] : [])));
  const card = (message: Message) => {
    const id = sharedOf(message);
    return id && latest.get(id) === message.id ? (
      <div className="mt-3">
        <ConversationCard conversationId={id} />
      </div>
    ) : null;
  };
  return (
    <Arrivals key={view.id} fresh={view.messages.length === 1 && (last?.status === "queued" || last?.status === "running")}>
      <Earlier state={view.earlier} loading={loading} onShow={onEarlier} />
      <ol className="grid gap-7 py-6">
        {view.messages.map((message) => (
          <li key={message.id} className="grid gap-7">
            {message.role === "user" ? (
              <>
                <Said message={message} />
                {message.run ? (
                  <Reply agent={view.agent} at={message.run.finishedAt ?? message.run.steps.at(-1)?.at ?? null} working={message.run.status === "queued" || message.run.status === "running"}>
                    <RunBlock run={message.run} />
                    {card(message)}
                  </Reply>
                ) : null}
              </>
            ) : (
              <Reply agent={view.agent} at={message.createdAt}>
                {message.run ? <RunBlock run={{ ...message.run, result: message.run.result ?? message.text }} /> : <p className="text-base leading-relaxed text-foreground">{message.text}</p>}
                {card(message)}
              </Reply>
            )}
          </li>
        ))}
      </ol>
      <p className="sr-only" aria-live="polite">
        {last && view.kind === "chat" ? `${AGENT_NAME[view.agent]} ${STATUS[last.status] ?? ""}` : ""}
      </p>
    </Arrivals>
  );
}

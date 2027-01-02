"use client";

/**
 * Selestial beside one service. It is the same assistant as Chat, with the same tools and credits, on this service: each message
 * carries the revision on screen, so an answer that arrives after newer edits changes nothing. What it changed is listed with an
 * Undo that never touches anything edited since.
 */
import { useMutation, useQuery } from "convex/react";
import { useCallback, useRef, useState } from "react";

import { FOCUS, WHITE } from "@/components/app/agreements/look";
import { ConversationBody } from "@/components/app/chat/thread";
import { H2, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ArrowUp, RollbackIcon, Square } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { InputNotice, messageOf } from "@/lib/app/request-error";
import { useRetryKey } from "@/lib/app/retry-key";
import { beforeAfter } from "@/lib/app/service-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useDesk } from "./desk";
import { FIG, Tag, typed, Win } from "./look";
import { when } from "./shared";

/** Sends one message about this service, from exactly what is on screen. A message tried again after an error keeps its key, so it is answered once. */
export function useAsk() {
  const { companyId } = useCompany();
  const { view, settle, state } = useDesk();
  const serviceId = view.service.id;
  const found = useQuery(api.services.assistant, view.canDraft ? { companyId, serviceId } : "skip");
  const send = useMutation(api.chat.send);
  const { key, done } = useRetryKey("service-chat");
  const conversationId = found?.conversationId ?? null;
  return useCallback(
    async (text: string): Promise<Id<"conversations">> => {
      // What is unsaved is saved first, so Selestial works from what is on screen. A live service has nothing to save.
      const revision = state ? await settle() : null;
      if (state && revision === null) throw new InputNotice("Your last change isn’t saved yet, so nothing was sent.");
      const result = await send({ companyId, conversationId: conversationId ?? undefined, text, clientKey: key(`${conversationId}:${text}`), origin: { kind: "service_draft", serviceId }, ...(revision !== null ? { draftRevision: revision } : {}), page: window.location.pathname });
      done();
      return result.conversationId;
    },
    [companyId, conversationId, done, key, send, serviceId, settle, state],
  );
}

const STARTERS = ["Help me price it", "What’s missing?", "Write what customers read", "What should and shouldn’t be included?"];

/** 9.21 */
export function AssistantWindow({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { companyId } = useCompany();
  const { view, spec, words } = useDesk();
  const found = useQuery(api.services.assistant, open ? { companyId, serviceId: view.service.id } : "skip");
  const [started, setStarted] = useState<Id<"conversations"> | null>(null);
  const conversationId = started ?? found?.conversationId ?? null;
  const thread = useQuery(api.chat.thread, open && conversationId ? { companyId, conversationId } : "skip");
  const stop = useMutation(api.chat.stop);
  const ask = useAsk();
  const box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(words.text);
  const [seen, setSeen] = useState(words.n);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // Words typed under a page, or a chip pressed there, wait in the box. The person sends them.
  if (words.n !== seen) {
    setSeen(words.n);
    setText(words.text);
  }
  const live = thread?.run?.status === "running" || thread?.run?.status === "queued";
  const submit = async (message: string) => {
    if (!message.trim() || sending || live) return;
    setError(null);
    setSending(true);
    try {
      setStarted(await ask(message.trim()));
      setText("");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSending(false);
    }
  };
  return (
    <Win
      open={open}
      onClose={onClose}
      title="Selestial"
      focus={box}
      lead={spec.name || "New service"}
      foot={
        <form
          className="grid w-full gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(text);
          }}
        >
          <FormError message={error} />
          <div className="flex items-end gap-2">
            <textarea
              ref={box}
              aria-label="Tell Selestial"
              rows={1}
              value={text}
              maxLength={4000}
              placeholder="Tell Selestial"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                void submit(text);
              }}
              className={cn(typed, "field-sizing-content max-h-40 min-h-12 flex-1 resize-none rounded-3xl px-4.5 py-3")}
            />
            {live && conversationId ? (
              <button type="button" aria-label="Stop" onClick={() => void stop({ companyId, conversationId }).catch((caught: unknown) => setError(messageOf(caught)))} className={cn("grid size-12 shrink-0 cursor-pointer place-items-center rounded-full bg-[#2b2050] text-white dark:bg-white dark:text-[#2b2050]", FOCUS)}>
                <Square aria-hidden className="size-4" />
              </button>
            ) : (
              <button type="submit" aria-label="Send" disabled={!text.trim() || sending} className={cn("grid size-12 shrink-0 cursor-pointer place-items-center rounded-full bg-brand-500 text-white disabled:cursor-default disabled:opacity-50", FOCUS)}>
                <ArrowUp aria-hidden className="size-5" />
              </button>
            )}
          </div>
        </form>
      }
    >
      <Edits serviceId={view.service.id} />
      {conversationId ? (
        <div className="min-w-0">
          <ConversationBody conversationId={conversationId} compact onChoice={(choice) => void submit(choice)} />
        </div>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {STARTERS.map((starter) => (
            <li key={starter}>
              <button type="button" onClick={() => setText(starter)} className={cn("min-h-11 cursor-pointer rounded-full bg-brand-500/[.08] px-4 text-sm font-medium text-strong dark:bg-brand-500/25", FOCUS)}>
                {starter}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Small>It never puts in an amount you didn’t give, and it never publishes. Each answer uses 1 credit.</Small>
    </Win>
  );
}

/** What Selestial changed on this draft, newest first, each with a safe Undo. */
function Edits({ serviceId }: { serviceId: Id<"services"> }) {
  const { companyId } = useCompany();
  const edits = useQuery(api.services.draftEdits, { companyId, serviceId });
  const undo = useMutation(api.services.undoEdit);
  const { busy, error, run } = useRun();
  if (!edits?.length) return null;
  return (
    <section aria-label="What Selestial changed" className="grid gap-2">
      <H2>What it changed</H2>
      <ul className="grid gap-2">
        {edits.slice(0, 5).map((row) => (
          <li key={row.id} className={cn("flex items-start gap-3 rounded-2xl p-3.5", WHITE)}>
            <div className="grid min-w-0 flex-1 gap-1.5">
              {(row.summary.length ? row.summary : [`${row.parts.join(", ")} changed`]).slice(0, 6).map((line) => {
                const pair = beforeAfter(line);
                return pair ? (
                  <p key={line} className="leading-tight">
                    <span className="block text-sm text-muted-foreground">{pair.label}</span>
                    <span className="font-semibold tracking-[-0.02em] text-strong">
                      {pair.before} to <span className={FIG}>{pair.after}</span>
                    </span>
                  </p>
                ) : (
                  <p key={line} className="text-[0.95rem] leading-snug text-strong">
                    {line}
                  </p>
                );
              })}
              {row.summary.length > 6 ? <Small>And {row.summary.length - 6} more.</Small> : null}
              <Small>
                {when(row.at)}
                {!row.undone && row.canUndo && row.keptIfUndone.length ? `. Undo keeps ${row.keptIfUndone.join(", ")}, changed since` : row.undone?.kept.length ? `. Kept ${row.undone.kept.join(", ")}, changed since` : ""}
              </Small>
            </div>
            {row.undone ? (
              <Tag>Undone</Tag>
            ) : row.canUndo ? (
              <Button variant="outline" disabled={busy} onClick={() => void run(() => undo({ companyId, editId: row.id }))}>
                <RollbackIcon aria-hidden /> Undo
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <FormError message={error} />
    </section>
  );
}

"use client";

/**
 * Ask Selestial, at the foot of the canvas. It is the person's own conversation about this workflow: the same one from
 * the Workflows page or from here, and Selestial changes the same draft this screen shows. Anything unsaved goes first,
 * so it always works from what is on screen.
 */
import { useMutation, useQuery } from "convex/react";
import { useCallback, useId, useRef, useState } from "react";

import { ConversationBody } from "@/components/app/chat/thread";
import { useCompany } from "@/components/app/company";
import { ChevronDown, ChevronUpIcon, SendIcon, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { InputNotice, messageOf } from "@/lib/app/request-error";
import { useRetryKey } from "@/lib/app/retry-key";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

export function AskBar({ workflowId, settle, starters, open, onOpenChange, className }: { workflowId: Id<"customWorkflows">; settle: () => Promise<number | null>; starters: readonly string[]; open: boolean; onOpenChange: (open: boolean) => void; className?: string }) {
  const { companyId } = useCompany();
  const found = useQuery(api.workflowStudio.assistant, { companyId, workflowId });
  const [started, setStarted] = useState<string | null>(null);
  const conversationId = started ?? found?.conversationId ?? null;
  const thread = useQuery(api.chat.thread, conversationId ? { companyId, conversationId } : "skip");
  const send = useMutation(api.chat.send);
  const stop = useMutation(api.chat.stop);
  const sendKey = useRetryKey("workflow-chat");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const live = thread?.run?.status === "running" || thread?.run?.status === "queued";

  const submit = useCallback(
    async (words: string) => {
      const message = words.trim();
      if (!message || sending) return;
      setError(null);
      setSending(true);
      try {
        if ((await settle()) === null) throw new InputNotice("Your latest changes aren’t saved yet, so nothing was sent. See to the save at the top, then ask again.");
        const result = await send({ companyId, conversationId: conversationId ?? undefined, text: message, clientKey: sendKey.key(`${conversationId}:${message}`), origin: { kind: "workflow", workflowId }, page: window.location.pathname });
        sendKey.done();
        setStarted(result.conversationId as string);
        setText("");
        onOpenChange(true);
      } catch (caught) {
        setError(messageOf(caught));
      } finally {
        setSending(false);
      }
    },
    [companyId, conversationId, onOpenChange, send, sendKey, sending, settle, workflowId],
  );

  return (
    <section aria-label="Ask Selestial" data-testid="ask-bar" className={cn("flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-[0_12px_32px_-12px_rgba(33,26,53,0.28)]", className)}>
      {open ? (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-b border-border px-4" style={{ maxHeight: "min(24rem, 45dvh)" }}>
          {conversationId ? (
            <ConversationBody conversationId={conversationId} compact onChoice={(choice) => void submit(choice)} />
          ) : (
            <div className="grid gap-2 py-3">
              <p className="text-xs text-muted-foreground">Say what should happen in your own words. Selestial changes this draft, tests it, and publishes it if you ask and you’re allowed to. Each answer uses one Chat credit.</p>
              <ul className="flex flex-wrap gap-1.5">
                {starters.map((starter) => (
                  <li key={starter}>
                    <button
                      type="button"
                      onClick={() => {
                        setText(starter);
                        box.current?.focus();
                      }}
                      className="cursor-pointer rounded-full border border-border px-3 py-1.5 text-left text-xs text-strong hover:border-brand-500/40 hover:bg-brand-subtle focus-visible:outline-2 focus-visible:outline-brand-500"
                    >
                      {starter}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="border-b border-destructive/30 bg-destructive/5 px-4 py-2 text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <form
        className="flex shrink-0 items-end gap-1.5 p-2"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(text);
        }}
      >
        <Sparkles aria-hidden className="mb-2 ms-1.5 size-4 shrink-0 text-brand-500 dark:text-brand-300" />
        <label htmlFor={id} className="sr-only">
          Ask Selestial to change this workflow
        </label>
        <textarea
          ref={box}
          id={id}
          rows={1}
          value={text}
          maxLength={4000}
          placeholder={live ? "Selestial is working on it…" : "Ask Selestial to change it"}
          onFocus={() => onOpenChange(true)}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") onOpenChange(false);
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!live) void submit(text);
            }
          }}
          className="field-sizing-content max-h-32 min-h-8 min-w-0 flex-1 resize-none bg-transparent px-1 py-1.5 text-base leading-5 text-strong outline-none placeholder:text-placeholder sm:text-sm"
        />
        {live ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => conversationId && void stop({ companyId, conversationId }).catch((caught: unknown) => setError(messageOf(caught)))}>
            Stop
          </Button>
        ) : null}
        <Button type="button" size="icon-sm" variant="ghost" aria-label={open ? "Hide the conversation" : "Show the conversation"} aria-expanded={open} onClick={() => onOpenChange(!open)}>
          {open ? <ChevronDown aria-hidden /> : <ChevronUpIcon aria-hidden />}
        </Button>
        <Button type="submit" size="icon-sm" variant="primary" aria-label="Send" loading={sending} disabled={!text.trim() || live}>
          <SendIcon aria-hidden />
        </Button>
      </form>
    </section>
  );
}

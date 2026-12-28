"use client";

/**
 * "What should Selestial handle?" The person's words go to the same Selestial as every chat, which builds the workflow
 * with the same tools a person has. The moment there is a draft, it opens on the canvas with the conversation beside it.
 */
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type RefObject } from "react";

import { ConversationBody } from "@/components/app/chat/thread";
import { useCompany } from "@/components/app/company";
import { ArrowUp, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { messageOf } from "@/lib/app/request-error";
import { useRetryKey } from "@/lib/app/retry-key";
import { workflowHref } from "@/lib/app/workflows";

import { api } from "../../../../../convex/_generated/api";

const EXAMPLES = [
  { label: "Remind unfinished applicants", text: "When someone starts an application and doesn’t finish, remind them after 24 hours and again after 72. Stop when they finish or withdraw." },
  { label: "Follow up commercial quotes", text: "When we send a commercial quote, email a follow up after 24 hours, at most twice, between 9 and 5. Stop if they reply, book or decline. Ask me first above $2,000." },
  { label: "Cover a call-out", text: "When a cleaner calls out, find someone who can take the visit and ask them. If nobody accepts within 10 minutes, hand it to me." },
];

export function BuildPrompt({ box, from }: { box: RefObject<HTMLTextAreaElement | null>; from: string }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const send = useMutation(api.chat.send);
  const stop = useMutation(api.chat.stop);
  const key = useRetryKey("workflow-new");
  const id = useId();
  const [text, setText] = useState("");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const made = useQuery(api.workflowStudio.madeIn, conversationId ? { companyId, conversationId } : "skip");
  const thread = useQuery(api.chat.thread, conversationId ? { companyId, conversationId } : "skip");
  const live = thread?.run?.status === "running" || thread?.run?.status === "queued";
  useEffect(() => {
    if (made) router.push(workflowHref(made, { from, ask: "1" }));
  }, [made, router, from]);

  const submit = async (words: string) => {
    const message = words.trim();
    if (!message || sending || live) return;
    setSending(true);
    setError(null);
    try {
      const result = await send({ companyId, conversationId: conversationId ?? undefined, text: message, clientKey: key.key(`${conversationId}:${message}`), origin: { kind: "workflow" }, page: window.location.pathname });
      key.done();
      setConversationId(result.conversationId as string);
      setText("");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSending(false);
    }
  };

  return (
    <section aria-labelledby={`${id}-title`} className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(33,26,53,0.04)] sm:p-5" data-testid="build-prompt">
      <h2 id={`${id}-title`} className="flex items-center gap-2 text-base font-semibold text-strong">
        <Sparkles aria-hidden className="size-4.5 text-brand-500 dark:text-brand-300" /> What should Selestial handle?
      </h2>
      {conversationId ? (
        <div className="max-h-96 overflow-y-auto rounded-xl border border-border px-4">
          <ConversationBody conversationId={conversationId} compact onChoice={(choice) => void submit(choice)} />
        </div>
      ) : null}
      <form
        className="flex items-end gap-2 rounded-xl border border-field bg-(--field-bg) p-1.5 ps-3 focus-within:border-brand-500 focus-within:ring-[3px] focus-within:ring-brand-500/20"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(text);
        }}
      >
        <label htmlFor={id} className="sr-only">
          Describe the workflow you want
        </label>
        <textarea
          ref={box}
          id={id}
          rows={2}
          value={text}
          maxLength={4000}
          placeholder={conversationId ? "Answer, or add to it" : "Describe it in your own words: what starts it, what should happen, and when to stop"}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit(text);
            }
          }}
          className="field-sizing-content max-h-48 min-h-12 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 text-strong outline-none placeholder:text-placeholder sm:text-sm"
        />
        {live ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => conversationId && void stop({ companyId, conversationId }).catch((caught: unknown) => setError(messageOf(caught)))}>
            Stop
          </Button>
        ) : null}
        <Button type="submit" size="sm" variant="primary" loading={sending} disabled={!text.trim() || live}>
          <ArrowUp aria-hidden /> Build it
        </Button>
      </form>
      {error ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {conversationId ? null : (
        <div className="flex flex-wrap items-center gap-1.5">
          {EXAMPLES.map((example) => (
            <button
              key={example.label}
              type="button"
              onClick={() => {
                setText(example.text);
                box.current?.focus();
              }}
              className="min-h-8 cursor-pointer rounded-full border border-border px-3 text-xs text-strong hover:border-brand-500/40 hover:bg-brand-subtle focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              {example.label}
            </button>
          ))}
          <span className="text-xs text-muted-foreground sm:ms-auto">Uses Chat credits. It tests what it builds before anything goes live.</span>
        </div>
      )}
    </section>
  );
}

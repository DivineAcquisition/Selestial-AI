"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { WrittenMarkdown } from "@/components/app/chat/markdown";
import { messageOf } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, ArrowUp, BookOpen, CheckCircle2, Clock, LifeBuoy, MessageCircleQuestion, RefreshCw, Sparkles, Square, ThumbsDown, ThumbsUp } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useRetryKey } from "@/lib/app/retry-key";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { plainReply } from "../../../../convex/lib/chat/plain";
import { AUDIENCE_INFO } from "../../../../convex/lib/docs/model";
import { PRODUCT_PAGES } from "../../../../convex/lib/docs/product";
import type { Card } from "../../../../convex/lib/support/assistantSchema";
import { AREAS, AREA_INFO, type Area } from "../../../../convex/lib/support/requestCatalog";
import { useOptionalTutorials } from "../tutorials/host";
import { GetAnswers } from "./answers";
import { FixCard } from "./fixes";
import { HealthTone } from "./health";
import { exactTime, newClientKey, whenWords } from "./parts";

type Conversation = FunctionReturnType<typeof api.supportAssistant.conversation>;
type Message = Conversation["messages"][number];
type Availability = FunctionReturnType<typeof api.supportAssistant.availability>;

const QUESTION_LIMIT = 4000;

/**
 * Get answers, chat first (docs/support/00-architecture.md, Phase 3). Every question goes to the support
 * assistant, which answers from Selestial's published guides and, for the Owner and Managers, from read-only
 * checks of the account, shown as cards under the answer. It changes nothing.
 *
 * "Talk to our team" is always on screen. When the assistant is off, limited or the account can't use it,
 * the guide search and the team are offered instead: nobody is ever left with only a model to talk to.
 */
export function AssistantAnswers({
  companyId,
  conversationId,
  onConversation,
  onAskTeam,
  onOpenRequest,
  onHealth,
  onGuides,
  compact = false,
  page,
}: {
  companyId: Id<"companies">;
  conversationId: Id<"supportRequests"> | null;
  onConversation: (id: Id<"supportRequests"> | null) => void;
  /** Ask the team directly, with the form: no conversation needed. */
  onAskTeam: (question: string) => void;
  onOpenRequest: (id: Id<"supportRequests">) => void;
  onHealth?: () => void;
  onGuides?: () => void;
  compact?: boolean;
  page?: string | null;
}) {
  const availability = useQuery(api.supportAssistant.availability, { companyId });
  if (availability === undefined) return <p data-loading className="text-sm text-muted-foreground">Loading…</p>;
  if (conversationId) {
    return <ConversationView key={conversationId} companyId={companyId} conversationId={conversationId} availability={availability} compact={compact} page={page} onConversation={onConversation} onOpenRequest={onOpenRequest} onHealth={onHealth} />;
  }
  if (availability.state !== "on") {
    // Guides and people, as before the assistant: the reason is said once, plainly.
    return (
      <div className="grid gap-4">
        <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/30 p-3 text-sm text-muted-foreground" role="status">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          {availability.words}
        </p>
        <GetAnswers compact={compact} onGuides={onGuides} onAskTeam={onAskTeam} />
        <RecentConversations companyId={companyId} onOpen={onConversation} />
      </div>
    );
  }
  return <StartView companyId={companyId} availability={availability} page={page} onConversation={onConversation} onAskTeam={onAskTeam} />;
}

// ── Starting ─────────────────────────────────────────────────────────────────────────────────────

const STARTERS: { words: string; account: boolean }[] = [
  { words: "Why didn't a message to a client go out?", account: true },
  { words: "Why is an agent waiting instead of acting?", account: true },
  { words: "What used our credits this month?", account: true },
  { words: "How do I connect our email inbox?", account: false },
  { words: "How do I share our job application link?", account: false },
];

function StartView({ companyId, availability, page, onConversation, onAskTeam }: { companyId: Id<"companies">; availability: Availability; page?: string | null; onConversation: (id: Id<"supportRequests">) => void; onAskTeam: (question: string) => void }) {
  const starters = STARTERS.filter((row) => !row.account || availability.accountTools).filter((row) => availability.billingTools || !row.words.includes("credits"));
  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <p className="text-sm text-strong">Ask anything about Selestial.</p>
        <p className="text-xs text-muted-foreground">
          {availability.accountTools
            ? "The assistant answers from our guides and checks your account where it can. It can't change anything, and it says when it isn't sure."
            : "The assistant answers from Selestial's guides. Checking the account itself is for the Owner and Managers; our team can look for you."}
        </p>
      </div>
      {/* No autofocus: on the full page it would skip the heading and open issues, and pull focus out of the tab row. */}
      <Composer companyId={companyId} conversationId={null} writing={false} page={page} onSent={onConversation} />
      <div className="grid gap-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">Try asking</h3>
        <StarterList companyId={companyId} starters={starters.map((row) => row.words)} page={page} onSent={onConversation} />
      </div>
      <RecentConversations companyId={companyId} onOpen={onConversation} />
      <TeamBox onTeam={() => onAskTeam("")} words="A person at Selestial reads every question. You don't have to ask the assistant first." />
    </div>
  );
}

function StarterList({ companyId, starters, page, onSent }: { companyId: Id<"companies">; starters: string[]; page?: string | null; onSent: (id: Id<"supportRequests">) => void }) {
  const ask = useMutation(api.supportAssistant.ask);
  // A starter tried again after an error keeps its key, so it is asked once (audit finding 06).
  const starterKey = useRetryKey("help-starter");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <ul className="flex flex-wrap gap-1.5">
        {starters.map((words) => (
          <li key={words}>
            <button
              type="button"
              disabled={busy !== null}
              onClick={async () => {
                setBusy(words);
                setError(null);
                try {
                  const sent = await ask({ companyId, text: words, clientKey: starterKey.key(words), ...(page ? { page } : {}) });
                  starterKey.done();
                  if (sent.ok) onSent(sent.requestId);
                  else setError(sent.words);
                } catch (caught) {
                  setError(messageOf(caught));
                } finally {
                  setBusy(null);
                }
              }}
              className="rounded-full border border-border bg-card px-3 py-1.5 text-left text-xs text-strong hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-60"
            >
              {busy === words ? "Asking…" : words}
            </button>
          </li>
        ))}
      </ul>
      {error ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

function RecentConversations({ companyId, onOpen }: { companyId: Id<"companies">; onOpen: (id: Id<"supportRequests">) => void }) {
  const rows = useQuery(api.supportAssistant.conversations, { companyId });
  const now = useNow();
  if (!rows?.length) return null;
  return (
    <section className="grid gap-1.5" aria-labelledby="assistant-recent">
      <h3 id="assistant-recent" className="text-xs font-medium text-muted-foreground">
        Your recent questions
      </h3>
      <ul className="grid gap-1">
        {rows.slice(0, 5).map((row) => (
          <li key={row.id}>
            <button type="button" onClick={() => onOpen(row.id)} className="flex w-full items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500">
              <span className="truncate text-strong">{row.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground" title={exactTime(row.updatedAt)}>
                {now ? whenWords(row.updatedAt, now) : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Only you see these. They&rsquo;re deleted 90 days after you last used them, unless you send one to our team.</p>
    </section>
  );
}

function TeamBox({ onTeam, words, label = "Talk to our team" }: { onTeam: () => void; words: string; label?: string }) {
  return (
    <section className="grid gap-2 rounded-2xl border border-brand-500/25 bg-brand-500/[0.05] p-4" aria-label="Talk to our team">
      <p className="flex items-center gap-2 text-sm font-semibold text-strong">
        <MessageCircleQuestion className="size-4 text-brand-300" aria-hidden />
        Talk to our team
      </p>
      <p className="text-sm text-strong/70">{words}</p>
      <div>
        <Button type="button" variant="primary" size="sm" onClick={onTeam}>
          {label}
        </Button>
      </div>
    </section>
  );
}

// ── Asking ───────────────────────────────────────────────────────────────────────────────────────

function Composer({ companyId, conversationId, writing, page, onSent, disabledWords }: { companyId: Id<"companies">; conversationId: Id<"supportRequests"> | null; writing: boolean; page?: string | null; onSent?: (id: Id<"supportRequests">) => void; disabledWords?: string | null }) {
  const ask = useMutation(api.supportAssistant.ask);
  const stop = useMutation(api.supportAssistant.stop);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per question: a double press or a retry of the same words is the same question.
  const key = useRef(newClientKey());
  const id = useId();
  const tooLong = text.length > QUESTION_LIMIT;

  async function send() {
    const words = text.trim();
    if (!words || tooLong || sending || writing) return;
    setSending(true);
    setError(null);
    try {
      const sent = await ask({ companyId, text: words, clientKey: key.current, ...(conversationId ? { requestId: conversationId } : {}), ...(page ? { page } : {}) });
      if (sent.ok) {
        setText("");
        key.current = newClientKey();
        onSent?.(sent.requestId);
      } else setError(sent.words);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSending(false);
    }
  }

  return (
    <form
      className="grid gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label htmlFor={id} className="sr-only">
        Your question
      </label>
      <div className="flex items-end gap-2 rounded-2xl border border-border bg-card p-2 focus-within:border-brand-500/60 focus-within:outline-2 focus-within:outline-brand-500/30">
        <textarea
          id={id}
          value={text}
          rows={2}
          disabled={Boolean(disabledWords)}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
          placeholder={disabledWords ?? (conversationId ? "Ask a follow-up" : "What do you need help with?")}
          aria-invalid={tooLong || undefined}
          className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-1.5 py-1 text-sm text-strong placeholder:text-placeholder focus:outline-none disabled:cursor-not-allowed"
        />
        {writing ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            loading={stopping}
            onClick={async () => {
              if (!conversationId) return;
              setStopping(true);
              try {
                await stop({ companyId, requestId: conversationId });
              } catch (caught) {
                setError(messageOf(caught));
              } finally {
                setStopping(false);
              }
            }}
          >
            <Square aria-hidden />
            Stop
          </Button>
        ) : (
          <Button type="submit" size="sm" variant="primary" loading={sending} disabled={!text.trim() || tooLong || Boolean(disabledWords)} aria-label="Ask">
            <ArrowUp aria-hidden />
          </Button>
        )}
      </div>
      {tooLong ? <p className="text-xs text-destructive-foreground">Keep a question under {QUESTION_LIMIT.toLocaleString("en-US")} characters.</p> : null}
      {error ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
      <p className="text-2xs text-muted-foreground">Don&rsquo;t share passwords, codes or card numbers. Answers are written by AI and can be wrong.</p>
    </form>
  );
}

// ── A conversation ───────────────────────────────────────────────────────────────────────────────

function ConversationView({
  companyId,
  conversationId,
  availability,
  compact,
  page,
  onConversation,
  onOpenRequest,
  onHealth,
}: {
  companyId: Id<"companies">;
  conversationId: Id<"supportRequests">;
  availability: Availability;
  compact: boolean;
  page?: string | null;
  onConversation: (id: Id<"supportRequests"> | null) => void;
  onOpenRequest: (id: Id<"supportRequests">) => void;
  onHealth?: () => void;
}) {
  const conversation = useQuery(api.supportAssistant.conversation, { companyId, requestId: conversationId });
  const [escalating, setEscalating] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const count = conversation?.messages.length ?? 0;
  const lastLength = conversation?.messages.at(-1)?.body.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [count, lastLength]);
  if (conversation === undefined) return <p data-loading className="text-sm text-muted-foreground">Loading…</p>;

  const askDisabled = conversation.escalated ? "This conversation is with our team now" : availability.state !== "on" ? availability.words : null;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => onConversation(null)}>
          New question
        </Button>
        {conversation.escalated ? null : (
          <Button type="button" size="sm" variant="outline" onClick={() => setEscalating(true)} disabled={escalating}>
            <LifeBuoy aria-hidden />
            Talk to our team
          </Button>
        )}
      </div>

      <ol className="grid gap-3" aria-live="polite" aria-busy={conversation.writing}>
        {conversation.messages.map((message) => (
          <li key={message.id}>
            {message.author === "person" ? (
              <PersonMessage message={message} />
            ) : message.author === "system" ? (
              <SystemNote message={message} />
            ) : (
              <AnswerView companyId={companyId} conversationId={conversation.id} message={message} compact={compact} onTeam={() => setEscalating(true)} onHealth={onHealth} escalated={Boolean(conversation.escalated)} />
            )}
          </li>
        ))}
      </ol>
      <div ref={end} />

      {conversation.escalated ? (
        <div className="grid gap-2 rounded-2xl border border-brand-500/25 bg-brand-500/[0.05] p-4" role="status">
          <p className="text-sm font-semibold text-strong">Sent to our team as {conversation.escalated.reference}</p>
          <p className="text-sm text-muted-foreground">A person at Selestial answers in My requests. You&rsquo;ll see their reply there.</p>
          <div>
            <Button type="button" size="sm" variant="primary" onClick={() => onOpenRequest(conversation.id)}>
              Open the request
              <ArrowRight aria-hidden />
            </Button>
          </div>
        </div>
      ) : escalating ? (
        <EscalationSheet companyId={companyId} conversation={conversation} onCancel={() => setEscalating(false)} onSent={() => setEscalating(false)} />
      ) : (
        <Composer companyId={companyId} conversationId={conversation.id} writing={conversation.writing} page={page} disabledWords={askDisabled} />
      )}
    </div>
  );
}

function PersonMessage({ message }: { message: Message }) {
  return (
    <div className="ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-brand-500/15 px-3.5 py-2 text-sm whitespace-pre-wrap text-strong">
      <span className="sr-only">You asked: </span>
      {message.body}
    </div>
  );
}

/** A fix the person confirmed from a card: recorded by code, never written by the assistant. */
function SystemNote({ message }: { message: Message }) {
  return (
    <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs text-strong" role="status">
      <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success-foreground" aria-hidden />
      <span>{message.body}</span>
    </p>
  );
}

function AnswerView({ companyId, conversationId, message, compact, onTeam, onHealth, escalated }: { companyId: Id<"companies">; conversationId: Id<"supportRequests">; message: Message; compact: boolean; onTeam: () => void; onHealth?: () => void; escalated: boolean }) {
  const writing = message.state === "writing";
  return (
    <article className="grid gap-2" aria-label="Answer from the support assistant">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Sparkles className="size-3.5 text-brand-300" aria-hidden />
        Support assistant
        <span className="font-normal">· AI answer, not a confirmed fix</span>
      </p>
      {message.body ? <WrittenMarkdown source={plainReply(message.body, writing)} writing={writing} className="text-sm" /> : writing ? <p className="text-sm text-muted-foreground">Checking…</p> : null}
      {message.cards.length ? (
        <div className="grid gap-2">
          {message.cards.map((card, index) => (
            <AnswerCard key={`${card.kind}-${index}`} companyId={companyId} card={card} compact={compact} onTeam={onTeam} onHealth={onHealth} escalated={escalated} requestId={conversationId} />
          ))}
        </div>
      ) : null}
      {message.notice ? (
        <p className={cn("rounded-lg px-3 py-2 text-xs", message.state === "failed" ? "bg-destructive/10 text-destructive-foreground" : "bg-muted/50 text-muted-foreground")} role={message.state === "failed" ? "alert" : undefined}>
          {message.notice}
        </p>
      ) : null}
      {message.state === "done" ? <Feedback companyId={companyId} message={message} /> : null}
    </article>
  );
}

function Feedback({ companyId, message }: { companyId: Id<"companies">; message: Message }) {
  const rate = useMutation(api.supportAssistant.feedback);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<boolean | null>(null);
  const choose = async (helpful: boolean) => {
    setPending(helpful);
    setError(null);
    try {
      await rate({ companyId, messageId: message.id, helpful });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPending(null);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      <span>{message.feedback === null ? "Was this helpful?" : message.feedback ? "Thanks: marked helpful." : "Thanks. Talk to our team if you still need help."}</span>
      <button type="button" aria-pressed={message.feedback === true} aria-label="Helpful" disabled={pending !== null} onClick={() => void choose(true)} className={cn("inline-flex size-7 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500", message.feedback === true && "text-success-foreground")}>
        <ThumbsUp className="size-3.5" aria-hidden />
      </button>
      <button type="button" aria-pressed={message.feedback === false} aria-label="Not helpful" disabled={pending !== null} onClick={() => void choose(false)} className={cn("inline-flex size-7 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500", message.feedback === false && "text-destructive-foreground")}>
        <ThumbsDown className="size-3.5" aria-hidden />
      </button>
      {error ? <span role="alert" className="text-destructive-foreground">{error}</span> : null}
    </div>
  );
}

// ── Cards ────────────────────────────────────────────────────────────────────────────────────────

const TOPIC_WORDS: Record<Extract<Card, { kind: "facts" }>["topic"], string> = {
  configuration: "Settings",
  timeline: "Activity",
  approvals: "Approvals",
  delivery: "Delivery",
  usage: "Credit use",
  issues: "Open issues",
};

/** Facts read by a check, shown as the check returned them. Every button is a real step, never a pretend one. */
export function AnswerCard({ companyId, card, compact = false, onTeam, onHealth, escalated = false, requestId }: { companyId: Id<"companies">; card: Card; compact?: boolean; onTeam?: () => void; onHealth?: () => void; escalated?: boolean; requestId?: Id<"supportRequests"> }) {
  const now = useNow();
  const tutorials = useOptionalTutorials();
  // Offered by the assistant; previewed live and applied only on the person's own Confirm.
  if (card.kind === "fix") return <FixCard companyId={companyId} target={card.target} via="assistant" requestId={requestId} defaultOpen />;
  if (card.kind === "guide") {
    // A Using Selestial page opens in the documentation, in a new tab so the conversation stays where it is.
    const page = card.id.startsWith("docs-") ? PRODUCT_PAGES.find((row) => row.id === card.id) : undefined;
    if (page) {
      return (
        <a href={`${AUDIENCE_INFO.product.path}/${page.slug}`} target="_blank" rel="noopener" className="flex w-full items-start gap-2.5 rounded-xl border border-border bg-card p-3 text-left hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500">
          <BookOpen className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />
          <span className="grid gap-0.5">
            <span className="text-xs font-medium text-muted-foreground">Guide · opens in a new tab</span>
            <span className="text-sm font-medium text-strong">{card.title}</span>
            <span className="line-clamp-2 text-xs text-muted-foreground">{card.purpose}</span>
          </span>
        </a>
      );
    }
    return (
      <button type="button" onClick={() => tutorials?.open(card.id, "help")} disabled={!tutorials} className="flex w-full items-start gap-2.5 rounded-xl border border-border bg-card p-3 text-left hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500">
        <BookOpen className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />
        <span className="grid gap-0.5">
          <span className="text-xs font-medium text-muted-foreground">Guide</span>
          <span className="text-sm font-medium text-strong">{card.title}</span>
          <span className="line-clamp-2 text-xs text-muted-foreground">{card.purpose}</span>
        </span>
      </button>
    );
  }
  if (card.kind === "team") {
    return (
      <div className="grid gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[0.05] p-3">
        <p className="text-sm text-strong">{card.reason}</p>
        {onTeam && !escalated ? (
          <div>
            <Button type="button" size="sm" variant="primary" onClick={onTeam}>
              <LifeBuoy aria-hidden />
              Talk to our team
            </Button>
          </div>
        ) : null}
      </div>
    );
  }
  if (card.kind === "status") return <StatusCard companyId={companyId} card={card} now={now} compact={compact} onHealth={onHealth} />;
  return (
    <section className="grid gap-2 rounded-xl border border-border bg-card p-3" aria-label={card.title}>
      <div className="grid gap-0.5">
        <p className="text-xs font-medium text-muted-foreground">{TOPIC_WORDS[card.topic]}</p>
        <h4 className="text-sm font-semibold text-strong">{card.title}</h4>
        <p className="text-sm text-strong">{card.summary}</p>
      </div>
      {card.rows.length ? (
        <ul className="grid gap-1.5">
          {card.rows.map((row, index) => (
            <li key={`${row.label}-${index}`} className="flex items-start gap-2 text-sm">
              <span className="mt-0.5 inline-flex">
                <HealthTone tone={row.tone} />
              </span>
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="break-words text-strong">{row.label}</span>
                <span className="break-words text-xs text-muted-foreground">
                  {row.value}
                  {row.at && now ? (
                    <span title={exactTime(row.at)}>
                      {" · "}
                      {whenWords(row.at, now)}
                    </span>
                  ) : null}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-2xs text-muted-foreground" title={exactTime(card.readAt)}>
          <Clock className="mr-1 inline size-3 align-[-2px]" aria-hidden />
          Read {now ? whenWords(card.readAt, now).toLowerCase() : "earlier"}
        </span>
        {card.link ? (
          <Button size="sm" variant="ghost" render={<Link href={card.link.href} />}>
            {card.link.label}
            <ArrowRight aria-hidden />
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function StatusCard({ companyId, card, now, compact, onHealth }: { companyId: Id<"companies">; card: Extract<Card, { kind: "status" }>; now: number; compact: boolean; onHealth?: () => void }) {
  const check = useMutation(api.supportHealth.checkAgain);
  const tutorials = useOptionalTutorials();
  const [state, setState] = useState<"idle" | "sending" | "asked">("idle");
  const [error, setError] = useState<string | null>(null);
  return (
    <section className={cn("grid gap-2 rounded-xl border bg-card p-3", card.tone === "problem" ? "border-destructive/40" : card.tone === "attention" ? "border-warning/40" : "border-border")} aria-label={card.label}>
      <div className="flex items-start gap-2">
        <span className="mt-0.5 inline-flex">
          <HealthTone tone={card.tone} />
        </span>
        <div className="grid gap-0.5">
          <h4 className="text-sm font-semibold text-strong">{card.label}</h4>
          <p className="text-sm text-strong">{card.summary}</p>
        </div>
      </div>
      {card.details.length ? (
        <ul className={cn("grid gap-0.5 pl-6 text-muted-foreground", compact ? "text-xs" : "text-sm")}>
          {card.details.map((line) => (
            <li key={line} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="pl-6 text-xs text-muted-foreground" role="status" aria-live="polite">
        {state === "asked" ? (
          <>Checking now. This card shows what was read when you asked; the result appears in Account status.</>
        ) : card.checkedAt && now ? (
          <span title={exactTime(card.checkedAt)}>
            Last confirmed {whenWords(card.checkedAt, now).toLowerCase()}
            {card.stale ? ". That's longer ago than usual." : "."}
          </span>
        ) : card.tone === "neutral" ? null : (
          "Not confirmed yet."
        )}
      </p>
      <div className="flex flex-wrap items-center gap-1.5 pl-5 empty:hidden">
        {card.fix ? (
          <Button size="sm" variant={card.tone === "problem" || card.tone === "attention" ? "primary" : "outline"} render={<Link href={card.fix.href} />}>
            {card.fix.label}
            <ArrowRight aria-hidden />
          </Button>
        ) : null}
        {card.canCheck && state !== "asked" ? (
          <Button
            size="sm"
            variant="ghost"
            loading={state === "sending"}
            onClick={async () => {
              setState("sending");
              setError(null);
              try {
                await check({ companyId, key: card.key });
                setState("asked");
              } catch (caught) {
                setError(messageOf(caught));
                setState("idle");
              }
            }}
          >
            <RefreshCw aria-hidden />
            Check again
          </Button>
        ) : null}
        {state === "asked" && onHealth ? (
          <Button size="sm" variant="ghost" onClick={onHealth}>
            Open Account status
          </Button>
        ) : null}
        {card.guide && tutorials?.published?.some((tutorial) => tutorial.id === card.guide) ? (
          <Button size="sm" variant="ghost" onClick={() => tutorials.open(card.guide!, "help")}>
            <BookOpen aria-hidden />
            Guide
          </Button>
        ) : null}
      </div>
      {error ? (
        <p className="pl-6 text-xs text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : !card.canCheck && card.noCheck && card.tone !== "good" && card.tone !== "neutral" ? (
        <p className="pl-6 text-xs text-muted-foreground">{card.noCheck}</p>
      ) : null}
    </section>
  );
}

// ── Talk to our team ─────────────────────────────────────────────────────────────────────────────

/**
 * The summary the person reviews before the conversation goes to Selestial's team. Drafted by the assistant
 * (or from what was checked when it can't), every field editable but the checks, and nothing goes until Send.
 * Sending twice is the same request.
 */
export function EscalationSheet({ companyId, conversation, onCancel, onSent }: { companyId: Id<"companies">; conversation: Conversation; onCancel: () => void; onSent: () => void }) {
  const prepare = useMutation(api.supportAssistant.prepareEscalation);
  const escalate = useMutation(api.supportAssistant.escalate);
  const asked = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const draft = conversation.draft;

  // Ask once per sheet; the server also returns the existing draft rather than writing a second one.
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    prepare({ companyId, requestId: conversation.id }).catch((caught: unknown) => setError(messageOf(caught)));
  }, [prepare, companyId, conversation.id]);

  if (error && (!draft || draft.state !== "ready")) {
    return (
      <section className="grid gap-2 rounded-2xl border border-border p-4" role="alert">
        <p className="text-sm text-destructive-foreground">{error}</p>
        <div>
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Back
          </Button>
        </div>
      </section>
    );
  }
  if (!draft || draft.state === "writing") {
    return (
      <section className="grid gap-2 rounded-2xl border border-border p-4" role="status" aria-live="polite">
        <p className="flex items-center gap-2 text-sm text-strong">
          <RefreshCw className="size-4 animate-spin text-brand-300 motion-reduce:animate-none" aria-hidden />
          Preparing a summary for our team…
        </p>
        <p className="text-xs text-muted-foreground">You&rsquo;ll see it and can change it before anything is sent.</p>
      </section>
    );
  }
  return <EscalationForm key={`${draft.by}-${draft.issue.length}`} companyId={companyId} conversation={conversation} draft={draft} escalate={escalate} onCancel={onCancel} onSent={onSent} />;
}

type Draft = Extract<NonNullable<Conversation["draft"]>, { state: "ready" }>;

function EscalationForm({ companyId, conversation, draft, escalate, onCancel, onSent }: { companyId: Id<"companies">; conversation: Conversation; draft: Draft; escalate: ReturnType<typeof useMutation<typeof api.supportAssistant.escalate>>; onCancel: () => void; onSent: () => void }) {
  const [issue, setIssue] = useState(draft.issue);
  const [unknown, setUnknown] = useState(draft.unknown);
  const [impact, setImpact] = useState(draft.impact);
  const [nextStep, setNextStep] = useState(draft.nextStep);
  const [area, setArea] = useState<Area | "">(draft.area && (AREAS as readonly string[]).includes(draft.area) ? (draft.area as Area) : "");
  const [blocking, setBlocking] = useState(false);
  const [shareConversation, setShareConversation] = useState(true);
  const [shareStatus, setShareStatus] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  async function send() {
    if (sending) return;
    if (issue.trim().length < 3) return setError("Add a few words saying what's wrong.");
    if (!area) return setError("Choose what it's about.");
    setSending(true);
    setError(null);
    try {
      await escalate({ companyId, requestId: conversation.id, issue, unknown, impact, nextStep, area, blocking, shareConversation, shareStatus });
      onSent();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSending(false);
    }
  }

  const field = "w-full rounded-xl border border-field bg-card px-3 py-2 text-sm text-strong placeholder:text-placeholder focus-visible:outline-2 focus-visible:outline-brand-500";
  return (
    <form
      className="grid gap-3 rounded-2xl border border-brand-500/25 bg-brand-500/[0.03] p-4"
      aria-labelledby={`${id}-title`}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <div className="grid gap-0.5">
        <h3 id={`${id}-title`} className="text-sm font-semibold text-strong">
          Send to our team
        </h3>
        <p className="text-xs text-muted-foreground">{draft.by === "assistant" ? "The assistant drafted this from your conversation. Change anything before you send it." : "Drafted from your question and what was checked. Add anything that helps."}</p>
      </div>
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-strong">What&rsquo;s wrong</span>
        <textarea value={issue} onChange={(event) => setIssue(event.target.value)} rows={3} maxLength={2000} className={field} required />
      </label>
      {draft.checked.length ? (
        <div className="grid gap-1 text-sm">
          <span className="font-medium text-strong">What the assistant checked</span>
          <ul className="grid gap-0.5 rounded-xl bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            {draft.checked.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <span className="text-2xs text-muted-foreground">Read from your account by Selestial, not written by the assistant.</span>
        </div>
      ) : null}
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-strong">What&rsquo;s still unknown</span>
        <textarea value={unknown} onChange={(event) => setUnknown(event.target.value)} rows={2} maxLength={2000} className={field} placeholder="Optional" />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-strong">How it affects your business</span>
        <textarea value={impact} onChange={(event) => setImpact(event.target.value)} rows={2} maxLength={2000} className={field} placeholder="Optional" />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-strong">What should we look at first?</span>
        <textarea value={nextStep} onChange={(event) => setNextStep(event.target.value)} rows={2} maxLength={2000} className={field} placeholder="Optional" />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-strong">What it&rsquo;s about</span>
        <select value={area} onChange={(event) => setArea(event.target.value as Area | "")} className={cn(field, "h-10 py-0")} required>
          <option value="">Choose…</option>
          {AREAS.map((value) => (
            <option key={value} value={value}>
              {AREA_INFO[value].label}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="grid gap-2 text-sm">
        <legend className="sr-only">What to send</legend>
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={blocking} onChange={(event) => setBlocking(event.target.checked)} className="mt-1" />
          <span className="text-strong">This is stopping us from working</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={shareConversation} onChange={(event) => setShareConversation(event.target.checked)} className="mt-1" />
          <span className="grid gap-0.5">
            <span className="text-strong">Let our team read this conversation</span>
            <span className="text-xs text-muted-foreground">Off: they see only the summary above. Others in your company never see it.</span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={shareStatus} onChange={(event) => setShareStatus(event.target.checked)} className="mt-1" />
          <span className="grid gap-0.5">
            <span className="text-strong">Send account status for this area</span>
            <span className="text-xs text-muted-foreground">Read when you send: states and times only, no messages or client details.</span>
          </span>
        </label>
      </fieldset>
      {error ? (
        <p className="text-sm text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm" loading={sending} loadingLabel="Sending">
          Send to our team
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={sending}>
          Not now
        </Button>
      </div>
    </form>
  );
}

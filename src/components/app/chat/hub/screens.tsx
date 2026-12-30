"use client";

/** What Chat shows at each of its addresses. Opening any of them reads; only the person's own Enter or button sends. */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Component, useCallback, useEffect, useMemo, useState } from "react";

import { useChat, useDraft } from "@/components/app/chat/chat-context";
import { ChatComposer, useSend } from "@/components/app/chat/hub/composer";
import { TopBar, useFrame, useReturn } from "@/components/app/chat/hub/frame";
import { rowHref } from "@/components/app/chat/hub/history";
import { Identity, TeamArc, TeamList } from "@/components/app/chat/hub/identity";
import type { Subject } from "@/components/app/chat/hub/menu";
import { Reading } from "@/components/app/chat/hub/reading";
import { Face, nameOf, SELESTIAL_LINE } from "@/components/app/chat/hub/recipients";
import { ConversationBody } from "@/components/app/chat/thread";
import { AgentMessages } from "@/components/app/agent-chat/messages";
import { useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { PlanAnswerContext } from "@/components/app/plans/plan-workspace";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, FileText } from "@/components/icons";
import { Button, buttonVariants } from "@/components/ui/button";
import { newSlot, threadSlot } from "@/lib/app/chat/drafts";
import { rowTime } from "@/lib/app/chat/history";
import { chatLink, CHAT_ROOT, isAgent, isChatPath, isRecipient, parseAbout, SELESTIAL, type AboutRef, type Recipient } from "@/lib/app/chat/links";
import { topicFor } from "@/lib/app/chat/topic";
import { useStableQuery } from "@/lib/app/stable-query";
import { codeOf } from "@/lib/app/request-error";
import { useQuietly } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { Topic } from "../../../../../convex/lib/chat/openers";
import type { Agent } from "../../../../../convex/lib/statuses";

const LONG = 6;

/** Someone else in an existing conversation is a new one addressed to them, with the way back to this. */
function useReaddress(current: Recipient) {
  const { goTo } = useChat();
  const pathname = usePathname();
  return (who: Recipient) => {
    if (who !== current) goTo({ kind: "new", to: who, from: pathname });
  };
}

function Gone() {
  return (
    <>
      <TopBar title="Conversation not available" />
      <div className="mx-auto grid max-w-md justify-items-center gap-3 px-6 py-16 text-center" role="alert">
        <p className="font-heading text-xl text-strong">This conversation isn&apos;t here</p>
        <p className="text-sm text-muted-foreground">It may have been deleted, or it belongs to someone else, another company, or an agent you don&apos;t have access to.</p>
        <Link href={CHAT_ROOT} className={cn(buttonVariants({ variant: "outline" }), "mt-2")}>
          Start a new chat
        </Link>
      </div>
    </>
  );
}

/** A conversation the server says isn't there reads as gone. Any other failure is the boundary's above it, with a way to try again. */
class Missing extends Component<{ children: React.ReactNode }, { gone: boolean; error: unknown }> {
  state = { gone: false, error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return codeOf(error) === "not_found" ? { gone: true, error: null } : { gone: false, error };
  }
  render() {
    if (this.state.error) throw this.state.error;
    return this.state.gone ? <Gone /> : this.props.children;
  }
}

/** Stuck under what is being read. Its foot clears a phone's home indicator. */
function Foot({ children }: { children: React.ReactNode }) {
  return (
    <div className="shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
      <div className="mx-auto w-full max-w-(--chat-reading)">{children}</div>
    </div>
  );
}

function Suggestions({ items, onPick }: { items: readonly string[]; onPick: (text: string) => void }) {
  return (
    <ul className="flex flex-wrap justify-center gap-2" aria-label="Suggestions. Choosing one fills the message box">
      {items.map((text, index) => (
        <li key={text} className="chat-enter max-w-full" style={{ "--chat-wait": `${index * 45}ms` } as React.CSSProperties}>
          <button type="button" onClick={() => onPick(text)} className="min-h-9 rounded-full border border-(--glass-line) bg-card px-3.5 py-1.5 text-left text-sm text-strong transition-[border-color,translate] duration-(--duration-fast) ease-standard hover:-translate-y-px hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:min-h-11">
            {text}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * What this person could ask first, written by the server from the company's records as they are now. Nothing is shown
 * while they load, and never a stock question in their place.
 */
function FirstQuestions({ who, topic, about, onPick }: { who: Recipient; topic: Topic | undefined; /** The record in the address, by the name the server gave it. */ about: string | null; onPick: (text: string) => void }) {
  const { companyId } = useCompany();
  const now = useNow();
  const openers = useStableQuery(api.chat.openers, now ? { companyId, who, topic, asOf: now } : "skip");
  if (!openers) return null;
  const items = [...(about ? [`What should I know about ${about}?`] : []), ...openers].slice(0, 4);
  return items.length ? <Suggestions items={items} onPick={onPick} /> : null;
}

/** The person's latest topics with whoever is addressed: going on with one is a choice, never the default. */
function Resume({ who }: { who: Recipient }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const found = useQuery(api.chatHistory.list, { companyId, with: who, shelf: "active", cursor: null, limit: 3 });
  if (!found?.rows.length) return null;
  return (
    <section aria-label={`Recent conversations with ${nameOf(who)}`} className="w-full text-left">
      <h2 className="mb-1.5 text-center text-sm font-medium text-muted-foreground">Or go on with a recent one</h2>
      <ul className="overflow-hidden rounded-xl border border-(--glass-line) bg-card">
        {found.rows.map((row) => (
          <li key={row.key} className="border-line-subtle not-first:border-t">
            <Link href={rowHref(row)} className="flex min-h-11 items-center gap-3 px-3.5 py-2 text-sm hover:bg-state-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
              <span className="min-w-0 flex-1 truncate font-medium text-strong">{row.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{now ? rowTime(row.lastAt, now, timezone) : ""}</span>
              <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ── A new conversation ───────────────────────────────────────────────────────────────────────────

export function NewChat() {
  const { companyId, role } = useCompany();
  const { drafts } = useChat();
  const { people } = useFrame();
  const router = useRouter();
  const params = useSearchParams();
  const back = useReturn();
  const named = params.get("to");
  const able = useMemo(() => people?.filter((person) => person.available) ?? [], [people]);
  const general = people?.find((person) => person.id === SELESTIAL);
  // Selestial AI, unless a link named someone or it isn't part of this plan; then whoever is.
  const asked: Recipient = isRecipient(named) ? named : general && !general.available && able[0] ? able[0].id : SELESTIAL;
  const person = people?.find((row) => row.id === asked);
  const who = asked;
  const slot = newSlot(who);
  const draft = useDraft(slot);

  // Typed before it was known who can answer: the words follow to whoever it is.
  const moved = who !== SELESTIAL && !isRecipient(named);
  useEffect(() => {
    if (moved) drafts.readdress(newSlot(SELESTIAL), slot);
  }, [drafts, moved, slot]);

  const wanted = params.getAll("about").join(" ");
  const refs = useMemo(() => parseAbout(wanted ? wanted.split(" ") : []), [wanted]);
  // Named by the server for this person now: one they can't open, or that is gone, is never shown or sent.
  const about = useQuery(api.chat.resolveContext, refs.length ? { companyId, refs: refs.map(({ table, id }) => ({ table, id })) } : "skip");
  const page = back && !isChatPath(back.path.split("?")[0]) ? back : null;

  const readdress = (next: Recipient) => {
    drafts.readdress(slot, newSlot(next));
    router.replace(chatLink({ kind: "new", to: next, about: refs, from: back?.path }), { scroll: false });
  };
  const leaveOut = (ref: AboutRef) => router.replace(chatLink({ kind: "new", to: who, about: refs.filter((other) => !(other.table === ref.table && other.id === ref.id)), from: back?.path }), { scroll: false });
  const send = useSend({
    slot,
    who,
    threadId: null,
    page,
    about: about ?? [],
    // In place of the empty page, so Back goes to where the person came from.
    onSent: (sent) => router.replace(chatLink({ ...sent, from: back?.path })),
  });
  const team = able.filter((row) => row.id !== SELESTIAL);
  const topic = who === SELESTIAL ? topicFor(page?.path) : undefined;
  const waiting = who === SELESTIAL ? 0 : drafts.get(newSlot(SELESTIAL)).uploads.length;
  const nobody = people !== undefined && able.length === 0;
  const blocked = !people ? null : !person ? `${isAgent(who) ? nameOf(who) : "This agent"} isn't one you can message. Choose someone else.` : person.available ? null : person.why;

  return (
    <>
      <TopBar title="New chat" privacy={{ shared: false, words: "Only you will see it" }} back={back} />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-new-chat>
        <div className="@container mx-auto flex min-h-full w-full max-w-(--chat-reading) flex-col items-center justify-center gap-6 px-4 py-6 sm:px-6">
          {team.length ? (
            <div className="hidden w-full @min-[40rem]:block">
              <TeamArc team={team} who={who} onPick={readdress} />
            </div>
          ) : null}
          <div className={cn("grid justify-items-center gap-3 text-center", team.length && "@min-[40rem]:-mt-3")}>
            <span className={cn(team.length && "@min-[40rem]:hidden")}>
              <Face who={who} size="xl" className="size-14" />
            </span>
            <h2 className="font-heading text-[1.75rem] leading-tight font-semibold tracking-tight text-balance text-strong sm:text-4xl">What can we work on?</h2>
            <p className="max-w-lg text-sm text-pretty text-muted-foreground">
              {who === SELESTIAL ? SELESTIAL_LINE : `This goes to ${nameOf(who)}. ${person?.about ?? ""}`}
            </p>
          </div>
          {nobody ? (
            <div className="w-full rounded-2xl border border-(--glass-line) bg-card p-5 text-center" role="status">
              <p className="font-medium text-strong">Nobody is available to message right now.</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{general?.why ?? "Your agents are off or paused."} Your earlier conversations are still here to read.</p>
              {role === "owner" ? (
                <Link href={general?.fix === "plan" ? "/app/settings/billing?tab=plan" : "/app/settings/agents"} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-3")}>
                  {general?.fix === "plan" ? "See plans" : "Open agent settings"}
                </Link>
              ) : null}
            </div>
          ) : (
            <div className="grid w-full gap-4">
              <ChatComposer key={slot} slot={slot} who={who} people={people} send={send} onPick={readdress} blocked={blocked} about={about ?? []} onRemoveAbout={leaveOut} page={page} autoFocus placeholder={who === SELESTIAL ? "Ask about your business, or say what needs doing…" : undefined} />
              {refs.length && about && about.length < refs.length ? (
                <p role="status" className="text-center text-sm text-muted-foreground">
                  {refs.length - about.length === 1 ? "A record this was about can't be opened, so it isn't attached." : "Some records this was about can't be opened, so they aren't attached."}
                </p>
              ) : null}
              {waiting ? (
                <p role="status" className="text-center text-sm text-muted-foreground">
                  {waiting === 1 ? "The file you attached stays" : "The files you attached stay"} with your message to Selestial AI. Choose it again to use {waiting === 1 ? "it" : "them"}.
                </p>
              ) : null}
              {!draft.text.trim() && person?.available ? <FirstQuestions key={`${who}:${topic ?? ""}`} who={who} topic={topic} about={about?.[0]?.label ?? null} onPick={(text) => drafts.suggest(slot, text)} /> : null}
            </div>
          )}
          {who !== SELESTIAL && person?.available ? <Resume who={who} /> : null}
          {team.length ? (
            <div className="w-full @min-[40rem]:hidden">
              <h2 className="mb-2 text-center text-sm font-medium text-muted-foreground">Or message an agent</h2>
              <TeamList team={team} who={who} onPick={readdress} />
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

// ── With Selestial AI ────────────────────────────────────────────────────────────────────────────

function General({ id }: { id: string }) {
  const { companyId } = useCompany();
  const { drafts } = useChat();
  const { people } = useFrame();
  const back = useReturn();
  const thread = useQuery(api.chat.thread, { companyId, conversationId: id });
  const stop = useMutation(api.chat.stop);
  const setModel = useMutation(api.chat.setModel);
  const slot = threadSlot("general", id);
  const send = useSend({ slot, who: SELESTIAL, threadId: id, page: null, about: [] });
  const onPick = useReaddress(SELESTIAL);
  const [banner, setBanner] = useState(true);
  const row = thread?.conversation;
  const subject: Subject | null = row ? { source: "general", id, title: row.title, pinned: row.pinned, shelf: row.shelf === "archived" ? "archived" : "active", actions: ["rename", "pin", "archive", "delete", "reply"] } : null;
  const live = thread?.run?.status === "running" || thread?.run?.status === "queued";
  const assistant = people?.find((person) => person.id === SELESTIAL);
  return (
    <>
      <TopBar title={row?.title ?? "Loading…"} who={SELESTIAL} face={!banner} privacy={{ shared: false, words: row?.shelf === "archived" ? "Only you can see it · Archived" : "Only you can see it" }} subject={subject} back={back} />
      <Reading slot={slot} ready={thread !== undefined} onBanner={setBanner} banner={<Identity who={SELESTIAL} small={(thread?.messages.length ?? 0) > LONG} />}>
        <ConversationBody conversationId={id} onChoice={(text) => void send(text)} hub />
      </Reading>
      <Foot>
        <ChatComposer
          slot={slot}
          who={SELESTIAL}
          people={people}
          thread
          send={send}
          onPick={onPick}
          working={live}
          stopping={Boolean(thread?.run?.stopping)}
          onStop={() => stop({ companyId, conversationId: id }).then(() => undefined, (error: unknown) => drafts.update(slot, { error: messageOf(error) }))}
          blocked={assistant && !assistant.available ? assistant.why : null}
          model={thread?.modelKey ?? null}
          onModel={(key) => setModel({ companyId, conversationId: id, model: key }).then(() => undefined)}
          placeholder={thread?.conversation.state === "needs_input" ? "Answer, or choose one above…" : live ? "You can write your next message while this finishes…" : "Reply, or ask for something new…"}
          autoFocus
        />
      </Foot>
    </>
  );
}

export function GeneralChat({ id }: { id: string }) {
  return (
    <Missing key={id}>
      <General id={id} />
    </Missing>
  );
}

// ── With an agent ────────────────────────────────────────────────────────────────────────────────

/** Marks what is on screen as read, for this person alone, again whenever something new arrives. */
function useMarkRead(threadId: string | null, stamp: string) {
  const { companyId } = useCompany();
  const read = useMutation(api.agentChat.read);
  const quietly = useQuietly();
  useEffect(() => {
    if (threadId && stamp) quietly(read({ companyId, threadId: threadId as Id<"agentThreads"> }), "chat.read");
  }, [companyId, quietly, read, stamp, threadId]);
}

export function AgentChat({ id }: { id: string }) {
  const { companyId } = useCompany();
  const { drafts } = useChat();
  const { people, openPreview, preview, roomy } = useFrame();
  const back = useReturn();
  const router = useRouter();
  const view = useQuery(api.agentChat.thread, { companyId, threadId: id });
  const stop = useMutation(api.agentChat.stop);
  const slot = threadSlot("agent", id);
  const who: Recipient = view?.agent ?? SELESTIAL;
  const send = useSend({ slot, who, threadId: id, page: null, about: [] });
  const onPick = useReaddress(who);
  const [banner, setBanner] = useState(true);
  const lastRun = view?.messages.findLast((message) => message.run)?.run ?? null;
  const working = lastRun?.status === "queued" || lastRun?.status === "running";
  const stamp = view ? `${view.messages.length}:${lastRun?.steps.length ?? 0}:${lastRun?.status ?? ""}` : "";
  useMarkRead(view?.kind === "chat" ? id : null, stamp);
  const feed = view?.kind === "feed" ? view.agent : null;
  useEffect(() => {
    // An agent's updates have their own address, where they are said to be shared.
    if (feed) router.replace(chatLink({ kind: "updates", agent: feed }));
  }, [feed, router]);
  // What the agent is preparing with the person (a job application, an estimate) opens beside the conversation when it first
  // appears and there is room, as something to read and edit; on a narrow screen it waits behind its button.
  const recruiting = view?.recruiting ?? null;
  const estimate = view?.selling?.draftId ?? null;
  const work = useMemo(
    () => (recruiting ? ({ kind: "application", title: "Application", threadId: id, reference: recruiting } as const) : estimate ? ({ kind: "estimate", title: "Estimate", threadId: id, draftId: estimate } as const) : null),
    // The reference is a new object on every answer; its two ids say which application it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, recruiting?.needId, recruiting?.formId, estimate],
  );
  useEffect(() => {
    if (work && roomy) openPreview(work);
  }, [openPreview, roomy, work]);
  // A plan's decision chips are the person's own next message in this conversation.
  const answerPlan = useCallback((text: string) => void send(text), [send]);
  if (view === null) return <Gone />;
  if (!view || feed)
    return (
      <>
        <TopBar title="Loading…" back={back} />
        <p className="sr-only" role="status">
          Loading the conversation
        </p>
      </>
    );
  const subject: Subject = { source: "agent", id, title: view.title, pinned: view.pinned, shelf: "active", actions: ["rename", "pin", "delete", "reply"] };
  const person = people?.find((row) => row.id === view.agent);
  const blocked = view.available ? (person && !person.available ? person.why : null) : view.why;
  const from = view.from ? { path: chatLink({ kind: "general", id: view.from.conversationId }), label: view.from.title } : null;
  return (
    <PlanAnswerContext.Provider value={answerPlan}>
      <TopBar
        title={view.title}
        who={view.agent}
        face={!banner}
        privacy={{ shared: false, words: "Only you can see it" }}
        subject={subject}
        back={back && !(from && back.path.split("?")[0] === from.path) ? back : null}
        actions={
          work ? (
            <Button size="sm" variant="outline" aria-expanded={Boolean(preview)} onClick={() => openPreview(preview ? null : work)}>
              <FileText className="size-4" aria-hidden /> {work.title}
            </Button>
          ) : null
        }
      />
      <Reading
        slot={slot}
        ready
        onBanner={setBanner}
        banner={
          <Identity who={view.agent} small={view.messages.length > LONG / 2}>
            {from ? (
              <Link href={from.path} data-handoff-return className="relative mt-1 inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-lg px-2 text-sm text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
                <span className="shrink-0">Handed over from</span>
                <span className="min-w-0 truncate font-medium text-brand-600 underline-offset-4 hover:underline">{from.label}</span>
              </Link>
            ) : null}
          </Identity>
        }
      >
        <AgentMessages view={view} />
      </Reading>
      <Foot>
        <ChatComposer
          slot={slot}
          who={view.agent}
          people={people}
          thread
          send={send}
          onPick={onPick}
          working={working}
          onStop={() => stop({ companyId, threadId: id as Id<"agentThreads"> }).then(() => undefined, (error: unknown) => drafts.update(slot, { error: messageOf(error) }))}
          blocked={blocked}
          autoFocus
        />
      </Foot>
    </PlanAnswerContext.Provider>
  );
}

// ── What an agent did on its own ─────────────────────────────────────────────────────────────────

export function Updates({ agent }: { agent: string }) {
  const { companyId } = useCompany();
  const { people } = useFrame();
  const router = useRouter();
  const back = useReturn();
  const known: Agent | null = isAgent(agent) ? agent : null;
  const all = useQuery(api.chatHistory.updates, { companyId });
  const row = all?.find((entry) => entry.recipient === known) ?? null;
  const view = useQuery(api.agentChat.thread, row ? { companyId, threadId: row.id } : "skip");
  const who: Recipient = known ?? SELESTIAL;
  // An answer is a new, private conversation: it shares its unsent words with a new chat to this agent.
  const slot = newSlot(who);
  const send = useSend({ slot, who, threadId: null, page: null, about: [], onSent: (sent) => router.push(chatLink({ ...sent, from: chatLink({ kind: "updates", agent: known! }) })) });
  const onPick = useReaddress(who);
  const [banner, setBanner] = useState(true);
  useMarkRead(row?.id ?? null, view ? `${view.messages.length}:${view.lastAt}` : "");
  const person = people?.find((entry) => entry.id === who);
  if (!known || (people && !person)) return <Gone />;
  const name = nameOf(known);
  const readers = row ? `Shared with ${row.audience} (${row.readers} ${row.readers === 1 ? "person" : "people"})` : "Shared updates";
  return (
    <>
      <TopBar title={`${name} updates`} who={known} face={!banner} privacy={{ shared: true, words: readers }} back={back} />
      <Reading
        slot={`updates:${known}`}
        ready={all !== undefined && (!row || view !== undefined)}
        onBanner={setBanner}
        banner={
          <Identity who={known} small>
            <p className="relative mt-1 max-w-md text-sm text-pretty text-muted-foreground">
              <span className="font-medium text-strong">Shared updates.</span> What {name} did or asked on its own. {row ? `${row.audience.charAt(0).toUpperCase()}${row.audience.slice(1)} read these; what you have read is yours alone.` : ""}
            </p>
          </Identity>
        }
      >
        {all === undefined ? null : view ? <AgentMessages view={view} /> : row ? null : <p className="py-10 text-center text-sm text-muted-foreground">{name} hasn&apos;t posted anything yet, or its updates are for managers.</p>}
      </Reading>
      <Foot>
        <p className="mb-2 text-center text-sm text-muted-foreground">
          Your message starts a private conversation with {name}. It isn&apos;t posted here.
        </p>
        <ChatComposer slot={slot} who={known} people={people} send={send} onPick={onPick} blocked={person && !person.available ? person.why : null} placeholder={`Ask ${name} about this, privately…`} />
      </Foot>
    </>
  );
}

// ── Addresses from before ────────────────────────────────────────────────────────────────────────

/**
 * An address Chat had before it was one place: /app/chats, /app/agents/chat with an agent, a conversation or words left to
 * send, and an agent page's own conversation. It goes to the same conversation, in place of itself so Back still works.
 * It only reads: nothing is made, and words in an old address move to the message box and leave the address.
 */
export function MovedChat({ to, thread, words, back }: { to?: string | null; thread?: string | null; words?: string | null; back?: string | null }) {
  const { companyId } = useCompany();
  const { drafts } = useChat();
  const router = useRouter();
  const found = useQuery(api.chatHistory.resolve, thread ? { companyId, threadId: thread } : "skip");
  useEffect(() => {
    if (thread) {
      if (found === undefined) return;
      // One that can't be opened goes to its own address, which says so.
      router.replace(found?.kind === "updates" ? chatLink({ kind: "updates", agent: found.agent, from: back }) : chatLink({ kind: "agent", id: thread, from: back }));
      return;
    }
    const who = isRecipient(to) ? to : SELESTIAL;
    if (words?.trim()) drafts.update(newSlot(who), (draft) => (draft.text.trim() ? {} : { text: words.trim().slice(0, 1000) }));
    router.replace(chatLink({ kind: "new", to: who, from: back }));
  }, [back, drafts, found, router, thread, to, words]);
  return (
    <p role="status" className="py-16 text-center text-sm text-muted-foreground">
      Opening Chat…
    </p>
  );
}

export function MovedHistory({ back }: { back?: string | null }) {
  const router = useRouter();
  useEffect(() => router.replace(`${chatLink({ kind: "history" })}${back ? `&from=${encodeURIComponent(back)}` : ""}`), [back, router]);
  return (
    <p role="status" className="py-16 text-center text-sm text-muted-foreground">
      Opening Chat…
    </p>
  );
}

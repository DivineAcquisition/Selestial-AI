"use client";

import { InputNotice } from "@/lib/app/request-error";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FileHold, type HeldFile } from "@/components/app/file-hold";
import { messageOf } from "@/components/app/form";
import { PlanAnswerContext } from "@/components/app/plans/plan-workspace";
import { ArrowUp, Brain, FileText, MapPin, Paperclip, Square, X } from "@/components/icons";
import { Spinner } from "@/components/ui/spinner";
import { useRetryKey } from "@/lib/app/retry-key";
import { useQuietly } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Agent } from "../../../../convex/lib/statuses";
import { Lightbox } from "./display";
import { AgentOrb, type Activity } from "./orb";
import { RunBlock } from "./run";

/** What each agent is good for, as first messages to try. */
export const SUGGESTIONS: Record<Agent, string[]> = {
  sales: ["Which leads have gone quiet?", "Draft a follow-up for my oldest open quote", "What's in my pipeline this week?"],
  recruiter: ["Who applied this week?", "Which applicants are waiting on me?", "Score the newest applicants"],
  dispatch: ["Which visits tomorrow have no cleaner?", "Who can cover a call-out this afternoon?", "Any visits running late today?"],
  retention: ["Which customers are going quiet?", "Show open retention cases", "Who should I check in with this week?"],
  quality: ["Review yesterday's completed visits", "Show pass rates by cleaner", "Which visits are missing photos?"],
  "customer-care": ["What care requests are open?", "Any complaints that need me?", "Summarize today's customer messages"],
  marketing: ["Draft three posts for this week", "What campaigns are running?", "Ideas for a spring promotion"],
  prospector: ["Show suitable accounts", "Which accounts still need research?", "Who looks like the best fit?"],
};

type Pending = { key: string; name: string; preview: string; picture: boolean; storageId: string | null; error: string | null };

const MAX_PICTURES = 8;
const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp"];
/** Documents the agent reads: a PDF as is, a Word or text file as its text. */
const DOCUMENT_TYPES = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain", "text/csv", "text/markdown"];
const ACCEPT = [...PICTURE_TYPES, ...DOCUMENT_TYPES].join(",");

type WorkspaceComposer = {
  resting: boolean;
  ask: (text: string) => void;
  offline: boolean;
  hideResults?: string;
  /** The run whose steps the work preview is showing: the conversation keeps one line for it. */
  hideWork?: string;
  seed?: { text: string };
  drafts: Map<string, string>;
  draftKey: string;
};

/** Where unsent words are kept, by agent and conversation (agent-chat/panel.tsx), so they survive a change of view. */
export type DraftStore = { drafts: Map<string, string>; draftKey: string };

function Composer({ workspace, draftStore, agent, name, disabled, busy, working, onSend, onStop, context, autoFocus, canDeep, initialText }: { workspace?: WorkspaceComposer; draftStore?: DraftStore; agent: Agent; name: string; disabled: string | null; busy: boolean; working: boolean; onSend: (text: string, images: string[], withPage: boolean, deep: boolean) => Promise<boolean>; canDeep: boolean; onStop: () => void; context: { path: string; label?: string } | null; autoFocus?: boolean; initialText?: string }) {
  const { companyId } = useCompany();
  const uploadUrl = useMutation(api.agentChat.uploadUrl);
  const register = useMutation(api.agentChat.registerUpload);
  // Text another screen left for the person to read, edit and send themselves (Today's objective starters). Never sent for them.
  const store: DraftStore | undefined = workspace ?? draftStore;
  const [text, setText] = useState(() => store?.drafts.get(store.draftKey) ?? initialText ?? "");
  const [seen, setSeen] = useState<WorkspaceComposer["seed"]>();
  if (workspace?.seed && workspace.seed !== seen) {
    setSeen(workspace.seed);
    setText(previous => [previous, workspace.seed?.text].filter(Boolean).join("\n"));
  }
  const [pictures, setPictures] = useState<Pending[]>([]);
  const [withPage, setWithPage] = useState(true);
  const [deep, setDeep] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus || seen) area.current?.focus();
  }, [autoFocus, agent, seen]);
  useEffect(() => {
    if (!store) return;
    if (text) store.drafts.set(store.draftKey, text);
    else store.drafts.delete(store.draftKey);
  }, [text, store]);
  useEffect(() => {
    const node = area.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 200)}px`;
  }, [text]);

  const add = async (files: FileList | File[]) => {
    for (const picked of Array.from(files).slice(0, MAX_PICTURES - pictures.length)) {
      const key = `${picked.name}-${picked.size}-${Math.random()}`;
      const picture = PICTURE_TYPES.includes(picked.type);
      setPictures((list) => [...list, { key, name: picked.name, preview: picture ? URL.createObjectURL(picked) : "", picture, storageId: null, error: null }]);
      try {
        if (!picture && !DOCUMENT_TYPES.includes(picked.type)) throw new InputNotice("Attach a picture (PNG, JPEG, WebP), a PDF, a Word file or a text file.");
        if (picture && picked.size > 5 * 1024 * 1024) throw new InputNotice("Pictures up to 5 MB.");
        if (!picture && picked.size > 20 * 1024 * 1024) throw new InputNotice("Documents up to 20 MB.");
        const url = await uploadUrl({ companyId });
        const response = await fetch(url, { method: "POST", headers: { "Content-Type": picked.type }, body: picked });
        if (!response.ok) throw new InputNotice("The upload didn't finish.");
        const { storageId } = (await response.json()) as { storageId: string };
        await register({ companyId, storageId: storageId as Id<"_storage"> });
        setPictures((list) => list.map((p) => (p.key === key ? { ...p, storageId } : p)));
      } catch (error) {
        setPictures((list) => list.map((p) => (p.key === key ? { ...p, error: messageOf(error) } : p)));
      }
    }
  };

  const uploading = pictures.some((p) => !p.storageId && !p.error);
  const ready = pictures.filter((p) => p.storageId).map((p) => p.storageId!);
  const canSend = !workspace?.offline && !disabled && !busy && !uploading && (text.trim().length > 0 || ready.length > 0);

  const submit = async () => {
    if (!canSend) return;
    const sent = await onSend(text, ready, withPage, canDeep && deep && !working);
    if (sent) {
      if (store?.drafts.get(store.draftKey) === text) store.drafts.delete(store.draftKey);
      setText(current => current === text ? "" : current);
      setDeep(false);
      for (const p of pictures) if (p.preview) URL.revokeObjectURL(p.preview);
      setPictures([]);
    }
  };

  return (
    <div
      className="rounded-[1.4rem] border border-border bg-card shadow-[0_8px_30px_-12px_rgba(81,38,199,0.35)] transition-colors focus-within:border-brand-500/60"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (!disabled && !working && !busy && event.dataTransfer.files.length) void add(event.dataTransfer.files);
      }}
    >
      {pictures.length ? (
        <ul className="flex flex-wrap gap-2 px-3 pt-3">
          {pictures.map((p) => (
            <li key={p.key} className="relative">
              {p.picture ? (
                // eslint-disable-next-line @next/next/no-img-element -- a local preview of the picked file
                <img src={p.preview} alt={p.name} className={cn("size-14 rounded-lg border border-border object-cover", (!p.storageId || p.error) && "opacity-50")} />
              ) : (
                <span title={p.name} className={cn("flex size-14 flex-col items-center justify-center gap-0.5 rounded-lg border border-border bg-muted px-1 text-center", (!p.storageId || p.error) && "opacity-50")}>
                  <FileText className="size-4 text-muted-foreground" aria-hidden />
                  <span className="w-full truncate text-2xs text-muted-foreground">{p.name}</span>
                </span>
              )}
              {!p.storageId && !p.error ? <Spinner className="absolute inset-0 m-auto size-4" /> : null}
              {p.error ? <span className="absolute inset-x-0 bottom-0 truncate rounded-b-lg bg-destructive/90 px-1 text-2xs text-white" title={p.error}>{p.error}</span> : null}
              <button type="button" onClick={() => setPictures((list) => list.filter((x) => x.key !== p.key))} aria-label={`Remove ${p.name}`} className="absolute -top-1.5 -right-1.5 inline-flex size-5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:text-strong">
                <X className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <label className="sr-only" htmlFor={`agent-composer-${agent}`}>
        Message {name}
      </label>
      <textarea
        id={`agent-composer-${agent}`}
        ref={area}
        rows={workspace?.resting ? 2 : 1}
        value={text}
        disabled={!!disabled}
        onChange={(event) => setText(event.target.value)}
        onPaste={(event) => {
          const files = Array.from(event.clipboardData.files).filter((f) => f.type.startsWith("image/"));
          if (files.length) void add(files);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void submit();
          }
        }}
        placeholder={disabled ?? (workspace?.resting ? "What would you like me to handle?" : working ? `Add to what ${name} is doing…` : `Ask ${name} anything…`)}
        className="block max-h-[200px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[15px] text-strong outline-none placeholder:text-placeholder disabled:cursor-not-allowed"
      />
      <div className="flex flex-wrap items-center gap-1.5 px-2.5 pt-1 pb-2.5">
        <input ref={file} type="file" accept={ACCEPT} multiple className="hidden" onChange={(event) => event.target.files && void add(event.target.files)} />
        <button type="button" onClick={() => file.current?.click()} disabled={workspace?.offline || !!disabled || working || pictures.length >= MAX_PICTURES} aria-label="Attach pictures or documents" title={working ? `Attach files once ${name} has answered` : "Attach pictures or documents (PDF, Word, text)"} className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-strong disabled:opacity-40">
          <Paperclip className="size-4" aria-hidden />
        </button>
        {context ? (
          <button type="button" onClick={() => setWithPage((v) => !v)} aria-pressed={withPage} title={withPage ? "The agent knows which page you're on. Select to leave it out." : "Select to tell the agent which page you're on."} className={cn("inline-flex h-7 max-w-[14rem] items-center gap-1 rounded-full border px-2.5 text-2xs font-medium transition-colors", withPage ? "border-brand-500/40 bg-brand-500/10 text-brand-300" : "border-border text-muted-foreground line-through")}>
            <MapPin className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{context.label ?? context.path}</span>
          </button>
        ) : null}
        {canDeep ? (
          <button type="button" onClick={() => setDeep((v) => !v)} disabled={!!disabled || working} aria-pressed={deep} title={working ? `Ask for deeper analysis once ${name} has answered` : deep ? `${name} takes more time and care on this message. Uses the same 1 credit. Select to turn off.` : `Ask ${name} to think deeper about this message. Uses the same 1 credit. Owners only.`} className={cn("inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-2xs font-medium transition-colors disabled:opacity-40", deep ? "border-brand-500/40 bg-brand-500/10 text-brand-300" : "border-border text-muted-foreground hover:text-strong")}>
            <Brain className="size-3 shrink-0" aria-hidden />
            Think deeper
          </button>
        ) : null}
        <span className="flex-1" />
        {working ? (
          <button type="button" onClick={onStop} aria-label={`Stop ${name}`} className="inline-flex size-9 items-center justify-center rounded-full border border-border bg-background text-strong hover:bg-muted">
            <Square className="size-3.5 fill-current" aria-hidden />
          </button>
        ) : null}
        <button type="button" onClick={() => void submit()} disabled={!canSend} aria-label="Send" className="inline-flex size-9 items-center justify-center rounded-full bg-brand-500 text-white shadow-[0_4px_14px_-4px_rgba(104,56,239,0.8)] transition-all hover:bg-brand-400 disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none">
          {busy ? <Spinner className="size-4" /> : <ArrowUp className="size-4" aria-hidden />}
        </button>
      </div>
    </div>
  );
}

function UserBubble({ text, images, files, held, context }: { text: string; images: string[]; files: { url: string; contentType: string }[]; held: HeldFile[]; context: { path: string; label?: string | null } | null }) {
  const [open, setOpen] = useState<number | null>(null);
  const { companyId } = useCompany();
  return (
    <div className="live-enter ml-auto flex max-w-[85%] flex-col items-end gap-1.5">
      {held.map((file) => (
        <FileHold key={file.storageId} file={file} companyId={companyId} />
      ))}
      {images.length ? (
        <div className="flex flex-wrap justify-end gap-1.5">
          {images.map((url, index) => (
            <button key={url} type="button" onClick={() => setOpen(index)} className="overflow-hidden rounded-xl border border-border" aria-label={`Open picture ${index + 1}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a signed storage address */}
              <img src={url} alt="" className="size-24 object-cover" />
            </button>
          ))}
        </div>
      ) : null}
      {files.length ? (
        <ul className="flex flex-wrap justify-end gap-1.5">
          {files.map((file, index) => (
            <li key={file.url}>
              <a href={file.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs text-strong hover:bg-muted">
                <FileText className="size-3.5 text-muted-foreground" aria-hidden />
                {file.contentType === "application/pdf" ? "PDF" : file.contentType.startsWith("text/") ? "Text file" : "Word file"} {files.length > 1 ? index + 1 : ""}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {text ? <p className="rounded-[1.25rem] rounded-br-md bg-brand-500/15 px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-strong">{text}</p> : null}
      {context ? (
        <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
          <MapPin className="size-3" aria-hidden /> {context.label ?? context.path}
        </span>
      ) : null}
      {open !== null ? <Lightbox urls={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function AgentTurn({ agent, children, activity }: { agent: Agent; children: React.ReactNode; activity: Activity }) {
  return (
    <div className="live-enter flex gap-3">
      <AgentOrb agent={agent} activity={activity} size="sm" className="mt-0.5" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Welcome({ agent, name, about, onPick, why }: { agent: Agent; name: string; about: string | null; onPick: (text: string) => void; why: string | null }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-10 text-center">
      <AgentOrb agent={agent} size="xl" activity="idle" />
      <h2 className="mt-5 font-heading text-2xl tracking-tight text-strong">What can I do for you?</h2>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">{about ? `${name}: ${about}` : `Talk to ${name}.`}</p>
      {why ? (
        <p className="mt-4 max-w-sm rounded-xl border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-warning-foreground">{why}</p>
      ) : (
        <ul className="mt-6 flex max-w-lg flex-wrap justify-center gap-2">
          {SUGGESTIONS[agent].map((text, index) => (
            <li key={text} className="live-enter" style={{ animationDelay: `${100 + index * 60}ms` }}>
              <button type="button" onClick={() => onPick(text)} className="rounded-full border border-border bg-card px-3.5 py-2 text-sm text-silver transition-colors hover:border-brand-500/50 hover:bg-brand-500/5 hover:text-strong">
                {text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A conversation with one agent: its turns (each a run, with steps, cards and approvals) and the composer.
 * `threadId` null starts a new chat on the first message; a feed thread is read here and answered in a new chat.
 */
export function Conversation({ workspace, draftStore, agent, name, threadId, onThread, context, about, why, compact, draft }: { workspace?: WorkspaceComposer; draftStore?: DraftStore; agent: Agent; name: string; threadId: Id<"agentThreads"> | null; onThread: (id: Id<"agentThreads">) => void; context: { path: string; label?: string } | null; about: string | null; why: string | null; compact?: boolean; draft?: string }) {
  const quietly = useQuietly();
  const { companyId, role } = useCompany();
  const view = useQuery(api.agentChat.thread, threadId ? { companyId, threadId, agent } : "skip");
  const send = useMutation(api.agentChat.send);
  const stop = useMutation(api.agentChat.stop);
  const read = useMutation(api.agentChat.read);
  // Trying the same message again after an error reuses its key, so the server records it once (audit finding 06).
  const sendKey = useRetryKey("agent-chat", workspace);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const feed = view?.kind === "feed";

  const lastRun = view?.messages.findLast((m) => m.run)?.run ?? null;
  const working = !feed && (lastRun?.status === "queued" || lastRun?.status === "running");
  const waiting = lastRun?.status === "waiting_approval";

  const stamp = view ? `${view.messages.length}:${view.messages.at(-1)?.run?.steps.length ?? 0}:${view.messages.at(-1)?.run?.status ?? ""}` : "";
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [stamp]);
  useEffect(() => {
    if (threadId && view) quietly(read({ companyId, threadId }), "agents.chat.read");
  }, [threadId, stamp, companyId, read, view, quietly]);

  const onSend = async (text: string, images: string[], withPage: boolean, deep: boolean): Promise<boolean> => {
    if (workspace?.offline || sending.current || (threadId && !view)) return false;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const clientKey = sendKey.key(JSON.stringify([threadId, text, images, withPage, deep]));
      const result = await send({ companyId, agent, text, clientKey, ...(threadId && !feed ? { threadId } : {}), ...(images.length ? { images: images as Id<"_storage">[] } : {}), ...(withPage && context ? { context } : {}), ...(deep ? { deep: true } : {}) });
      sendKey.done();
      if (result.threadId !== threadId) onThread(result.threadId);
      return true;
    } catch (caught) {
      setError(messageOf(caught));
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  if (threadId && view === null) return <p role="alert" className="p-5 text-sm">This conversation is unavailable. Choose another from History.</p>;
  const empty = !threadId || (view && view.messages.length === 0);
  // A plan's decision chips and edits are the person's own next message in this chat.
  const answerPlan = (text: string) => void onSend(text, [], false, false);
  const unavailable = view ? (view.available ? null : view.why) : why;

  return (
    <PlanAnswerContext.Provider value={answerPlan}>
      <div className="flex min-h-0 flex-1 flex-col">
        <div hidden={workspace?.resting} className={cn("min-h-0 flex-1 overflow-y-auto", compact ? "px-4" : "px-4 sm:px-8")}>
          <div className={cn("mx-auto flex min-h-full w-full flex-col", compact ? "max-w-none" : "max-w-3xl")}>
            {threadId && view === undefined ? (
              <div className="flex flex-1 items-center justify-center py-16">
                <Spinner className="size-5" />
              </div>
            ) : empty ? (
              <Welcome agent={agent} name={name} about={about} why={unavailable} onPick={workspace?.ask ?? ((text) => void onSend(text, [], true, false))} />
            ) : (
              <div className="grid gap-6 py-6">
                {feed ? <p className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">What {name} did or asked on its own. Write below to start a chat about it.</p> : null}
                {view!.messages.map((message) =>
                  message.role === "user" ? (
                    <div key={message.id} className="grid gap-6">
                      <UserBubble text={message.text} images={message.images} files={message.files} held={message.held} context={message.context} />
                      {message.run ? (
                        <AgentTurn agent={agent} activity={message.run.status === "running" || message.run.status === "queued" ? "working" : message.run.status === "waiting_approval" ? "waiting" : "idle"}>
                          <RunBlock run={message.run} hideResults={workspace?.hideResults === message.run.id} compactWork={workspace?.hideWork === message.run.id} />
                        </AgentTurn>
                      ) : null}
                    </div>
                  ) : (
                    <AgentTurn key={message.id} agent={agent} activity={message.run?.status === "waiting_approval" ? "waiting" : "idle"}>
                      <p className="mb-2 text-xs text-muted-foreground">{new Date(message.createdAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}</p>
                      {message.run ? <RunBlock run={{ ...message.run, result: message.run.result ?? message.text }} /> : <p className="text-[15px] leading-relaxed text-strong">{message.text}</p>}
                    </AgentTurn>
                  ),
                )}
                <div ref={end} />
              </div>
            )}
          </div>
        </div>
        <div className={cn("shrink-0 pt-2 pb-3", workspace?.resting ? "" : compact ? "px-3" : "px-4 sm:px-8")}>
          <div className={cn("mx-auto w-full", compact ? "" : "max-w-3xl")}>
            {error ? (
              <p role="alert" className="mb-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            ) : null}
            {waiting && !feed ? <p className="mb-2 text-center text-xs text-warning-foreground">Waiting on your decision above.</p> : null}
            <Composer workspace={workspace} draftStore={draftStore} agent={agent} name={name} disabled={unavailable ? "Not available right now" : null} busy={busy} working={working} onSend={onSend} onStop={() => threadId && void stop({ companyId, threadId })} context={context} autoFocus={!workspace} canDeep={role === "owner" && !feed} initialText={draft} />
            <p hidden={workspace?.resting} className="mt-1.5 text-center text-2xs text-muted-foreground">Agents act within the levels you set in Permissions. Anything that needs you waits for your approval.</p>
          </div>
        </div>
      </div>
    </PlanAnswerContext.Provider>
  );
}

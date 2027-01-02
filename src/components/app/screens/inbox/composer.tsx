"use client";

import { messageOf, InputNotice } from "@/lib/app/request-error";

import { Menu } from "@base-ui/react/menu";
import { useConvex, useMutation } from "convex/react";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { BookOpen, CalendarIcon, Lock, Paperclip, SendIcon, SparklesIcon, Trash, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { overlayCollisionPadding } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { formatUnits } from "../../../../../convex/lib/messagingBilling/money";
import { countSegments } from "../../../../../convex/lib/messagingBilling/segments";
import { shrinkPhoto, type Shrunk } from "./photo";
import type { Draft, Overview, Thread } from "./shared";
import type { Settled } from "./thread";

export type ComposerHandle = { focus: (mode?: "reply" | "note") => void; fill: (text: string) => void; edit: (draft: Draft) => void };

const MAX = 1500;

type Mode = "reply" | "note";
/**
 * What a person had written and not sent, per conversation and per mode, while the Inbox is open in this tab: moving
 * to another conversation and back keeps it, and a reply and a note never share words, so a note can't become a text
 * by switching modes. Kept in memory only (nothing a customer wrote is put in the browser's storage).
 */
const unsent = new Map<string, { body: string; editing?: Draft | null }>();
const unsentKey = (conversationId: string, mode: Mode) => `texts:${conversationId}:${mode}`;
const AI_KINDS = [
  { kind: "suggest", label: "Suggest a reply", hint: "From the conversation so far", needsText: false },
  { kind: "shorter", label: "Make it shorter", hint: "Rewrites what you wrote", needsText: true },
  { kind: "friendlier", label: "Make it friendlier", hint: "Rewrites what you wrote", needsText: true },
  { kind: "spanish", label: "Write it in Spanish", hint: "Translates what you wrote", needsText: true },
  { kind: "summary", label: "Summarize the conversation", hint: "For you; nothing is sent", needsText: false },
] as const;

/**
 * Where a person writes: a reply to the customer, or a note only the team sees. A reply goes through the same sending
 * policy as every business text and takes the conversation for the person who sends it.
 */
export const Composer = forwardRef<
  ComposerHandle,
  { thread: Thread; overview: Overview; settled: Settled; onTyping: (typing: boolean) => void; onSettled: (approvalId: string, how: "replaced") => void; onEditing: (approvalId: string | null) => void }
>(function Composer({ thread, overview, settled, onTyping, onSettled, onEditing }, ref) {
  const { companyId } = useCompany();
  const convex = useConvex();
  const send = useMutation(api.inbox.send);
  const sendInstead = useMutation(api.inbox.sendInstead);
  const addNote = useMutation(api.inbox.addNote);
  const uploadUrl = useMutation(api.inbox.photoUploadUrl);
  const assist = useMutation(api.inbox.assist);
  const saveReply = useMutation(api.inbox.saveReply);
  const archiveReply = useMutation(api.inbox.archiveReply);
  // A new conversation mounts a new composer (ThreadPane is keyed by conversation); it picks up what was left unsent there.
  const { busy, error, run, setError } = useRun();
  const conversationId = thread.conversationId;

  const [mode, setMode] = useState<Mode>("reply");
  const [bodies, setBodies] = useState<Record<Mode, string>>(() => ({ reply: unsent.get(unsentKey(conversationId, "reply"))?.body ?? "", note: unsent.get(unsentKey(conversationId, "note"))?.body ?? "" }));
  const [editing, setEditing] = useState<Draft | null>(() => unsent.get(unsentKey(conversationId, "reply"))?.editing ?? null);
  const body = bodies[mode];
  const setBody = (next: string | ((current: string) => string), into: Mode = mode) => setBodies((before) => ({ ...before, [into]: typeof next === "function" ? next(before[into]) : next }));
  const [photo, setPhoto] = useState<(Shrunk & { preview: string }) | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [caret, setCaret] = useState(0);
  /** The client's next visit, when the number is on a client with one: its time can go into a reply in one click. */
  const visit = thread.context.find((record) => record.kind === "customer" && record.upcoming)?.upcoming ?? null;
  const [pick, setPick] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const lastTyped = useRef(0);

  useImperativeHandle(ref, () => ({
    focus: (next) => {
      if (next) setMode(next);
      requestAnimationFrame(() => box.current?.focus());
    },
    fill: (text) => {
      setMode("reply");
      setBody(text.slice(0, MAX), "reply");
      requestAnimationFrame(() => box.current?.focus());
    },
    edit: (draft) => {
      setMode("reply");
      setEditing(draft);
      setBody(draft.body, "reply");
      requestAnimationFrame(() => box.current?.focus());
    },
  }));

  // Keep what is unsent for this conversation, each mode on its own.
  useEffect(() => {
    for (const m of ["reply", "note"] as const) {
      const key = unsentKey(conversationId, m);
      if (bodies[m] || (m === "reply" && editing)) unsent.set(key, { body: bodies[m], editing: m === "reply" ? editing : null });
      else unsent.delete(key);
    }
  }, [bodies, editing, conversationId]);

  // The draft being edited is shown as such on its card, which can't be approved meanwhile.
  useEffect(() => {
    onEditing(editing?.approvalId ?? null);
  }, [editing, onEditing]);

  // The draft being edited was decided elsewhere (on its card, on Approvals, by a teammate) or is gone: sending "my
  // version" would be refused, so say so and let the person choose to send their words as a new text instead.
  const decision = editing ? settled.get(editing.approvalId) : undefined;
  const stale = editing !== null && (decision === "approved" || decision === "skipped" || !thread.drafts.some((d) => d.approvalId === editing.approvalId));

  // Grow with the text, up to a third of the screen.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, Math.max(120, window.innerHeight / 3))}px`;
  }, [body, mode]);

  // "Writing" lapses five seconds after the last key, so the team sees it only while someone really is.
  useEffect(() => {
    if (!body.trim() || mode !== "reply") {
      onTyping(false);
      return;
    }
    onTyping(true);
    const timer = setTimeout(() => onTyping(false), 5_000);
    return () => clearTimeout(timer);
  }, [body, mode, onTyping]);

  const isNote = mode === "note";
  const count = !isNote && body.trim() ? countSegments(body) : null;
  const price = thread.pricePerSegment;
  const cost = count && price !== null ? count.segments * price + (photo && thread.pricePerPhoto !== null ? thread.pricePerPhoto : 0) : null;

  // @mention suggestions: the word being typed after an @, matched to teammates' names.
  const token = isNote ? /@([\p{L}'-]*)$/u.exec(body.slice(0, caret)) : null;
  const matches = token ? overview.team.filter((m) => m.id !== overview.me && m.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(token[1]!.toLowerCase()))).slice(0, 5) : [];
  function mention(name: string) {
    if (!token) return;
    const first = name.split(/\s+/)[0]!;
    const start = caret - token[0].length;
    const next = `${body.slice(0, start)}@${first} ${body.slice(caret)}`;
    setBody(next);
    const at = start + first.length + 2;
    requestAnimationFrame(() => {
      box.current?.setSelectionRange(at, at);
      setCaret(at);
    });
  }

  async function attach(chosen: File | undefined) {
    if (!chosen) return;
    setError(null);
    try {
      const shrunk = await shrinkPhoto(chosen);
      setPhoto({ ...shrunk, preview: URL.createObjectURL(shrunk.blob) });
    } catch (caught) {
      setError(messageOf(caught));
    }
  }

  function submit() {
    if (busy) return;
    // The mode and words at the moment of sending: a note only ever goes to addNote, a reply only to send.
    const sending: Mode = mode;
    const text = bodies[sending].trim();
    if (sending === "note") {
      if (!text) return;
      void run(async () => {
        const added = await addNote({ companyId, conversationId, body: text });
        setNote(added.mentioned ? `Note added. ${added.mentioned === 1 ? "The person you named was" : `The ${added.mentioned} people you named were`} told.` : "Note added.");
        setBody("", "note");
      });
      return;
    }
    if (!text && !photo) return;
    if (stale) return;
    const replacing = editing;
    void run(async () => {
      let sent: { status: string; problem: string | null };
      if (replacing) {
        // One step on the server: the draft is skipped and these words sent, or neither happens.
        sent = await sendInstead({ companyId, conversationId, approvalId: replacing.approvalId as Id<"approvals">, body: text, clientKey: key });
        onSettled(replacing.approvalId, "replaced");
      } else {
        let storageId: Id<"_storage"> | undefined;
        if (photo) {
          const url = await uploadUrl({ companyId });
          const response = await fetch(url, { method: "POST", headers: { "Content-Type": photo.type }, body: photo.blob });
          if (!response.ok) throw new InputNotice("The photo didn't upload. Try again.");
          storageId = ((await response.json()) as { storageId: Id<"_storage"> }).storageId;
        }
        sent = await send({ companyId, conversationId, body: text, clientKey: key, ...(storageId ? { photo: storageId } : {}) });
      }
      setBody("", "reply");
      setEditing(null);
      if (photo) URL.revokeObjectURL(photo.preview);
      setPhoto(null);
      setKey(crypto.randomUUID());
      setNote(sent.status === "queued" ? null : sent.problem ? `Not sent yet: ${sent.problem}` : null);
    });
  }

  const ai = overview.ai;
  const canSend = (body.trim().length > 0 || photo !== null) && body.length <= MAX;
  return (
    <form
      data-mode={mode}
      className={cn("shrink-0 border-t border-[var(--panel-border)] px-3 pt-2 pb-3 transition-colors duration-150 motion-reduce:transition-none sm:px-4", isNote ? "bg-amber-500/[0.06]" : "bg-[linear-gradient(to_top,var(--glass-bloom),transparent_85%)]")}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="mb-2 flex items-center gap-1" role="tablist" aria-label="Write">
        {(["reply", "note"] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => {
              setMode(m);
              box.current?.focus();
            }}
            className={cn(
              "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
              mode === m ? (m === "note" ? "bg-amber-500/15 text-amber-800 dark:text-amber-200" : "bg-(--inbox-fill) text-strong") : "text-muted-foreground hover:text-strong",
            )}
          >
            {m === "note" ? <Lock aria-hidden className="size-3.5" /> : <SendIcon aria-hidden className="size-3.5" />}
            {m === "reply" ? "Reply" : "Internal note"}
            <kbd className="ms-1 hidden rounded border border-border px-1 text-2xs font-normal text-muted-foreground sm:inline">{m === "reply" ? "R" : "N"}</kbd>
          </button>
        ))}
        <span className="ms-auto text-2xs text-muted-foreground">{isNote ? "Only your team sees notes. Type @ to tell someone." : thread.channel === "rcs" ? "RCS" : "SMS"}</span>
      </div>

      {editing && !isNote ? (
        stale ? (
          <div role="status" className="mb-2 grid gap-1.5 rounded-lg bg-brand-500/[.06] dark:bg-brand-500/15 px-2.5 py-1.5 text-xs text-strong">
            <span>The {editing.agent} agent&apos;s draft was already decided, so “Send my version” can&apos;t replace it. Nothing was sent from here.</span>
            <span className="flex flex-wrap gap-1.5">
              <Button type="button" size="xs" variant="outline" onClick={() => setEditing(null)}>
                Keep my words as a new reply
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => {
                  setEditing(null);
                  setBody("", "reply");
                }}
              >
                Discard
              </Button>
            </span>
          </div>
        ) : (
          <p className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-brand-500/10 px-2.5 py-1.5 text-xs text-strong">
            <span>Editing the {editing.agent} agent&apos;s draft. Sending skips the draft and sends your words instead, once.</span>
            <button
              type="button"
              className="rounded p-0.5 text-muted-foreground hover:text-strong"
              aria-label="Stop editing the draft"
              onClick={() => {
                setEditing(null);
                setBody("", "reply");
              }}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </p>
        )
      ) : null}

      <div className={cn("relative rounded-xl border bg-(--field-bg) shadow-[0_1px_2px_rgba(33,26,53,0.05)] transition-[border-color,box-shadow] duration-150 focus-within:ring-2 motion-reduce:transition-none", isNote ? "border-amber-600/60 focus-within:border-amber-600 focus-within:ring-amber-500/25" : "border-field focus-within:border-brand-500 focus-within:ring-brand-500/25")}>
        {photo ? (
          <div className="flex items-center gap-2 border-b border-border p-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the attached photo */}
            <img src={photo.preview} alt="Photo to send" className="size-14 rounded-lg object-cover" />
            <span className="text-xs text-muted-foreground">
              Photo, {Math.round(photo.blob.size / 1000)} KB · sends as MMS
            </span>
            <button
              type="button"
              className="ms-auto rounded p-1 text-muted-foreground hover:text-strong"
              aria-label="Remove photo"
              onClick={() => {
                URL.revokeObjectURL(photo.preview);
                setPhoto(null);
              }}
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ) : null}
        <label htmlFor={`compose-${conversationId}`} className="sr-only">
          {isNote ? "Note for your team" : `Reply to ${thread.name}`}
        </label>
        <textarea
          ref={box}
          id={`compose-${conversationId}`}
          value={body}
          rows={2}
          onChange={(event) => {
            setBody(event.target.value);
            setCaret(event.target.selectionStart);
            setPick(0);
            lastTyped.current = Date.now();
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onKeyDown={(event) => {
            if (matches.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              event.preventDefault();
              setPick((p) => (p + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
              return;
            }
            if (matches.length > 0 && (event.key === "Enter" || event.key === "Tab") && !event.metaKey && !event.ctrlKey) {
              event.preventDefault();
              mention(matches[pick]?.name ?? matches[0]!.name);
              return;
            }
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
            if (event.key === "Escape") event.currentTarget.blur();
          }}
          placeholder={isNote ? "Write a note. @name tells a teammate." : thread.optedOut ? "They opted out. Texts to this number are not sent." : `Text ${thread.firstName ?? thread.name}…`}
          maxLength={MAX + 200}
          className="block max-h-[40vh] min-h-16 w-full [@media(max-height:32rem)]:min-h-11 resize-none bg-transparent px-3 py-2.5 text-base leading-[22px] font-normal text-strong outline-none placeholder:text-muted-foreground sm:text-[0.9375rem]"
          aria-describedby={`compose-help-${conversationId}`}
        />
        {matches.length > 0 ? (
          <ul role="listbox" aria-label="Teammates" className="absolute bottom-full start-2 z-20 mb-1 w-56 rounded-xl border border-border bg-popover p-1 text-sm shadow-lg">
            {matches.map((m, i) => (
              <li key={m.id} role="option" aria-selected={i === pick}>
                <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => mention(m.name)} className={cn("w-full rounded-lg px-2.5 py-1.5 text-left", i === pick ? "bg-muted text-strong" : "text-muted-foreground")}>
                  @{m.name}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex items-center gap-0.5 px-1.5 pb-1.5">
          {!isNote ? (
            <>
              <SavedReplies
                replies={overview.replies}
                onPick={(id) =>
                  void run(async () => {
                    const filled = await convex.query(api.inbox.fillSavedReply, { companyId, replyId: id as Id<"inboxSavedReplies">, conversationId });
                    if (filled !== null) {
                      setBody((current) => (current.trim() ? `${current.trimEnd()} ${filled}` : filled).slice(0, MAX), "reply");
                      box.current?.focus();
                    }
                  })
                }
                onSave={() => setSaving("")}
                onRemove={(id) => void run(() => archiveReply({ companyId, replyId: id as Id<"inboxSavedReplies"> }))}
                canSave={body.trim().length > 0}
                canManage={overview.canManage}
              />
              <AiMenu
                available={ai.available}
                why={ai.why}
                skips={thread.assistSkips}
                hasText={body.trim().length > 0}
                onPick={(kind) => void run(() => assist({ companyId, conversationId, kind, ...(body.trim() ? { draft: body } : {}) }))}
              />
              {visit ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Put the next visit's time in the reply: ${visit.words}`}
                  title={`Next visit: ${visit.words}`}
                  data-insert-visit
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    // The words come from the visit's own start and end, on the company's clock; nothing is read from the text.
                    const at = Math.min(caret, body.length);
                    const before = body.slice(0, at);
                    const after = body.slice(at);
                    const lead = before && !/\s$/.test(before) ? " " : "";
                    const tail = after && !/^\s/.test(after) ? " " : "";
                    const next = `${before}${lead}${visit.words}${tail}${after}`.slice(0, MAX);
                    const end = Math.min(next.length, before.length + lead.length + visit.words.length);
                    setBody(next, "reply");
                    setCaret(end);
                    requestAnimationFrame(() => {
                      box.current?.focus();
                      box.current?.setSelectionRange(end, end);
                    });
                  }}
                >
                  <CalendarIcon />
                </Button>
              ) : null}
              <Button type="button" variant="ghost" size="icon-sm" aria-label={thread.photos.allowed ? "Attach a photo" : thread.photos.words} title={thread.photos.allowed ? `Attach a photo (${thread.photos.words})` : thread.photos.words} disabled={!thread.photos.allowed || Boolean(editing)} onClick={() => file.current?.click()}>
                <Paperclip />
              </Button>
              <input
                ref={file}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp,image/heic"
                className="hidden"
                onChange={(event) => {
                  void attach(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </>
          ) : null}
          <span id={`compose-help-${conversationId}`} className="ms-1 min-w-0 flex-1 truncate text-2xs text-muted-foreground">
            {count ? `${count.segments} segment${count.segments === 1 ? "" : "s"}${count.encoding === "ucs2" ? " · emoji make segments shorter" : ""}${cost !== null ? ` · about ${formatUnits(cost)}` : ""}` : ""}
            {body.length > MAX - 200 ? ` · ${MAX - body.length} characters left` : ""}
          </span>
          <Button type="submit" size="sm" variant={isNote ? "secondary" : "primary"} loading={busy} disabled={!canSend || (thread.optedOut && !isNote) || (!isNote && stale)} title={isNote ? "Add note (⌘/Ctrl + Enter)" : "Send (⌘/Ctrl + Enter)"}>
            {isNote ? "Add note" : editing ? "Send my version" : "Send"}
            {!isNote ? <SendIcon aria-hidden /> : null}
          </Button>
        </div>
      </div>

      {saving !== null ? (
        <div className="mt-2 flex items-center gap-2">
          <label className="sr-only" htmlFor={`save-title-${conversationId}`}>
            Name for this saved reply
          </label>
          <input
            id={`save-title-${conversationId}`}
            autoFocus
            value={saving}
            maxLength={60}
            onChange={(event) => setSaving(event.target.value)}
            placeholder="Name it, like “Running late”"
            className="h-8 min-w-0 flex-1 rounded-lg border border-field bg-(--field-bg) px-2.5 text-base sm:text-sm text-strong placeholder:text-placeholder"
          />
          <Button
            type="button"
            size="sm"
            disabled={!saving.trim() || busy}
            onClick={() =>
              void run(async () => {
                await saveReply({ companyId, title: saving, body });
                setSaving(null);
                setNote("Saved. Use {first} and {company} in a saved reply and they fill in for each person.");
              })
            }
          >
            Save reply
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setSaving(null)}>
            Cancel
          </Button>
        </div>
      ) : null}

      {/* On a short screen (a phone on its side, a keyboard open) the messages keep the room these hints would take. */}
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 [@media(max-height:32rem)]:hidden">
        <p className="text-2xs text-muted-foreground">{isNote ? "Notes are never sent." : thread.owner.kind === "member" && thread.owner.memberId === overview.me ? "This conversation is yours. Agents won't write in it until you return it." : "Sending takes this conversation for you. Agents stop writing in it until it's returned."}</p>
        <p className="hidden text-2xs text-muted-foreground sm:block">
          <kbd className="rounded border border-border px-1">⌘</kbd> <kbd className="rounded border border-border px-1">Enter</kbd> to {isNote ? "add" : "send"}
        </p>
      </div>
      {error ? <FormError message={error} /> : note ? (
        <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">
          {note}
        </p>
      ) : null}
    </form>
  );
});

const popup = "z-popover min-w-64 max-w-80 origin-[var(--transform-origin)] rounded-xl border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg shadow-black/10 outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none";
const item = "flex w-full cursor-pointer flex-col items-start rounded-lg px-2.5 py-1.5 text-left outline-none data-[highlighted]:bg-muted data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50";
const trigger = "inline-grid size-8 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500/50 data-[popup-open]:bg-muted data-[popup-open]:text-strong sm:size-7";

function SavedReplies({ replies, onPick, onSave, onRemove, canSave, canManage }: { replies: Overview["replies"]; onPick: (id: string) => void; onSave: () => void; onRemove: (id: string) => void; canSave: boolean; canManage: boolean }) {
  return (
    <Menu.Root>
      <Menu.Trigger className={trigger} aria-label="Saved replies" title="Saved replies">
        <BookOpen aria-hidden className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align="start" sideOffset={6} collisionPadding={overlayCollisionPadding()} className="z-popover">
          <Menu.Popup className={popup}>
            <p className="px-2.5 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">Saved replies</p>
            <div className="max-h-72 overflow-y-auto">
              {replies.length === 0 ? <p className="px-2.5 py-1.5 text-xs text-muted-foreground">None yet. Write a reply you send often, then save it here.</p> : null}
              {replies.map((reply) => (
                <div key={reply.id} className="group flex items-start gap-1">
                  <Menu.Item className={item} onClick={() => onPick(reply.id)}>
                    <span className="font-medium text-strong">{reply.title}</span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">{reply.body}</span>
                  </Menu.Item>
                  {reply.mine || canManage ? (
                    <button type="button" onClick={() => onRemove(reply.id)} aria-label={`Remove saved reply ${reply.title}`} className="mt-1.5 rounded p-1 text-muted-foreground opacity-0 hover:text-strong focus-visible:opacity-100 group-hover:opacity-100">
                      <Trash className="size-3.5" aria-hidden />
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
            <Menu.Separator className="my-1 h-px bg-border" />
            <Menu.Item className={item} disabled={!canSave} onClick={onSave}>
              <span className="text-strong">Save what I wrote as a reply…</span>
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function AiMenu({ available, why, skips, hasText, onPick }: { available: boolean; why: string | null; skips: boolean; hasText: boolean; onPick: (kind: (typeof AI_KINDS)[number]["kind"]) => void }) {
  return (
    <Menu.Root>
      <Menu.Trigger className={cn(trigger, "text-brand-300")} aria-label="Writing help" title="Writing help">
        <SparklesIcon aria-hidden className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align="start" sideOffset={6} collisionPadding={overlayCollisionPadding()} className="z-popover">
          <Menu.Popup className={popup}>
            <p className="px-2.5 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">Writing help</p>
            {!available ? <p className="px-2.5 pb-1.5 text-xs text-muted-foreground">{why ?? "Writing help isn't available right now."}</p> : null}
            {available && skips ? <p className="px-2.5 pb-1.5 text-xs text-muted-foreground">It leaves out some HighLevel messages shown here: that HighLevel account isn&apos;t connected now, or they are with another contact on this number.</p> : null}
            {AI_KINDS.map((k) => (
              <Menu.Item key={k.kind} className={item} disabled={!available || (k.needsText && !hasText)} onClick={() => onPick(k.kind)}>
                <span className="text-strong">{k.label}</span>
                <span className="text-xs text-muted-foreground">{k.needsText && !hasText ? "Write something first" : k.hint}</span>
              </Menu.Item>
            ))}
            <p className="px-2.5 pt-1.5 pb-1 text-2xs text-muted-foreground">Charged from your AI credits only when it answers. It never sends anything.</p>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

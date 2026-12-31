"use client";

/**
 * The one message box in Chat. It writes to whoever the conversation is with, says who that is beside the box, and sends
 * through that kind of conversation's own server function, with its own files, limits and rules. What is typed is kept by
 * conversation (lib/app/chat/drafts.ts), so leaving and coming back changes nothing, and a message is only sent by the
 * person: Enter or the button.
 */
import { isXlsx, OTHER_SPREADSHEET, OTHER_SPREADSHEET_WORDS, XLSX_TYPE } from "../../../../../convex/lib/files/xlsx";
import { readableFile } from "@/lib/app/spreadsheet";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useId, useRef, useState } from "react";

import { CreditIndicator } from "@/components/app/billing/credit-indicator";
import { useChat, useDraft } from "@/components/app/chat/chat-context";
import { ACCEPT as GENERAL_ACCEPT, ModelPicker, RecordPicker } from "@/components/app/chat/composer";
import { useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { ArrowUp, Brain, FileText, HouseIcon, MapPin, Paperclip, Square, X } from "@/components/icons";
import { Spinner } from "@/components/ui/spinner";
import type { Upload } from "@/lib/app/chat/drafts";
import { SELESTIAL, type AboutRef, type Recipient } from "@/lib/app/chat/links";
import { newClientKey } from "@/lib/app/chat/session";
import { InputNotice } from "@/lib/app/request-error";
import { useOnline } from "@/lib/app/use-online";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { nameOf, RecipientControl, type Who } from "./recipients";

const PICTURES = ["image/png", "image/jpeg", "image/webp"];
const DOCUMENTS = ["application/pdf", XLSX_TYPE, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain", "text/csv", "text/markdown"];
const MB = 1024 * 1024;

/** What each kind of conversation takes. The server checks the same again when the file is registered and when it is sent. */
const FILES = {
  general: {
    max: 5,
    accept: GENERAL_ACCEPT,
    refuse(file: File) {
      const document = /\.(pdf|docx|xlsx)$/i.test(file.name);
      if (OTHER_SPREADSHEET.test(file.name)) return OTHER_SPREADSHEET_WORDS;
      const image = /\.(png|jpe?g|webp|gif)$/i.test(file.name);
      if (!document && !image && !/\.(txt|md|markdown|csv|json)$/i.test(file.name)) return "Selestial AI reads PDFs, Word and Excel files, pictures and text files.";
      const limit = document ? 10 * MB : image ? 5 * MB : 512 * 1024;
      return file.size > limit ? `Larger than ${document ? "10 MB" : image ? "5 MB" : "512 KB"}.` : null;
    },
  },
  agent: {
    max: 8,
    accept: [...PICTURES, ...DOCUMENTS, ".xlsx"].join(","),
    refuse(file: File) {
      const picture = PICTURES.includes(file.type);
      if (OTHER_SPREADSHEET.test(file.name)) return OTHER_SPREADSHEET_WORDS;
      if (!picture && !DOCUMENTS.includes(file.type) && !isXlsx(file.name)) return "Attach a picture (PNG, JPEG, WebP), a PDF, a Word or Excel file, or a text file.";
      return file.size > (picture ? 5 : 20) * MB ? `Larger than ${picture ? "5" : "20"} MB.` : null;
    },
  },
} as const;

/** Uploads into the conversation's draft, so one that is still going when the person moves on is there when they return. */
function useAttach(slot: string, engine: "general" | "agent") {
  const { companyId } = useCompany();
  const { drafts } = useChat();
  const generalUrl = useMutation(api.chat.uploadUrl);
  const generalRegister = useMutation(api.chat.registerUpload);
  const agentUrl = useMutation(api.agentChat.uploadUrl);
  const agentRegister = useMutation(api.agentChat.registerUpload);
  return async (files: FileList | File[]) => {
    const rules = FILES[engine];
    const room = rules.max - drafts.get(slot).uploads.length;
    const set = (id: string, change: Partial<Upload>) => drafts.update(slot, (draft) => ({ uploads: draft.uploads.map((upload) => (upload.id === id ? { ...upload, ...change } : upload)) }));
    if (files.length > room) drafts.update(slot, { error: `Attach up to ${rules.max} files to one message.` });
    await Promise.all(
      Array.from(files)
        .slice(0, Math.max(0, room))
        .map(async (file) => {
          const id = newClientKey();
          drafts.update(slot, (draft) => ({ uploads: [...draft.uploads, { id, name: file.name, preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : null, storageId: null, error: null }] }));
          try {
            const refused = rules.refuse(file);
            if (refused) throw new InputNotice(refused);
            // A workbook goes as the words in its cells: whoever answers reads those, not the file.
            const sent = await readableFile(file);
            const url = await (engine === "general" ? generalUrl : agentUrl)({ companyId });
            const response = await fetch(url, { method: "POST", headers: { "Content-Type": sent.type || "text/plain" }, body: sent });
            if (!response.ok) throw new InputNotice("The upload didn't finish. Remove it and attach it again.");
            const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
            await (engine === "general" ? generalRegister : agentRegister)({ companyId, storageId });
            set(id, { storageId });
          } catch (caught) {
            set(id, { error: caught instanceof TypeError ? "The upload was interrupted. Remove it and attach it again." : messageOf(caught) });
          }
        }),
    );
  };
}

export type Sent = { kind: "general" | "agent"; id: string };

/**
 * Sends one conversation's draft once. The draft holds "sending" and the message's key, so a second press, another tab of
 * the same screen or coming back to it can't send it twice, and trying again after a dropped connection finds the first.
 */
export function useSend({ slot, who, threadId, page, about, onSent }: { slot: string; who: Recipient; threadId: string | null; page: { path: string; label: string } | null; about: readonly AboutRef[]; onSent?: (sent: Sent) => void }) {
  const { companyId } = useCompany();
  const { drafts } = useChat();
  const sendGeneral = useMutation(api.chat.send);
  const sendAgent = useMutation(api.agentChat.send);
  // Only a person still looking at this conversation is taken to the one their message made.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return async (words?: string): Promise<void> => {
    const draft = drafts.get(slot);
    // An answer to a question is its own message: whatever is in the box stays there.
    const answer = words !== undefined;
    const text = (words ?? draft.text).trim();
    const files = answer ? [] : draft.uploads.filter((upload) => upload.storageId);
    if (draft.sending || (!text && !files.length)) return;
    const refs = answer ? [] : [...about, ...draft.picked].map(({ table, id }) => ({ table, id })).filter((ref, index, all) => all.findIndex((other) => other.table === ref.table && other.id === ref.id) === index);
    const shown = !answer && draft.includePage ? page : null;
    const deep = !answer && draft.deep;
    const model = !answer && !threadId ? draft.model : null;
    const clientKey = drafts.keyFor(slot, JSON.stringify([who, threadId, text, files.map((file) => file.storageId), refs, shown?.path, deep, model]));
    drafts.update(slot, { sending: true, error: null });
    try {
      let sent: Sent;
      if (who === SELESTIAL) {
        const result = await sendGeneral({ companyId, conversationId: threadId ?? undefined, text, clientKey, page: shown?.path, context: refs, attachments: files.map((file) => ({ storageId: file.storageId as Id<"_storage">, name: file.name })), model: model ?? undefined });
        sent = { kind: "general", id: result.conversationId };
      } else {
        const result = await sendAgent({ companyId, agent: who, text, clientKey, ...(threadId ? { threadId: threadId as Id<"agentThreads"> } : {}), ...(files.length ? { images: files.map((file) => file.storageId as Id<"_storage">) } : {}), ...(refs.length ? { records: refs } : {}), ...(shown ? { context: { path: shown.path, label: shown.label } } : {}), ...(deep ? { deep: true } : {}) });
        sent = { kind: "agent", id: result.threadId };
      }
      if (answer) drafts.update(slot, { sending: false, attempt: null });
      else drafts.sent(slot);
      // Their own message is what they want to see next, wherever they were reading.
      drafts.scroll.set(slot, "end");
      if (here.current) onSent?.(sent);
    } catch (caught) {
      drafts.update(slot, { sending: false, error: messageOf(caught) });
    }
  };
}

const chip = "inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-lg border border-(--glass-line) bg-surface-secondary py-1 pl-2 text-xs text-strong";
function Remove({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className="relative mr-1 inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground after:absolute after:-inset-2 hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
      <X className="size-3" aria-hidden />
    </button>
  );
}

export function ChatComposer({
  slot,
  who,
  people,
  thread,
  send,
  onPick,
  working = false,
  stopping = false,
  onStop,
  blocked,
  about = [],
  onRemoveAbout,
  page,
  model,
  onModel,
  placeholder,
  autoFocus,
}: {
  slot: string;
  who: Recipient;
  people: Who[] | undefined;
  /** An existing conversation, rather than a new one. */
  thread?: boolean;
  send: () => Promise<void>;
  onPick: (who: Recipient) => void;
  working?: boolean;
  stopping?: boolean;
  onStop?: () => Promise<void>;
  /** Why nothing can be sent now, in words. What is typed is kept. */
  blocked?: string | null;
  /** Records in the address, already named by the server for this person. */
  about?: readonly (AboutRef & { label: string })[];
  onRemoveAbout?: (ref: AboutRef) => void;
  page?: { path: string; label: string } | null;
  /** Selestial AI's model, in an existing conversation. */
  model?: string | null;
  onModel?: (key: string) => Promise<void>;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const { companyId, role } = useCompany();
  const { drafts } = useChat();
  const draft = useDraft(slot);
  const engine = who === SELESTIAL ? "general" : "agent";
  const attach = useAttach(slot, engine);
  const online = useOnline();
  const usage = useQuery(api.chat.usage, who === SELESTIAL ? { companyId } : "skip");
  const [picking, setPicking] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const name = nameOf(who);

  useEffect(() => {
    // Ready to type at once on a desk. On a touch screen the keyboard would cover half the page unasked.
    if (autoFocus && window.matchMedia("(pointer: fine)").matches) area.current?.focus({ preventScroll: true });
  }, [autoFocus, slot]);
  useEffect(() => {
    const node = area.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 220)}px`;
  }, [draft.text]);
  useEffect(() => {
    if (!picking) return;
    const close = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setPicking(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [picking]);

  const picked = draft.picked.filter((ref) => !about.some((other) => other.table === ref.table && other.id === ref.id));
  const uploading = draft.uploads.some((upload) => !upload.storageId && !upload.error);
  const failed = draft.uploads.some((upload) => upload.error);
  const filled = Boolean(draft.text.trim() || draft.uploads.some((upload) => upload.storageId));
  // Nobody has to wait for an answer to end to say more. An agent reads it at its next step (words only, never files);
  // Selestial AI answers it as soon as the answer before is done.
  const holdsFiles = working && engine === "agent";
  const joins = working && !(holdsFiles && draft.uploads.length > 0);
  const why = blocked ?? (!online ? "You're offline. Your message is kept here until you're back." : null);
  // Who can be written to is known before anything goes.
  const sendable = filled && !draft.sending && !uploading && !failed && !why && (!working || joins) && (engine === "agent" || Boolean(draft.text.trim()));
  const canSend = sendable && people !== undefined;
  // One violet action. It stops the work only while there is nothing here to send.
  const stops = working && Boolean(onStop) && !(joins && filled) && !draft.sending;
  // Pressed a moment too early: it goes as soon as this recipient is known to be able to answer. Someone else instead is
  // another box (it is keyed by who it is for), so it never goes to anyone but the name that was on it.
  const early = useRef(false);
  const submit = () => {
    if (canSend) void send();
    else if (sendable) early.current = true;
  };
  useEffect(() => {
    if (!early.current || people === undefined) return;
    early.current = false;
    if (canSend) void send();
    // Only the answer about who is available sends it, once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people]);
  const fileHint = holdsFiles ? `Attach files once ${name} has answered` : "Attach files";
  return (
    <div data-chat-composer ref={box}>
      <form
        className="chat-composer relative"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (!blocked && !holdsFiles && !draft.sending && event.dataTransfer.files.length) void attach(event.dataTransfer.files);
        }}
      >
        {about.length || picked.length || draft.uploads.length || (page && draft.includePage) ? (
          <ul className="flex flex-wrap gap-1.5 px-3 pt-3" aria-label="Sent with this message">
            {[...about.map((ref) => ({ ref, fromPage: true })), ...picked.map((ref) => ({ ref, fromPage: false }))].map(({ ref, fromPage }) => (
              <li key={`${ref.table}:${ref.id}`} className={chip} data-about={`${ref.table}:${ref.id}`}>
                <Paperclip className="size-3.5 shrink-0 text-brand-600" aria-hidden />
                <span className="min-w-0 truncate">{ref.label}</span>
                <Remove label={`Leave out ${ref.label}`} onClick={() => (fromPage ? onRemoveAbout?.(ref) : drafts.update(slot, (before) => ({ picked: before.picked.filter((other) => !(other.table === ref.table && other.id === ref.id)) })))} />
              </li>
            ))}
            {page && draft.includePage ? (
              <li className={chip}>
                <MapPin className="size-3.5 shrink-0 text-brand-600" aria-hidden />
                <span className="min-w-0 truncate">You came from {page.label}</span>
                <Remove label="Leave out the page you came from" onClick={() => drafts.update(slot, { includePage: false })} />
              </li>
            ) : null}
            {draft.uploads.map((upload) => (
              <li key={upload.id} className={cn(chip, upload.error && "border-destructive/40 text-destructive-foreground")} data-upload={upload.error ? "failed" : upload.storageId ? "ready" : "uploading"}>
                {upload.preview ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a local preview of the picked file
                  <img src={upload.preview} alt="" className="size-6 shrink-0 rounded object-cover" />
                ) : (
                  <FileText className="size-3.5 shrink-0 text-brand-600" aria-hidden />
                )}
                <span className="min-w-0 wrap-anywhere">
                  {upload.name}
                  {upload.error ? `: ${upload.error}` : ""}
                </span>
                {!upload.storageId && !upload.error ? <Spinner className="size-3.5" aria-label="Uploading" /> : null}
                <Remove
                  label={`Remove ${upload.name}`}
                  onClick={() => {
                    if (upload.preview) URL.revokeObjectURL(upload.preview);
                    drafts.update(slot, (before) => ({ uploads: before.uploads.filter((other) => other.id !== upload.id), error: null }));
                  }}
                />
              </li>
            ))}
          </ul>
        ) : null}
        <label htmlFor={id} className="sr-only">
          Message {name}
        </label>
        <textarea
          id={id}
          ref={area}
          rows={thread ? 1 : 2}
          value={draft.text}
          readOnly={draft.sending}
          maxLength={engine === "general" ? 20_000 : 8_000}
          onChange={(event) => drafts.update(slot, { text: event.target.value })}
          onPaste={(event) => {
            const pictures = Array.from(event.clipboardData.files).filter((item) => item.type.startsWith("image/"));
            if (pictures.length && !blocked && !holdsFiles) {
              event.preventDefault();
              void attach(pictures);
            }
          }}
          onKeyDown={(event) => {
            // 229 is a key the input method is still using, where a browser doesn't say it is composing.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            submit();
          }}
          placeholder={placeholder ?? (holdsFiles ? `Add to what ${name} is doing…` : `Message ${name}…`)}
          className="block max-h-[220px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1.5 text-base leading-relaxed text-strong outline-none placeholder:text-placeholder"
        />
        <div className="flex flex-wrap items-center gap-1 px-2 pb-2 sm:gap-1.5">
          <RecipientControl who={who} people={people} onPick={onPick} thread={thread} />
          <input ref={file} type="file" accept={FILES[engine].accept} multiple className="sr-only" tabIndex={-1} aria-hidden onChange={(event) => { if (event.target.files?.length) void attach(event.target.files); event.target.value = ""; }} />
          <button type="button" onClick={() => file.current?.click()} disabled={Boolean(blocked) || holdsFiles || draft.sending || !online} aria-label={fileHint} title={fileHint} className="inline-flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-state-hover hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-40 pointer-coarse:size-11">
            <Paperclip className="size-[18px]" aria-hidden />
          </button>
          <span className="relative">
            <button type="button" onClick={() => setPicking((before) => !before)} disabled={Boolean(blocked)} aria-haspopup="listbox" aria-expanded={picking} aria-label="Attach a client, cleaner or draft" title="Attach a client, cleaner or draft" className="inline-flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-state-hover hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-40 pointer-coarse:size-11">
              <HouseIcon className="size-[18px]" aria-hidden />
            </button>
            {picking ? (
              <RecordPicker
                onClose={() => setPicking(false)}
                onPick={({ table, id: recordId, label }) => {
                  drafts.update(slot, (before) => ({ picked: before.picked.some((other) => other.table === table && other.id === recordId) ? before.picked : [...before.picked, { table, id: recordId, label }] }));
                  setPicking(false);
                  area.current?.focus();
                }}
              />
            ) : null}
          </span>
          {engine === "general" ? (
            <ModelPicker quiet value={thread ? (model ?? null) : draft.model} disabled={working || draft.sending} onPick={(key) => (thread ? void onModel?.(key).catch((caught: unknown) => drafts.update(slot, { error: messageOf(caught) })) : drafts.update(slot, { model: key }))} />
          ) : role === "owner" ? (
            <button type="button" onClick={() => drafts.update(slot, { deep: !draft.deep })} disabled={working || Boolean(blocked)} aria-pressed={draft.deep} title={`${name} takes more time and care on this message. It uses the same 1 credit. Owners only.`} className={cn("inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-40 pointer-coarse:h-11", draft.deep ? "bg-state-selected text-state-selected-ink" : "text-muted-foreground hover:bg-state-hover hover:text-strong")}>
              <Brain className="size-[18px] sm:size-4" aria-hidden /> <span className="max-sm:sr-only">Think deeper</span>
            </button>
          ) : null}
          <button
            type={stops ? "button" : "submit"}
            onClick={stops ? () => void onStop?.() : undefined}
            disabled={stops ? stopping : !sendable}
            aria-label={stops ? (stopping ? "Stopping" : `Stop ${name}`) : `Send to ${name}`}
            title={stops ? `Stop ${name}` : `Send to ${name}`}
            className="chat-send ui-btn-primary ml-auto inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-[#6838ef] text-white shadow-[var(--primary-shadow,0_0_#0000)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-45 pointer-coarse:size-11"
          >
            <span key={draft.sending ? "sending" : stops ? "stop" : "send"} className="chat-pop inline-flex">
              {draft.sending ? <Spinner className="size-4" /> : stops ? <Square className="size-3.5 fill-current" aria-hidden /> : <ArrowUp className="size-[18px]" aria-hidden />}
            </span>
          </button>
        </div>
      </form>
      {draft.error ? (
        <p role="alert" className="mt-2 rounded-lg border border-destructive/30 bg-card px-3 py-2 text-sm text-destructive-foreground">
          {draft.error}
        </p>
      ) : null}
      {why ? (
        <p role="status" className="mt-2 px-1 text-sm text-muted-foreground">
          {why}
        </p>
      ) : null}
      <p className="mt-1.5 px-1 text-center text-xs text-muted-foreground">
        AI can be wrong. <span className="max-sm:hidden">{engine === "general" ? "What it did links to the record. " : `${name} asks when a decision is yours. `}</span>
        <CreditIndicator />
        {usage?.cap ? ` ${usage.answers} of ${usage.cap} answers used this month.` : ""}
      </p>
    </div>
  );
}

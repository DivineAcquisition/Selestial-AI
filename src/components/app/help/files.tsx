"use client";

import { InputNotice } from "@/lib/app/request-error";
import { useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";

import { messageOf } from "@/components/app/form";
import { Paperclip } from "@/components/icons";
import { useQuietly } from "@/lib/app/report-failure";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ACCEPT_ATTRIBUTE, ACCEPTED_WORDS, ATTACHMENT_LIMITS, checkDeclared } from "../../../../convex/lib/support/attachments";
import { FileChip, type FileView } from "./parts";

type Local = { key: string; name: string; size: number; contentType: string; id: Id<"supportAttachments"> | null; problem: string | null };

/**
 * Files for one message. Each is checked in the browser first (type and size, so nobody waits for an upload
 * that will be refused), then uploaded to private storage, then checked again on the server by its first
 * bytes. Only files the server marked ready can be sent.
 */
export function useAttachments(companyId: Id<"companies">) {
  const quietly = useQuietly();
  const uploadUrl = useMutation(api.supportRequests.uploadUrl);
  const add = useMutation(api.supportRequests.addAttachment);
  const remove = useMutation(api.supportRequests.removeAttachment);
  const [files, setFiles] = useState<Local[]>([]);
  const ids = files.flatMap((file) => (file.id ? [file.id] : []));
  const states = useQuery(api.supportRequests.attachmentStates, ids.length ? { companyId, ids } : "skip");
  const byId = new Map((states ?? []).map((row) => [row.id, row]));

  const views: (FileView & { key: string })[] = files.map((file) => {
    const server = file.id ? byId.get(file.id) : undefined;
    if (file.problem) return { key: file.key, id: file.key, name: file.name, contentType: file.contentType, size: file.size, state: "rejected", why: file.problem, url: null, inline: false };
    if (!server) return { key: file.key, id: file.key, name: file.name, contentType: file.contentType, size: file.size, state: "checking", why: null, url: null, inline: false };
    return { key: file.key, id: server.id, name: server.name, contentType: server.contentType, size: server.size, state: server.state, why: server.why, url: null, inline: server.inline };
  });

  async function addFiles(list: FileList | File[]) {
    const room = ATTACHMENT_LIMITS.perMessage - files.filter((file) => !file.problem).length;
    const chosen = Array.from(list);
    for (const [index, file] of chosen.entries()) {
      const key = `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 8)}`;
      const base: Local = { key, name: file.name, size: file.size, contentType: file.type, id: null, problem: null };
      if (index >= room) {
        setFiles((before) => [...before, { ...base, problem: `Attach up to ${ATTACHMENT_LIMITS.perMessage} files to one message.` }]);
        continue;
      }
      const declared = checkDeclared({ name: file.name, contentType: file.type || undefined, size: file.size });
      if (!declared.ok) {
        setFiles((before) => [...before, { ...base, problem: declared.why }]);
        continue;
      }
      setFiles((before) => [...before, base]);
      try {
        const url = await uploadUrl({ companyId });
        const sent = await fetch(url, { method: "POST", headers: { "Content-Type": declared.contentType }, body: file });
        if (!sent.ok) throw new InputNotice("The upload didn't finish. Try the file again.");
        const { storageId } = (await sent.json()) as { storageId: Id<"_storage"> };
        const id = await add({ companyId, storageId, name: file.name });
        setFiles((before) => before.map((row) => (row.key === key ? { ...row, id } : row)));
      } catch (error) {
        setFiles((before) => before.map((row) => (row.key === key ? { ...row, problem: messageOf(error) } : row)));
      }
    }
  }

  function drop(key: string) {
    const file = files.find((row) => row.key === key);
    setFiles((before) => before.filter((row) => row.key !== key));
    if (file?.id) quietly(remove({ companyId, attachmentId: file.id }), "help.files.remove");
  }

  const readyIds = views.filter((view) => view.state === "ready").map((view) => view.id as Id<"supportAttachments">);
  const waiting = views.some((view) => view.state === "checking");
  const refused = views.some((view) => view.state === "rejected");
  return { views, addFiles, drop, readyIds, waiting, refused, clear: () => setFiles([]) };
}

export type Attachments = ReturnType<typeof useAttachments>;

/** The "Attach files" control and the files chosen so far. */
export function AttachmentPicker({ attachments, label = "Attach screenshots or files", compact }: { attachments: Attachments; label?: string; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const full = attachments.views.filter((view) => view.state !== "rejected").length >= ATTACHMENT_LIMITS.perMessage;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={full}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-sm font-medium text-strong hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Paperclip className="size-4" aria-hidden />
          {compact ? "Attach" : label}
        </button>
        {!compact ? <span className="text-xs text-muted-foreground">{ACCEPTED_WORDS}. Up to {ATTACHMENT_LIMITS.perMessage}. Files aren&rsquo;t scanned, so don&rsquo;t include passwords or card numbers.</span> : null}
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT_ATTRIBUTE}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            if (event.target.files?.length) void attachments.addFiles(event.target.files);
            event.target.value = "";
          }}
        />
      </div>
      {attachments.views.length ? (
        <ul className="grid gap-1.5 sm:grid-cols-2" aria-label="Files to send" aria-live="polite">
          {attachments.views.map((view) => (
            <FileChip key={view.key} file={view} onRemove={() => attachments.drop(view.key)} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

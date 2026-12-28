"use client";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { FormError, messageOf, useRun } from "@/components/app/form";
import { InputNotice } from "@/lib/app/request-error";
import { FileImage, FileText, Lock, RotateCcw, Trash2, Upload, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { pickerConfig, pickFromDrive } from "@/lib/app/google-picker";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { DocumentRow } from "../../../../../convex/lib/recruiter/briefView";
import { MAX_FILE_BYTES, MAX_IMAGE_BYTES, SUPPORTED_WORDS } from "../../../../../convex/lib/recruiter/documentFiles";

/**
 * Applicant files, in the browser: choosing, uploading and the rows that show each file's state. Uploading is
 * not reading. A file is uploaded to private storage, recorded in its batch and waits as "Ready to read" until
 * the person chooses Prepare applicant brief; reading then runs on the server and goes on after the page is
 * left. Progress shown is the browser's own count of bytes sent; nothing here is simulated.
 */

export const MAX_FILES = 50;
const PARALLEL = 3;
const ACCEPT = ".pdf,.docx,.txt,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/jpeg,image/png";
const EXTENSIONS = ["pdf", "docx", "txt", "jpg", "jpeg", "png"];

export const LIMIT_WORDS = `${SUPPORTED_WORDS} (photos up to 5 MB). Up to ${MAX_FILES} files at a time.`;

type LocalState = "waiting" | "uploading" | "recording" | "failed" | "refused";
type Local = {
  key: string;
  file: File;
  state: LocalState;
  sent: number;
  total: number;
  error: string | null;
  preview: string | null;
  replaces?: Id<"applicantDocuments">;
};

export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** What the browser can tell before sending: the name's extension and the size. The server checks the bytes again. */
export function refusalOf(file: File): string | null {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  if (file.size === 0) return "This file is empty.";
  if (ext === "doc") return "Older Word files (.doc) aren't read. Save it as .docx or PDF and add it again.";
  if (!EXTENSIONS.includes(ext)) return `This isn't a file Selestial reads. Use ${SUPPORTED_WORDS}.`;
  if (file.size > MAX_FILE_BYTES) return "This file is larger than 10 MB. Save a smaller copy and add it again.";
  if ((ext === "jpg" || ext === "jpeg" || ext === "png") && file.size > MAX_IMAGE_BYTES) return "This photo is larger than 5 MB. Save it smaller and add it again.";
  return null;
}

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** One file to the one-time storage address, with the browser's real progress. Abortable. */
function send(url: string, file: File, onProgress: (sent: number, total: number) => void, keepAbort: (abort: () => void) => void): Promise<Id<"_storage">> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.timeout = 5 * 60_000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded, event.total);
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return reject(new InputNotice("The upload was refused. Try again."));
      try {
        const body = JSON.parse(xhr.responseText) as { storageId?: string };
        if (!body.storageId) throw new Error("no id");
        resolve(body.storageId as Id<"_storage">);
      } catch {
        reject(new InputNotice("The upload didn't finish. Try again."));
      }
    };
    xhr.onerror = () => reject(new InputNotice("The upload stopped: Selestial couldn't be reached. Check your connection and try again."));
    xhr.ontimeout = () => reject(new InputNotice("The upload took too long and stopped. Try again."));
    xhr.onabort = () => reject(new DOMException("Cancelled", "AbortError"));
    keepAbort(() => xhr.abort());
    xhr.send(file);
  });
}

/**
 * The uploads in one batch. `ensureImport` returns the batch, starting it on the first file. A file is
 * recorded with its own key, so trying it again never records it twice.
 */
export function useApplicantUploads(ensureImport: () => Promise<Id<"applicantImports"> | null>) {
  const { companyId } = useCompany();
  const uploadUrl = useMutation(api.applicantBriefs.uploadUrl);
  const register = useMutation(api.applicantBriefs.registerUpload);
  const [items, setItems] = useState<Local[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const aborts = useRef(new Map<string, () => void>());
  const running = useRef(new Set<string>());
  const itemsRef = useRef(items);

  const patch = (key: string, change: Partial<Local>) => setItems((before) => before.map((item) => (item.key === key ? { ...item, ...change } : item)));
  const drop = (key: string) =>
    setItems((before) => {
      const gone = before.find((item) => item.key === key);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return before.filter((item) => item.key !== key);
    });

  async function upload(item: Local) {
    if (running.current.has(item.key)) return;
    running.current.add(item.key);
    patch(item.key, {
      state: "uploading",
      sent: 0,
      total: item.file.size,
      error: null,
    });
    try {
      const importId = await ensureImport();
      if (!importId) throw new InputNotice("The batch couldn't be started. Try again.");
      const url = await uploadUrl({ companyId });
      const storageId = await send(
        url,
        item.file,
        (sent, total) => patch(item.key, { sent, total }),
        (abort) => aborts.current.set(item.key, abort),
      );
      aborts.current.delete(item.key);
      patch(item.key, { state: "recording", sent: item.file.size });
      const recorded = await register({
        companyId,
        importId,
        storageId,
        fileName: item.file.name,
        clientKey: item.key,
        replaces: item.replaces,
      });
      if (recorded.duplicate) setNotice(`“${item.file.name}” is already in this batch, so it was kept once.`);
      drop(item.key);
    } catch (caught) {
      aborts.current.delete(item.key);
      if (caught instanceof DOMException && caught.name === "AbortError") drop(item.key);
      else
        patch(item.key, {
          state: "failed",
          error: messageOf(caught),
        });
    } finally {
      running.current.delete(item.key);
      pump();
    }
  }

  function pump() {
    const waiting = itemsRef.current.filter((item) => item.state === "waiting" && !running.current.has(item.key));
    const free = PARALLEL - running.current.size;
    for (const item of waiting.slice(0, Math.max(0, free))) void upload(item);
  }

  useEffect(() => {
    itemsRef.current = items;
    pump();
    // pump reads the latest items through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  // Leaving the page cancels uploads still in flight; files already recorded stay in the batch.
  useEffect(() => {
    const live = aborts.current;
    return () => {
      for (const abort of live.values()) abort();
    };
  }, []);
  const busy = items.some((item) => item.state === "uploading" || item.state === "recording" || item.state === "waiting");
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  function add(files: FileList | File[], options: { replaces?: Id<"applicantDocuments">; room?: number } = {}) {
    setNotice(null);
    const list = [...files];
    const room = Math.max(0, (options.room ?? MAX_FILES) - itemsRef.current.length);
    if (list.length > room) setNotice(`Add at most ${MAX_FILES} files at a time. The first ${room} were added.`);
    const next: Local[] = list.slice(0, room).map((file) => {
      const refused = refusalOf(file);
      const image = /\.(jpe?g|png)$/i.test(file.name);
      return {
        key: newKey(),
        file,
        state: refused ? "refused" : "waiting",
        sent: 0,
        total: file.size,
        error: refused,
        preview: image && !refused ? URL.createObjectURL(file) : null,
        replaces: options.replaces,
      };
    });
    setItems((before) => [...before, ...next]);
  }

  return {
    items,
    notice,
    busy,
    add,
    retry: (key: string) => patch(key, { state: "waiting", error: null, sent: 0 }),
    remove: (key: string) => {
      const abort = aborts.current.get(key);
      if (abort) abort();
      else drop(key);
    },
    cancelAll: () => {
      for (const abort of aborts.current.values()) abort();
      setItems((before) => before.filter((item) => item.state === "uploading" || item.state === "recording"));
    },
  };
}

export type Uploads = ReturnType<typeof useApplicantUploads>;

/**
 * Let Recruiter read the paperwork: choose files, or drop them here. The card is plain on purpose; the rows
 * under it carry each file's real state.
 */
export function FileDrop({ uploads, compact = false, priceWords, disabled, drive }: { uploads: Uploads; compact?: boolean; priceWords?: string | null; disabled?: boolean; /** Picking from Google Drive, when it is available to this person (DriveChooser). */ drive?: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const choose = () => input.current?.click();
  const picker = (
    <input
      ref={input}
      type="file"
      multiple
      accept={ACCEPT}
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      onChange={(event) => {
        if (event.target.files?.length) uploads.add(event.target.files);
        event.target.value = "";
      }}
    />
  );
  const zone = {
    onDragOver: (event: React.DragEvent) => {
      if (disabled) return;
      event.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (event: React.DragEvent) => {
      event.preventDefault();
      setOver(false);
      if (!disabled && event.dataTransfer.files.length) uploads.add(event.dataTransfer.files);
    },
  };
  if (compact)
    return (
      <div {...zone} className={cn("flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[#d9ccff] bg-[#f8f9fc] px-3 py-2 text-sm dark:border-border dark:bg-muted/30", over && "border-[#6838ef] bg-brand-soft")}>
        {picker}
        <Button size="sm" variant="outline" onClick={choose} disabled={disabled}>
          <Upload aria-hidden /> Add more files
        </Button>
        {drive}
        <span className="text-xs text-muted-foreground">or drop them here · {LIMIT_WORDS}</span>
      </div>
    );
  return (
    <div
      {...zone}
      data-testid="applicant-file-drop"
      className={cn(
        "flex flex-col items-center gap-3 rounded-2xl border border-[#eee8ff] bg-white px-4 py-7 text-center shadow-[0_1px_2px_rgba(81,38,199,0.04)] transition-colors sm:px-8 dark:border-border dark:bg-card",
        over && "border-[#6838ef] bg-surface-canvas",
      )}
    >
      {picker}
      <span className="grid size-12 place-items-center rounded-2xl bg-brand-soft text-[#6838ef] dark:text-brand-300" aria-hidden>
        <FileText className="size-6" />
      </span>
      <div className="grid max-w-md gap-1">
        <h3 className="font-heading text-base tracking-tight text-strong">Let Recruiter read the paperwork</h3>
        <p className="text-sm text-muted-foreground">Add resumes, applications, or interview notes. Recruiter will organize the information and identify what still needs clarification.</p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button size="md" variant="default" onClick={choose} disabled={disabled}>
          <Upload aria-hidden /> Choose files
        </Button>
        {drive}
        <span className="hidden text-sm text-muted-foreground sm:inline">or drag and drop them here</span>
      </div>
      <p className="max-w-md text-xs text-muted-foreground">{LIMIT_WORDS}</p>
      {priceWords ? <p className="max-w-md text-xs text-muted-foreground">{priceWords}</p> : null}
    </div>
  );
}

function FileMark({ name, preview, locked }: { name: string; preview?: string | null; locked?: boolean }) {
  if (preview)
    // A local preview of the person's own chosen photo, from the browser; nothing is fetched.
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={preview} alt="" className="size-9 shrink-0 rounded-lg border border-border object-cover" />
    );
  const Icon = locked ? Lock : /\.(jpe?g|png)$/i.test(name) ? FileImage : FileText;
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#eee8ff] text-[#6838ef] dark:text-brand-300 dark:bg-brand-500/15" aria-hidden>
      <Icon className="size-4.5" />
    </span>
  );
}

/** Files still in the browser: waiting, uploading, or stopped with the reason. */
export function LocalRows({ uploads }: { uploads: Uploads }) {
  if (uploads.items.length === 0) return null;
  return (
    <ul className="grid gap-1.5" aria-label="Files being added">
      {uploads.items.map((item) => {
        const pct = item.total ? Math.min(100, Math.round((item.sent / item.total) * 100)) : 0;
        const words =
          item.state === "waiting" ? "Waiting to upload" : item.state === "uploading" ? `Uploading · ${pct}%` : item.state === "recording" ? "Uploaded · saving" : item.state === "refused" ? "Couldn't add this file" : "Upload stopped";
        return (
          <li key={item.key} className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card px-3 py-2">
            <FileMark name={item.file.name} preview={item.preview} />
            <div className="grid min-w-0 flex-1 gap-0.5">
              <p className="truncate text-sm font-medium text-strong">{item.file.name}</p>
              <p className={cn("text-xs", item.error ? "text-destructive-foreground" : "text-muted-foreground")}>
                {sizeWords(item.file.size)} · {words}
                {item.error ? ` · ${item.error}` : ""}
              </p>
              {item.state === "uploading" ? (
                <div className="h-1 overflow-hidden rounded-full bg-[#eee8ff] dark:bg-muted" role="progressbar" aria-label={`Uploading ${item.file.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                  <div className="h-full rounded-full bg-[#6838ef]" style={{ width: `${pct}%` }} />
                </div>
              ) : null}
            </div>
            {item.state === "failed" ? (
              <Button size="xs" variant="ghost" onClick={() => uploads.retry(item.key)}>
                <RotateCcw aria-hidden /> Try again
              </Button>
            ) : null}
            <Button size="xs" variant="ghost" onClick={() => uploads.remove(item.key)} aria-label={item.state === "uploading" ? `Cancel uploading ${item.file.name}` : `Remove ${item.file.name}`}>
              <X aria-hidden />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * "From Google Drive": Google's own chooser, signed in to the company's connected Google account. Shown only
 * when it can work end to end: the chooser is set up for this deployment, Drive is connected, and this person
 * is the Owner (Selestial can open only files picked in that account). Picked files are fetched on the server
 * and join the batch like uploads; nothing is read or charged until Prepare.
 */
export function DriveChooser({ ensureImport, size = "md", disabled }: { ensureImport: () => Promise<Id<"applicantImports"> | null>; size?: "sm" | "md"; disabled?: boolean }) {
  const { companyId } = useCompany();
  const source = useQuery(api.applicantBriefs.driveChooser, { companyId });
  const add = useMutation(api.applicantBriefs.addFromDrive);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  if (!source || !pickerConfig()) return null;
  const pick = async () => {
    setBusy(true);
    setNote(null);
    try {
      const picked = await pickFromDrive({ folders: false, loginHint: source.email });
      if (!picked.length) return;
      const importId = await ensureImport();
      if (!importId) return;
      const out = await add({ companyId, importId, files: picked });
      const refused = out.refused.map((r) => `${r.name}: ${r.why}`).join(" ");
      setNote({ text: [out.queued ? `Getting ${out.queued} file${out.queued === 1 ? "" : "s"} from Google Drive.` : "", refused].filter(Boolean).join(" ") || "Those files are already here.", error: out.refused.length > 0 && out.queued === 0 });
    } catch (error) {
      setNote({ text: messageOf(error), error: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size={size} variant="outline" onClick={() => void pick()} loading={busy} disabled={disabled} title={`Sign in as ${source.email} in Google's chooser`}>
        <IntegrationMark id="google-drive" size="xs" /> From Google Drive
      </Button>
      {note ? (
        <p role="status" className={cn("basis-full text-xs", note.error ? "text-destructive-foreground" : "text-muted-foreground")}>
          {note.text}
        </p>
      ) : null}
    </>
  );
}

type DriveWaitingFile = { fileId: string; name: string; state: "fetching" | "failed"; problem: string | null };

/** Files picked in Google Drive that are not documents yet: being fetched, or why they could not be. */
export function DriveWaiting({ importId, files }: { importId: Id<"applicantImports">; files: DriveWaitingFile[] }) {
  const { companyId, role } = useCompany();
  const again = useMutation(api.applicantBriefs.retryDriveFile);
  const drop = useMutation(api.applicantBriefs.dropDriveFile);
  const { busy, error, run } = useRun();
  if (files.length === 0) return null;
  return (
    <ul className="grid gap-1.5" aria-label="Files from Google Drive">
      {files.map((file) => (
        <li key={file.fileId} className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card px-3 py-2">
          <FileMark name={file.name} />
          <div className="grid min-w-0 flex-1 gap-0.5">
            <p className="truncate text-sm font-medium text-strong">{file.name}</p>
            <p className={cn("text-xs", file.state === "failed" ? "text-destructive-foreground" : "text-muted-foreground")}>{file.state === "fetching" ? "Getting it from Google Drive · not read yet" : `Couldn't get this file from Google Drive · ${file.problem}`}</p>
          </div>
          {file.state === "failed" && role === "owner" ? (
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => again({ companyId, importId, fileId: file.fileId }))}>
              <RotateCcw aria-hidden /> Try again
            </Button>
          ) : null}
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => drop({ companyId, importId, fileId: file.fileId }))} aria-label={`Remove ${file.name}`}>
            <X aria-hidden />
          </Button>
        </li>
      ))}
      <FormError message={error} />
    </ul>
  );
}

/** Uploaded is not read: the server's own state of each file, in words. */
export function docStateWords(doc: DocumentRow, batchSettled: boolean): string {
  if (doc.status === "read") return batchSettled ? "Ready to review" : "Organizing details";
  if (doc.status === "uploaded") return "Uploaded · not read yet";
  return doc.statusWords;
}

/** A recorded file: its state, why it stopped, and what can be done with it. */
export function DocumentLine({ doc, batchSettled = true, onOpen, onReplace, selected }: { doc: DocumentRow; batchSettled?: boolean; onOpen?: () => void; onReplace?: (file: File) => void; selected?: boolean }) {
  const { companyId } = useCompany();
  const retry = useMutation(api.applicantBriefs.retry);
  const remove = useMutation(api.applicantBriefs.removeDocument);
  const { busy, error, run } = useRun();
  const replaceInput = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState(false);
  const bad = doc.status === "unreadable" || doc.status === "unsupported";
  const pending = doc.status === "queued" || doc.status === "reading";
  return (
    <li className={cn("grid min-w-0 gap-1 rounded-xl border bg-card px-3 py-2", selected ? "border-[#6838ef]/50 bg-[#f8f9fc] dark:bg-muted/30" : "border-border")}>
      <div className="flex min-w-0 items-center gap-3">
        <FileMark name={doc.fileName} locked={doc.status === "sensitive"} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p className="truncate text-sm font-medium text-strong">
            {doc.fileName}
            {doc.version > 1 ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">version {doc.version}</span> : null}
            {!doc.current && doc.status !== "removed" ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">· replaced by a newer version</span> : null}
          </p>
          <p className={cn("text-xs", bad || doc.status === "needs_attention" ? "text-destructive-foreground" : "text-muted-foreground")}>
            {sizeWords(doc.size)} ·{" "}
            {pending ? (
              <span className="inline-flex items-center gap-1">
                <span className="size-1.5 animate-pulse rounded-full bg-[#6838ef]" aria-hidden />
                {docStateWords(doc, batchSettled)}
              </span>
            ) : (
              docStateWords(doc, batchSettled)
            )}
            {doc.docType && doc.status === "read" ? ` · ${doc.docType}` : ""}
            {doc.people && doc.people > 1 ? ` · ${doc.people} people in it` : ""}
            {doc.duplicate ? " · same file as one read before, not charged again" : ""}
            {doc.scanWords === "Checked for malware" ? ` · ${doc.scanWords}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onOpen && doc.canOpen ? (
            <Button size="xs" variant="ghost" onClick={onOpen}>
              Open
            </Button>
          ) : null}
          {doc.canRetry ? (
            <Button size="xs" variant="ghost" loading={busy} onClick={() => void run(() => retry({ companyId, documentId: doc._id }))}>
              <RotateCcw aria-hidden /> Try again
            </Button>
          ) : null}
          {onReplace && doc.current && doc.status === "read" ? (
            <>
              <input
                ref={replaceInput}
                type="file"
                accept={ACCEPT}
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) onReplace(file);
                  event.target.value = "";
                }}
              />
              <Button size="xs" variant="ghost" onClick={() => replaceInput.current?.click()}>
                Newer version
              </Button>
            </>
          ) : null}
          {doc.canRemove ? (
            confirming ? (
              <>
                <Button size="xs" variant="destructive-outline" loading={busy} onClick={() => void run(async () => (await remove({ companyId, documentId: doc._id }), setConfirming(false)))}>
                  Remove
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setConfirming(false)}>
                  Keep
                </Button>
              </>
            ) : (
              <Button size="xs" variant="ghost" onClick={() => (doc.status === "uploaded" ? void run(() => remove({ companyId, documentId: doc._id })) : setConfirming(true))} aria-label={`Remove ${doc.fileName}`}>
                <Trash2 aria-hidden />
              </Button>
            )
          ) : null}
        </div>
      </div>
      {doc.note ? <p className={cn("text-xs", bad || doc.status === "needs_attention" ? "text-destructive-foreground" : "text-muted-foreground")}>{doc.note}</p> : null}
      {confirming ? <p className="text-xs text-muted-foreground">Removing deletes the stored file and what was read from it. Details only it gave leave the brief; your own confirmations stay. The change is kept in the history.</p> : null}
      {doc.dropped > 0 ? (
        <p className="text-xs text-muted-foreground">
          {doc.dropped} detail{doc.dropped === 1 ? " was" : "s were"} left out because the words weren&apos;t found in the file.
        </p>
      ) : null}
      {doc.unclear.length ? <p className="text-xs text-warning-foreground">Hard to read: {doc.unclear.slice(0, 3).join("; ")}</p> : null}
      <FormError message={error} />
    </li>
  );
}

/** Prepare applicant brief: reads every file waiting in the batch, with the price from the rate card in force. */
export function PrepareBar({
  importId,
  unread,
  reading,
  price,
  uploading,
  label = "Prepare applicant brief",
}: {
  importId: Id<"applicantImports">;
  unread: number;
  reading: number;
  price: { ok: true; perFile: number; credits: number; words: string } | { ok: false; words: string };
  uploading: boolean;
  label?: string;
}) {
  const { companyId } = useCompany();
  const prepare = useMutation(api.applicantBriefs.prepare);
  const { busy, error, run } = useRun();
  const [confirm, setConfirm] = useState(false);
  const large = unread >= 10;
  if (unread === 0 && reading === 0) return null;
  if (unread === 0)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <span className="size-1.5 animate-pulse rounded-full bg-[#6838ef]" aria-hidden /> Reading {reading} file{reading === 1 ? "" : "s"}. You can leave this page; reading goes on.
      </p>
    );
  const cost = price.ok ? `${price.credits} credit${price.credits === 1 ? "" : "s"} at most` : null;
  return (
    <div className="grid gap-2 rounded-xl border border-[#eee8ff] bg-[#f8f9fc] p-3 dark:border-border dark:bg-muted/30">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="default"
          size="md"
          disabled={!price.ok || uploading}
          loading={busy}
          onClick={() => {
            if (large && !confirm) return setConfirm(true);
            void run(async () => {
              await prepare({ companyId, importId });
              setConfirm(false);
            });
          }}
        >
          {large && confirm ? `Read ${unread} files for ${cost}` : label}
        </Button>
        <span className="text-sm text-muted-foreground">
          {unread} file{unread === 1 ? "" : "s"} ready to read
          {cost ? ` · ${cost}` : ""}
          {uploading ? " · waiting for uploads to finish" : ""}
        </span>
        {confirm ? (
          <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
            Not now
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{price.words}</p>
      {large && confirm ? <p className="text-xs text-strong">This is a large import. Confirm to read all {unread} files.</p> : null}
      <FormError message={error} />
    </div>
  );
}

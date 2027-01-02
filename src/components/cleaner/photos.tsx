"use client";

/**
 * Photo upload. Each photo gets a key from the file itself, so a retry after a dropped connection, or choosing
 * the same photo again after reopening the page, is recorded once. A photo shows "Received" only when it comes
 * back from the server.
 */
import { useRef, useState } from "react";

import { CameraIcon } from "@/components/icons";
import { InputNotice } from "@/lib/app/request-error";
import { cn } from "@/lib/utils";

import type { Id } from "../../../convex/_generated/dataModel";
import { Card, problemWords } from "./shell";
import { useVisitActions, type PhotoKind } from "./visit-actions";
import type { Detail } from "./visit-types";

type Upload = { key: string; name: string; state: "uploading" | "recording" | "failed"; percent: number; file: File; problem?: string };

/** Sends a file with progress. fetch has none, so this is the one place XMLHttpRequest is used. */
function sendFile(url: string, file: File, progress: (percent: number) => void): Promise<Id<"_storage">> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", file.type || "image/jpeg");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return reject(new InputNotice("The photo didn’t upload. Try again."));
      try {
        resolve((JSON.parse(xhr.responseText) as { storageId: Id<"_storage"> }).storageId);
      } catch {
        reject(new InputNotice("The photo didn’t upload. Try again."));
      }
    };
    xhr.onerror = () => reject(new InputNotice("The photo didn’t upload: no connection. Try again when you have signal."));
    xhr.send(file);
  });
}

/** 53 bits of the file's name, size and date. The server keeps 80 characters of a key, and a long file name alone can pass that. */
export function fileKey(target: string, file: Pick<File, "name" | "size" | "lastModified">): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const char of `${file.name}:${file.size}:${file.lastModified}`) {
    const code = char.codePointAt(0)!;
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${target}:${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`.slice(0, 80);
}

export type PhotoPickerProps = {
  kind: PhotoKind;
  itemId?: Id<"checklistItems">;
  areaKey?: string;
  photos: Detail["photos"]["before"];
  required?: number;
  /** The required ones are asked of each cleaner, so only this cleaner's own count. */
  each?: boolean;
  locked: boolean;
  /** What the photos are of, for the button's own name and each picture's words. */
  of?: string;
  add?: string;
  /** Drawn as a tile, for two side by side. */
  tile?: boolean;
  testId?: string;
};

/** The photos of one thing, with what is still sending, and the button that adds more. */
export function PhotoPicker({ kind, itemId, areaKey, photos, required, each, locked, of, add = "Add photos", tile, testId = kind }: PhotoPickerProps) {
  const actions = useVisitActions();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [removeProblem, setRemoveProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const patch = (key: string, change: Partial<Upload>) => setUploads((list) => list.map((row) => (row.key === key ? { ...row, ...change } : row)));

  const send = async (entry: Upload) => {
    setUploads((list) => [...list.filter((row) => row.key !== entry.key), { ...entry, state: "uploading", percent: 0, problem: undefined }]);
    try {
      const url = await actions.uploadUrl(kind);
      const storageId = await sendFile(url, entry.file, (percent) => patch(entry.key, { percent }));
      patch(entry.key, { state: "recording", percent: 100 });
      await actions.attach({ storageId, kind, clientKey: entry.key, itemId, ...(areaKey ? { areaKey } : {}) });
      setUploads((list) => list.filter((row) => row.key !== entry.key));
    } catch (error) {
      patch(entry.key, { state: "failed", problem: problemWords(error) });
    }
  };

  const choose = (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) void send({ key: fileKey(`${kind}:${itemId ?? areaKey ?? ""}`, file), name: file.name, state: "uploading", percent: 0, file });
    if (input.current) input.current.value = "";
  };

  const remove = async (id: Id<"evidence">) => {
    if (removing) return;
    setRemoving(id);
    setRemoveProblem(null);
    try {
      await actions.remove(id);
    } catch (error) {
      setRemoveProblem(problemWords(error));
    } finally {
      setRemoving(null);
    }
  };

  const counted = each ? photos.filter((entry) => entry.mine).length : photos.length;
  const short = required ? Math.max(0, required - counted) : 0;
  return (
    <>
      {required ? (
        <p className="text-sm text-muted-foreground" data-testid={`${testId}-count`}>
          {each ? `${counted} of yours` : counted} received{short > 0 ? `, ${short} more needed${each ? " from you" : ""}` : ""}
        </p>
      ) : null}
      {photos.length > 0 ? (
        <ul className={cn("grid gap-2", tile ? "grid-cols-1" : "grid-cols-3")}>
          {photos.map((entry) => (
            <li key={entry.id} className="relative aspect-square overflow-hidden rounded-xl border border-border bg-muted">
              {/* A stored upload at an address the app does not control, so the image optimizer is not used. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {entry.url ? <img src={entry.url} alt={`${of ? `${of}, ` : ""}${kind === "item" ? "task" : kind} photo by ${entry.by}`} className="h-full w-full object-cover" /> : null}
              <span className="absolute bottom-1 left-1 rounded-full bg-black/70 px-2 py-0.5 text-2xs text-white">Received</span>
              {entry.mine && !locked ? (
                <button type="button" disabled={removing !== null} onClick={() => void remove(entry.id)} className="absolute top-0 right-0 grid min-h-11 min-w-11 place-items-center p-1 disabled:opacity-60" aria-label={`Remove ${of ? `the photo of ${of}` : "photo"}`}>
                  <span className="rounded-full bg-black/75 px-2 py-1 text-xs text-white">{removing === entry.id ? "Removing…" : "Remove"}</span>
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {removeProblem ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {removeProblem}
        </p>
      ) : null}
      {uploads.length > 0 ? (
        <ul className="flex flex-col gap-1" aria-live="polite">
          {uploads.map((entry) => (
            <li key={entry.key} className="flex flex-col gap-1 rounded-lg border border-border px-3 py-2 text-sm" data-testid="upload">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">{entry.name}</span>
                {entry.state === "uploading" ? (
                  <span className="shrink-0 text-muted-foreground">Sending {entry.percent}%</span>
                ) : entry.state === "recording" ? (
                  <span className="shrink-0 text-muted-foreground">Sent, recording…</span>
                ) : (
                  <button type="button" className="min-h-11 shrink-0 font-semibold text-brand-300" onClick={() => void send(entry)}>
                    Not received. Try again
                  </button>
                )}
              </div>
              {entry.state === "uploading" ? (
                <div className="h-1 overflow-hidden rounded bg-muted" role="progressbar" aria-valuenow={entry.percent} aria-valuemin={0} aria-valuemax={100} aria-label={`Sending ${entry.name}`}>
                  <div className="h-full bg-brand-500" style={{ width: `${entry.percent}%` }} />
                </div>
              ) : null}
              {entry.problem ? <span className="text-xs text-destructive-foreground">{entry.problem}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {uploads.length > 0 ? <p className="text-xs text-muted-foreground">Photos need a connection. Keep this page open until each one says Received.</p> : null}
      {locked ? null : (
        <label className={cn("flex w-full cursor-pointer items-center justify-center rounded-xl border bg-background text-center font-semibold active:bg-muted has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-500", tile ? "min-h-20 flex-col gap-1 border-dashed border-field px-2 text-sm" : "min-h-12 gap-2 border-border px-4 text-base", required && short > 0 && "border-dashed border-brand-500/60")}>
          <CameraIcon aria-hidden className={cn("size-5 shrink-0", tile && "text-brand-300")} />
          {add}
          {of ? <span className="sr-only"> of {of}</span> : null}
          <input ref={input} data-testid={`${testId}-input`} type="file" accept="image/*" multiple className="sr-only" onChange={(event) => choose(event.target.files)} />
        </label>
      )}
    </>
  );
}

/** Photos of the visit as a whole. The photos of one area are with that area. */
export function Photos({ title, photos, required, each, ...rest }: PhotoPickerProps & { title: string }) {
  const own = photos.filter((entry) => !entry.areaKey);
  const elsewhere = photos.filter((entry) => entry.areaKey && (!each || entry.mine)).length;
  return (
    <Card title={title}>
      <PhotoPicker {...rest} photos={own} required={required ? Math.max(0, required - elsewhere) : undefined} each={each} />
      {each && required ? <p className="text-xs text-muted-foreground">Each cleaner on this visit adds their own.</p> : null}
      {elsewhere > 0 ? <p className="text-xs text-muted-foreground">{elsewhere === 1 ? "1 more is with its area and counts too." : `${elsewhere} more are with their areas and count too.`}</p> : null}
    </Card>
  );
}

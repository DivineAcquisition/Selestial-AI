"use client";

import { CheckCircle2, Clock, FileImage, FileText, Hourglass, Search } from "@/components/icons";
import { cn } from "@/lib/utils";

import { AREA_INFO, AREAS, type Area, type CustomerStatus } from "../../../../convex/lib/support/requestCatalog";

/** Areas a person picks from, in the order they think of them: an agent, a connection, a record, the account. */
export const AREA_OPTIONS = AREAS.map((area) => ({ value: area, label: AREA_INFO[area].label }));

const STATUS_LOOK: Record<CustomerStatus, { icon: typeof Clock; tone: string }> = {
  received: { icon: Clock, tone: "border-border bg-muted/60 text-strong" },
  investigating: { icon: Search, tone: "border-brand-500/30 bg-brand-500/10 text-brand-300" },
  waiting_on_you: { icon: Hourglass, tone: "border-warning/40 bg-warning/10 text-amber-800 dark:text-amber-300" },
  resolved: { icon: CheckCircle2, tone: "border-success/40 bg-success/10 text-success-foreground" },
};

/** The four statuses a company sees. The words come from the server; the shape and colour only from here. */
export function StatusPill({ status, label, className }: { status: CustomerStatus; label: string; className?: string }) {
  const { icon: Icon, tone } = STATUS_LOOK[status];
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium", tone, className)}>
      <Icon className="size-3.5" aria-hidden />
      {label}
    </span>
  );
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "Just now", "12 minutes ago", "Yesterday", or a date. Times in the person's own browser. */
export function whenWords(at: number, now: number): string {
  const gap = Math.max(0, now - at);
  if (!now || gap < MINUTE) return "Just now";
  if (gap < HOUR) {
    const minutes = Math.floor(gap / MINUTE);
    return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  }
  if (gap < DAY) {
    const hours = Math.floor(gap / HOUR);
    return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  }
  if (gap < 2 * DAY) return "Yesterday";
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(gap > 300 * DAY ? { year: "numeric" } : {}) });
}

export function exactTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type FileView = { id: string; name: string; contentType: string; size: number; state: "checking" | "ready" | "rejected" | "deleted"; why: string | null; url: string | null; inline: boolean };

/**
 * A file on a message. It opens through a short-lived signed address; a file still being checked, refused or
 * removed says so instead of linking. Nothing here claims a file was scanned: Selestial doesn't scan them.
 */
export function FileChip({ file, onRemove }: { file: FileView; onRemove?: () => void }) {
  const Icon = file.contentType.startsWith("image/") ? FileImage : FileText;
  const detail = file.state === "checking" ? "Checking…" : file.state === "rejected" ? (file.why ?? "Refused") : file.state === "deleted" ? (file.why ?? "Removed") : sizeWords(file.size);
  const body = (
    <>
      <Icon className={cn("size-4 shrink-0", file.state === "rejected" ? "text-destructive-foreground" : "text-brand-300")} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-strong">{file.name}</span>
        <span className={cn("block truncate text-xs", file.state === "rejected" ? "text-destructive-foreground" : "text-muted-foreground")}>{detail}</span>
      </span>
    </>
  );
  return (
    <li className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-background/60 px-2.5 py-2 text-sm">
      {file.url ? (
        <a href={file.url} target="_blank" rel="noreferrer noopener" className="flex min-w-0 flex-1 items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-brand-500" aria-label={`${file.name}, ${file.inline ? "opens in a new tab" : "downloads"}`}>
          {body}
        </a>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2">{body}</span>
      )}
      {onRemove ? (
        <button type="button" onClick={onRemove} className="shrink-0 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500" aria-label={`Remove ${file.name}`}>
          Remove
        </button>
      ) : null}
    </li>
  );
}

/** A browser-made key for one send, so a retry or a double click is the same request. */
export function newClientKey(): string {
  try {
    return crypto.randomUUID().replace(/-/g, "");
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`.padEnd(16, "0");
  }
}

export function isArea(value: string | null | undefined): value is Area {
  return typeof value === "string" && (AREAS as readonly string[]).includes(value);
}

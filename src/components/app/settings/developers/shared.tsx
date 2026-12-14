"use client";

import { useState } from "react";

import { Modal } from "@/components/app/modal";
import { SegmentedTabs } from "@/components/app/billing/visuals";
import { Activity, BookOpen, Check, CheckCircle2, Copy, Gauge, KeyIcon, Lock, Plug, TriangleAlert } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The pieces every Developer access view shares: its tabs, a link to the developer documentation, the one-time
 * display of a new secret, the compact "what this connection can access" summary and a status dot that is also
 * written in words.
 */

export const DEVELOPER_ROOT = "/app/settings/developers";
/** The public developer documentation. On the workspace host this address leads to the public site. */
export const DOCS_PATH = "/developers";

export type DeveloperTab = "overview" | "keys" | "webhooks" | "usage";

const TABS = [
  { id: "overview", label: "Overview", href: DEVELOPER_ROOT, icon: Plug },
  { id: "keys", label: "API keys", href: `${DEVELOPER_ROOT}/keys`, icon: KeyIcon },
  { id: "webhooks", label: "Webhooks", href: `${DEVELOPER_ROOT}/webhooks`, icon: Activity },
  { id: "usage", label: "Usage & logs", href: `${DEVELOPER_ROOT}/usage`, icon: Gauge },
] as const;

export function DeveloperTabs({ active }: { active: DeveloperTab }) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <SegmentedTabs label="Developer access" tabs={TABS} active={active} />
      <DocsLink />
    </div>
  );
}

export function DocsLink({ anchor, children = "Developer documentation", className }: { anchor?: string; children?: React.ReactNode; className?: string }) {
  return (
    <a
      href={`${DOCS_PATH}${anchor ? `#${anchor}` : ""}`}
      target="_blank"
      rel="noopener"
      className={cn("inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 underline-offset-4 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", className)}
    >
      <BookOpen aria-hidden className="size-4" />
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** Dates in the company's time zone. */
export function formatWhen(at: number, timezone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));
}

export function formatDay(at: number, timezone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" }).format(new Date(at));
}

/** "Last used." with a date, or that it never was. */
export function LastUsed({ at, timezone }: { at: number | null; timezone: string }) {
  return (
    <span>
      <span className="text-muted-foreground">Last used: </span>
      <span className="text-strong">{at ? formatWhen(at, timezone) : "Not used yet"}</span>
    </span>
  );
}

export type StatusTone = "good" | "attention" | "off" | "info";

/** A coloured dot is never the only signal: the words beside it say the same. */
export function StatusDot({ tone, children }: { tone: StatusTone; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", tone === "good" ? "bg-success" : tone === "attention" ? "bg-warning" : tone === "info" ? "bg-brand-500" : "bg-muted-foreground/50")} />
      <span className="text-strong">{children}</span>
    </span>
  );
}

export function ModeBadge({ mode }: { mode: "live" | "test" }) {
  return (
    <Badge variant={mode === "live" ? "info" : "outline"} size="sm">
      {mode === "live" ? "Live" : "Test"}
    </Badge>
  );
}

/** "What this connection can access.": one line per permission, with whether the plan includes it. */
export function PermissionSummary({ scopes, title = "What this connection can access", className }: { scopes: readonly { scope: string; words: string; inPlan: boolean }[]; title?: string; className?: string }) {
  return (
    <div className={className}>
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <ul className="mt-1.5 grid gap-1 text-sm">
        {scopes.map((row) => (
          <li key={row.scope} className="flex items-start gap-2">
            {row.inPlan ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" /> : <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
            <span className={row.inPlan ? "text-strong" : "text-muted-foreground"}>
              {row.words}
              {row.inPlan ? null : <span className="text-xs"> · not in your plan, so it does nothing</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Copies a secret without ever naming it in an accessible label, a title or anywhere but the box itself. */
function CopySecret({ value, what }: { value: string; what: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setState("copied");
        } catch {
          setState("failed");
        }
        window.setTimeout(() => setState("idle"), 2000);
      }}
    >
      {state === "copied" ? <Check aria-hidden className="size-4 text-success-foreground" /> : <Copy aria-hidden className="size-4" />}
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Select it and copy" : `Copy ${what}`}</span>
    </Button>
  );
}

/**
 * A new key or signing secret, shown once. Closing it is the end of it: Selestial keeps only a hash or a sealed
 * copy, and can't show it again.
 */
export function SecretReveal({ open, onClose, title, what, value, notes }: { open: boolean; onClose: () => void; title: string; what: string; value: string | null; notes: readonly string[] }) {
  return (
    <Modal open={open && Boolean(value)} onClose={onClose} title={title} description={`This is the only time the whole ${what} is shown. Copy it now and keep it somewhere safe.`}>
      <div className="grid gap-4">
        <div className="grid gap-2">
          <label htmlFor="developer-secret" className="text-xs font-medium text-muted-foreground">
            Your {what}
          </label>
          <textarea
            id="developer-secret"
            readOnly
            rows={2}
            value={value ?? ""}
            spellCheck={false}
            autoComplete="off"
            onFocus={(event) => event.currentTarget.select()}
            className="w-full resize-none rounded-lg border border-field bg-muted/60 px-3 py-2 font-mono text-base sm:text-sm break-all text-strong focus-visible:outline-2 focus-visible:outline-brand-500 placeholder:text-placeholder"
          />
          {value ? <CopySecret value={value} what={what} /> : null}
        </div>
        <ul className="grid gap-2 rounded-xl border border-warning/40 bg-warning/8 p-3 text-sm">
          {notes.map((note) => (
            <li key={note} className="flex items-start gap-2">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
              <span className="text-strong">{note}</span>
            </li>
          ))}
        </ul>
        <div className="flex justify-end">
          <Button variant="primary" onClick={onClose}>
            I&rsquo;ve stored it
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export const KEY_NOTES = [
  "Keep it on your server, in an environment variable or secret store. It doesn't belong in website JavaScript, a mobile app, a URL, a spreadsheet or an email.",
  "Anyone who has it can send records to your company as this connection. If it leaks, revoke it here at once.",
] as const;

export const SECRET_NOTES = [
  "Put it on the server that receives the webhooks. It checks each delivery came from Selestial.",
  "It never goes in a URL or in browser code.",
] as const;

/** A tile with a label and a number, written in words for screen readers too. */
export function Figure({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: "attention" }) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-card px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 font-heading text-xl tracking-tight tabular-nums", tone === "attention" ? "text-warning-foreground" : "text-strong")}>{value}</dd>
      {hint ? <dd className="mt-0.5 text-xs text-muted-foreground">{hint}</dd> : null}
    </div>
  );
}

/** Shown on Keys, Webhooks and Usage before access is granted. */
export function NotYetGranted() {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-card px-5 py-10 text-center">
      <p className="text-base font-semibold text-strong">Developer access isn&rsquo;t active</p>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
        Developer access is by invitation. Ask for it on the{" "}
        <a href={DEVELOPER_ROOT} className="font-medium text-brand-600 underline-offset-4 hover:underline">
          Overview
        </a>
        .
      </p>
    </div>
  );
}

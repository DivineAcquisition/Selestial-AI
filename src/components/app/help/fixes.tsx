"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { messageOf } from "@/components/app/form";
import { ArrowRight, CheckCircle2, ChevronRight, Clock, ShieldCheck, WrenchIcon as Wrench } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { FixTarget } from "../../../../convex/lib/support/fixSchema";
import { newClientKey } from "./parts";

type Preview = FunctionReturnType<typeof api.supportFixes.preview>;
type Via = "help" | "assistant" | "issue" | "request";
type Applied = { result: "done" | "started" | "nothing" | "refused"; words: string };

const RESULT_WORDS: Record<Applied["result"], string> = { done: "Done", started: "Started", nothing: "Nothing to change", refused: "Not made" };

/**
 * One fix from Help & Support's list (docs/support/00-architecture.md, Phase 4), with what it does, how things
 * are now and how they'll be after, all read from live records. Nothing changes until the person presses
 * Confirm; the same press is applied once. Offered by the assistant, by Help's open issues, or on a request.
 */
export function FixCard({ companyId, target, via, requestId, defaultOpen = false }: { companyId: Id<"companies">; target: FixTarget; via: Via; requestId?: Id<"supportRequests">; defaultOpen?: boolean }) {
  const preview = useQuery(api.supportFixes.preview, { companyId, target });
  const [open, setOpen] = useState(defaultOpen);
  const [applied, setApplied] = useState<Applied | null>(null);
  const bodyId = useId();
  // Review and Confirm both replace the button that was pressed; focus moves to the fix's title instead of being lost.
  const title = useRef<HTMLSpanElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    title.current?.focus();
  }, [open, applied]);
  if (preview === undefined) return <div data-loading className="rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">Checking this fix…</div>;
  if (!open && !applied) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3">
        <Wrench className="size-4 shrink-0 text-brand-300" aria-hidden />
        <span className="min-w-0 flex-1 text-sm font-medium text-strong">{preview.title}</span>
        {preview.state === "ready" ? null : <span className="text-xs text-muted-foreground">{preview.state === "not_allowed" ? "Needs someone else" : "Nothing to do"}</span>}
        <Button
          type="button"
          size="xs"
          variant="outline"
          aria-expanded={false}
          aria-controls={bodyId}
          onClick={() => {
            moveFocus.current = true;
            setOpen(true);
          }}
        >
          Review
          <ChevronRight aria-hidden className="size-3.5" />
        </Button>
      </div>
    );
  }
  return (
    <section id={bodyId} className={cn("grid gap-3 rounded-xl border bg-card p-3", preview.state === "ready" && !applied ? "border-brand-500/30" : "border-border")} aria-label={`Fix: ${preview.title}`}>
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-500/10 text-brand-300" aria-hidden>
          <Wrench className="size-3.5" />
        </span>
        <div className="grid min-w-0 gap-0.5">
          <span className="text-xs font-medium text-muted-foreground">Fix · nothing changes until you confirm</span>
          <span ref={title} tabIndex={-1} className="text-sm font-semibold text-strong outline-none">
            {preview.title}
          </span>
        </div>
      </div>
      {applied ? (
        <AppliedNotice applied={applied} />
      ) : (
        <FixBody
          companyId={companyId}
          target={target}
          via={via}
          requestId={requestId}
          preview={preview}
          onApplied={(next) => {
            moveFocus.current = true;
            setApplied(next);
          }}
        />
      )}
    </section>
  );
}

function FixBody({ companyId, target, via, requestId, preview, onApplied }: { companyId: Id<"companies">; target: FixTarget; via: Via; requestId?: Id<"supportRequests">; preview: Preview; onApplied: (applied: Applied) => void }) {
  const apply = useMutation(api.supportFixes.apply);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key for this Confirm: pressing again, or again after a dropped connection, applies it once.
  const key = useRef<string | null>(null);
  const reasonId = useId();
  const ready = preview.state === "ready";

  const confirm = async () => {
    key.current ??= newClientKey();
    setBusy(true);
    setError(null);
    try {
      const out = await apply({ companyId, target, fingerprint: preview.fingerprint, clientKey: key.current, via, ...(requestId ? { requestId } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) });
      onApplied({ result: out.result, words: out.words });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {preview.does ? <p className="text-sm text-strong">{preview.does}</p> : null}
      {preview.before.length || preview.after.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Rows heading="Now" rows={preview.before} />
          {ready ? <Rows heading="After" rows={preview.after} /> : null}
        </div>
      ) : null}
      {preview.notes.length && ready ? (
        <ul className="grid gap-1 text-xs text-muted-foreground">
          {preview.notes.map((note, index) => (
            <li key={index} className="flex items-start gap-1.5">
              <ShieldCheck className="mt-0.5 size-3 shrink-0" aria-hidden />
              <span>{note}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {!ready && preview.words ? (
        <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm text-strong" role="status">
          {preview.words}
        </p>
      ) : null}
      {ready && preview.reasonRequired ? (
        <div className="grid gap-1">
          <label htmlFor={reasonId} className="text-xs font-medium text-strong">
            Why you&rsquo;re making this fix
          </label>
          <textarea id={reasonId} value={reason} onChange={(event) => setReason(event.target.value.slice(0, 500))} rows={2} className="w-full rounded-lg border border-field bg-(--field-bg) px-3 py-2 text-base sm:text-sm text-strong focus-visible:outline-2 focus-visible:outline-brand-500 placeholder:text-placeholder" placeholder="For example: the booking page failed on a provider timeout." />
          <span className="text-xs text-muted-foreground">The company&rsquo;s Owner sees this with the fix, under Selestial Support.</span>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {ready ? (
          <Button type="button" size="sm" variant="primary" loading={busy} disabled={preview.reasonRequired && reason.trim().length < 10} onClick={() => void confirm()}>
            Confirm
          </Button>
        ) : null}
        {preview.link ? (
          <Button render={<Link href={preview.link.href} />} size="sm" variant="ghost">
            {preview.link.label}
            <ArrowRight aria-hidden />
          </Button>
        ) : null}
      </div>
      {error ? (
        <p className="text-sm text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

function Rows({ heading, rows }: { heading: string; rows: Preview["before"] }) {
  if (!rows.length) return null;
  return (
    <div className="grid content-start gap-1 rounded-lg bg-muted/40 p-2.5">
      <span className="text-xs font-semibold text-muted-foreground">{heading}</span>
      <dl className="grid gap-1 text-sm">
        {rows.map((row, index) => (
          <div key={index} className="grid gap-0.5">
            <dt className="text-xs text-muted-foreground">{row.label}</dt>
            <dd className="break-words text-strong">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function AppliedNotice({ applied }: { applied: Applied }) {
  const Icon = applied.result === "done" ? CheckCircle2 : Clock;
  return (
    <p className="flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm" role="status">
      <Icon className={cn("mt-0.5 size-4 shrink-0", applied.result === "done" ? "text-success-foreground" : "text-brand-300")} aria-hidden />
      <span>
        <span className="font-medium text-strong">{RESULT_WORDS[applied.result]}.</span> <span className="text-strong">{applied.words}</span>
      </span>
    </p>
  );
}

/**
 * Help's open issues (docs/support/00-architecture.md, Phase 4): what Selestial detected, in the same plain words
 * as the issue cards, with each one's next step; then the fixes that could help, each confirmed on its own.
 * For the Owner and Managers, who see issues; nothing is shown when nothing is wrong.
 */
export function OpenIssues({ companyId, compact = false }: { companyId: Id<"companies">; compact?: boolean }) {
  const issues = useQuery(api.operations.issues, { companyId });
  const fixes = useQuery(api.supportFixes.available, { companyId });
  if (!issues || !fixes) return null;
  if (!issues.open.length && !fixes.length) return null;
  return (
    <section className="grid gap-2" aria-label="Open issues">
      {issues.open.length ? (
        <>
          <h3 className="text-sm font-semibold text-strong">Open issues</h3>
          <ul className="grid gap-2">
            {issues.open.slice(0, compact ? 3 : 8).map((issue) => (
              <li key={issue.id} className={cn("grid gap-1 rounded-xl border bg-card p-3", issue.tone === "action" ? "border-warning/35" : "border-border")}>
                <span className="text-sm font-medium text-strong">{issue.title}</span>
                <span className="text-xs text-muted-foreground">{issue.affected}</span>
                <span className="text-xs text-strong">
                  {issue.action.kind === "link" ? (
                    <Link href={issue.action.href} className="font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                      {issue.action.label}
                    </Link>
                  ) : issue.action.kind === "none" ? (
                    "Nothing for you to do: Selestial is handling it."
                  ) : (
                    `Next: ${issue.action.label}`
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {fixes.length ? (
        <>
          <h3 className="text-sm font-semibold text-strong">Fixes you can make</h3>
          <div className="grid gap-2">
            {fixes.slice(0, compact ? 3 : 12).map((fix) => (
              <FixCard key={JSON.stringify(fix.target)} companyId={companyId} target={fix.target} via="help" />
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}

type History = FunctionReturnType<typeof api.supportFixes.history>;

/** The Owner's record of fixes: who made each, why, before and after, and what happened. */
export function FixHistory({ rows, timezone }: { rows: History; timezone: string }) {
  const when = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));
  if (!rows.length) return <p className="px-5 py-10 text-center text-sm text-muted-foreground">No fixes have been made from Help &amp; Support.</p>;
  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => (
        <li key={row.id} className="grid gap-1.5 px-4 py-3.5 text-sm sm:px-5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-strong">{row.title}</span>
            <span className="text-xs text-muted-foreground">
              {RESULT_WORDS[row.result]} · {row.who} · {when(row.at)}
              {row.request ? ` · request ${row.request.reference}` : ""}
            </span>
          </div>
          {row.reason ? <p className="text-strong">Why: {row.reason}</p> : null}
          <p className="text-muted-foreground">{row.words}</p>
          {row.before.length || row.after.length ? (
            <p className="text-xs text-muted-foreground">
              Before: {row.before.map((item) => `${item.label} ${item.value}`).join("; ") || "—"} · After: {row.after.map((item) => `${item.label} ${item.value}`).join("; ") || "—"}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

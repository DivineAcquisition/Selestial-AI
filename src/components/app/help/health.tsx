"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { messageOf } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, ArrowRight, BookOpen, CheckCircle2, ChevronRight, Clock, Flag, MinusCircle, RefreshCw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { HealthKey, Tone } from "../../../../convex/lib/support/health";
import type { Area } from "../../../../convex/lib/support/requestCatalog";
import { useOptionalTutorials } from "../tutorials/host";
import { exactTime, whenWords } from "./parts";

export type HealthOverview = FunctionReturnType<typeof api.supportHealth.overview>;
export type LiveRow = HealthOverview["rows"][number];
type SnapshotRow = { key: HealthKey; label: string; tone: Tone; summary: string; details: string[]; issues: string[]; checkedAt: number | null; stale: boolean };
export type Snapshot = { at: number; rows: SnapshotRow[] };

/** How long a check may take before the row stops saying "Checking" (convex/supportHealth.ts CHECK_WINDOW_MS). */
const CHECK_WINDOW_MS = 3 * 60_000;

const TONE: Record<Tone, { icon: typeof CheckCircle2; words: string; text: string; ring: string }> = {
  good: { icon: CheckCircle2, words: "Working", text: "text-success-foreground", ring: "border-border" },
  working: { icon: Clock, words: "In progress", text: "text-brand-300", ring: "border-border" },
  attention: { icon: AlertTriangle, words: "Needs a look", text: "text-warning-foreground", ring: "border-warning/40" },
  problem: { icon: AlertTriangle, words: "Needs action", text: "text-destructive-foreground", ring: "border-destructive/40" },
  neutral: { icon: MinusCircle, words: "Not set up", text: "text-muted-foreground", ring: "border-border" },
};

/** The Help & Support area to report a problem in, from the part of the account it's about. */
export const HEALTH_AREA: Record<HealthKey, Area> = { email: "email_connection", texting: "phone_texting", apps: "other", imports: "imports", billing: "billing_plan", agents: "other", setup: "other" };

/** Who sees account health: the Owner and Managers (the Owner's decision). Office reports problems without it. */
export const seesHealth = (role: string | null | undefined) => role === "owner" || role === "manager";

export function useHealth(companyId: Id<"companies">, enabled = true) {
  return useQuery(api.supportHealth.overview, enabled ? { companyId } : "skip");
}

/** What "Check again" is doing, worked out against the clock here so it moves on without a reload. */
export function checkState(row: Pick<LiveRow, "askedAt" | "checkedAt">, now: number): "checking" | "unanswered" | null {
  if (row.askedAt === null || !now) return null;
  if (row.checkedAt !== null && row.checkedAt >= row.askedAt) return null;
  const age = now - row.askedAt;
  if (age < CHECK_WINDOW_MS) return "checking";
  return age < 24 * 60 * 60_000 ? "unanswered" : null;
}

function ToneMark({ tone, className }: { tone: Tone; className?: string }) {
  const { icon: Icon, text } = TONE[tone];
  return <Icon className={cn("size-4.5 shrink-0", text, className)} aria-hidden />;
}

/** A small tone mark with its words for screen readers, for lists that show a row's summary beside it. */
export function HealthTone({ tone }: { tone: Tone }) {
  return (
    <>
      <ToneMark tone={tone} className="size-3.5" />
      <span className="sr-only">{TONE[tone].words}:</span>
    </>
  );
}

/**
 * Every part of the account, for the full Account health tab and the panel. Each row says what Selestial
 * last recorded and when; "Check again" asks the provider once and the row changes when the answer is written.
 */
export function AccountHealth({ companyId, role, onReport, compact = false, part }: { companyId: Id<"companies">; role: string; onReport: (area: Area) => void; compact?: boolean; /** The part to bring into view, when opened about one. */ part?: HealthKey }) {
  const health = useHealth(companyId);
  const now = useNow();
  const wanted = useRef<HTMLLIElement>(null);
  const ready = health !== undefined;
  useEffect(() => {
    if (ready && part) wanted.current?.scrollIntoView({ block: "start" });
  }, [ready, part]);
  if (health === undefined) return <p data-loading className="text-sm text-muted-foreground">Reading your account…</p>;
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        What Selestial last recorded about each part of your account, and when. Nothing here changes your settings.
      </p>
      <ul className="grid gap-2.5">
        {health.rows.map((row) => (
          <li key={row.key} ref={row.key === part ? wanted : undefined} className="scroll-mt-2">
            <HealthRowView companyId={companyId} role={role} row={row} now={now} compact={compact} onReport={() => onReport(HEALTH_AREA[row.key])} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function HealthRowView({ companyId, role, row, now, compact, onReport }: { companyId: Id<"companies">; role: string; row: LiveRow; now: number; compact: boolean; onReport: () => void }) {
  const check = useMutation(api.supportHealth.checkAgain);
  const tutorials = useOptionalTutorials();
  const guide = row.guide ? tutorials?.published?.find((tutorial) => tutorial.id === row.guide) : undefined;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const state = checkState(row, now);
  const ownerOnly = (row.key === "billing" || row.key === "apps") && role !== "owner";

  async function again() {
    setSending(true);
    setError(null);
    try {
      await check({ companyId, key: row.key });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSending(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-label`} className={cn("grid gap-2 rounded-2xl border bg-card p-3.5", TONE[row.tone].ring)}>
      <div className="flex items-start gap-2.5">
        <ToneMark tone={row.tone} className="mt-0.5" />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h3 id={`${id}-label`} className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-strong">
            {row.label}
            <span className={cn("text-xs font-medium", TONE[row.tone].text)}>{TONE[row.tone].words}</span>
          </h3>
          <p className="text-sm text-strong">{row.summary}</p>
        </div>
      </div>

      {row.details.length || row.issues.length ? (
        <ul className={cn("grid gap-1 pl-7 text-sm", compact && "text-xs")}>
          {row.issues.map((issue) => (
            <li key={issue.title} className="grid gap-0.5">
              <span className="font-medium text-strong">{issue.title}</span>
              <span className="text-muted-foreground">{issue.affected}</span>
              <span className="text-xs text-muted-foreground">{issue.state}</span>
            </li>
          ))}
          {row.details.map((line) => (
            <li key={line} className="break-words text-muted-foreground">
              {line}
            </li>
          ))}
        </ul>
      ) : null}

      {/* Kept mounted where a check can start, so "Checking now…" is announced; otherwise an empty line takes no space. */}
      <p className={cn("pl-7 text-xs text-muted-foreground", !row.canCheck && "empty:hidden")} role="status" aria-live="polite">
        {state === "checking" ? (
          <span className="inline-flex items-center gap-1.5 text-brand-300">
            <RefreshCw className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> Checking now…
          </span>
        ) : state === "unanswered" ? (
          <span>No answer from the check yet. What&rsquo;s shown is what Selestial last recorded.</span>
        ) : row.checkedAt ? (
          <span title={exactTime(row.checkedAt)}>
            Last confirmed {whenWords(row.checkedAt, now).toLowerCase()}
            {row.stale ? ". That's longer ago than usual." : "."}
          </span>
        ) : row.tone === "neutral" ? null : (
          <span>Not confirmed yet.</span>
        )}
      </p>

      <div className="flex flex-wrap items-center gap-1.5 pl-6 empty:hidden">
        {row.fix ? (
          <Button size="sm" variant={row.tone === "problem" || row.tone === "attention" ? "primary" : "outline"} render={<Link href={row.fix.href} />}>
            {row.fix.label}
            <ArrowRight aria-hidden />
          </Button>
        ) : null}
        {row.canCheck && !ownerOnly ? (
          <Button size="sm" variant="ghost" onClick={() => void again()} loading={sending} disabled={state === "checking"} aria-describedby={`${id}-label`}>
            <RefreshCw aria-hidden />
            Check again
          </Button>
        ) : null}
        {guide && tutorials ? (
          <Button size="sm" variant="ghost" onClick={() => tutorials.open(guide.id, "help")}>
            <BookOpen aria-hidden />
            Guide
          </Button>
        ) : null}
        {row.tone === "problem" || row.tone === "attention" ? (
          <Button size="sm" variant="ghost" onClick={onReport}>
            <Flag aria-hidden />
            Report a problem
          </Button>
        ) : null}
      </div>
      {error ? (
        <p className="pl-7 text-xs text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : row.canCheck && ownerOnly && row.tone !== "good" && row.tone !== "neutral" ? (
        <p className="pl-7 text-xs text-muted-foreground">Only the Owner can check this again.</p>
      ) : !row.canCheck && row.noCheck && (row.tone === "problem" || row.tone === "attention" || row.tone === "working") ? (
        <p className="pl-7 text-xs text-muted-foreground">{row.noCheck}</p>
      ) : null}
    </section>
  );
}

/**
 * The top of Help & Support for the Owner and Managers: what needs a look now, or that nothing does. It never
 * says "all good" about a part that isn't set up; it says only that nothing Selestial checks needs attention.
 */
export function HealthSummary({ companyId, onOpen }: { companyId: Id<"companies">; onOpen: () => void }) {
  const health = useHealth(companyId);
  if (health === undefined) return null;
  const needs = health.rows.filter((row) => row.tone === "problem" || row.tone === "attention");
  return (
    <section aria-label="Account health" className={cn("grid gap-2 rounded-2xl border p-3", needs.length ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15" : "border-border bg-card")}>
      {needs.length ? (
        <>
          <p className="flex items-center gap-2 text-sm font-semibold text-strong">
            <AlertTriangle className="size-4 text-brand-300" aria-hidden />
            {needs.length === 1 ? "One part of your account needs a look" : `${needs.length} parts of your account need a look`}
          </p>
          <ul className="grid gap-1 pl-6 text-sm">
            {needs.slice(0, 3).map((row) => (
              <li key={row.key}>
                <span className="font-medium text-strong">{row.label}:</span> <span className="text-muted-foreground">{row.summary}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="flex items-center gap-2 text-sm text-strong">
          <CheckCircle2 className="size-4 text-success-foreground" aria-hidden />
          Nothing Selestial checks needs your attention.
        </p>
      )}
      <button type="button" onClick={onOpen} className="inline-flex items-center gap-1 justify-self-start rounded-md text-sm font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
        See account health <ChevronRight className="size-4" aria-hidden />
      </button>
    </section>
  );
}

/** Account status as it read when a request was sent: on the request page and in the staff queue. */
export function SnapshotView({ snapshot, heading = "Account status sent with it" }: { snapshot: Snapshot; heading?: string }) {
  const now = useNow();
  return (
    <div className="grid gap-2">
      <p className="text-xs text-muted-foreground">
        {heading}, as Selestial had it at {exactTime(snapshot.at)}.
      </p>
      <ul className="grid gap-2">
        {snapshot.rows.map((row) => (
          <li key={row.key} className="grid gap-0.5">
            <span className="flex items-center gap-1.5 text-sm font-medium text-strong">
              <ToneMark tone={row.tone} className="size-4" />
              {row.label}
              <span className="sr-only">: {TONE[row.tone].words}</span>
            </span>
            <span className="pl-5.5 text-sm text-strong">{row.summary}</span>
            {[...row.issues, ...row.details].map((line) => (
              <span key={line} className="pl-5.5 text-xs break-words text-muted-foreground">
                {line}
              </span>
            ))}
            <span className="pl-5.5 text-xs text-muted-foreground">
              {row.checkedAt ? `Confirmed ${whenWords(row.checkedAt, snapshot.at || now).toLowerCase()} before it was sent${row.stale ? " (older than usual)" : ""}` : "Not confirmed at the time"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type PlainRow = Pick<LiveRow, "key" | "label" | "tone" | "summary" | "details" | "checkedAt" | "stale"> & { issues: { title: string; affected: string; state: string }[] };

/**
 * Current account health for Selestial's team, beside a request: states and when each was confirmed, never
 * customer records or message contents (lib/support/health.ts, "staff" detail). Read-only: no Check again here.
 */
export function HealthNow({ rows }: { rows: PlainRow[] }) {
  const now = useNow();
  if (!rows.length) return <p className="text-xs text-muted-foreground">Nothing to show.</p>;
  return (
    <ul className="grid gap-2">
      {rows.map((row) => (
        <li key={row.key} className="grid gap-0.5">
          <span className="flex items-center gap-1.5 text-sm font-medium text-strong">
            <ToneMark tone={row.tone} className="size-4" />
            {row.label}
            <span className="sr-only">: {TONE[row.tone].words}</span>
          </span>
          <span className="pl-5.5 text-sm text-strong">{row.summary}</span>
          {row.issues.map((issue) => (
            <span key={issue.title} className="pl-5.5 text-xs text-muted-foreground">
              {issue.title} · {issue.state}
            </span>
          ))}
          {row.details.map((line) => (
            <span key={line} className="pl-5.5 text-xs break-words text-muted-foreground">
              {line}
            </span>
          ))}
          <span className="pl-5.5 text-xs text-muted-foreground" title={row.checkedAt ? exactTime(row.checkedAt) : undefined}>
            {row.checkedAt ? `Confirmed ${whenWords(row.checkedAt, now).toLowerCase()}${row.stale ? " (older than usual)" : ""}` : "Never confirmed"}
          </span>
        </li>
      ))}
    </ul>
  );
}

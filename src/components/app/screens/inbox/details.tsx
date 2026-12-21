"use client";

import { useMutation } from "convex/react";
import Link from "next/link";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { CareOnRecord } from "@/components/app/screens/care/related";
import { BotIcon, BriefcaseBusiness, CalendarIcon, CheckCircle2, ExternalLink, FileText, HistoryIcon, Mail, Phone, ReceiptIcon, User } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Avatar, Chip } from "./list";
import { KIND_WORDS, money, phone, PROVIDER_WORDS, type ContextRecord, type Overview, type Thread } from "./shared";

const RULE = "border-t border-[var(--panel-border)] px-4 py-4 first:border-t-0";

/**
 * The third pane: who this is, what they have with the company, and who answers them. A quiet profile, then sections
 * split by thin rules; only facts the thread query returned, with their own links. A number on no record, or on more
 * than one, says so and lists the actual records: nothing is guessed.
 */
export function Details({ thread, overview }: { thread: Thread; overview: Overview }) {
  const known = thread.people.length > 0;
  const kinds = [...new Set(thread.people.map((p) => KIND_WORDS[p.kind] ?? p.kind))];
  const several = thread.context.length > 1;
  return (
    <div className="grid content-start">
      <section className={cn(RULE, "flex items-center gap-3")} aria-label="Who this is">
        <Avatar name={known ? thread.name : ""} seed={thread.address} size="lg" />
        <div className="min-w-0">
          <h3 className="text-base leading-5 font-semibold text-strong [overflow-wrap:anywhere]">{known ? thread.name : phone(thread.address)}</h3>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
            <Phone aria-hidden className="size-3 shrink-0" />
            {phone(thread.address)}
          </p>
          <p className="mt-1 flex flex-wrap gap-1">
            {known ? kinds.map((k) => <Chip key={k} tone="neutral">{k}</Chip>) : <Chip tone="neutral">Not on any record</Chip>}
            {thread.optedOut ? <Chip tone="bad">Opted out</Chip> : null}
          </p>
        </div>
      </section>

      {!known ? (
        <section className={RULE} aria-label="Records">
          <SectionTitle>Records</SectionTitle>
          <p className="text-xs text-muted-foreground">No client, cleaner, lead or applicant has {phone(thread.address)}. Nothing is matched by name.</p>
        </section>
      ) : null}

      {several ? (
        <section className={cn(RULE, "pb-1")} aria-label="Records">
          <SectionTitle>On {thread.context.length} records</SectionTitle>
          <p className="text-xs text-muted-foreground">This number is on more than one record. Open the one this conversation is about.</p>
        </section>
      ) : null}

      {thread.context.map((record) => (
        <RecordSection key={`${record.kind}:${record.id}`} record={record} several={several} />
      ))}

      <Ownership thread={thread} overview={overview} />

      <CareOnRecord target={{ conversationId: thread.conversationId }} quietWhenEmpty className={cn(RULE, "rounded-none border-x-0 border-b-0 bg-transparent")} />

      <section className={cn(RULE, "grid gap-1 text-xs text-muted-foreground")} aria-label="Sending">
        <p>
          Texts go {thread.channel === "rcs" ? "by RCS" : "by SMS"} from {phone(thread.sender)} ({PROVIDER_WORDS[thread.provider]}).
        </p>
        {thread.channel === "sms" ? <p>RCS (rich messages with read receipts) will be used here once it is turned on for your number; until then every text goes by SMS.</p> : null}
      </section>

      <div className={RULE}>
        <Shortcuts />
      </div>
    </div>
  );
}

function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h4 className="text-sm font-semibold text-strong">{children}</h4>
      {action}
    </div>
  );
}

/** One record the number is on, with what that kind of record has to show. */
function RecordSection({ record, several }: { record: ContextRecord; several: boolean }) {
  const kind = record.kind === "customer" && record.relationship === "prospect" ? "Lead" : (KIND_WORDS[record.kind] ?? record.kind);
  return (
    <section className={cn(RULE, several && "border-t-0 pt-2")} aria-label={`${kind}: ${record.name}`}>
      <SectionTitle
        action={
          record.open ? (
            <Link href={record.open} className="inline-flex shrink-0 items-center gap-1 rounded text-xs font-medium text-brand-300 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
              {record.kind === "customer" ? (record.relationship === "prospect" ? "Open lead" : "Open client") : record.kind === "cleaner" ? "Open cleaner" : record.kind === "applicant" ? "Open in Recruiter" : "Open"}
              <ExternalLink aria-hidden className="size-3" />
            </Link>
          ) : null
        }
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <User aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{several ? `${kind}: ${record.name}` : kind}</span>
        </span>
      </SectionTitle>
      {record.email ? (
        <p className="mb-2 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
          <Mail aria-hidden className="size-3 shrink-0" />
          {record.email}
        </p>
      ) : null}
      {record.kind === "customer" ? (
        <dl className="grid gap-2 text-xs">
          <Fact icon={<CalendarIcon aria-hidden className="size-3" />} label="Next visit" value={record.upcoming ? stacked(record.upcoming.when) : "None booked"} sub={record.upcoming?.title} />
          <Fact icon={<HistoryIcon aria-hidden className="size-3" />} label="Last visit" value={record.last ? stacked(record.last.when) : "None yet"} sub={record.last?.title} />
          <Fact icon={<ReceiptIcon aria-hidden className="size-3" />} label="Balance due" value={record.owedCents > 0 ? money(record.owedCents) : "Nothing owed"} strong={record.owedCents > 0} />
          {record.quote ? (
            <Fact
              icon={<FileText aria-hidden className="size-3" />}
              label="Quote"
              value={`${record.quote.total} a visit${record.quote.first ? `, first visit ${record.quote.first}` : ""}`}
              sub={`${record.quote.state}${record.quote.expires ? ` · good until ${record.quote.expires}` : ""}`}
              strong={record.quote.tone === "warning" || record.quote.tone === "bad"}
            />
          ) : null}
          {record.booking ? <Fact icon={<CheckCircle2 aria-hidden className="size-3" />} label="Booking" value={stacked(record.booking.when)} sub={record.booking.state} strong={record.booking.tone === "warning"} /> : null}
        </dl>
      ) : record.kind === "applicant" ? (
        <dl className="grid gap-2 text-xs">
          <Fact icon={<BriefcaseBusiness aria-hidden className="size-3" />} label="Stage" value={record.stage ? record.stage.words : "No application on file"} />
          {record.stage ? <Fact icon={<HistoryIcon aria-hidden className="size-3" />} label="Applied" value={record.stage.applied} /> : null}
          <p className="text-muted-foreground">Hiring steps stay in Recruiter: nothing said here moves the application.</p>
        </dl>
      ) : record.kind === "cleaner" ? (
        <dl className="grid gap-2 text-xs">
          <Fact icon={<CalendarIcon aria-hidden className="size-3" />} label="Next visit" value={record.upcoming ? stacked(record.upcoming.when) : "None accepted"} sub={record.upcoming?.title} />
          <Fact
            icon={<BriefcaseBusiness aria-hidden className="size-3" />}
            label="Open offers"
            value={record.offers?.next ? `${record.offers.count === 1 ? "1 offer" : `${record.offers.count} offers`} · next ${record.offers.next.when}, answer by ${record.offers.next.respondBy}` : "None waiting"}
            strong={Boolean(record.offers?.count)}
          />
        </dl>
      ) : (
        <p className="text-xs text-muted-foreground">{kind}{record.open ? "" : ". No page to open for this record yet."}</p>
      )}
    </section>
  );
}

/** "Fri, Dec 18 · 9:00 AM – 11:00 AM" as two lines in the narrow column: the server's words, broken at their own separator. */
const stacked = (when: string) => when.replace(" · ", "\n");

function Fact({ icon, label, value, sub, strong }: { icon: React.ReactNode; label: string; value: string; sub?: string | null; strong?: boolean }) {
  return (
    <div className="grid grid-cols-[auto_4.75rem_minmax(0,1fr)] items-start gap-1.5">
      <span className="mt-0.5 text-muted-foreground">{icon}</span>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">
        <span className={cn("block whitespace-pre-line tabular-nums", strong ? "font-medium text-warning-foreground" : "text-strong")}>{value}</span>
        {sub ? <span className="block text-muted-foreground">{sub}</span> : null}
      </dd>
    </div>
  );
}

/** Who answers this person: the agents, a teammate, Quo, or nobody yet. Changing it is one click. */
function Ownership({ thread, overview }: { thread: Thread; overview: Overview }) {
  const { companyId } = useCompany();
  const takeOver = useMutation(api.smsConversations.takeOver);
  const pause = useMutation(api.smsConversations.pauseAgents);
  const assign = useMutation(api.smsConversations.assign);
  const back = useMutation(api.smsConversations.returnToAgents);
  const { busy, error, run } = useRun();
  const conversationId = thread.conversationId;
  const mine = thread.owner.kind === "member" && thread.owner.memberId === overview.me;
  const assignedTo = thread.owner.kind === "member" ? (thread.owner.memberId as string) : "";
  return (
    <section className={cn(RULE, "grid gap-2 text-sm")} aria-label="Who answers">
      <p className="flex items-center gap-1.5 font-semibold text-strong">
        <BotIcon aria-hidden className="size-3.5" />
        Answered by: {thread.ownerWords}
      </p>
      {thread.agentsPaused ? <p className="text-xs text-warning-foreground">Agent replies are paused here.</p> : null}
      <p className="text-xs text-muted-foreground">Why: {thread.ownerReason}</p>
      <div className="flex flex-wrap gap-1.5">
        {!mine ? (
          <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => takeOver({ companyId, conversationId }))}>
            Take over conversation
          </Button>
        ) : null}
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => pause({ companyId, conversationId, paused: !thread.agentsPaused }))}>
          {thread.agentsPaused ? "Resume agent replies" : "Pause agent replies"}
        </Button>
        {thread.owner.kind !== "agents" || thread.agentsPaused ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => back({ companyId, conversationId }))}>
            Return to agent
          </Button>
        ) : null}
      </div>
      {overview.canManage ? (
        <Select
          aria-label="Assign to"
          density="compact"
          placeholder="Assign to a teammate…"
          value={assignedTo || null}
          disabled={busy}
          onValueChange={(value) => {
            if (value && value !== assignedTo) void run(() => assign({ companyId, conversationId, memberId: value as Id<"members"> }));
          }}
          options={overview.team.map((m) => ({ value: m.id as string, label: m.id === overview.me ? `${m.name} (you)` : m.name }))}
        />
      ) : null}
      <FormError message={error} />
    </section>
  );
}

const KEYS: [string, string][] = [
  ["J / K", "Next / previous conversation"],
  ["R", "Reply"],
  ["N", "Write a note"],
  ["E", "Mark done"],
  ["S", "Snooze until tomorrow"],
  ["/", "Search"],
  ["⌘ Enter", "Send"],
];

export function Shortcuts() {
  return (
    <details className="hidden text-xs @3xl/main:block">
      <summary className="cursor-pointer font-medium text-strong">Keyboard shortcuts</summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {KEYS.map(([k, v]) => (
          <div key={k} className="contents">
            <dt>
              <kbd className="rounded border border-border px-1 font-mono text-2xs">{k}</kbd>
            </dt>
            <dd className="text-muted-foreground">{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

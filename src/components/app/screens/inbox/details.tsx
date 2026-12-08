"use client";

import { useMutation } from "convex/react";
import Link from "next/link";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { CareOnRecord } from "@/components/app/screens/care/related";
import { BotIcon, CalendarIcon, ExternalLink, HistoryIcon, Mail, Phone, ReceiptIcon, User } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Avatar, Chip } from "./list";
import { fullTime, KIND_WORDS, money, phone, PROVIDER_WORDS, type Overview, type Thread } from "./shared";

/** The third pane: who this is, what they have with the company, and who answers them. */
export function Details({ thread, overview }: { thread: Thread; overview: Overview }) {
  return (
    <div className="grid content-start gap-4 p-4">
      <section className="grid justify-items-center gap-1.5 text-center">
        <Avatar name={thread.people.length ? thread.name : ""} seed={thread.address} size="lg" />
        <h3 className="font-heading text-base text-strong">{thread.people.length ? thread.name : phone(thread.address)}</h3>
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Phone aria-hidden className="size-3" />
          {phone(thread.address)}
        </p>
        <div className="flex flex-wrap justify-center gap-1">
          {thread.people.length === 0 ? <Chip tone="neutral">Not on any record</Chip> : null}
          {[...new Set(thread.people.map((p) => KIND_WORDS[p.kind] ?? p.kind))].map((k) => (
            <Chip key={k} tone="brand">
              {k}
            </Chip>
          ))}
          {thread.optedOut ? <Chip tone="bad">Opted out</Chip> : null}
        </div>
      </section>

      {thread.context.map((record) => (
        <section key={record.id} className="grid gap-2 rounded-xl border border-border p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 font-medium text-strong">
              <User aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{record.name}</span>
            </span>
            {record.open ? (
              <Link href={record.open} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-300 underline-offset-2 hover:underline">
                Open
                <ExternalLink aria-hidden className="size-3" />
              </Link>
            ) : null}
          </div>
          {record.email ? (
            <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
              <Mail aria-hidden className="size-3 shrink-0" />
              {record.email}
            </p>
          ) : null}
          {record.kind === "customer" ? (
            <dl className="grid gap-1.5 text-xs">
              <Fact icon={<CalendarIcon aria-hidden className="size-3" />} label="Next visit" value={record.upcoming ? `${fullTime(record.upcoming.at)} · ${record.upcoming.title}` : "None booked"} />
              <Fact icon={<HistoryIcon aria-hidden className="size-3" />} label="Last visit" value={record.last ? `${fullTime(record.last.at)} · ${record.last.title}` : "None yet"} />
              <Fact icon={<ReceiptIcon aria-hidden className="size-3" />} label="Owed" value={record.owedCents > 0 ? money(record.owedCents) : "Nothing owed"} strong={record.owedCents > 0} />
            </dl>
          ) : null}
        </section>
      ))}

      <Ownership thread={thread} overview={overview} />

      <CareOnRecord target={{ conversationId: thread.conversationId }} quietWhenEmpty />

      <section className="grid gap-1 text-xs text-muted-foreground">
        <p>
          Texts go {thread.channel === "rcs" ? "by RCS" : "by SMS"} from {phone(thread.sender)} ({PROVIDER_WORDS[thread.provider]}).
        </p>
        {thread.channel === "sms" ? <p>RCS (rich messages with read receipts) will be used here once it is turned on for your number; until then every text goes by SMS.</p> : null}
      </section>

      <Shortcuts />
    </div>
  );
}

function Fact({ icon, label, value, strong }: { icon: React.ReactNode; label: string; value: string; strong?: boolean }) {
  return (
    <div className="grid grid-cols-[auto_5rem_1fr] items-start gap-1.5">
      <span className="mt-0.5 text-muted-foreground">{icon}</span>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? "font-medium text-warning-foreground" : "text-strong"}>{value}</dd>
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
    <section className="grid gap-2 rounded-xl bg-muted/60 p-3 text-sm" aria-label="Who answers">
      <p className="flex items-center gap-1.5 font-medium text-strong">
        <BotIcon aria-hidden className="size-3.5" />
        Answered by: {thread.ownerWords}
      </p>
      {thread.agentsPaused ? <p className="text-xs text-warning-foreground">Agent replies are paused here.</p> : null}
      <p className="text-xs text-muted-foreground">Why: {thread.ownerReason}</p>
      <div className="flex flex-wrap gap-1.5">
        {!mine ? (
          <Button size="xs" variant="primary" loading={busy} onClick={() => void run(() => takeOver({ companyId, conversationId }))}>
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
    <details className="hidden rounded-xl border border-border p-3 text-xs @3xl/main:block">
      <summary className="cursor-pointer font-medium text-strong">Keyboard shortcuts</summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {KEYS.map(([k, v]) => (
          <div key={k} className="contents">
            <dt>
              <kbd className="rounded border border-border px-1 font-mono text-[10px]">{k}</kbd>
            </dt>
            <dd className="text-muted-foreground">{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

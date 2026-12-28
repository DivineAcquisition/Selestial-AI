"use client";

/**
 * Staff Help & Support (docs/support/00-architecture.md §Staff workspace). The queue of company requests, one
 * request with the account context to answer it, and the email inbox for help@ and replies that couldn't be
 * matched safely. Every read and write is checked again on the server (convex/supportDesk.ts): only staff whose
 * role includes "support.requests" see any of it; anyone else is told it isn't there.
 *
 * Internal notes are written and read here only. Nothing on this page claims a reply was delivered: the
 * company sees a reply in the app at once; email goes only where support email is switched on.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Component, Fragment, useState } from "react";

import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { HealthNow, SnapshotView } from "@/components/app/help/health";
import { useNow } from "@/components/app/use-now";
import { ArrowLeft, Building2, Flag, Lock, Mail, Search, ShieldCheck, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { OpenWorkspaceDialog } from "@/components/staff/operations";
import { automationWords, EmailAgentPanel } from "@/components/staff/email-agent";
import { Detail, EmptyState, FilterTabs, Monogram, StatTile, ago, formatWhen } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { AREA_INFO, AREAS, CATEGORIES, CATEGORY_WORDS, PRIORITIES, type Area, type Category, type Priority } from "../../../convex/lib/support/requestCatalog";

type View = "open" | "unassigned" | "mine" | "urgent" | "needs_staff" | "ai_handling" | "overdue" | "delivery_failed" | "waiting_customer" | "incident" | "resolved" | "all" | "inbox";

const PRIORITY_TONE: Record<Priority, string> = {
  urgent: "border-destructive/45 bg-destructive/10 text-destructive-foreground",
  high: "border-warning/45 bg-warning/10 text-amber-800 dark:text-amber-300",
  normal: "border-border bg-muted/60 text-strong",
  low: "border-border bg-transparent text-muted-foreground",
};
const FIX_RESULT_WORDS = { done: "Done", started: "Started", nothing: "Nothing to do", refused: "Not made" } as const;
const PRIORITY_WORDS: Record<Priority, string> = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };

function PriorityChip({ priority }: { priority: Priority }) {
  return <span className={cn("inline-flex h-5 items-center rounded-full border px-1.5 text-[11px] font-semibold", PRIORITY_TONE[priority])}>{PRIORITY_WORDS[priority]}</span>;
}

/** A staff member without the support role is told the page isn't there, the same as the server says. */
export class DeskBoundary extends Component<{ children: React.ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    if (this.state.error === null) return <Fragment>{this.props.children}</Fragment>;
    const text = this.state.error instanceof Error ? this.state.error.message : "";
    const missing = /not found|does not match validator/i.test(text);
    return <EmptyState title={missing ? "Not found" : "Support didn't load"} body={missing ? "This page or request isn't available to your staff role." : "Try again in a moment."} />;
  }
}

export function SupportDesk() {
  return (
    <DeskBoundary>
      <Queue />
    </DeskBoundary>
  );
}

function Queue() {
  const [view, setView] = useState<View>("open");
  const [area, setArea] = useState<Area | "">("");
  const [priority, setPriority] = useState<Priority | "">("");
  const [search, setSearch] = useState("");
  const counts = useQuery(api.supportDesk.counts, {});
  const rows = useQuery(api.supportDesk.queue, view === "inbox" ? "skip" : { view, ...(area ? { area } : {}), ...(priority ? { priority } : {}), ...(search.trim() ? { search: search.trim() } : {}) });
  const now = useNow();
  if (counts === null) return <EmptyState title="Not found" body="This page isn't available to your staff role." />;
  return (
    <>
      <PageHeader
        eyebrow="Operate"
        title="Support"
        lead="Help & Support requests from companies. Replies show in the company's workspace. Email that AI is answering says so, and comes to you when it needs a person."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/staff/support/metrics">Metrics</Link>
          </Button>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Waiting on us" value={counts?.needsStaff} tone={counts?.needsStaff ? "brand" : "neutral"} hint="Yours or unassigned, with the last word from the company" />
        <StatTile label="Unassigned" value={counts?.unassigned} tone={counts?.unassigned ? "warning" : "neutral"} hint="Open, with nobody on it" />
        <StatTile label="Urgent or high" value={counts?.urgent} tone={counts?.urgent ? "danger" : "neutral"} hint="Stopping work, locked accounts, access" />
        <StatTile label="Email to look at" value={counts?.inbox} tone={counts?.inbox ? "warning" : "neutral"} hint="help@ and replies we couldn't match safely" />
      </div>
      <Panel flush>
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
          <FilterTabs
            label="Which requests"
            value={view}
            onChange={setView}
            options={[
              { value: "open", label: "Open" },
              { value: "unassigned", label: "Unassigned", count: counts?.unassigned },
              { value: "mine", label: "Mine", count: counts?.mine },
              { value: "urgent", label: "Urgent", count: counts?.urgent },
              { value: "needs_staff", label: "Needs staff" },
              { value: "ai_handling", label: "AI handling" },
              { value: "waiting_customer", label: "Waiting on customer", count: counts?.waitingCustomer },
              { value: "overdue", label: "Overdue" },
              { value: "delivery_failed", label: "Delivery failed" },
              { value: "incident", label: "Shared incident", count: counts?.incident },
              { value: "resolved", label: "Recently resolved" },
              { value: "all", label: "All" },
              { value: "inbox", label: "Email", count: counts?.inbox },
            ]}
          />
          {view !== "inbox" ? (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <div className="w-48">
                <Select value={area} onValueChange={(next) => setArea((next ?? "") as Area | "")} options={AREAS.map((value) => ({ value, label: AREA_INFO[value].label }))} emptyLabel="All areas" placeholder="All areas" aria-label="Area" density="compact" />
              </div>
              <div className="w-36">
                <Select value={priority} onValueChange={(next) => setPriority((next ?? "") as Priority | "")} options={PRIORITIES.map((value) => ({ value, label: PRIORITY_WORDS[value] }))} emptyLabel="Any priority" placeholder="Any priority" aria-label="Priority" density="compact" />
              </div>
              <label className="relative block w-full sm:w-56">
                <span className="sr-only">Search support requests</span>
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <TextInput value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Reference or company" type="search" className="pl-9" />
              </label>
            </div>
          ) : null}
        </div>
        {view === "inbox" ? (
          <Inbox />
        ) : rows === undefined ? (
          <div className="p-4">
            <Skeleton className="h-40" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState className="m-4 border-none" title={view === "open" && !search ? "No open requests" : "Nothing matches"} body={view === "open" && !search ? "Every company request has been answered or resolved." : "Try another view, filter or search."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th scope="col" className="px-4 py-2.5 font-medium sm:pl-5">Request</th>
                  <th scope="col" className="hidden px-3 py-2.5 font-medium md:table-cell">Company</th>
                  <th scope="col" className="hidden px-3 py-2.5 font-medium lg:table-cell">Owner</th>
                  <th scope="col" className="hidden px-3 py-2.5 font-medium sm:table-cell">Updated</th>
                  <th scope="col" className="px-3 py-2.5 font-medium sm:pr-5">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row) => (
                  <tr key={row.id} className="group relative hover:bg-muted/40">
                    <td className="px-4 py-3 sm:pl-5">
                      <Link href={`/staff/support/${row.id}`} className="grid gap-0.5 after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-brand-500">
                        <span className="flex items-center gap-1.5">
                          {row.awaitingStaff ? <span className="size-2 shrink-0 rounded-full bg-brand-500" role="img" aria-label="Waiting on us" /> : null}
                          <span className="line-clamp-1 font-medium text-strong group-hover:underline">{row.subject}</span>
                        </span>
                        <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                          <span className="font-mono">{row.reference}</span>
                          <span>· {row.areaLabel}</span>
                          {row.blocking ? <span className="inline-flex items-center gap-0.5 text-warning-foreground">· <Flag className="size-3" aria-hidden /> stops work</span> : null}
                          {row.locked ? <span className="inline-flex items-center gap-0.5">· <Lock className="size-3" aria-hidden /> locked</span> : null}
                          {row.incident ? <span>· {row.incident}</span> : null}
                          {row.automation ? <span>· {automationWords(row.automation)}</span> : null}
                          <span className="md:hidden">· {row.companyName}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="hidden max-w-56 px-3 py-3 md:table-cell">
                      <span className="block truncate text-strong">{row.companyName}</span>
                      <span className="block truncate text-xs text-muted-foreground">{row.requesterName}</span>
                    </td>
                    <td className="hidden px-3 py-3 lg:table-cell">
                      {row.assigneeName ? (
                        <span className="flex items-center gap-2 text-strong">
                          <Monogram name={row.assigneeName} className="size-6 text-[10px]" />
                          {row.assigneeName}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Unassigned</span>
                      )}
                    </td>
                    <td className="hidden px-3 py-3 text-xs whitespace-nowrap text-muted-foreground sm:table-cell">{ago(row.updatedAt, now)}</td>
                    <td className="px-3 py-3 sm:pr-5">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <PriorityChip priority={row.priority} />
                        <span className="text-xs text-strong">{row.stateLabel}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

/** help@ mail and replies that couldn't be matched to a person safely. Read here; answered from the support mailbox. */
function Inbox() {
  const rows = useQuery(api.supportDesk.inbox, {});
  const handle = useMutation(api.supportDesk.handleInbox);
  const { busy, error, run } = useRun();
  const now = useNow();
  if (rows === undefined) return <Skeleton className="m-4 h-40" />;
  if (rows.length === 0) return <EmptyState className="m-4 border-none" title="No email to look at" body="Mail to help@, replies to addresses Selestial sends from, and unmatched replies land here." />;
  return (
    <div className="grid gap-3 p-4">
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        An email address alone proves nothing. Don&rsquo;t share account details or change anything because of one of these; answer from the support mailbox and ask the person to use the app.
      </p>
      <FormError message={error} />
      <ul className="grid gap-3">
        {rows.map((row) => (
          <li key={row.id} className="grid gap-2 rounded-2xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-start gap-2">
              <Mail className="mt-0.5 size-4 text-brand-300" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-strong">{row.subject || "(no subject)"}</p>
                <p className="text-xs text-muted-foreground">
                  {row.from} · {ago(row.receivedAt, now)} · {row.kind === "help_address" ? "to help@" : row.kind === "own_address" ? `to ${row.to ?? "an address Selestial sends from"}` : "reply we couldn't match safely"}
                  {row.request ? ` · about ${row.request.reference}` : ""}
                  {row.failedAuthentication ? " · failed sender checks" : ""}
                  {row.autoReplied ? " · generic answer sent" : ""}
                </p>
              </div>
            </div>
            <pre className="max-h-48 overflow-auto rounded-xl bg-muted/40 p-3 font-sans text-sm whitespace-pre-wrap text-strong">{row.body}</pre>
            <div className="flex flex-wrap gap-2">
              {row.request ? (
                <>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => handle({ inboxId: row.id, outcome: "filed" }))}>
                    Keep on {row.request.reference} as a staff note
                  </Button>
                  <Button size="sm" variant="ghost" render={<Link href={`/staff/support/${row.request.id}`} />}>
                    Open {row.request.reference}
                  </Button>
                </>
              ) : null}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => handle({ inboxId: row.id, outcome: "dismissed" }))}>
                Done
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── One request ──────────────────────────────────────────────────────────────────────────────────

export function SupportRequestDetail() {
  const params = useParams<{ id: string }>();
  return (
    <DeskBoundary>
      <RequestDetail requestId={params.id as Id<"supportRequests">} />
    </DeskBoundary>
  );
}

const AUTHOR_TONE: Record<string, string> = {
  customer: "border-border bg-card",
  staff: "border-brand-500/30 bg-brand-500/[0.06]",
  assistant: "border-border bg-muted/40",
};

/** What the assistant showed alongside an answer, as the facts it read when it answered (not live). */
export function DeskCards({ cards }: { cards: DeskRequest["messages"][number]["cards"] }) {
  return (
    <ul className="grid gap-1.5">
      {cards.map((card, index) => (
        <li key={index} className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs">
          {card.kind === "status" ? (
            <>
              <span className="font-medium text-strong">{card.label}:</span> {card.summary}
              {card.checkedAt ? <span className="text-muted-foreground"> · last confirmed {formatWhen(card.checkedAt)}</span> : null}
            </>
          ) : card.kind === "facts" ? (
            <>
              <span className="font-medium text-strong">{card.title}:</span> {card.summary}
              {card.rows.length ? (
                <ul className="mt-1 grid gap-0.5 text-muted-foreground">
                  {card.rows.map((row, at) => (
                    <li key={at}>
                      {row.label}: {row.value}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : card.kind === "guide" ? (
            <span className="text-muted-foreground">Showed the guide &ldquo;{card.title}&rdquo;</span>
          ) : card.kind === "fix" ? (
            <span className="text-muted-foreground">Offered a fix for the person to confirm: &ldquo;{card.title}&rdquo;</span>
          ) : (
            <span className="text-muted-foreground">Suggested talking to the team: {card.reason}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * What the person sent when they moved an assistant conversation to the team. They wrote and edited every line
 * except "What was checked", which comes from the checks the assistant ran. The conversation itself is in the
 * thread below only if they chose to share it.
 */
export function EscalationSummary({ escalation, now }: { escalation: NonNullable<DeskRequest["escalation"]>; now: number }) {
  return (
    <Panel flush title="Sent from the support assistant">
      <div className="grid gap-3 p-4 text-sm sm:p-5">
        <p className="text-xs text-muted-foreground">
          The person reviewed and sent this summary {ago(escalation.at, now)}. Check it yourself: the assistant can be wrong.
        </p>
        <dl className="grid gap-3">
          <Detail label="The issue">
            <span className="whitespace-pre-wrap">{escalation.issue}</span>
          </Detail>
          {escalation.checked.length ? (
            <Detail label="What was checked">
              <ul className="grid gap-0.5">
                {escalation.checked.map((line, index) => (
                  <li key={index}>· {line}</li>
                ))}
              </ul>
            </Detail>
          ) : null}
          {escalation.unknown ? (
            <Detail label="Still unknown">
              <span className="whitespace-pre-wrap">{escalation.unknown}</span>
            </Detail>
          ) : null}
          {escalation.impact ? (
            <Detail label="Effect on their business">
              <span className="whitespace-pre-wrap">{escalation.impact}</span>
            </Detail>
          ) : null}
          {escalation.nextStep ? (
            <Detail label="Suggested next step">
              <span className="whitespace-pre-wrap">{escalation.nextStep}</span>
            </Detail>
          ) : null}
        </dl>
        <p className="text-xs text-muted-foreground">
          {escalation.sharedConversation ? "They shared their conversation with the assistant; it’s in the thread below." : "They didn’t share their conversation with the assistant, so it isn’t shown."}{" "}
          {escalation.sharedStatus ? "Account status was recorded with it." : "They chose not to send account status."}
        </p>
      </div>
    </Panel>
  );
}

function RequestDetail({ requestId }: { requestId: Id<"supportRequests"> }) {
  const data = useQuery(api.supportDesk.request, { requestId });
  const now = useNow();
  const [workspace, setWorkspace] = useState(false);
  if (data === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  const { request, company, requester, incident } = data;
  const resolved = request.state === "resolved";
  return (
    <>
      <Link href="/staff/support" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-strong">
        <ArrowLeft className="size-4" aria-hidden />
        Support
      </Link>
      <div className="mb-5 grid gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm text-muted-foreground">{request.reference}</span>
          <PriorityChip priority={request.priority} />
          <span className="rounded-full border border-border px-2 py-0.5 text-xs text-strong">{request.stateLabel}</span>
          <span className="text-xs text-muted-foreground">Company sees: {request.customerStatusLabel}</span>
        </div>
        <h1 className="font-heading text-2xl tracking-tight text-strong">{request.subject}</h1>
        <p className="text-sm text-muted-foreground">
          {company?.name ?? "Deleted company"} · {requester?.name ?? "Former member"} · {request.areaLabel} · {CATEGORY_WORDS[request.category]} · opened {ago(request.createdAt, now)}
          {request.source !== "app" ? ` · from ${request.source}` : ""}
        </p>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid min-w-0 content-start gap-5">
          {data.automation ? <EmailAgentPanel requestId={requestId} automation={data.automation} assignee={request.assigneeName} resolved={resolved} now={now} /> : null}
          {data.escalation ? <EscalationSummary escalation={data.escalation} now={now} /> : null}
          <Panel title="Conversation">
            <ol className="grid gap-3 p-4 sm:p-5" aria-live="polite" aria-label="Conversation">
              {data.messages.map((message) =>
                message.author === "system" ? (
                  <li key={message.id} className="text-center text-xs text-muted-foreground">
                    {message.body} · {ago(message.at, now)}
                  </li>
                ) : (
                  <li key={message.id} className={cn("grid gap-2 rounded-2xl border p-3", AUTHOR_TONE[message.author])}>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs">
                      <span className="font-medium text-strong">{message.author === "staff" ? `${message.staffFullName ?? message.name} (staff)` : message.name}</span>
                      {message.author === "assistant" ? <span className="rounded-full border border-border px-1.5 text-[11px] text-muted-foreground">AI answer, not checked by staff</span> : null}
                      {message.phase === "assistant" && message.author === "customer" ? <span className="text-muted-foreground">to the assistant</span> : null}
                      {message.via === "email" ? <span className="text-muted-foreground">by email</span> : null}
                      <span className="text-muted-foreground" title={formatWhen(message.at)}>
                        {ago(message.at, now)}
                      </span>
                      {message.asksForInfo ? <span className="rounded-full border border-warning/40 bg-warning/10 px-1.5 text-[11px] text-amber-800 dark:text-amber-300">Asked for information</span> : null}
                    </p>
                    <p className="text-sm break-words whitespace-pre-wrap text-strong">{message.body}</p>
                    {message.cards.length ? <DeskCards cards={message.cards} /> : null}
                    {message.notice ? <p className="text-xs text-muted-foreground">{message.notice}</p> : null}
                    {message.attachments.length ? (
                      <ul className="grid gap-1.5 sm:grid-cols-2">
                        {message.attachments.map((file) => (
                          <li key={file.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-1.5 text-xs">
                            {file.url ? (
                              <a href={file.url} target="_blank" rel="noreferrer noopener" className="truncate font-medium text-brand-300 underline-offset-4 hover:underline">
                                {file.name}
                              </a>
                            ) : (
                              <span className="truncate text-strong">{file.name}</span>
                            )}
                            <span className="shrink-0 text-muted-foreground">{file.state === "ready" ? "Not scanned" : (file.why ?? file.state)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ),
              )}
            </ol>
            {resolved ? <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground sm:px-5">Resolved. Reopen it to reply.</p> : <StaffReply requestId={requestId} />}
          </Panel>

          <Panel flush title="Internal notes">
            <div className="grid gap-3 p-4 sm:p-5">
              <p className="flex items-center gap-1.5 text-xs text-warning-foreground">
                <Lock className="size-3.5" aria-hidden /> Staff only. Never shown to the company, in exports, emails or to the assistant.
              </p>
              {data.notes.length ? (
                <ul className="grid gap-2">
                  {data.notes.map((note) => (
                    <li key={note.id} className="rounded-xl border border-warning/30 bg-warning/5 p-3 text-sm">
                      <p className="text-xs text-muted-foreground">
                        {note.staffName} · {ago(note.at, now)}
                      </p>
                      <p className="mt-1 break-words whitespace-pre-wrap text-strong">{note.body}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
              <NoteForm requestId={requestId} />
            </div>
          </Panel>

          <Panel flush title="History">
            <ol className="grid gap-1.5 p-4 text-xs sm:p-5">
              {data.history.map((row) => (
                <li key={row.id} className="flex justify-between gap-3">
                  <span className="text-strong">
                    {row.who}: {row.kind.replace(/_/g, " ")}
                    {row.from || row.to ? ` (${[row.from, row.to].filter(Boolean).join(" → ")})` : ""}
                  </span>
                  <span className="shrink-0 text-muted-foreground">{formatWhen(row.at)}</span>
                </li>
              ))}
            </ol>
          </Panel>
        </div>

        <aside className="grid content-start gap-4">
          <Panel title="Work on it">
            <Actions data={data} />
          </Panel>

          <Panel flush title="Account">
            <div className="grid gap-3 p-4 text-sm sm:p-5">
              {company ? null : <p className="text-muted-foreground">The company was deleted.</p>}
              <dl className="grid gap-3">
                {company ? (
                  <>
                    <Detail label="Company">
                      <span className="flex items-center gap-1.5">
                        <Building2 className="size-3.5 text-muted-foreground" aria-hidden /> {company.name}
                      </span>
                    </Detail>
                    <Detail label="Plan">{company.plan ?? (company.cancelled ? "Cancelled" : "No plan")}</Detail>
                    {company.locked ? <Detail label="Billing">Locked for an unpaid plan</Detail> : null}
                    {company.closing ? <Detail label="Account">Being deleted at the Owner&rsquo;s request</Detail> : null}
                    <Detail label="Time zone">{company.timezone}</Detail>
                  </>
                ) : null}
                {requester ? (
                  <Detail label="Asked by">
                    {requester.name} · {requester.role}
                    <span className="block text-xs text-muted-foreground">
                      {requester.email}
                      {requester.active ? "" : " · no longer in the company"}
                    </span>
                  </Detail>
                ) : null}
              </dl>
              {company ? (
                <Button size="sm" variant="outline" onClick={() => setWorkspace(true)}>
                  Open workspace (view only)
                </Button>
              ) : null}
              <p className="text-xs text-muted-foreground">Customer records, messages and connections aren&rsquo;t shown here. Open a support session, with its reason, to look.</p>
            </div>
          </Panel>

          <Panel flush title="Sent with it">
            <div className="grid gap-2 p-4 text-sm sm:p-5">
              <dl className="grid gap-2">
                <Detail label="Page">{request.context.page}</Detail>
                <Detail label="Browser">{request.context.browser}</Detail>
                <Detail label="Window">{request.context.viewport}</Detail>
                <Detail label="Time zone">{request.context.timezone}</Detail>
                <Detail label="App version">{request.context.appVersion}</Detail>
                {request.references.length ? <Detail label="Related">{request.references.map((row) => row.label).join(", ")}</Detail> : null}
              </dl>
              {!request.context.page && !request.context.browser && request.references.length === 0 ? <p className="text-xs text-muted-foreground">Nothing else was sent.</p> : null}
            </div>
          </Panel>

          <Panel flush title="Account status">
            <div className="grid gap-4 p-4 text-sm sm:p-5">
              <div className="grid gap-2">
                <h3 className="text-xs font-semibold text-strong">When it was sent</h3>
                {data.snapshot ? <SnapshotView snapshot={data.snapshot} heading="Recorded with the request" /> : <p className="text-xs text-muted-foreground">No account status came with it: the person took it off, it came by email, or its area has none.</p>}
              </div>
              {company ? (
                <div className="grid gap-2 border-t border-border pt-3">
                  <h3 className="text-xs font-semibold text-strong">Now</h3>
                  <HealthNow rows={data.health} />
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">States and times only. Customer records and message contents are never part of it.</p>
            </div>
          </Panel>

          {incident || data.openIssues.length ? (
            <Panel flush title="Issues">
              <dl className="grid gap-2 p-4 text-sm sm:p-5">
                {incident ? (
                  <Detail label="Linked incident">
                    {incident.reference} · {incident.title}
                    <span className="block text-xs text-muted-foreground">{incident.resolved ? "Fixed" : incident.state}</span>
                  </Detail>
                ) : null}
                {data.openIssues.filter((row) => row.id !== incident?.id).length ? (
                  <Detail label="Other open issues">
                    <ul className="grid gap-1">
                      {data.openIssues
                        .filter((row) => row.id !== incident?.id)
                        .map((row) => (
                          <li key={row.id}>
                            {row.reference} · {row.title} <span className="text-xs text-muted-foreground">({row.state})</span>
                          </li>
                        ))}
                    </ul>
                  </Detail>
                ) : null}
              </dl>
            </Panel>
          ) : null}

          {data.fixes.length ? (
            <Panel flush title="Fixes on this request">
              <ul className="grid gap-3 p-4 text-sm sm:p-5">
                {data.fixes.map((fix) => (
                  <li key={fix.id} className="grid gap-0.5">
                    <span className="font-medium text-strong">{fix.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {fix.who}
                      {fix.bySupport ? "" : " (company)"} · {formatWhen(fix.at)} · {FIX_RESULT_WORDS[fix.result]}
                    </span>
                    <span className="text-muted-foreground">{fix.words}</span>
                    {fix.reason ? <span className="text-xs text-muted-foreground">Reason: {fix.reason}</span> : null}
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          {data.earlier.length || data.sessions.length ? (
            <Panel flush title="Before this">
              <dl className="grid gap-2 p-4 text-sm sm:p-5">
                {data.earlier.length ? (
                  <Detail label="Earlier requests">
                    <ul className="grid gap-1">
                      {data.earlier.map((row) => (
                        <li key={row.id}>
                          <Link href={`/staff/support/${row.id}`} className="text-brand-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-500">
                            {row.reference}
                          </Link>{" "}
                          {row.subject} <span className="text-xs text-muted-foreground">({row.stateLabel})</span>
                        </li>
                      ))}
                    </ul>
                  </Detail>
                ) : null}
                {data.sessions.length ? (
                  <Detail label="Support sessions for this request">
                    <ul className="grid gap-1">
                      {data.sessions.map((row) => (
                        <li key={row.id}>
                          {row.staffName} · {row.mode} · {formatWhen(row.startedAt)}
                          {row.endedAt ? "" : " · open"}
                        </li>
                      ))}
                    </ul>
                  </Detail>
                ) : null}
              </dl>
            </Panel>
          ) : null}
        </aside>
      </div>
      {company ? <OpenWorkspaceDialog open={workspace} onClose={() => setWorkspace(false)} company={{ id: company.id, name: company.name }} request={{ id: request.id, reference: request.reference, subject: request.subject }} /> : null}
    </>
  );
}

type DeskRequest = FunctionReturnType<typeof api.supportDesk.request>;

function Actions({ data }: { data: DeskRequest }) {
  const { request } = data;
  const setState = useMutation(api.supportDesk.setState);
  const setPriority = useMutation(api.supportDesk.setPriority);
  const assign = useMutation(api.supportDesk.assign);
  const classify = useMutation(api.supportDesk.classify);
  const reopen = useMutation(api.supportDesk.reopen);
  const linkIncident = useMutation(api.supportDesk.linkIncident);
  const { busy, error, run } = useRun();
  const resolved = request.state === "resolved";
  return (
    <div className="grid gap-3 p-4">
      {resolved ? (
        <div className="grid gap-2 text-sm">
          {request.resolution ? (
            <p className="text-strong">
              {request.resolution.summary} <span className="text-xs text-muted-foreground">({request.resolution.by === "customer" ? "confirmed by the company" : "staff"})</span>
            </p>
          ) : null}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => reopen({ requestId: request.id }))}>
            Reopen
          </Button>
        </div>
      ) : (
        <>
          <Field label="State">
            <Select
              value={request.state}
              onValueChange={(next) => next && next !== request.state && void run(() => setState({ requestId: request.id, state: next as typeof request.state }))}
              options={[{ value: request.state, label: request.stateLabel }, ...request.nextStates.map((row) => ({ value: row.state, label: row.label }))]}
              density="compact"
              disabled={busy}
            />
          </Field>
          <ResolveForm requestId={request.id} />
        </>
      )}
      <Field label="Priority">
        <Select value={request.priority} onValueChange={(next) => next && void run(() => setPriority({ requestId: request.id, priority: next as Priority }))} options={PRIORITIES.map((value) => ({ value, label: PRIORITY_WORDS[value] }))} density="compact" disabled={busy} />
      </Field>
      <Field label="Owner">
        <Select
          value={request.assigneeId ?? ""}
          onValueChange={(next) => void run(() => assign({ requestId: request.id, staffId: (next || null) as Id<"staff"> | null }))}
          options={data.desk.map((row) => ({ value: row.id as string, label: row.name }))}
          emptyLabel="Unassigned"
          placeholder="Unassigned"
          density="compact"
          disabled={busy}
        />
      </Field>
      <Field label="Category">
        <Select value={request.category} onValueChange={(next) => next && void run(() => classify({ requestId: request.id, category: next as Category, area: request.area as Area }))} options={CATEGORIES.map((value) => ({ value, label: CATEGORY_WORDS[value] }))} density="compact" disabled={busy} />
      </Field>
      <Field label="Area">
        <Select value={request.area} onValueChange={(next) => next && void run(() => classify({ requestId: request.id, category: request.category as Category, area: next as Area }))} options={AREAS.map((value) => ({ value, label: AREA_INFO[value].label }))} density="compact" disabled={busy} />
      </Field>
      {data.openIssues.length || data.incident ? (
        <Field label="Incident" hint="Requests about one platform problem are grouped by their incident.">
          <Select
            value={data.incident?.id ?? ""}
            onValueChange={(next) => void run(() => linkIncident({ requestId: request.id, incidentId: (next || null) as Id<"incidents"> | null }))}
            options={[...(data.incident ? [{ value: data.incident.id as string, label: `${data.incident.reference} · ${data.incident.title}` }] : []), ...data.openIssues.filter((row) => row.id !== data.incident?.id).map((row) => ({ value: row.id as string, label: `${row.reference} · ${row.title}` }))]}
            emptyLabel="None"
            placeholder="None"
            density="compact"
            disabled={busy}
          />
        </Field>
      ) : null}
      {data.incident ? <IncidentUpdate key={data.incident.id} incidentId={data.incident.id as Id<"incidents">} /> : null}
      <FormError message={error} />
    </div>
  );
}

/**
 * One update about the linked incident, posted as a reply on every open request linked to it (and, for a shared
 * outage, to each company's part of it). Each company sees it on its own request only.
 */
function IncidentUpdate({ incidentId }: { incidentId: Id<"incidents"> }) {
  const audience = useQuery(api.supportDesk.incidentAudience, { incidentId });
  const post = useMutation(api.supportDesk.postIncidentUpdate);
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [sent, setSent] = useState<number | null>(null);
  const { busy, error, run } = useRun();
  if (!audience || audience.requests === 0) return null;
  const reach = `${audience.requests} open ${audience.requests === 1 ? "request" : "requests"}`;
  if (!open) {
    return (
      <div className="grid gap-1">
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          Update every request about {audience.reference}
        </Button>
        {sent !== null ? <p className="text-xs text-muted-foreground" role="status">Posting to {sent} {sent === 1 ? "request" : "requests"}.</p> : null}
      </div>
    );
  }
  return (
    <form
      className="grid gap-2 rounded-xl border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const result = await post({ incidentId, body: body.trim() });
          setSent(result.requests);
          setBody("");
          setOpen(false);
        });
      }}
    >
      <Field label={`Update for ${reach}`} hint={`Posted as your reply on each one${audience.shared ? ", across every company affected" : ""}. Each company sees only its own request; the person who asked is emailed if their settings allow. It doesn't resolve anything.`}>
        <TextArea value={body} onChange={(event) => setBody(event.target.value)} rows={4} maxLength={6000} />
      </Field>
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={body.trim().length < 10}>
          Post to {reach}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function StaffReply({ requestId }: { requestId: Id<"supportRequests"> }) {
  const reply = useMutation(api.supportDesk.reply);
  const [body, setBody] = useState("");
  const [asks, setAsks] = useState(false);
  const { busy, error, run } = useRun();
  return (
    <form
      className="grid gap-2 border-t border-border p-4 sm:p-5"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await reply({ requestId, body: body.trim(), asksForInfo: asks });
          setBody("");
          setAsks(false);
        });
      }}
    >
      <Field label="Reply to the company" hint="They see it in Help & Support, with your first name. Never paste internal notes, diagnostics or other companies' details.">
        <TextArea value={body} onChange={(event) => setBody(event.target.value)} rows={5} maxLength={6000} />
      </Field>
      <label className="flex items-center gap-2 text-sm text-strong">
        <Checkbox checked={asks} onCheckedChange={setAsks} />
        We need something from them (status becomes &ldquo;Waiting on you&rdquo;)
      </label>
      <FormError message={error} />
      <div>
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!body.trim()}>
          Send reply
        </Button>
      </div>
    </form>
  );
}

function NoteForm({ requestId }: { requestId: Id<"supportRequests"> }) {
  const note = useMutation(api.supportDesk.note);
  const [body, setBody] = useState("");
  const { busy, error, run } = useRun();
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await note({ requestId, body: body.trim() });
          setBody("");
        });
      }}
    >
      <Field label="Add a note">
        <TextArea value={body} onChange={(event) => setBody(event.target.value)} rows={3} maxLength={6000} />
      </Field>
      <FormError message={error} />
      <div>
        <Button type="submit" size="sm" variant="outline" loading={busy} disabled={!body.trim()}>
          Save note
        </Button>
      </div>
    </form>
  );
}

function ResolveForm({ requestId }: { requestId: Id<"supportRequests"> }) {
  const resolve = useMutation(api.supportDesk.resolve);
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState("");
  const { busy, error, run } = useRun();
  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Resolve…
      </Button>
    );
  }
  return (
    <form
      className="grid gap-2 rounded-xl border border-border bg-muted/30 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await resolve({ requestId, summary: summary.trim() });
          setOpen(false);
          setSummary("");
        });
      }}
    >
      <Field label="What fixed it" hint="The company sees this. Say what was done and how you know it worked.">
        <TextArea value={summary} onChange={(event) => setSummary(event.target.value)} rows={3} maxLength={2000} />
      </Field>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> Resolve when it&rsquo;s fixed, not because nobody replied.
      </p>
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={summary.trim().length < 10}>
          Resolve
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

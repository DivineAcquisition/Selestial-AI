"use client";

/**
 * Inbox › Email: the company's business email conversations (convex/managedEmail.ts). Who each one is with, what it's
 * about, who answers it (the agents, a person, or nobody until someone reviews it), and every email in order.
 * A person can take over, pause the agents, reply from the conversation's own address, or hand it back.
 *
 * What arrived is shown as the sender wrote it, after the server removed anything active from its HTML. Hiring
 * decisions stay with the Owner: replying here never moves an application.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { AlertTriangle, Paperclip } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuietly } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { openInNewTab } from "@/lib/app/new-tab";

type Row = (typeof api.managedEmail.threads)["_returnType"][number];

const OWNER: Record<Row["owner"], { label: string; variant: "success" | "info" | "warning" }> = {
  agents: { label: "Agents", variant: "success" },
  member: { label: "A person", variant: "info" },
  review: { label: "Needs you", variant: "warning" },
};
const WORKFLOW: Record<Row["workflow"], string> = { hiring: "Hiring", sales: "Sales", care: "Care", retention: "Retention", dispatch: "Dispatch", quality: "Quality", finance: "Invoices", booking: "Booking", general: "Email" };

/** Why an attachment can't be opened yet, in a few words beside its name. */
function attachmentNote(file: { state: string; gate: "ready" | "checking" | "unfinished" | "refused" | null }): string {
  if (file.state === "waiting") return "(saving…)";
  if (file.state !== "stored") return "(not kept)";
  if (file.gate === "checking") return "(checking…)";
  if (file.gate === "unfinished") return "(check didn't finish)";
  return "(not accepted)";
}

/** "Check again" beside an attachment whose check didn't finish (fileChecks.retry: the company's own files only). */
function AttachmentRetry({ companyId, storageId }: { companyId: Id<"companies">; storageId: string }) {
  const retry = useMutation(api.fileChecks.retry);
  const { run, busy, error } = useRun();
  return (
    <span className="inline-flex items-center gap-1 text-xs">
      <button type="button" disabled={busy} onClick={() => void run(() => retry({ companyId, storageId: storageId as Id<"_storage"> }))} className="font-medium text-[#5126c7] hover:underline disabled:opacity-50">
        {busy ? "Asking…" : "Check again"}
      </button>
      {error ? <span className="text-muted-foreground">· {error}</span> : null}
    </span>
  );
}

function when(at: number | null): string {
  return at ? new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
}

function clientKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function EmailInbox({ initialThread }: { initialThread?: string | null }) {
  const { companyId } = useCompany();
  const [filter, setFilter] = useState<"all" | "needs_you">("all");
  const rows = useQuery(api.managedEmail.threads, { companyId, filter });
  const [open, setOpen] = useState<Id<"emailThreads"> | null>((initialThread as Id<"emailThreads"> | null) ?? null);
  if (rows === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  const current = open ?? rows[0]?.id ?? null;
  return (
    <div className="grid gap-3">
      <div role="group" aria-label="Show" className="flex gap-1">
        <Button size="xs" variant={filter === "all" ? "secondary" : "ghost"} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
          All
        </Button>
        <Button size="xs" variant={filter === "needs_you" ? "secondary" : "ghost"} aria-pressed={filter === "needs_you"} onClick={() => setFilter("needs_you")}>
          Needs you
        </Button>
      </div>
      {rows.length === 0 ? (
        <Panel>
          <p className="text-sm text-muted-foreground">{filter === "needs_you" ? "Nothing needs you right now." : "No email conversations yet. They appear here when your agents email someone from your business address, and when people reply."}</p>
          <Link href="/app/settings/messaging#email" className="mt-2 inline-block text-sm font-medium text-strong underline-offset-2 hover:underline">
            Business email settings
          </Link>
        </Panel>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
          <ul className="grid content-start gap-2" aria-label="Email conversations">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => setOpen(row.id)}
                  aria-current={row.id === current ? "true" : undefined}
                  className={cn("w-full rounded-xl border p-3 text-left transition-colors", row.id === current ? "border-[#6838ef] bg-[#eee8ff]/60" : "border-border bg-card hover:bg-muted/50")}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className={cn("truncate text-sm text-strong", row.unread ? "font-semibold" : "font-medium")}>
                      {row.unread ? <span className="mr-1.5 inline-block size-2 rounded-full bg-[#6838ef]" aria-label="Unread" /> : null}
                      {row.counterpartName ?? row.counterpart}
                    </span>
                    <Badge variant={OWNER[row.owner].variant} size="sm">
                      {OWNER[row.owner].label}
                    </Badge>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {WORKFLOW[row.workflow]} · {row.subject ?? "No subject"} · {when(row.activityAt)}
                  </span>
                  {row.agentsPaused ? <span className="mt-1 block text-xs text-warning-foreground">Agent emails paused</span> : null}
                </button>
              </li>
            ))}
          </ul>
          {current ? <Thread key={current} threadId={current} /> : null}
        </div>
      )}
    </div>
  );
}

function Thread({ threadId }: { threadId: Id<"emailThreads"> }) {
  const quietly = useQuietly();
  const { companyId } = useCompany();
  const view = useQuery(api.managedEmail.thread, { companyId, threadId });
  const markRead = useMutation(api.managedEmail.markRead);
  const takeOver = useMutation(api.managedEmail.takeOver);
  const pause = useMutation(api.managedEmail.pauseAgents);
  const giveBack = useMutation(api.managedEmail.returnToAgents);
  const openFile = useMutation(api.managedEmail.openAttachment);
  const { busy, error, run } = useRun();
  useEffect(() => {
    if (view?.unread) quietly(markRead({ companyId, threadId }), "inbox.email.read");
  }, [view?.unread, companyId, threadId, markRead, quietly]);
  if (view === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  return (
    <Panel
      title={view.counterpartName ? `${view.counterpartName} <${view.counterpart}>` : view.counterpart}
      action={
        <Badge variant={OWNER[view.owner].variant}>{OWNER[view.owner].label}</Badge>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-1 text-xs text-muted-foreground">
          <p>
            {WORKFLOW[view.workflow]}
            {view.subject ? ` · ${view.subject}` : ""}
            {view.sentFrom ? ` · from ${view.sentFrom}` : ""}
          </p>
          <p>{view.ownerReason}</p>
          {view.linked.applicationId ? (
            <p>
              <Link href={`/app/agents/recruiter/applicants?open=${view.linked.applicationId}`} className="font-medium text-strong underline-offset-2 hover:underline">
                Open the application
              </Link>
              {view.linked.applicationStage ? ` (${view.linked.applicationStage.replace(/_/g, " ")})` : ""}. Hiring decisions are yours: replying here doesn&apos;t move the application.
            </p>
          ) : null}
        </div>

        <ol className="grid gap-3" aria-label="Emails">
          {view.items.map((item) => (
            <li key={item.id} className={cn("grid gap-1.5 rounded-xl border px-4 py-3", item.kind === "sent" ? "border-[#6838ef]/20 bg-[#eee8ff]/40" : "border-border bg-card")}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {item.kind === "sent" ? (item.byPerson ? "Your team" : item.byAgent ? `${item.byAgent[0].toUpperCase()}${item.byAgent.slice(1)}` : "Sent") : item.from}
                  {" · "}
                  {when(item.at)}
                </span>
                <span className="flex gap-1">
                  {item.kind === "sent" ? <Badge size="sm" variant={item.status === "delivered" || item.status === "sent" ? "success" : item.status === "not_sent" || item.status === "failed" ? "error" : "outline"}>{item.status.replace(/_/g, " ")}</Badge> : null}
                  {item.kind === "received" && item.automatic ? <Badge size="sm" variant="outline">Automatic reply</Badge> : null}
                  {item.kind === "received" && !item.verified && !item.automatic ? <Badge size="sm" variant="warning">Check the sender</Badge> : null}
                </span>
              </div>
              {item.kind === "received" && !item.verified && !item.automatic ? (
                <p className="flex items-start gap-1.5 text-xs text-warning-foreground">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> This didn&apos;t come from the person this conversation is with, or failed the sender checks. No agent acted on it.
                </p>
              ) : null}
              <p className="text-sm whitespace-pre-wrap text-strong">{item.text}</p>
              {item.problem ? <p className="text-xs text-warning-foreground">{item.problem}</p> : null}
              {item.handledBy ? <p className="text-xs text-muted-foreground">Handled by {item.handledBy}.</p> : null}
              {item.attachments.length ? (
                <ul className="flex flex-wrap gap-2">
                  {item.attachments.map((file) => (
                    <li key={file.index}>
                      {file.state === "stored" && (file.gate === "ready" || file.gate === null) ? (
                        <Button size="xs" variant="outline" className="max-w-full" title={file.name} disabled={busy} onClick={() => void run(() => openInNewTab(async () => (await openFile({ companyId, inboundId: item.id as Id<"emailInbound">, index: file.index })).url))}>
                          <Paperclip aria-hidden /> <span className="truncate">{file.name}</span>
                        </Button>
                      ) : (
                        <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground" title={file.why ?? file.name}>
                          <Paperclip className="size-3.5 shrink-0" aria-hidden /> <span className="truncate">{file.name}</span> <span className="shrink-0">{attachmentNote(file)}</span>
                          {file.retryId ? <AttachmentRetry companyId={companyId} storageId={file.retryId} /> : null}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>

        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          {view.owner !== "member" || !view.mine ? (
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void run(() => takeOver({ companyId, threadId }))}>
              Take over
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => pause({ companyId, threadId, paused: !view.agentsPaused }))}>
            {view.agentsPaused ? "Resume agent emails" : "Pause agent emails"}
          </Button>
          {view.owner !== "agents" && view.workflow !== "general" ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => giveBack({ companyId, threadId }))}>
              Return to agents
            </Button>
          ) : null}
        </div>
        <FormError message={error} />
        <Composer threadId={threadId} />
      </div>
    </Panel>
  );
}

function Composer({ threadId }: { threadId: Id<"emailThreads"> }) {
  const { companyId } = useCompany();
  const reply = useMutation(api.managedEmail.reply);
  const { busy, error, run } = useRun();
  const [body, setBody] = useState("");
  const [said, setSaid] = useState<string | null>(null);
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const sent = await reply({ companyId, threadId, body, clientKey: clientKey() });
          setBody("");
          setSaid(sent.problem ?? "Sending from this conversation's address. You've taken it over; agents won't write here until you return it.");
        });
      }}
    >
      <label className="text-sm font-medium text-strong" htmlFor={`reply-${threadId}`}>
        Reply
      </label>
      <textarea id={`reply-${threadId}`} value={body} onChange={(event) => setBody(event.target.value)} rows={4} maxLength={10_000} className="block w-full rounded-lg border border-field bg-(--field-bg) px-3 py-2 text-base sm:text-sm text-strong placeholder:text-placeholder" />
      <div className="flex items-center gap-3">
        <Button size="sm" type="submit" loading={busy} disabled={!body.trim()}>
          Send reply
        </Button>
        <span className="text-xs text-muted-foreground">Charged like any business email, from your messaging funds.</span>
      </div>
      <FormError message={error} />
      {said ? <p className="text-sm text-muted-foreground" aria-live="polite">{said}</p> : null}
    </form>
  );
}

"use client";

/**
 * Inbox › Email: the company's business email conversations (convex/managedEmail.ts). Who each one is with, what it's
 * about, who answers it (the agents, a person, or nobody until someone reviews it), and every email in order.
 * A person can take over, pause the agents, reply from the conversation's own address, or hand it back.
 *
 * It is drawn in the same frame as Texts (./inbox/frame.tsx) with its own records, filters and actions: email has no
 * Done or Snooze, and its threads are never mixed with text conversations. The open conversation is in the address
 * (?tab=email&thread=), so a notice's link opens it and a phone's Back returns to the list.
 *
 * What arrived is shown as the sender wrote it, after the server removed anything active from its HTML. Hiring
 * decisions stay with the Owner: replying here never moves an application.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { AlertTriangle, ArrowLeft, BotIcon, ExternalLink, Mail, PanelLeftIcon, Paperclip, SendIcon, User } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useNow } from "@/components/app/use-now";
import { useQuietly } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { openInNewTab } from "@/lib/app/new-tab";
import { InboxFrame, useShown } from "./inbox/frame";
import { Avatar, Chip } from "./inbox/list";
import { shortAgo } from "./inbox/shared";

type Row = (typeof api.managedEmail.threads)["_returnType"][number];
type View = NonNullable<(typeof api.managedEmail.thread)["_returnType"]>;
type Item = View["items"][number];
type Attachment = Item["attachments"][number];

const OWNER: Record<Row["owner"], { label: string; tone: "good" | "brand" | "warning" }> = {
  agents: { label: "Agents", tone: "good" },
  member: { label: "A person", tone: "brand" },
  review: { label: "Needs you", tone: "warning" },
};
const WORKFLOW: Record<Row["workflow"], string> = { hiring: "Hiring", sales: "Sales", care: "Care", retention: "Retention", dispatch: "Dispatch", quality: "Quality", finance: "Invoices", booking: "Booking", general: "Email" };
const FILTERS = [
  { value: "all", label: "All" },
  { value: "needs_you", label: "Needs you" },
] as const;
type Filter = (typeof FILTERS)[number]["value"];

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
      <button type="button" disabled={busy} onClick={() => void run(() => retry({ companyId, storageId: storageId as Id<"_storage"> }))} className="font-medium text-brand-300 hover:underline disabled:opacity-50">
        {busy ? "Asking…" : "Check again"}
      </button>
      {error ? <span className="text-muted-foreground">· {error}</span> : null}
    </span>
  );
}

/** A time in words. In a conversation it is on the company's clock, the same for everyone reading it. */
function when(at: number | null, timeZone?: string): string {
  return at ? new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) }) : "";
}

function clientKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Who answers an email conversation, in a phrase: the agents, you, the named teammate, or nobody yet. */
function answeredBy(owner: Row["owner"], mine: boolean, ownerName?: string | null): string {
  if (owner === "review") return "Waiting for a person to answer";
  if (owner === "agents") return "Answered by agents";
  return mine ? "Answered by you" : `Answered by ${ownerName ?? "a teammate"}`;
}

/** The name a conversation is listed under: the counterpart's own name when the email gave one, else their address. */
const titleOf = (row: { counterpartName: string | null; counterpart: string }) => row.counterpartName ?? row.counterpart;

export function EmailInbox({ header }: { header: React.ReactNode }) {
  const { companyId } = useCompany();
  const params = useSearchParams();
  const now = useNow();
  const chosen = params.get("thread") as Id<"emailThreads"> | null;
  const [filter, setFilter] = useState<Filter>("all");
  const rows = useQuery(api.managedEmail.threads, { companyId, filter });
  const [detailsOpen, setDetailsOpen] = useState(false);
  // Opening from the list pushes the address, so the phone's Back returns to the list; the thread's Back pops it.
  const pushed = useRef(false);

  const choose = useCallback(
    (id: string | null) => {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", "email");
      if (id) url.searchParams.set("thread", id);
      else url.searchParams.delete("thread");
      const push = Boolean(id) && !chosen;
      if (push) pushed.current = true;
      window.history[push ? "pushState" : "replaceState"](null, "", url.toString());
    },
    [chosen],
  );
  useEffect(() => {
    if (!chosen) pushed.current = false;
  }, [chosen]);

  if (rows === undefined) {
    return (
      <>
        <div className="mb-3 max-w-[19rem]">{header}</div>
        <div className="grid h-[calc(100dvh-var(--app-chrome-height)-var(--app-bottom-bar)-var(--app-dock-clearance)-6rem)] min-h-[20rem] gap-3 @3xl/main:grid-cols-[19rem_minmax(0,1fr)]">
          <Skeleton className="rounded-2xl" />
          <Skeleton className="hidden rounded-2xl @3xl/main:block" />
        </div>
      </>
    );
  }

  const current = chosen ?? rows[0]?.id ?? null;
  const needYou = filter === "all" ? rows.filter((r) => r.owner === "review" || r.unread).length : rows.length;
  return (
    <>
      <InboxFrame
        header={header}
        showThread={Boolean(chosen)}
        listLabel="Email conversations"
        listHeader={
          <div role="group" aria-label="Show" className="flex items-center gap-1">
            {FILTERS.map((f) => (
              <Button key={f.value} size="xs" variant={filter === f.value ? "secondary" : "ghost"} aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
                {f.label}
                {f.value === "needs_you" && needYou > 0 ? <span className="ms-1 min-w-5 rounded-full bg-brand-500 px-1.5 text-center text-2xs leading-5 text-white tabular-nums">{needYou}</span> : null}
              </Button>
            ))}
          </div>
        }
        list={
          rows.length === 0 ? (
            <div className="grid gap-2 px-3 py-8 text-center text-sm text-muted-foreground">
              <p>{filter === "needs_you" ? "Nothing needs you right now." : "No email conversations yet. They appear here when your agents email someone from your business address, and when people reply."}</p>
              {filter === "all" ? (
                <Link href="/app/settings/messaging#email" className="font-medium text-strong underline-offset-2 hover:underline">
                  Business email settings
                </Link>
              ) : null}
            </div>
          ) : (
            <ul className="grid gap-0.5" aria-label="Email conversations">
              {rows.map((row) => (
                <li key={row.id}>
                  <EmailRow row={row} now={now} selected={row.id === current} implicit={!chosen} onOpen={() => choose(row.id)} />
                </li>
              ))}
            </ul>
          )
        }
        threadLabel="Email conversation"
        thread={
          current ? (
            <EmailThread key={current} threadId={current} onBack={() => (pushed.current ? window.history.back() : choose(null))} detailsOpen={detailsOpen} onDetails={() => setDetailsOpen((o) => !o)} />
          ) : (
            <p className="m-auto p-8 text-center text-sm text-muted-foreground">Choose a conversation.</p>
          )
        }
        details={current ? <EmailDetailsLoader threadId={current} /> : null}
      />
      <Sheet open={detailsOpen} onOpenChange={setDetailsOpen}>
        <SheetPopup side="right" className="overflow-y-auto">
          <SheetTitle className="sr-only">Details</SheetTitle>
          {current ? <EmailDetailsLoader threadId={current} /> : null}
        </SheetPopup>
      </Sheet>
    </>
  );
}

/** One email conversation in the list: who, when, the subject, and the one reason it may need a person. */
function EmailRow({ row, now, selected, implicit, onOpen }: { row: Row; now: number; selected: boolean; implicit: boolean; onOpen: () => void }) {
  const reason = row.owner === "review" ? { label: "Needs you", tone: "warning" as const } : row.agentsPaused ? { label: "Agent emails paused", tone: "warning" as const } : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={selected ? "true" : undefined}
      data-email-thread={row.id}
      className={cn(
        "relative grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-xl py-2.5 ps-3.5 pe-3 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-brand-500/60 motion-reduce:transition-none",
        selected ? (implicit ? "hover:bg-muted/70 @3xl/main:bg-brand-500/[0.09]" : "bg-brand-500/[0.09]") : "hover:bg-muted/70",
      )}
    >
      {selected ? <span aria-hidden className={cn("absolute inset-y-2 start-0 w-[3px] rounded-full bg-brand-500", implicit && "hidden @3xl/main:block")} /> : null}
      <Avatar name={row.counterpartName ?? ""} seed={row.counterpart} />
      <span className="min-w-0">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn("flex min-w-0 items-center gap-1.5 text-sm leading-5 text-strong", row.unread ? "font-semibold" : "font-medium")}>
            {row.unread ? <span aria-hidden className="size-2 shrink-0 rounded-full bg-brand-500" /> : null}
            <span className="truncate">{titleOf(row)}</span>
          </span>
          <span className={cn("shrink-0 text-2xs tabular-nums", row.unread ? "font-medium text-strong" : "text-muted-foreground")}>{now ? shortAgo(row.activityAt, now) : when(row.activityAt)}</span>
        </span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
          <span className="text-strong/80">{WORKFLOW[row.workflow]}</span> · {row.subject ?? "No subject"}
        </span>
        {reason ? (
          <span className="mt-1.5 flex" aria-hidden>
            <Chip tone={reason.tone}>{reason.label}</Chip>
          </span>
        ) : null}
        <span className="sr-only">{`, ${[row.unread ? "unread" : null, `answered by ${row.owner === "member" ? row.ownerName : OWNER[row.owner].label}`, row.agentsPaused ? "agent emails paused" : null].filter(Boolean).join(", ")}`}</span>
      </span>
    </button>
  );
}

/** What was written and not sent, per email conversation, while the Inbox is open in this tab (memory only). */
const unsent = new Map<string, string>();

function EmailThread({ threadId, onBack, onDetails, detailsOpen }: { threadId: Id<"emailThreads">; onBack: () => void; onDetails: () => void; detailsOpen: boolean }) {
  const quietly = useQuietly();
  const { companyId } = useCompany();
  const view = useQuery(api.managedEmail.thread, { companyId, threadId });
  const markRead = useMutation(api.managedEmail.markRead);
  const takeOver = useMutation(api.managedEmail.takeOver);
  const pane = useRef<HTMLDivElement>(null);
  const shown = useShown(pane);
  const { busy, error, run } = useRun();
  // Read only when a person can see it: never behind the list on a phone or in a background tab.
  useEffect(() => {
    if (shown && view?.unread) quietly(markRead({ companyId, threadId }), "inbox.email.read");
  }, [shown, view?.unread, companyId, threadId, markRead, quietly]);

  return (
    <div ref={pane} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {view === undefined ? (
        <div className="grid flex-1 content-start gap-3 p-4">
          <Skeleton className="h-10 w-1/2 rounded-lg" />
          <Skeleton className="h-28 rounded-xl" />
        </div>
      ) : (
        <>
          <header className="shrink-0 border-b border-[var(--panel-border)] px-3 py-2 sm:px-4">
            <div className="flex items-center gap-2.5">
              <Button variant="ghost" size="icon-sm" className="-ms-1 @3xl/main:hidden" onClick={onBack} aria-label="Back to email conversations">
                <ArrowLeft />
              </Button>
              <Avatar name={view.counterpartName ?? ""} seed={view.counterpart} />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-base leading-5 font-semibold text-strong">{view.subject ?? "No subject"}</h2>
                <p className="truncate text-xs text-muted-foreground">
                  {view.counterpartName ? `${view.counterpartName} <${view.counterpart}>` : view.counterpart}
                  <span aria-hidden> · </span>
                  {WORKFLOW[view.workflow]}
                  <span aria-hidden> · </span>
                  <span className="text-strong">{answeredBy(view.owner, view.mine, view.ownerName)}</span>
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Conversation actions">
                {view.owner !== "member" || !view.mine ? (
                  <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => takeOver({ companyId, threadId }))}>
                    Take over
                  </Button>
                ) : null}
                <Button variant="ghost" size="icon-sm" className="@[68rem]/main:hidden" onClick={onDetails} aria-label="Details" aria-expanded={detailsOpen}>
                  <PanelLeftIcon className="rotate-180" />
                </Button>
              </div>
            </div>
            <FormError message={error} />
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-5">
            <ol className="mx-auto grid max-w-3xl gap-3" aria-label="Emails">
              {view.items.map((item) => (
                <EmailMessage key={item.id} item={item} threadSubject={view.subject} companyId={companyId} timezone={view.timezone} />
              ))}
            </ol>
          </div>

          <EmailComposer threadId={threadId} recipients={view.recipients} />
        </>
      )}
    </div>
  );
}

/** One email: who and when, the subject when it differs from the thread's, the words, and its files. */
function EmailMessage({ item, threadSubject, companyId, timezone }: { item: Item; threadSubject: string | null; companyId: Id<"companies">; timezone: string }) {
  const openFile = useMutation(api.managedEmail.openAttachment);
  const { busy, error, run } = useRun();
  const sent = item.kind === "sent";
  const subject = item.subject && item.subject.replace(/^(re|fwd?):\s*/i, "") !== (threadSubject ?? "") ? item.subject : null;
  const unchecked = item.kind === "received" && !item.verified && !item.automatic;
  return (
    <li data-email={item.kind} className={cn("grid gap-2 rounded-xl border px-4 py-3", sent ? "border-brand-500/20 bg-[#eee8ff]/50 dark:bg-[#6838ef]/[0.1]" : "border-[var(--panel-border)] bg-card")}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-strong">
          {sent && item.byAgent ? <BotIcon aria-hidden className="size-3.5 text-brand-300" /> : null}
          <span className="truncate">{sent ? (item.byPerson ? "Your team" : item.byAgent ? `${item.byAgent[0]!.toUpperCase()}${item.byAgent.slice(1)} agent` : "Sent") : item.from}</span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
          <time dateTime={new Date(item.at).toISOString()}>{when(item.at, timezone)}</time>
          {sent ? <Chip tone={item.status === "delivered" || item.status === "sent" ? "good" : item.status === "not_sent" || item.status === "failed" ? "bad" : "neutral"}>{item.status.replace(/_/g, " ")}</Chip> : null}
          {item.kind === "received" && item.automatic ? <Chip tone="neutral">Automatic reply</Chip> : null}
          {unchecked ? <Chip tone="warning">Check the sender</Chip> : null}
        </span>
      </div>
      {subject ? <p className="text-sm font-semibold text-strong">{subject}</p> : null}
      {unchecked ? (
        <p className="flex items-start gap-1.5 text-xs text-warning-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> This didn&apos;t come from the person this conversation is with, or failed the sender checks. No agent acted on it.
        </p>
      ) : null}
      <p className="max-w-[68ch] text-sm leading-[22px] font-normal whitespace-pre-wrap text-strong [overflow-wrap:anywhere]">{item.text}</p>
      {item.problem ? <p className="text-xs text-warning-foreground">{item.problem}</p> : null}
      {item.handledBy ? <p className="text-xs text-muted-foreground">Handled by {item.handledBy}.</p> : null}
      {item.attachments.length ? (
        <ul className="flex flex-wrap gap-2" aria-label="Attachments">
          {item.attachments.map((file) => (
            <li key={file.index} className="max-w-full">
              <AttachmentChip file={file} busy={busy} companyId={companyId} onOpen={() => void run(() => openInNewTab(async () => (await openFile({ companyId, inboundId: item.id as Id<"emailInbound">, index: file.index })).url))} />
            </li>
          ))}
        </ul>
      ) : null}
      <FormError message={error} />
    </li>
  );
}

/** A file that came with an email: opened once its check accepts it, otherwise its state and, where it helps, "Check again". */
function AttachmentChip({ file, busy, companyId, onOpen }: { file: Attachment; busy: boolean; companyId: Id<"companies">; onOpen: () => void }) {
  if (file.state === "stored" && (file.gate === "ready" || file.gate === null)) {
    return (
      <Button size="xs" variant="outline" className="max-w-full" title={file.name} disabled={busy} onClick={onOpen}>
        <Paperclip aria-hidden /> <span className="truncate">{file.name}</span>
      </Button>
    );
  }
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-md border border-[var(--panel-border)] px-2 py-1 text-xs text-muted-foreground" title={file.why ?? file.name}>
      <Paperclip className="size-3.5 shrink-0" aria-hidden /> <span className="truncate">{file.name}</span> <span className="shrink-0">{attachmentNote(file)}</span>
      {file.retryId ? <AttachmentRetry companyId={companyId} storageId={file.retryId} /> : null}
    </span>
  );
}

type Recipient = { address: string; label: string };

function EmailComposer({ threadId, recipients }: { threadId: Id<"emailThreads">; recipients: Recipient[] }) {
  const { companyId } = useCompany();
  const reply = useMutation(api.managedEmail.reply);
  const { busy, error, run } = useRun();
  const [body, setBodyState] = useState(() => unsent.get(threadId) ?? "");
  const [said, setSaid] = useState<string | null>(null);
  // One address per reply, chosen from those the conversation already knows. The server checks the choice again.
  const [picked, setPicked] = useState<string | null>(null);
  const to = recipients.find((r) => r.address === picked)?.address ?? recipients[0]?.address ?? null;
  const setBody = (next: string) => {
    setBodyState(next);
    if (next) unsent.set(threadId, next);
    else unsent.delete(threadId);
  };
  const submit = () => {
    if (busy || !body.trim() || !to) return;
    void run(async () => {
      const sent = await reply({ companyId, threadId, body, clientKey: clientKey(), to });
      setBody("");
      setSaid(sent.problem ?? `Sending to ${to} from this conversation's address. You've taken it over; agents won't write here until you return it.`);
    });
  };
  return (
    <form
      className="shrink-0 border-t border-[var(--panel-border)] px-3 pt-2 pb-3 sm:px-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="mb-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <label className="flex items-center gap-1 text-xs font-medium text-strong" htmlFor={`reply-${threadId}`}>
          <SendIcon aria-hidden className="size-3.5" />
          Reply by email
        </label>
        {recipients.length > 1 ? (
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" data-reply-to>
            <span aria-hidden>To</span>
            <Select
              aria-label="Send the reply to"
              density="compact"
              className="min-w-0"
              value={to}
              onValueChange={(value) => {
                if (value) setPicked(value);
              }}
              options={recipients.map((r) => ({ value: r.address, label: `${r.address} · ${r.label}` }))}
            />
          </div>
        ) : to ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground" data-reply-to>
            To {to}
          </span>
        ) : null}
      </div>
      <div className="rounded-xl border border-field bg-(--field-bg) transition-[border-color,box-shadow] duration-150 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/25 motion-reduce:transition-none">
        <textarea
          id={`reply-${threadId}`}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
            if (event.key === "Escape") event.currentTarget.blur();
          }}
          rows={3}
          maxLength={10_000}
          placeholder="Write your reply…"
          className="block max-h-[40vh] min-h-16 w-full resize-y bg-transparent px-3 py-2.5 text-base leading-[22px] font-normal text-strong outline-none placeholder:text-muted-foreground sm:text-sm sm:leading-5"
        />
        <div className="flex items-center gap-3 px-2 pb-2">
          <span className="min-w-0 flex-1 text-2xs text-muted-foreground">Charged like any business email, from your messaging funds.</span>
          <Button size="sm" type="submit" loading={busy} disabled={!body.trim() || !to} title="Send reply (⌘/Ctrl + Enter)">
            Send reply
            <SendIcon aria-hidden />
          </Button>
        </div>
      </div>
      <FormError message={error} />
      {said ? (
        <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">
          {said}
        </p>
      ) : null}
    </form>
  );
}

function EmailDetailsLoader({ threadId }: { threadId: Id<"emailThreads"> }) {
  const { companyId } = useCompany();
  const view = useQuery(api.managedEmail.thread, { companyId, threadId });
  if (view === undefined) return <Skeleton className="m-4 h-64 rounded-xl" />;
  return <EmailDetails view={view} threadId={threadId} />;
}

const RULE = "border-t border-[var(--panel-border)] px-4 py-4 first:border-t-0";

/**
 * Who the email conversation is with and who answers it: the actual sender address and counterpart, the workflow, the
 * reason it is owned the way it is, the application or record it is linked to on the server, and its files. A matching
 * display name never links a person to a client or their invoices.
 */
function EmailDetails({ view, threadId }: { view: View; threadId: Id<"emailThreads"> }) {
  const { companyId } = useCompany();
  const takeOver = useMutation(api.managedEmail.takeOver);
  const pause = useMutation(api.managedEmail.pauseAgents);
  const giveBack = useMutation(api.managedEmail.returnToAgents);
  const openFile = useMutation(api.managedEmail.openAttachment);
  const { busy, error, run } = useRun();
  const files = view.items.flatMap((item) => item.attachments.map((file) => ({ item, file })));
  return (
    <div className="grid content-start">
      <section className={cn(RULE, "flex items-center gap-3")} aria-label="Who this is with">
        <Avatar name={view.counterpartName ?? ""} seed={view.counterpart} size="lg" />
        <div className="min-w-0">
          <h3 className="text-base leading-5 font-semibold text-strong [overflow-wrap:anywhere]">{titleOf(view)}</h3>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            <Mail aria-hidden className="size-3 shrink-0" />
            {view.counterpart}
          </p>
          <p className="mt-1 flex flex-wrap gap-1">
            <Chip tone="neutral">{WORKFLOW[view.workflow]}</Chip>
            <Chip tone={OWNER[view.owner].tone}>{OWNER[view.owner].label}</Chip>
          </p>
        </div>
      </section>

      <section className={cn(RULE, "grid gap-1.5 text-xs")} aria-label="Addresses">
        <h4 className="text-sm font-semibold text-strong">Addresses</h4>
        <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-2 gap-y-1">
          <dt className="text-muted-foreground">Sent from</dt>
          <dd className="text-strong [overflow-wrap:anywhere]">{view.sentFrom ?? "Not sent from here yet"}</dd>
          <dt className="text-muted-foreground">With</dt>
          <dd className="text-strong [overflow-wrap:anywhere]">{view.counterpartName ? `${view.counterpartName} <${view.counterpart}>` : view.counterpart}</dd>
        </dl>
      </section>

      {view.linked.applicationId || view.linked.customerId || view.linked.cleanerId ? (
        <section className={cn(RULE, "grid gap-1.5 text-xs")} aria-label="Linked records">
          <h4 className="text-sm font-semibold text-strong">Linked</h4>
          {view.linked.applicationId ? (
            <p>
              <Link href={`/app/agents/recruiter/applicants?open=${view.linked.applicationId}`} className="inline-flex items-center gap-1 font-medium text-brand-300 underline-offset-2 hover:underline">
                Open the application
                <ExternalLink aria-hidden className="size-3" />
              </Link>
              {view.linked.applicationStage ? <span className="text-muted-foreground"> · {view.linked.applicationStage.replace(/_/g, " ")}</span> : null}
              <span className="mt-1 block text-muted-foreground">Hiring decisions are yours: replying here doesn&apos;t move the application.</span>
            </p>
          ) : null}
          {view.linked.customerId ? (
            <Link href={`/app/clients/${view.linked.customerId}`} className="inline-flex items-center gap-1 font-medium text-brand-300 underline-offset-2 hover:underline">
              <User aria-hidden className="size-3" />
              Open the linked client
            </Link>
          ) : null}
          {view.linked.cleanerId ? (
            <Link href={`/app/cleaners/${view.linked.cleanerId}`} className="inline-flex items-center gap-1 font-medium text-brand-300 underline-offset-2 hover:underline">
              <User aria-hidden className="size-3" />
              Open the linked cleaner
            </Link>
          ) : null}
        </section>
      ) : null}

      <section className={cn(RULE, "grid gap-2 text-sm")} aria-label="Who answers">
        <p className="flex items-center gap-1.5 font-semibold text-strong">
          <BotIcon aria-hidden className="size-3.5" />
          {answeredBy(view.owner, view.mine, view.ownerName)}
        </p>
        {view.agentsPaused ? <p className="text-xs text-warning-foreground">Agent emails are paused here.</p> : null}
        <p className="text-xs text-muted-foreground">Why: {view.ownerReason}</p>
        <div className="flex flex-wrap gap-1.5">
          {view.owner !== "member" || !view.mine ? (
            <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => takeOver({ companyId, threadId }))}>
              Take over
            </Button>
          ) : null}
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => pause({ companyId, threadId, paused: !view.agentsPaused }))}>
            {view.agentsPaused ? "Resume agent emails" : "Pause agent emails"}
          </Button>
          {view.owner !== "agents" && view.workflow !== "general" ? (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => giveBack({ companyId, threadId }))}>
              Return to agents
            </Button>
          ) : null}
        </div>
        <FormError message={error} />
      </section>

      {files.length ? (
        <section className={cn(RULE, "grid gap-2 text-xs")} aria-label="Files">
          <h4 className="text-sm font-semibold text-strong">Files</h4>
          <ul className="grid gap-1.5">
            {files.map(({ item, file }) => (
              <li key={`${item.id}:${file.index}`} className="max-w-full">
                <AttachmentChip file={file} busy={busy} companyId={companyId} onOpen={() => void run(() => openInNewTab(async () => (await openFile({ companyId, inboundId: item.id as Id<"emailInbound">, index: file.index })).url))} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

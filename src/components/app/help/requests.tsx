"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useId, useRef, useState } from "react";

import { Markdown } from "@/components/app/chat/markdown";
import { FormError, TextArea, messageOf, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { ArrowLeft, CheckCircle2, Flag, LifeBuoy, Loader2, Mail, SendIcon, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuietly } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { LIMITS, type CustomerStatus } from "../../../../convex/lib/support/requestCatalog";
import { AnswerCard } from "./assistant";
import { AttachmentPicker, useAttachments } from "./files";
import { FileChip, StatusPill, exactTime, whenWords } from "./parts";

type Scope = "mine" | "company";
type Filter = "open" | "resolved" | "all";

/**
 * Every request a person may see: their own, and for the Owner and Managers the company's (a Manager doesn't
 * see billing or access requests someone else opened). Newest change first; a dot marks a reply not yet read.
 */
export function RequestList({ companyId, seesCompany, onOpen, onReport, compact = false }: { companyId: Id<"companies">; seesCompany: boolean; onOpen: (id: Id<"supportRequests">) => void; onReport?: () => void; compact?: boolean }) {
  const [scope, setScope] = useState<Scope>("mine");
  const [filter, setFilter] = useState<Filter>("open");
  const rows = useQuery(api.supportRequests.list, { companyId, scope, status: filter });
  const now = useNow();
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {seesCompany ? (
          <SegmentedControl
            label="Whose requests"
            hideLabel
            density="compact"
            value={scope}
            onChange={setScope}
            options={[
              { id: "mine", label: "Mine" },
              { id: "company", label: "Company" },
            ]}
          />
        ) : null}
        <SegmentedControl
          label="Status"
          hideLabel
          density="compact"
          value={filter}
          onChange={setFilter}
          options={[
            { id: "open", label: "Open" },
            { id: "resolved", label: "Resolved" },
            { id: "all", label: "All" },
          ]}
        />
      </div>
      {rows === undefined ? (
        <div className="grid gap-2" aria-busy="true">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      ) : rows.length === 0 ? (
        <div className="grid justify-items-start gap-2 rounded-2xl border border-dashed border-border p-4 text-sm" role="status">
          <p className="text-muted-foreground">{filter === "open" ? "No open requests." : filter === "resolved" ? "Nothing resolved yet." : "No requests yet."}</p>
          {onReport ? (
            <Button type="button" size="sm" variant="outline" onClick={onReport}>
              Report a problem
            </Button>
          ) : null}
        </div>
      ) : (
        <ul className="grid gap-1.5" aria-label="Support requests">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" onClick={() => onOpen(row.id)} className="grid w-full gap-1 rounded-xl border border-border bg-card px-3 py-2.5 text-left hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500">
                <span className="flex min-w-0 items-start gap-2">
                  {row.unread ? <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-500" aria-label="New reply" role="img" /> : null}
                  <span className={cn("min-w-0 flex-1 text-sm font-medium text-strong", compact ? "line-clamp-2" : "truncate")}>{row.subject}</span>
                  <StatusPill status={row.status as CustomerStatus} label={row.statusLabel} />
                </span>
                <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  <span className="font-mono">{row.reference}</span>
                  <span aria-hidden>·</span>
                  <span>{row.areaLabel}</span>
                  {!row.mine ? (
                    <>
                      <span aria-hidden>·</span>
                      <span>{row.requesterName}</span>
                    </>
                  ) : null}
                  <span aria-hidden>·</span>
                  <span title={exactTime(row.updatedAt)}>Updated {whenWords(row.updatedAt, now).toLowerCase()}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const STATUS_LINE: Record<CustomerStatus, string> = {
  received: "A person on our team will read it. Add anything else below.",
  investigating: "We're looking into it. We'll write here when we know more.",
  waiting_on_you: "We need something from you to carry on. See our latest message.",
  resolved: "This is resolved.",
};

/**
 * One request: what was asked, every reply with who wrote it, files, and the status in words. A person can
 * answer, add files, say it's solved, or reopen it within 30 days of it being resolved.
 */
export function RequestThread({
  companyId,
  requestId,
  isOwner = false,
  readOnly = false,
  emailUpdates = false,
  onBack,
  onReportNew,
  compact = false,
  titleLevel = 2,
}: {
  companyId: Id<"companies">;
  requestId: Id<"supportRequests">;
  isOwner?: boolean;
  /** A support session: staff see what the company sees and can't write as the company. */
  readOnly?: boolean;
  emailUpdates?: boolean;
  onBack?: () => void;
  onReportNew?: () => void;
  compact?: boolean;
  /** 1 when the request is the page itself (its own address), 2 inside Help. */
  titleLevel?: 1 | 2;
}) {
  const quietly = useQuietly();
  const data = useQuery(api.supportRequests.get, { companyId, requestId });
  const markSeen = useMutation(api.supportRequests.markSeen);
  const confirm = useMutation(api.supportRequests.confirmResolved);
  const now = useNow();
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const titleId = useId();

  const unread = data?.request.unread ?? false;
  useEffect(() => {
    if (unread && !readOnly) quietly(markSeen({ companyId, requestId }), "help.requests.seen");
  }, [unread, readOnly, markSeen, companyId, requestId, quietly]);

  if (data === undefined) {
    return (
      <div className="grid gap-3" aria-busy="true">
        <Skeleton className="h-8 w-2/3 rounded-lg" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
    );
  }
  const { request, messages } = data;
  // Said to the support assistant before this went to the team: the requester's own, kept apart.
  const earlier = messages.filter((message) => message.phase === "assistant");
  const later = messages.filter((message) => message.phase !== "assistant");
  const status = request.status as CustomerStatus;
  const Title = titleLevel === 1 ? "h1" : "h2";
  const mayConfirm = !readOnly && status !== "resolved" && (request.mine || isOwner);

  async function solved() {
    setConfirming(true);
    setProblem(null);
    try {
      await confirm({ companyId, requestId });
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setConfirming(false);
    }
  }

  return (
    <article className="grid gap-4" aria-labelledby={titleId}>
      {onBack ? (
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 justify-self-start rounded-md text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          <ArrowLeft className="size-4" aria-hidden /> My requests
        </button>
      ) : null}
      <header className="grid gap-2">
        <div className="flex flex-wrap items-start gap-2">
          <Title id={titleId} className={cn("min-w-0 flex-1 font-heading tracking-tight text-strong", compact ? "text-base" : "text-xl")}>
            {request.subject}
          </Title>
          <StatusPill status={status} label={request.statusLabel} />
        </div>
        <p className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <span className="font-mono text-strong">{request.reference}</span>
          <span aria-hidden>·</span>
          <span>{request.areaLabel}</span>
          <span aria-hidden>·</span>
          <span>
            {request.mine ? "You" : request.requesterName} opened it <span title={exactTime(request.createdAt)}>{whenWords(request.createdAt, now).toLowerCase()}</span>
          </span>
          {request.blocking ? (
            <>
              <span aria-hidden>·</span>
              <span className="inline-flex items-center gap-1 text-warning-foreground">
                <Flag className="size-3" aria-hidden /> Stops work
              </span>
            </>
          ) : null}
        </p>
        <p className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm text-strong" role="status" aria-live="polite">
          {status === "resolved" && request.resolution ? (
            <>
              <span className="font-medium">Resolved {whenWords(request.resolution.at, now).toLowerCase()}.</span> {request.resolution.summary}
            </>
          ) : (
            STATUS_LINE[status]
          )}
        </p>
      </header>

      {earlier.length ? (
        <details className="group rounded-2xl border border-border bg-muted/20 p-3">
          <summary className="cursor-pointer text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            Your conversation with the support assistant ({earlier.length} {earlier.length === 1 ? "message" : "messages"})
            <span className="block text-xs font-normal text-muted-foreground">
              Only you see this in your company.{" "}
              {request.escalation ? (request.escalation.sharedConversation ? "You shared it with Selestial's team." : "You didn't share it: our team sees only the summary you sent.") : null}
            </span>
          </summary>
          <ol className="mt-3 grid gap-3" aria-label="Conversation with the support assistant">
            {earlier.map((message) => (
              <Message key={message.id} message={message} now={now} companyId={companyId} />
            ))}
          </ol>
        </details>
      ) : null}

      {/* A reply that arrives while the page is open is read out; what was already here is not. */}
      <ol className="grid gap-3" aria-live="polite" aria-label="Conversation">
        {later.map((message) => (
          <Message key={message.id} message={message} now={now} companyId={companyId} />
        ))}
      </ol>

      {request.automation?.active && !readOnly ? <AiFollowUp companyId={companyId} requestId={requestId} checkIns={request.automation.checkIns} /> : null}

      {readOnly ? (
        <p className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">You&rsquo;re in a support session. You can read this request; only the company&rsquo;s own people can write to it.</p>
      ) : request.canReply ? (
        <Composer companyId={companyId} requestId={requestId} resolved={status === "resolved"} compact={compact} emailUpdates={emailUpdates} />
      ) : (
        <div className="grid justify-items-start gap-2 rounded-xl border border-border bg-muted/30 p-3 text-sm">
          <p className="text-muted-foreground">This was resolved more than 30 days ago, so it can&rsquo;t be reopened. Start a new request and mention {request.reference}; we&rsquo;ll link them.</p>
          {onReportNew ? (
            <Button type="button" size="sm" variant="outline" onClick={onReportNew}>
              Report a problem
            </Button>
          ) : null}
        </div>
      )}

      {mayConfirm ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Button type="button" variant="outline" size="sm" onClick={() => void solved()} disabled={confirming}>
            {confirming ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
            This solved it
          </Button>
          <span className="text-xs text-muted-foreground">Closes the request. You can reopen it for 30 days.</span>
          <FormError message={problem} />
        </div>
      ) : null}
    </article>
  );
}

/**
 * While Selestial AI Support is answering an email request: say so, and keep the two ways out beside it. A person, any
 * time; and no more automatic check-ins, which never stops replies from people.
 */
function AiFollowUp({ companyId, requestId, checkIns }: { companyId: Id<"companies">; requestId: Id<"supportRequests">; checkIns: boolean }) {
  const person = useMutation(api.supportEmailAgent.askForPerson);
  const setCheckIns = useMutation(api.supportEmailAgent.setCheckIns);
  const { busy, error, run } = useRun();
  return (
    <section aria-label="Selestial AI Support" className="grid gap-2 rounded-xl border border-brand-500/30 bg-brand-500/[0.06] p-3 text-sm">
      <p className="flex items-start gap-2 text-strong">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />
        <span>
          Selestial AI Support is answering this one. {checkIns ? "It checks in twice at most if it doesn't hear from you." : "Automatic check-ins are off."}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => person({ companyId, requestId }))}>
          <LifeBuoy aria-hidden />
          Ask for a person
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => setCheckIns({ companyId, requestId, on: !checkIns }))}>
          {checkIns ? "Stop check-ins" : "Turn check-ins on"}
        </Button>
      </div>
      <FormError message={error} />
    </section>
  );
}

type MessageView = FunctionReturnType<typeof api.supportRequests.get>["messages"][number];

function Message({ message, now, companyId }: { message: MessageView; now: number; companyId: Id<"companies"> }) {
  if (message.author === "system") {
    return (
      <li className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" aria-hidden />
        <span>
          {message.body} <span title={exactTime(message.at)}>· {whenWords(message.at, now)}</span>
        </span>
        <span className="h-px flex-1 bg-border" aria-hidden />
      </li>
    );
  }
  const staff = message.author === "staff";
  const assistant = message.author === "assistant";
  return (
    // A team reply is marked by its border and name; its fill stays plain so the small grey text on it stays readable.
    <li className={cn("grid gap-2 rounded-2xl border p-3", staff ? "border-brand-500/45 bg-card" : assistant ? "border-border bg-muted/40" : "border-border bg-card")}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        {staff ? <LifeBuoy className="size-3.5 text-brand-300" aria-hidden /> : null}
        <span className={cn("font-medium", staff ? "text-brand-300" : "text-strong")}>{message.name}</span>
        {message.ai ? <span className="text-muted-foreground">· AI reply, can be wrong</span> : null}
        {message.via === "email" ? (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Mail className="size-3" aria-hidden /> by email
          </span>
        ) : null}
        <span className="text-muted-foreground" title={exactTime(message.at)}>
          {whenWords(message.at, now)}
        </span>
        {message.asksForInfo ? <span className="rounded-full border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-2xs font-medium text-amber-800 dark:text-amber-300">Needs your answer</span> : null}
      </div>
      {assistant ? (
        <>
          {message.body ? <Markdown source={message.body} className="text-sm" /> : null}
          {message.cards.map((card, index) => (
            <AnswerCard key={`${card.kind}-${index}`} companyId={companyId} card={card} compact escalated />
          ))}
          {message.notice ? <p className="text-xs text-muted-foreground">{message.notice}</p> : null}
        </>
      ) : (
        <p className="text-sm leading-relaxed break-words whitespace-pre-wrap text-strong">{message.body}</p>
      )}
      {message.attachments.length ? (
        <ul className="grid gap-1.5 sm:grid-cols-2" aria-label="Files">
          {message.attachments.map((file) => (
            <FileChip key={file.id} file={file} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Composer({ companyId, requestId, resolved, compact, emailUpdates }: { companyId: Id<"companies">; requestId: Id<"supportRequests">; resolved: boolean; compact: boolean; emailUpdates: boolean }) {
  const reply = useMutation(api.supportRequests.reply);
  const attachments = useAttachments(companyId);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const labelId = useId();

  async function send(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!body.trim()) return setError("Write a message first.");
    if (attachments.waiting) return setError("A file is still being checked. Send once it's ready.");
    if (attachments.refused) return setError("Remove the files that were refused, then send.");
    setBusy(true);
    try {
      const result = await reply({ companyId, requestId, body: body.trim(), attachmentIds: attachments.readyIds });
      setBody("");
      attachments.clear();
      setSaid(result.reopened ? "Sent. The request is open again." : "Sent.");
      form.current?.querySelector("textarea")?.focus();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={form} onSubmit={send} className="grid gap-2" aria-labelledby={labelId}>
      <label id={labelId} htmlFor={`${labelId}-body`} className="text-sm font-medium text-strong">
        {resolved ? "Not fixed? Reply to reopen it" : "Reply"}
      </label>
      <TextArea
        id={`${labelId}-body`}
        value={body}
        onChange={(event) => {
          setBody(event.target.value);
          setSaid(null);
        }}
        rows={compact ? 3 : 4}
        maxLength={LIMITS.message}
        placeholder={resolved ? "What's still happening?" : "Add details, answer our question, or say what changed."}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <AttachmentPicker attachments={attachments} compact />
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={busy || attachments.waiting}>
          {busy ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <SendIcon className="size-4" aria-hidden />}
          {resolved ? "Reopen and send" : "Send"}
        </Button>
        <span className="text-xs text-muted-foreground" role="status" aria-live="polite">
          {said ?? (emailUpdates ? "You can also answer our emails." : null)}
        </span>
      </div>
    </form>
  );
}

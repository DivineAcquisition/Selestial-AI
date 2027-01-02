"use client";

/**
 * HQ › Sales › Inbox: two-way texts and email with prospects and customers, from Selestial's own acquisition
 * sender (never a company's number and never the platform's no-reply numbers). Each message shows its delivery
 * state and the checks it passed; anything inbound is shown as what they wrote, never acted on as instructions.
 */
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader } from "@/components/app/shell";
import { Hand, Paperclip, Sparkles } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, FilterTabs, ListSkeleton, Monogram, ago, formatWhen } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ConsentBadges } from "./shared";

type Thread = NonNullable<ReturnType<typeof useQuery<typeof api.growthInbox.thread>>>;
type Message = Thread["messages"][number];

const STATUS_WORDS: Record<string, { label: string; variant: "outline" | "info" | "success" | "warning" | "error" }> = {
  queued: { label: "Scheduled", variant: "info" },
  sending: { label: "Sending", variant: "info" },
  sent: { label: "Sent", variant: "outline" },
  delivered: { label: "Delivered", variant: "success" },
  failed: { label: "Failed", variant: "error" },
  unconfirmed: { label: "Not known if it went", variant: "warning" },
  cancelled: { label: "Cancelled", variant: "outline" },
  blocked: { label: "Not sent", variant: "warning" },
  dry_run: { label: "Dry run: not sent", variant: "info" },
  draft: { label: "Draft", variant: "outline" },
};

const AUTHOR_WORDS: Record<string, string> = { ai: "AI", journey: "Journey", staff: "", system: "System", contact: "" };

function Bubble({ m, canSend }: { m: Message; canSend: boolean }) {
  const cancel = useMutation(api.growthInbox.cancel);
  const resolve = useMutation(api.growthInbox.resolveUnconfirmed);
  const { run, busy, error } = useRun();
  const [why, setWhy] = useState(false);
  if (m.direction === "note")
    return (
      <li className="mx-auto w-full max-w-xl rounded-xl border border-dashed border-warning/45 bg-warning/6 px-3 py-2 text-sm">
        <p className="text-[11px] font-medium text-muted-foreground">
          Internal note · {m.authorName} · {formatWhen(m.at)}
        </p>
        <p className="whitespace-pre-wrap text-strong">{m.body}</p>
      </li>
    );
  const inbound = m.direction === "inbound";
  const status = STATUS_WORDS[m.status];
  return (
    <li className={cn("flex", inbound ? "justify-start" : "justify-end")}>
      <div className={cn("grid max-w-[85%] gap-1 rounded-2xl px-3.5 py-2.5 text-sm sm:max-w-[70%]", inbound ? "rounded-bl-md border border-border bg-card" : m.author === "staff" ? "rounded-br-md bg-brand-500 text-white" : "rounded-br-md border border-brand-500/30 bg-brand-soft text-[#1b0e45] dark:bg-brand-950 dark:text-brand-50")}>
        {m.other ? <p className="text-xs font-medium text-muted-foreground">From {m.other}. A reply here goes to the main contact, not to them.</p> : null}
        {m.subject ? <p className="text-xs font-semibold">{m.subject}</p> : null}
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</p>
        {m.attachments.length ? (
          <ul className="grid gap-0.5 text-xs">
            {m.attachments.map((a, i) => (
              <li key={i} className="flex items-center gap-1">
                <Paperclip className="size-3" aria-hidden /> {a.name} · {a.state === "refused" ? `not kept: ${a.reason ?? "not allowed"}` : a.state}
              </li>
            ))}
          </ul>
        ) : null}
        {m.unverified ? <p className="text-xs font-medium text-warning-foreground">The sender couldn&apos;t be verified: treat with care.</p> : null}
        <div className={cn("flex flex-wrap items-center gap-1.5 text-[11px]", inbound || m.author !== "staff" ? "text-muted-foreground" : "text-white/80")}>
          <span>{m.channel === "sms" ? "Text" : "Email"}</span>
          <span>·</span>
          <span>{m.status === "queued" && m.dueAt ? `due ${formatWhen(m.dueAt)}` : formatWhen(m.at)}</span>
          {!inbound ? <span>· {AUTHOR_WORDS[m.author] || m.authorName}</span> : null}
          {!inbound && status ? (
            m.author === "staff" ? (
              // On the violet bubble a coloured badge can't be read: the same words on a white chip.
              <span className="rounded-md bg-white px-1.5 py-px font-medium text-[#4f26c6]">{status.label}</span>
            ) : (
              <Badge size="sm" variant={status.variant}>
                {status.label}
              </Badge>
            )
          ) : null}
          {m.checks.length ? (
            <button type="button" className="underline underline-offset-2" onClick={() => setWhy(!why)}>
              {why ? "Hide checks" : "Checks"}
            </button>
          ) : null}
        </div>
        {m.problem ? <p className={cn("text-xs", inbound || m.author !== "staff" ? "text-destructive-foreground" : "text-white")}>{m.problem}</p> : null}
        {why ? (
          <ul className="grid gap-0.5 text-[11px] opacity-90">
            {m.checks.map((c, i) => (
              <li key={i}>
                {c.ok ? "✓" : "✕"} {c.why}
              </li>
            ))}
          </ul>
        ) : null}
        {canSend && m.status === "queued" ? (
          <Button size="xs" variant="ghost" className="justify-self-end" disabled={busy} onClick={() => void run(() => cancel({ messageId: m.id }))}>
            Cancel this message
          </Button>
        ) : null}
        {canSend && m.status === "unconfirmed" ? (
          <div className="flex flex-wrap gap-1.5">
            <span className="text-xs">The provider didn&apos;t answer, so it is never resent by itself. Did it go?</span>
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => resolve({ messageId: m.id, decision: "went" }))}>
              It went
            </Button>
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => resolve({ messageId: m.id, decision: "send_again" }))}>
              Send again
            </Button>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => resolve({ messageId: m.id, decision: "leave" }))}>
              Leave it
            </Button>
          </div>
        ) : null}
        <FormError message={error} />
      </div>
    </li>
  );
}

function AiPanel({ data }: { data: Thread }) {
  const run0 = data.aiRuns[0];
  if (!run0) return null;
  const words = run0.state === "queued" || run0.state === "working" ? "AI is reading their message…" : run0.decision === "reply" ? "AI answered within its authority" : run0.decision === "escalate" ? `AI handed this to a person: ${run0.escalation ?? ""}` : run0.decision === "draft" ? "AI drafted a reply for you" : run0.decision === "no_action" ? "AI decided nothing needed sending" : run0.state === "failed" ? `AI couldn't run: ${run0.error ?? ""}` : (run0.summary ?? "");
  return (
    <details className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs">
      <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-strong">
        <Sparkles className="size-3.5 text-brand-300" aria-hidden /> {words}
      </summary>
      <div className="mt-2 grid gap-1.5 text-muted-foreground">
        {run0.summary ? <p>{run0.summary}</p> : null}
        {run0.rules.length ? (
          <ul className="grid gap-0.5">
            {run0.rules.map((r, i) => (
              <li key={i}>
                {r.ok ? "✓" : "✕"} {r.why}
              </li>
            ))}
          </ul>
        ) : null}
        {run0.references.length ? <p>Based on: {run0.references.map((r) => r.label).join(", ")}</p> : null}
        <p>
          {run0.model ? `Model: ${run0.model}` : null}
          {run0.costMicros !== null ? ` · cost $${(run0.costMicros / 10_000).toFixed(4)} (Selestial's own cost, never a customer's balance)` : null}
        </p>
      </div>
    </details>
  );
}

/** One conversation: the messages, then the composer. Used by the Inbox and inside a contact's workspace. */
export function Conversation({ conversationId, prospectId, className }: { conversationId?: Id<"growthConversations">; prospectId?: Id<"prospects">; className?: string }) {
  const data = useQuery(api.growthInbox.thread, conversationId ? { conversationId } : prospectId ? { prospectId } : "skip");
  const send = useMutation(api.growthInbox.send);
  const note = useMutation(api.growthInbox.note);
  const takeover = useMutation(api.growthInbox.takeover);
  const markRead = useMutation(api.growthInbox.markRead);
  const draft = useMutation(api.growthAi.requestDraft);
  const { run, busy, error } = useRun();
  const [chosen, setChannel] = useState<"sms" | "email" | "note" | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const convId = data?.conversationId ?? null;
  const count = data?.messages.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [count]);
  useEffect(() => {
    if (convId) void markRead({ conversationId: convId }).catch(() => { /* A read marker on a staff screen: it stays unread and is marked the next time. */ });
  }, [convId, count, markRead]);
  const latestDraft = data?.aiRuns.find((r) => r.draft)?.draft ?? null;
  // Until someone picks, texts are the default, or email when only email can go.
  const channel = chosen ?? (data && !data.can.sms.ok && data.can.email.ok ? "email" : "sms");
  if (data === undefined) return <ListSkeleton rows={2} />;
  if (data === null) return <EmptyState title="Conversation not found" />;
  const canChannel = channel === "note" ? { ok: true as const } : data.can[channel];
  const submit = () =>
    run(async () => {
      if (channel === "note") await note({ prospectId: data.prospect.id, body });
      else await send({ prospectId: data.prospect.id, channel, body, ...(channel === "email" ? { subject } : {}) });
      setBody("");
      setSubject("");
    });
  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <Link href={`/sales/contacts/${data.prospect.id}`} className="block truncate text-sm font-semibold text-strong hover:underline">
            {data.prospect.title}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{[data.prospect.phone, data.prospect.email].filter(Boolean).join(" · ") || "No phone or email"}</p>
        </div>
        <ConsentBadges consent={data.prospect.consent} />
        {data.takeover ? (
          <Badge variant="warning">
            <Hand className="size-3" aria-hidden /> {data.takeover.mine ? "You've taken over" : `${data.takeover.by ?? "Staff"} has taken over`}
          </Badge>
        ) : null}
        {data.can.send ? (
          <Button size="xs" variant={data.takeover ? "outline" : "ghost"} disabled={busy} onClick={() => void run(() => takeover({ prospectId: data.prospect.id, take: !data.takeover }))}>
            {data.takeover ? "Release to automation" : "Take over"}
          </Button>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {data.messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No messages yet.</p>
        ) : (
          <ol className="grid gap-2.5">
            {data.messages.map((m) => (
              <Bubble key={m.id} m={m} canSend={data.can.send} />
            ))}
          </ol>
        )}
        <div ref={end} />
      </div>
      <div className="grid gap-2 border-t border-border p-3">
        <AiPanel data={data} />
        {data.can.send ? (
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <FilterTabs
                label="Send as"
                value={channel}
                onChange={setChannel}
                options={[
                  { value: "sms", label: "Text" },
                  { value: "email", label: "Email" },
                  { value: "note", label: "Internal note" },
                ]}
              />
              {channel !== "note" && latestDraft ? (
                <Button type="button" size="xs" variant="ghost" onClick={() => setBody(latestDraft)}>
                  Use AI draft
                </Button>
              ) : null}
              {channel !== "note" ? (
                <Button type="button" size="xs" variant="ghost" disabled={busy || data.stopped} onClick={() => void run(() => draft({ prospectId: data.prospect.id }))}>
                  <Sparkles className="size-3.5" aria-hidden /> Draft with AI
                </Button>
              ) : null}
            </div>
            {!canChannel.ok ? <p className="text-xs text-warning-foreground">{canChannel.why}</p> : null}
            {channel === "email" ? <Input aria-label="Subject" placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} /> : null}
            <Textarea aria-label={channel === "note" ? "Internal note" : "Message"} rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={channel === "note" ? "Only staff see this" : "Write a message"} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">{channel === "sms" ? `${body.length} characters · from Selestial's acquisition number` : channel === "email" ? "From Selestial's acquisition address; replies come back here" : "Not sent to anyone"}</span>
              <Button type="submit" size="sm" disabled={busy || !body.trim() || !canChannel.ok || (channel !== "note" && data.stopped)}>
                {channel === "note" ? "Add note" : "Send"}
              </Button>
            </div>
          </form>
        ) : (
          <p className="text-xs text-muted-foreground">You can read this conversation; sending needs the Growth send permission.</p>
        )}
        <FormError message={error} />
      </div>
    </div>
  );
}

const FILTERS = [
  { value: "needs_reply", label: "Needs reply" },
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  { value: "mine", label: "Mine" },
  { value: "takeover", label: "Taken over" },
] as const;
type Filter = (typeof FILTERS)[number]["value"];

export function GrowthInbox() {
  const params = useSearchParams();
  const router = useRouter();
  const selected = (params.get("thread") as Id<"growthConversations"> | null) ?? null;
  const [filter, setFilter] = useState<Filter>((FILTERS.find((f) => f.value === params.get("filter"))?.value ?? "needs_reply") as Filter);
  const [query, setQuery] = useState("");
  const [now] = useState(() => Date.now());
  const list = usePaginatedQuery(api.growthInbox.threads, { filter }, { initialNumItems: 40 });
  const shown = query.trim() ? list.results.filter((t) => `${t.title} ${t.person ?? ""} ${t.preview ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())) : list.results;
  return (
    <div className="grid gap-4">
      <PageHeader title="Inbox" lead="Texts and email with prospects and customers. A reply pauses automation for that person until it is reassessed." />
      <div className="grid min-h-[36rem] overflow-hidden rounded-2xl border border-border bg-card lg:grid-cols-[22rem_minmax(0,1fr)]">
        <aside className={cn("flex min-h-0 flex-col border-border lg:border-r", selected ? "hidden lg:flex" : "flex")}>
          <div className="grid gap-2 border-b border-border p-3">
            <FilterTabs label="Conversations" value={filter} onChange={setFilter} options={FILTERS} className="flex-wrap" />
            <Input aria-label="Filter conversations" placeholder="Filter loaded conversations" value={query} onChange={(e) => setQuery(e.target.value)} className="h-8" />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.status === "LoadingFirstPage" ? (
              <div className="p-3">
                <ListSkeleton rows={3} />
              </div>
            ) : shown.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">{filter === "needs_reply" ? "No one is waiting on a reply." : "No conversations here."}</p>
            ) : (
              <ul className="divide-y divide-border">
                {shown.map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => router.replace(`/sales/inbox?thread=${t.id}&filter=${filter}`)} aria-current={t.id === selected ? "true" : undefined} className="flex w-full items-start gap-3 px-3 py-3 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 aria-[current=true]:bg-brand-500/8">
                      <Monogram name={t.title} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className={cn("truncate text-sm text-strong", t.unread ? "font-semibold" : "font-medium")}>{t.title}</span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">{ago(t.at, now)}</span>
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {t.lastDirection === "outbound" ? "You: " : ""}
                          {t.preview ?? "—"}
                        </span>
                        <span className="mt-1 flex flex-wrap gap-1">
                          {t.needsReply ? <Badge size="sm" variant="error">Needs reply</Badge> : null}
                          {t.unread ? <Badge size="sm" variant="info">{t.unread} new</Badge> : null}
                          {t.takeover ? <Badge size="sm" variant="warning">{t.takeover}</Badge> : null}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {list.status === "CanLoadMore" ? (
              <div className="p-3 text-center">
                <Button size="xs" variant="outline" onClick={() => list.loadMore(40)}>
                  Load more
                </Button>
              </div>
            ) : null}
          </div>
        </aside>
        <section className={cn("min-h-0", selected ? "flex flex-col" : "hidden lg:flex lg:flex-col")} aria-label="Conversation">
          {selected ? (
            <>
              <button type="button" className="border-b border-border px-4 py-2 text-left text-xs text-muted-foreground lg:hidden" onClick={() => router.replace(`/sales/inbox?filter=${filter}`)}>
                ← All conversations
              </button>
              <Conversation key={selected} conversationId={selected} className="h-[40rem] flex-1" />
            </>
          ) : (
            <div className="m-auto p-8 text-center text-sm text-muted-foreground">Choose a conversation.</div>
          )}
        </section>
      </div>
    </div>
  );
}

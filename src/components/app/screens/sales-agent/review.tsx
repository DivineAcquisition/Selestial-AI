"use client";

/**
 * What Sales prepared and is holding for a person: the first review batch, decided once by the Owner,
 * and after that each draft that needs approval under the Owner's permissions. A person reads exactly
 * what will be sent, to whom and what sending it does, and may edit the words first. Each item is
 * checked again at the moment it is decided.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { eyebrow } from "@/components/app/agent";
import type { Need } from "@/components/app/agent-home/frame";
import { SegmentEstimate } from "@/components/app/billing/segment-estimate";
import { useCompany } from "@/components/app/company";
import { FormError, TextArea, useRun } from "@/components/app/form";
import { Mark } from "@/components/app/sales/look";
import { AlertTriangle, Check, ChevronRight, Mail, PenLine, SendIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usd } from "@/lib/app/finance";
import { until } from "@/lib/app/format";
import { recordHref } from "@/lib/app/record-link";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { ChannelIcon, plural } from "./shared";
import { RadioButtonGroup } from "@/components/ui/selection";

type Waiting = FunctionReturnType<typeof api.salesActions.waiting>;
type Item = Waiting["pending"][number];

/** One prepared message as it will go out: recipient, words, the quote it carries, what sending does, and why. */
function Preview({ item, body, onBody, editing, disabled }: { item: Item; body: string; onBody: (value: string) => void; editing: boolean; disabled?: boolean }) {
  return (
    <div className="grid gap-2.5">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <ChannelIcon channel={item.channel} />
        <span className="font-medium text-strong">{item.kindWords}</span>
        <span aria-hidden>·</span>
        To {item.recipient.name}
        {item.recipient.to ? ` (${item.recipient.to})` : ""}
        {item.recipient.channel ? ` by ${item.recipient.channel === "sms" ? "text" : "email"}` : ""}
      </p>
      {item.subject && item.channel === "email" ? <p className="text-xs font-semibold text-strong">Subject: {item.subject}</p> : null}
      {editing ? (
        <TextArea value={body} onChange={(event) => onBody(event.target.value)} rows={5} disabled={disabled} aria-label={`Message to ${item.recipient.name}`} />
      ) : (
        <blockquote className="rounded-lg border-l-2 border-brand-500/50 bg-muted/40 px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap text-strong">{body.replaceAll("{link}", "[quote link]")}</blockquote>
      )}
      {editing && item.editable.includes("{link}") ? <p className="text-xs text-muted-foreground">Keep {"{link}"} where the customer’s private quote link should go.</p> : null}
      {item.quote ? (
        <p className="rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
          <span className="font-semibold text-strong">Quote:</span>{" "}
          {usd(item.quote.totalCents)} {item.quote.per} for {item.quote.service}
          {item.quote.depositCents ? ` · deposit ${usd(item.quote.depositCents)}` : ""}
        </p>
      ) : null}
      <p className="text-xs leading-relaxed text-muted-foreground">
        <span className="font-semibold text-strong">If you send it:</span> {item.consequence}
      </p>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer font-medium text-brand-300 underline-offset-4 select-none hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">Why Sales prepared this</summary>
        <div className="mt-2 grid gap-1.5">
          <p>{item.reason}</p>
          {item.evidence.map((row, index) => (
            <p key={`${row.label}-${index}`}>
              <span className="font-medium text-strong">{row.label}:</span> {row.detail}
            </p>
          ))}
          <p>Wording: {item.writtenBy}.</p>
        </div>
      </details>
      {item.stale ? (
        <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>This no longer applies and will not be sent: {item.stale}</span>
        </p>
      ) : null}
    </div>
  );
}

function PendingItem({ item, canDecide, onOpen }: { item: Item; canDecide: boolean; onOpen?: (id: string) => void }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.salesActions.decide);
  const { busy, error, run, setError } = useRun();
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(item.editable);
  const act = (decision: "send" | "skip") =>
    run(async () => {
      const result = await decide({ companyId, actionId: item.actionId, decision, ...(decision === "send" && editing && body !== item.editable ? { body } : {}) });
      if (!result.ok) setError(result.detail);
    });
  return (
    <li className="grid gap-3 rounded-xl border border-border bg-background p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {onOpen ? (
          <button type="button" onClick={() => onOpen(item.opportunityId)} className="text-sm font-semibold text-strong underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            {item.customer}
          </button>
        ) : (
          <p className="text-sm font-semibold text-strong">{item.customer}</p>
        )}
        <Badge variant="warning" size="sm">
          Needs your approval
        </Badge>
      </div>
      <Preview item={item} body={body} onBody={setBody} editing={editing} disabled={busy} />
      <FormError message={error} />
      {canDecide ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" loading={busy} disabled={Boolean(item.stale)} onClick={() => void act("send")}>
            <SendIcon aria-hidden />
            {editing && body !== item.editable ? "Send my edit" : "Approve and send"}
          </Button>
          {item.body ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing((value) => !value)}>
              <PenLine aria-hidden />
              {editing ? "Stop editing" : "Edit"}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act("skip")}>
            Set aside
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">An Owner or Manager decides this.</p>
      )}
    </li>
  );
}

type BatchMessaging = Extract<Waiting["firstBatch"], { decided: false }>["messaging"];

/** The bulk preview: who gets a message and who can't, segments, cost against the balance and the batch limit, and no AI credits. */
function BatchCost({ preview }: { preview: NonNullable<BatchMessaging> }) {
  return (
    <div className={cn("rounded-xl border px-3.5 py-3 text-sm", preview.overLimit ? "border-destructive/40 bg-destructive/10" : preview.problem ? "border-warning/40 bg-warning/10" : "border-border bg-card")} role="status">
      <p className={eyebrow}>Before you send</p>
      <p className="mt-1 text-strong">{preview.words}</p>
      {preview.problem ? <p className="mt-1 font-medium text-strong">{preview.problem}</p> : null}
      {preview.excluded.length ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-medium text-brand-600">Who won&apos;t get one, and why ({preview.excluded.length})</summary>
          <ul className="mt-1 grid gap-1 text-xs text-muted-foreground">
            {preview.excluded.map((row) => (
              <li key={row.name + row.why}>
                <span className="font-medium text-strong">{row.name}</span>: {row.why}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <p className="mt-2 text-xs text-muted-foreground">Estimated for every message Sales prepared; setting some aside lowers it. The final charge uses the carrier&apos;s count.</p>
    </div>
  );
}

function FirstBatch({ batchId, items, owner, messaging }: { batchId: Id<"salesBatches">; items: Item[]; owner: boolean; messaging?: BatchMessaging }) {
  const { companyId } = useCompany();
  const decideBatch = useMutation(api.salesActions.decideBatch);
  const { busy, error, run } = useRun();
  const [choice, setChoice] = useState<Record<string, "send" | "skip">>({});
  const [bodies, setBodies] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [done, setDone] = useState<{ sent: number; skipped: number; problems: string[] } | null>(null);
  const chosen = (item: Item) => choice[item.actionId] ?? (item.stale ? "skip" : "send");
  const sending = items.filter((item) => chosen(item) === "send").length;

  if (done) {
    return (
      <div className="rounded-xl border border-success/40 bg-success/10 px-4 py-3 text-sm text-strong" role="status">
        <p className="font-semibold">First review done: {plural(done.sent, "message")} sent, {done.skipped} set aside.</p>
        <p className="mt-1 text-muted-foreground">From here Sales acts under the permissions in Settings. Nothing about those changed.</p>
        {done.problems.map((problem) => (
          <p key={problem} className="mt-1 text-warning-foreground">
            {problem}
          </p>
        ))}
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <div className="rounded-xl border border-brand-500/30 bg-brand-500/5 px-3.5 py-3">
        <p className={eyebrow}>First review</p>
        <p className="mt-1 text-sm font-medium text-strong">Sales has prepared its first {plural(items.length, "message")} and sent none of them.</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Read each one, edit the words if you like, and choose which go out. After this one review Sales works under the permissions you set in Settings; approving here does not change them.
        </p>
      </div>
      <ul className="grid gap-3">
        {items.map((item) => {
          const state = chosen(item);
          return (
            <li key={item.actionId} className={cn("grid gap-3 rounded-xl border bg-background p-3.5", state === "send" ? "border-brand-500/40" : "border-border opacity-80")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-strong">{item.customer}</p>
                <RadioButtonGroup className="inline-flex rounded-lg border border-border bg-card p-0.5" aria-label={`Decision for ${item.customer}`}>
                  {(["send", "skip"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      disabled={!owner || busy || (value === "send" && Boolean(item.stale))}
                      role="radio" aria-checked={state === value}
                      onClick={() => setChoice((before) => ({ ...before, [item.actionId]: value }))}
                      className={cn("inline-flex min-h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50", state === value ? (value === "send" ? "bg-brand-500 text-white" : "bg-muted text-strong") : "text-muted-foreground hover:text-strong")}
                    >
                      {state === value ? <Check className="size-3" aria-hidden /> : null}
                      {value === "send" ? "Send" : "Set aside"}
                    </button>
                  ))}
                </RadioButtonGroup>
              </div>
              <Preview item={item} body={bodies[item.actionId] ?? item.editable} onBody={(value) => setBodies((before) => ({ ...before, [item.actionId]: value }))} editing={editing === item.actionId} disabled={busy} />
              {owner && item.recipient.channel === "sms" && state === "send" ? <SegmentEstimate body={(bodies[item.actionId] ?? item.editable).replace("{link}", "https://app.selestial.com/q/xxxxxxxxxxxxxxxxxxxxxxxx")} agent /> : null}
              {owner && item.body ? (
                <div>
                  <Button size="xs" variant="outline" disabled={busy} onClick={() => setEditing(editing === item.actionId ? null : item.actionId)}>
                    <PenLine aria-hidden />
                    {editing === item.actionId ? "Done editing" : "Edit the words"}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {messaging ? <BatchCost preview={messaging} /> : null}
      <FormError message={error} />
      {owner ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            loading={busy}
            onClick={() =>
              void run(async () => {
                const result = await decideBatch({ companyId, batchId, items: items.map((item) => ({ actionId: item.actionId, decision: chosen(item), ...(chosen(item) === "send" && bodies[item.actionId] !== undefined && bodies[item.actionId] !== item.editable ? { body: bodies[item.actionId] } : {}) })) });
                setDone({ sent: result.sent, skipped: result.skipped, problems: result.results.filter((row) => !row.ok).map((row) => row.detail) });
              })
            }
          >
            <SendIcon aria-hidden />
            {sending === 0 ? "Set all aside and finish the review" : `Send ${sending} and finish the review`}
          </Button>
          <p className="text-xs text-muted-foreground">Each message is checked again as it goes. One that can no longer be sent is set aside and the rest still go.</p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">The Owner decides the first review.</p>
      )}
    </div>
  );
}

type Attention = FunctionReturnType<typeof api.salesInquiries.overview>["attention"][number];

function NeedRow({ name, segment, words, flag, open, onToggle, href, action, children }: { name: string; segment?: string | null; words: React.ReactNode; flag?: string | null; open?: boolean; onToggle?: () => void; href?: string; action: string; children?: React.ReactNode }) {
  const className = "group flex w-full items-center gap-3.5 rounded-xl px-1 py-3.5 text-left focus-visible:outline-2 focus-visible:outline-brand-500 sm:px-2";
  const body = (
    <>
        <Mark name={name} segment={segment} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base leading-tight font-semibold tracking-[-0.015em] text-strong">{name}</span>
          <span className="mt-0.5 line-clamp-2 block text-sm leading-snug text-muted-foreground">
            {flag ? <span className="font-semibold text-state-selected-ink">{flag} </span> : null}
            {words}
          </span>
        </span>
        <span className="hidden min-h-10 shrink-0 items-center rounded-xl bg-brand-soft px-3.5 text-sm font-semibold text-brand-pressed transition-colors group-hover:bg-brand-500 group-hover:text-white sm:inline-flex dark:text-brand-200">{open ? "Close" : action}</span>
        <ChevronRight aria-hidden className={cn("size-4.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none sm:hidden", open && "rotate-90")} />
    </>
  );
  return (
    <li className="border-line-subtle not-first:border-t">
      {href ? (
        <Link href={href} className={className}>
          {body}
        </Link>
      ) : (
        <button type="button" aria-expanded={open} onClick={onToggle} className={className}>
          {body}
        </button>
      )}
      {open ? <div className="pb-4">{children}</div> : null}
    </li>
  );
}

/**
 * Everyone who needs a person, one line each: a message Sales is holding opens in its line, to read, edit and decide there;
 * an opportunity whose next step is a person's opens its record.
 */
/** What waits on a person, once each: the first messages, each message to decide, then opportunities that need something else. */
function waitingOn(waiting: Waiting, attention: readonly Attention[]) {
  const batch = !waiting.firstBatch.decided && waiting.firstBatch.batchId && waiting.firstBatch.items.length > 0 ? waiting.firstBatch : null;
  // A message to decide already says what its opportunity needs, so the opportunity isn't listed twice.
  const held = new Set<string>([...waiting.pending, ...(batch?.items ?? [])].map((item) => item.opportunityId));
  return { batch, pending: waiting.pending, others: attention.filter((card) => !held.has(card.opportunityId)) };
}
const saidIn = (item: Item) => `“${item.editable.replaceAll("{link}", "[quote link]").replace(/\s+/g, " ").trim()}”`;

/** The same, as the cards on Sales's Home. A message is read and sent right there. */
export function salesNeeds(waiting: Waiting, attention: readonly Attention[], now: number, onOpen: (id: string) => void): Need[] {
  const { batch, pending, others } = waitingOn(waiting, attention);
  return [
    ...(batch ? [{ key: "batch", name: "First messages", icon: Mail, title: "Read Sales’s first messages", detail: `${plural(batch.items.length, "message")}, none sent yet`, press: "Review", body: <FirstBatch batchId={batch.batchId!} items={batch.items} owner={!waiting.ownerOnlyBatch} messaging={batch.messaging} /> }] : []),
    ...pending.map((item) => ({ key: item.actionId as string, name: item.customer, title: `Read the reply to ${item.customer}`, detail: saidIn(item), press: "Read", body: <ul><PendingItem item={item} canDecide={waiting.canDecide} onOpen={onOpen} /></ul> })),
    ...others.map((card) => ({ key: card.opportunityId as string, name: card.customer, title: card.customer, late: card.nextAction && until(card.nextAction.dueAt, now).late ? "Late." : null, detail: card.nextAction?.what ?? card.attentionWords, press: "Open", href: recordHref("opportunity", card.opportunityId) })),
  ];
}

export function NeedsYou({ attention, onOpen, now }: { attention: readonly Attention[]; onOpen: (id: string) => void; now: number }) {
  const { companyId } = useCompany();
  const waiting = useQuery(api.salesActions.waiting, { companyId });
  const [openId, setOpenId] = useState<string | null>(null);
  if (waiting === undefined) return <Skeleton className="h-28 rounded-2xl" />;
  const { batch, pending, others } = waitingOn(waiting, attention);
  const toggle = (id: string) => setOpenId((current) => (current === id ? null : id));
  const total = pending.length + (batch ? 1 : 0) + others.length;
  return (
    <section aria-labelledby="sales-needs" className="min-w-0">
      <h2 id="sales-needs" className="mb-2.5 font-heading text-xl font-semibold tracking-[-0.03em] text-strong">
        {total === 0 ? "Nothing needs you" : total === 1 ? "One needs you" : `${total} need you`}
      </h2>
      {total === 0 ? (
        <p className="rounded-[1.35rem] border border-border bg-card px-5 py-4 text-sm text-muted-foreground">No opportunity is waiting on a person. Sales is waiting on customers, or on a reminder’s time.</p>
      ) : (
        <ul className="rounded-[1.5rem] border border-border bg-card px-3 py-1 shadow-(--elevation-xs) sm:px-4">
          {batch ? (
            <NeedRow name="First messages" words={`Sales wrote its first ${plural(batch.items.length, "message")} and sent none of them.`} open={openId === "batch"} onToggle={() => toggle("batch")} action="Review them">
              <FirstBatch batchId={batch.batchId!} items={batch.items} owner={!waiting.ownerOnlyBatch} messaging={batch.messaging} />
            </NeedRow>
          ) : null}
          {pending.map((item) => (
            <NeedRow key={item.actionId} name={item.customer} words={`${item.kindWords}: ${saidIn(item)}`} open={openId === item.actionId} onToggle={() => toggle(item.actionId)} action="Read the reply">
              <ul>
                <PendingItem item={item} canDecide={waiting.canDecide} onOpen={onOpen} />
              </ul>
            </NeedRow>
          ))}
          {others.map((card) => {
            const due = card.nextAction ? until(card.nextAction.dueAt, now) : null;
            return <NeedRow key={card.opportunityId} name={card.customer} segment={card.kindWords === "Commercial" ? "commercial" : null} flag={due?.late ? "Late." : null} words={card.nextAction?.what ?? card.attentionWords} href={recordHref("opportunity", card.opportunityId)} action="Open" />;
          })}
        </ul>
      )}
    </section>
  );
}

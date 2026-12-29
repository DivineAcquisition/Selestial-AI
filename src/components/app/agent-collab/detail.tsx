"use client";

/**
 * One agent conversation, from the record (convex/agentCollab.ts): how it ended or what happens next first, then what was
 * asked, checked and answered in order. What an answer rests on opens under it, record by record, for whoever reads. An
 * answer that no longer holds says so where it stands; nothing here shows a model's reasoning, a prompt or a tool's data.
 *
 * A person can answer the one question waiting for them, add a note, ask the same agent further, pause or cancel. None of
 * that approves an action: that stays in Approvals, which this links to.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { ActorAvatar, AgentAvatar, type AgentId } from "@/components/app/agent";
import { StatusPill } from "@/components/app/agentic/status";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, BellRing, CheckCircle2, ChevronRight, CircleDashed, CircleSlash, ClipboardList, Sparkles, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields/confirm";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { dayName, whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { AnswerQuestion, ConversationStatus, Deadline, Faces } from "./parts";
import { cancelWords, dateLook, figure, metricWords, nextWords, requestLook, saidWords, SUPPORT, type ConversationMessage, type ConversationView } from "./words";

export function ConversationDetail({ conversationId }: { conversationId: string }) {
  const { companyId } = useCompany();
  const view = useQuery(api.agentCollab.get, { companyId, conversationId });
  if (view === undefined)
    return (
      <div className="grid gap-3 p-4 sm:p-5" aria-busy="true" aria-label="Loading the agent conversation">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-20" />
        <Skeleton className="h-40" />
      </div>
    );
  // Removed, another company's, and someone else's private chat read the same: nothing says which.
  if (view === null)
    return (
      <div className="grid gap-1 p-5">
        <p className="text-base font-semibold text-strong">This conversation can&rsquo;t be opened</p>
        <p className="text-sm text-muted-foreground">It may have been deleted with the chat it came from, or you may not have access to it.</p>
      </div>
    );
  return <Opened view={view} />;
}

function Opened({ view }: { view: ConversationView }) {
  const settled = view.status === "resolved" || view.status === "cancelled";
  return (
    <div className="grid gap-5 p-4 sm:p-5">
      <header className="grid gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <Faces agents={view.participants} />
          <ConversationStatus row={view} />
          <span className="text-xs text-muted-foreground">
            <Deadline row={view} />
          </span>
        </div>
        <h2 className="font-heading text-lg leading-snug text-balance text-strong">{view.subject}</h2>
        {view.restrictions.length ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="Limits you set">
            {view.restrictions.map((limit) => (
              <li key={limit}>
                <StatusPill tone="info" icon={CircleSlash} label={limit} title="Held through every question, retry and answer until you say otherwise." />
              </li>
            ))}
          </ul>
        ) : null}
      </header>

      <Standing view={view} />

      {view.waiting.map((waiting) => (
        <AnswerQuestion key={`${waiting.requestId}:${waiting.revision}`} conversationId={view.id} waiting={waiting} />
      ))}
      {view.approvals.length ? <Approvals view={view} /> : null}
      {view.milestones.length ? <Milestones view={view} /> : null}

      <Discussion view={view} />
      {view.may.takePart ? <TakePart view={view} settled={settled} /> : null}
      <About view={view} />
    </div>
  );
}

/** The conclusion, or where it stands, before anything else. */
function Standing({ view }: { view: ConversationView }) {
  const stuck = view.status === "blocked" || view.delivery !== null || Boolean(view.off && view.status !== "resolved" && view.status !== "cancelled");
  return (
    <section aria-label="Outcome and next step" className={cn("grid gap-2 rounded-2xl border p-4", stuck ? "border-warning/40 bg-warning/5" : "border-brand-500/25 bg-brand-500/5")}>
      {view.outcome ? <p className="text-sm leading-relaxed whitespace-pre-line text-strong">{view.outcome}</p> : null}
      <p className={cn("flex items-start gap-2 text-sm", view.outcome ? "text-muted-foreground" : "font-medium text-strong")}>
        {stuck ? <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" /> : <ArrowRight aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" />}
        <span>
          <span className="sr-only">Next: </span>
          {nextWords(view)}
          {view.follows?.href && !view.paused ? (
            <>
              {" "}
              <Link href={view.follows.href} className="font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                Open the case
              </Link>
            </>
          ) : null}
        </span>
      </p>
      {view.limit && !["resolved", "cancelled"].includes(view.status) ? <p className="text-xs text-muted-foreground">{view.limit} Agents go no further here; ask in the agent&rsquo;s own chat to start fresh.</p> : null}
      {view.chat ? (
        <Link href={view.chat.href} className="w-fit text-xs font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
          Open the chat it came from
        </Link>
      ) : null}
    </section>
  );
}

function Approvals({ view }: { view: ConversationView }) {
  const { timezone } = useCompany();
  const now = useNow();
  return (
    <section aria-label="Waiting in Approvals" className="grid gap-2">
      {view.approvals.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-card p-3.5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-strong">{row.summary}</p>
            <p className="text-xs text-muted-foreground">Nothing happens until someone decides{now && row.decideBy ? `, by ${whenLabel(row.decideBy, now, timezone)}` : ""}.</p>
          </div>
          <Button size="sm" variant="outline" render={<Link href={row.href} />}>
            Review in Approvals
          </Button>
        </div>
      ))}
    </section>
  );
}

/** A recovery's three milestones. One never stands in for another. */
function Milestones({ view }: { view: ConversationView }) {
  const { timezone } = useCompany();
  const now = useNow();
  return (
    <section aria-label="What the recovery still needs" className="grid gap-2 rounded-2xl border border-border bg-card p-4">
      <ol className="grid gap-2.5 @xl/record:grid-cols-3">
        {view.milestones.map((row) => (
          <li key={row.key} className="flex items-start gap-2 text-sm">
            {row.state === "done" ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" /> : <CircleDashed aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
            <span className="min-w-0">
              <span className="block font-medium text-strong">
                {row.label}
                <span className="font-normal text-muted-foreground"> · {row.state === "done" ? "Done" : row.state === "not_needed" ? "Not needed" : "Not yet"}</span>
              </span>
              <span className="block text-xs text-muted-foreground">
                {row.detail}
                {row.at && now ? ` ${dayName(row.at, timezone)}.` : ""}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Discussion({ view }: { view: ConversationView }) {
  return (
    <section aria-label="Discussion" className="grid gap-3">
      <h3 className="text-sm font-semibold text-strong">Discussion</h3>
      {view.earlier ? <p className="text-xs text-muted-foreground">The first messages aren&rsquo;t shown: this conversation is a long one.</p> : null}
      <ol className="grid gap-4">
        {view.messages.map((message) => (
          <li key={message.id}>
            <Message message={message} />
          </li>
        ))}
      </ol>
    </section>
  );
}

function Face({ who }: { who: ConversationMessage["from"] }) {
  if (who.agent) return <AgentAvatar agent={who.agent as AgentId} size="sm" />;
  if (who.kind === "person") return <ActorAvatar label={who.name} />;
  return (
    <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full border border-brand-500/30 bg-brand-500/10 text-brand-300">
      <Sparkles className="size-3.5" />
    </span>
  );
}

function Message({ message }: { message: ConversationMessage }) {
  const { timezone } = useCompany();
  const now = useNow();
  const held = message.outdated !== null;
  return (
    <article className="flex gap-2.5">
      <Face who={message.from} />
      <div className="grid min-w-0 flex-1 gap-1.5 pt-0.5">
        <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
          <span className="font-semibold text-strong">{message.from.name}</span>
          <span className="text-muted-foreground">{saidWords(message)}</span>
          {now ? (
            <time dateTime={new Date(message.at).toISOString()} className="text-xs text-muted-foreground tabular-nums">
              {whenLabel(message.at, now, timezone)}
            </time>
          ) : null}
        </p>
        {held ? (
          <p className="flex items-start gap-1.5 rounded-lg border border-warning/40 bg-warning/5 px-2.5 py-1.5 text-xs text-strong">
            <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-warning-foreground" />
            <span>
              <span className="font-medium">No longer holds.</span> {message.outdated!.why}
            </span>
          </p>
        ) : null}
        <p className={cn("text-sm leading-relaxed whitespace-pre-line wrap-anywhere", message.redacted ? "text-muted-foreground italic" : held ? "text-muted-foreground" : "text-foreground")}>{message.text}</p>
        {message.findings.length ? (
          <dl className={cn("flex flex-wrap gap-1.5", held && "opacity-70")}>
            {message.findings.map((row, index) => (
              <div key={`${row.metric}:${index}`} title={SUPPORT[row.support as keyof typeof SUPPORT]?.title} className="rounded-xl border border-border bg-background/40 px-2.5 py-1.5">
                <dt className="text-2xs text-muted-foreground">
                  {metricWords(row.metric)}
                  {row.support === "verified" ? "" : ` · ${SUPPORT[row.support as keyof typeof SUPPORT]?.label.toLowerCase() ?? "not checked"}`}
                </dt>
                <dd className="text-sm font-semibold text-strong tabular-nums">{figure(row)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {message.recommendation ? (
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-strong">Suggests:</span> {message.recommendation}
          </p>
        ) : null}
        {message.unknowns.length ? (
          <div className="text-sm text-muted-foreground">
            <span className="font-medium text-strong">Not confirmed:</span>{" "}
            {message.unknowns.length === 1 ? (
              message.unknowns[0]
            ) : (
              <ul className="mt-0.5 list-disc pl-4">
                {message.unknowns.map((row) => (
                  <li key={row}>{row}</li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        {message.actions.length ? (
          <p className="flex items-start gap-1.5 text-sm text-strong">
            <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" />
            <span>
              <span className="font-medium">Carried out:</span> {message.actions.join("; ")}
            </span>
          </p>
        ) : null}
        {message.check ? <Check check={message.check} /> : null}
        {message.evidence.length ? <Evidence rows={message.evidence} /> : null}
      </div>
    </article>
  );
}

const summary = "flex min-h-8 w-fit cursor-pointer list-none items-center gap-1 rounded-md text-xs font-medium text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden";
const Caret = () => <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90 motion-reduce:transition-none" />;

/** What it rests on, each with its kind, when it was true and the record itself where this person may open it. */
function Evidence({ rows }: { rows: ConversationMessage["evidence"] }) {
  const { timezone } = useCompany();
  const now = useNow();
  return (
    <details className="group">
      <summary className={summary}>
        <Caret />
        What this rests on ({rows.length})
      </summary>
      <ul className="mt-1 grid gap-1.5 border-l-2 border-border pl-3">
        {rows.map((row, index) => (
          <li key={index} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
            <span title={SUPPORT[row.kind].title} className={cn("inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 text-2xs font-medium", row.kind === "verified" ? "border-success/30 bg-success/10 text-success-foreground" : row.kind === "suggestion" ? "border-dashed border-border text-muted-foreground" : "border-info/30 bg-info/10 text-info-foreground")}>
              {SUPPORT[row.kind].label}
            </span>
            <span className={row.withheld ? "text-muted-foreground italic" : "text-strong"}>{row.label}</span>
            {row.record?.href ? (
              <Link href={row.record.href} className="font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                {row.record.label}
              </Link>
            ) : null}
            <span className="text-muted-foreground">{now ? `as of ${whenLabel(row.asOf, now, timezone)}` : ""}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Every date that was checked, day by day: the figures above are counted from these. */
function Check({ check }: { check: NonNullable<ConversationMessage["check"]> }) {
  const now = useNow();
  return (
    <div className="grid gap-2">
      {check.options.map((option) => (
        <details key={option.label} className="group rounded-xl border border-border bg-background/40">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
            <Caret />
            <span className="min-w-0 flex-1 font-medium text-strong">{option.label}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {option.covered} of {option.outOf} dates{option.unverified ? `, ${option.unverified} not checked` : ""}
            </span>
          </summary>
          <div className="grid gap-2 border-t border-border px-3 py-2.5">
            {option.sameLead.length ? <p className="text-xs text-muted-foreground">Free on every date: {option.sameLead.join(", ")}</p> : null}
            <ul className="grid gap-1.5">
              {option.dates.map((date) => {
                const look = dateLook(date.state);
                return (
                  <li key={date.date} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                    <span className="w-24 shrink-0 text-strong tabular-nums">{dayName(date.startsAt, check.timezone)}</span>
                    <StatusPill tone={look.tone} label={look.label} />
                    <span className="min-w-0 text-muted-foreground">
                      {date.state === "covered" ? "" : date.why}
                      {date.conflicts.length ? ` ${date.conflicts.map((row) => `${row.name}: ${row.reason}`).join("; ")}` : ""}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </details>
      ))}
      <p className="text-xs text-muted-foreground">
        A crew of {check.crew}, travel time included{now ? `, as the schedule stood ${whenLabel(check.checkedAt, now, check.timezone)}` : ""}. Free is not booked: nobody has been asked, and no time is held.
      </p>
    </div>
  );
}

/** A note, a further question, a pause or an end. Labelled as internal, and never an approval. */
function TakePart({ view, settled }: { view: ConversationView; settled: boolean }) {
  const { companyId } = useCompany();
  const addNote = useMutation(api.agentCollabWork.addNote);
  const followUp = useMutation(api.agentCollabWork.followUp);
  const pause = useMutation(api.agentCollabWork.pause);
  const cancel = useMutation(api.agentCollabWork.cancel);
  const { busy, error, run } = useRun();
  const { ask, element } = useConfirm();
  const [to, setTo] = useState("note");
  const [text, setText] = useState("");
  const [told, setTold] = useState<string | null>(null);
  const further = view.requests.filter((row) => row.mayFollowUp);
  const noted = view.status !== "cancelled" && !settled;
  const options = [...(noted ? [{ value: "note", label: "Add a note for the agents" }] : []), ...further.map((row) => ({ value: row.id as string, label: `Ask ${row.toName} something further` }))];
  const chosen = options.some((row) => row.value === to) ? to : (options[0]?.value ?? null);
  const asking = chosen !== "note" ? (further.find((row) => row.id === chosen) ?? null) : null;
  const words = cancelWords(view);
  return (
    <section aria-label="Take part" className="grid gap-3 rounded-2xl border border-border bg-card p-4">
      {chosen ? (
        <form
          className="grid gap-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!text.trim()) return;
            void run(async () => {
              setTold(null);
              if (asking) {
                const out = await followUp({ companyId, conversationId: view.id, requestId: asking.id as Id<"agentRequests">, text: text.trim() });
                setTold(out?.going === false ? `Kept, but ${asking.toName} can't take it now: ${out.why}` : `Asked ${asking.toName}. The answer goes back to where the first one did.`);
              } else {
                await addNote({ companyId, conversationId: view.id, text: text.trim() });
                setTold("Added. The agents read it with the answers.");
              }
              setText("");
            });
          }}
        >
          {options.length > 1 ? <Select aria-label="What to do" value={chosen} onValueChange={(value) => setTo(value ?? "note")} options={options} className="w-full sm:w-72" /> : null}
          <Field label={asking ? `Ask ${asking.toName} something further` : "Add a note for the agents"} hint={asking ? "It replaces that question, and the earlier answer is kept as no longer holding. Your limits stay in force." : "Read with the answers. It starts nothing, approves nothing and is never sent to a customer."}>
            <TextArea rows={2} value={text} onChange={(event) => setText(event.target.value)} maxLength={1000} className="min-h-14" />
          </Field>
          <Button type="submit" size="sm" variant="outline" className="w-fit" loading={busy} disabled={!text.trim()}>
            {asking ? `Ask ${asking.toName}` : "Add note"}
          </Button>
        </form>
      ) : null}
      <p role="status" className={told ? "text-sm text-strong" : "sr-only"}>
        {told}
      </p>
      {view.may.pause || view.may.cancel ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {view.may.pause ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => void (await pause({ companyId, conversationId: view.id, paused: !view.paused })))}>
              {view.paused ? "Resume" : "Pause"}
            </Button>
          ) : null}
          {view.may.cancel ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void ask({
                  title: "Cancel this agent conversation?",
                  body: "The agents stop here. What is written stays, and you can ask again in the agent's chat.",
                  details: [
                    { label: "This stops", value: words.stops },
                    { label: "Already done", value: words.done },
                  ],
                  confirmLabel: "Cancel the conversation",
                  tone: "danger",
                  cancelLabel: "Keep it going",
                  action: async () => {
                    await cancel({ companyId, conversationId: view.id });
                  },
                })
              }
            >
              Cancel
            </Button>
          ) : null}
        </div>
      ) : null}
      <FormError message={error} />
      {element}
    </section>
  );
}

/** Who was asked what, the records it is about, what is still watched, and for the Owner what it cost. */
function About({ view }: { view: ConversationView }) {
  const { timezone } = useCompany();
  const now = useNow();
  if (!view.requests.length && !view.records.length && !view.watches.length && !view.cost) return null;
  return (
    <details className="group rounded-2xl border border-border">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 px-4 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
        <Caret />
        Questions, records and cost
      </summary>
      <div className="grid gap-4 border-t border-border p-4 text-sm">
        {view.requests.length ? (
          <ul className="grid gap-2.5">
            {view.requests.map((row) => {
              const look = requestLook(row.state);
              return (
                <li key={row.id} className="grid gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-strong">{row.toName}</span>
                    <StatusPill tone={look.tone} label={look.label} />
                    {row.required ? null : <span className="text-xs text-muted-foreground">Not required</span>}
                    {row.revision > 1 ? <span className="text-xs text-muted-foreground">Version {row.revision}</span> : null}
                  </span>
                  <span className="text-muted-foreground">{row.question}</span>
                  {row.why ? <span className="text-xs text-muted-foreground">{row.why}</span> : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {view.records.length ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="Records it is about">
            {view.records.map((row) => (
              <li key={`${row.table}:${row.id}`}>
                {row.href ? (
                  <Link href={row.href} className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                    <ClipboardList aria-hidden className="size-3.5 text-muted-foreground" />
                    {row.label}
                  </Link>
                ) : (
                  <span className="inline-flex min-h-8 items-center rounded-full border border-border px-2.5 text-xs text-muted-foreground">{row.label}</span>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {view.watches.length ? (
          <ul className="grid gap-1 text-xs text-muted-foreground">
            {view.watches.map((row) => (
              <li key={row.id} className="flex items-start gap-1.5">
                <BellRing aria-hidden className="mt-px size-3.5 shrink-0" />
                {row.words}
                {now ? `, until ${dayName(row.until, timezone)}` : ""}.
              </li>
            ))}
          </ul>
        ) : null}
        {view.cost ? (
          <p className="text-xs text-muted-foreground tabular-nums">
            Model time ${view.cost.dollars.toFixed(2)} of ${view.cost.ofDollars.toFixed(2)} · {view.cost.runs} agent {view.cost.runs === 1 ? "run" : "runs"} · {view.cost.questions} {view.cost.questions === 1 ? "question" : "questions"}
          </p>
        ) : null}
      </div>
    </details>
  );
}

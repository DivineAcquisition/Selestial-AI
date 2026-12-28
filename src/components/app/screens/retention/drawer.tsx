"use client";

/**
 * One retention case, in the order a person needs it: what happened, what Selestial is doing and what
 * needs them; the relationship and the property; the evidence, each statement marked as a fact, the
 * customer's words or a hypothesis; the diagnosis with what is not known; the proposed action with its
 * approval and cost; work with other agents; verification; and the outcome.
 *
 * A customer's words are shown as plain text and nothing else. The buttons under "Ask Retention" run
 * Retention's real tools, and each result is kept on the case.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { useChat, useOfferChatContext } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { QualityOnRetentionCase } from "@/components/app/screens/quality/context";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, ArrowUpRight, ChatIcon, CheckCircle2, ChevronDown, Hand, ShieldCheck, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { centsFrom, money, until, whenLabel, zonedInstant } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Fold } from "./rows";
import { BasisTag, Flag, plainDates, StatusPill, type ActionRow, type Detail, type Entry } from "./shared";
import { Checkbox, Select } from "@/components/ui/selection";
import { DurationField, MoneyField } from "@/components/ui/fields";

const TOOLS = [
  { id: "explain_attention", label: "Explain why this needs attention" },
  { id: "prepare_recovery_plan", label: "Prepare a recovery plan" },
  { id: "show_original_scope", label: "Show the original scope" },
  { id: "find_correction_visit", label: "Find an available correction visit" },
  { id: "draft_response", label: "Draft a response" },
  { id: "review_after_correction", label: "Review what happened after the correction" },
] as const;

const ACTION_STATE: Record<ActionRow["status"], string> = {
  proposed: "Prepared, not sent anywhere",
  awaiting_approval: "Waiting for approval",
  underway: "Under way",
  done: "Done",
  declined: "Not approved",
  failed: "Did not go through",
  cancelled: "Set aside",
  blocked: "Not carried out",
};

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="grid gap-2 px-5 py-3 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-strong">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** What someone outside the company wrote, as text only. */
function Quote({ children }: { children: string }) {
  return <blockquote className="rounded-lg bg-brand-soft px-3 py-1.5 text-sm leading-snug whitespace-pre-wrap text-foreground">{children}</blockquote>;
}

function Timeline({ entries, now, timezone }: { entries: Entry[]; now: number; timezone: string }) {
  const KIND: Record<Entry["kind"], string> = { evidence: "Evidence", diagnosis: "Diagnosis", action: "Action", handoff: "Handoff", verification: "Verification", outcome: "Outcome", note: "Note", agent: "Retention" };
  return (
    <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      {entries.map((entry) => (
        <li key={entry.id} className="grid gap-1 px-3.5 py-2 text-sm leading-snug">
          <span className="flex items-start gap-2">
            {entry.basis ? <BasisTag basis={entry.basis} /> : <span className="shrink-0 text-xs leading-5 font-medium text-muted-foreground">{KIND[entry.kind]}</span>}
            <span className="min-w-0 flex-1 text-strong">{plainDates(entry.text)}</span>
          </span>
          {entry.quote ? <Quote>{entry.quote}</Quote> : null}
          <span className="text-xs text-muted-foreground">
            {entry.basis ? `${KIND[entry.kind]}, ` : ""}
            {whenLabel(entry.at, now, timezone)}, {entry.by}
            {entry.source ? `, source: ${plainDates(entry.source.label)}` : ""}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The presses on the violet line: white for the one it waits for, quiet for the other. */
const ON_STRIP = "border-white bg-white text-[#4f26c6] hover:bg-[#f3eeff] dark:border-white dark:bg-white dark:text-[#4f26c6] dark:hover:bg-[#f3eeff]";
const QUIET_ON_STRIP = "text-white hover:bg-white/14 hover:text-white dark:text-white dark:hover:bg-white/14";

function ActionCard({ action, detail, now, timezone }: { action: ActionRow; detail: Detail; now: number; timezone: string }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.approvals.decide);
  const submit = useMutation(api.retentionAgent.submit);
  const discard = useMutation(api.retentionAgent.discard);
  const setPay = useMutation(api.retentionAgent.setCorrectionPay);
  const { busy, error, run } = useRun();
  const [body, setBody] = useState(action.message?.body ?? "");
  const [pay, setPayText] = useState("");
  // What the crew is paid for a correction is the Owner's decision each time; it is never filled in for them.
  const needsPay = action.kind === "correction_visit" && action.status === "proposed" && action.visit?.paySet === false;
  const [told, setTold] = useState<string | null>(null);
  const live = action.status === "proposed" || action.status === "awaiting_approval" || action.status === "underway";
  const mayApprove = detail.can.manage && (!action.permission.ownerOnly || detail.can.owner);
  const approve = (decision: "approved" | "skipped") =>
    run(async () => {
      const result = await decide({ companyId, approvalId: action.approval!.approvalId, decision });
      setTold(result.carriedOut?.detail ?? (decision === "skipped" ? "Skipped." : "Recorded."));
    });
  const waits = action.status === "awaiting_approval" || (action.status === "proposed" && detail.can.manage);
  const when = action.visit?.when ? `${action.visit.when}, ${action.visit.minutes} minutes` : null;
  const minutes = until(action.approval?.decideBy ?? now, now).text;
  return (
    <li className="overflow-hidden rounded-xl border border-border bg-card">
      {/* One line: what it is and the press it waits for. Violet only while it waits on a person. */}
      <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5", waits && "bg-[linear-gradient(100deg,#4a1fc4,#5a2bdc_55%,#4119a8)] text-white")}>
        <div className="min-w-0 flex-1 basis-60">
          <p className={cn("text-sm leading-snug font-semibold", !waits && "text-strong")}>{when ? `${action.kindWords}: ${when}` : action.summary}</p>
          <p className={cn("text-[13px] leading-snug", waits ? "text-white/85" : "text-muted-foreground")}>
            {[when ? null : action.kindWords, needsPay ? "Booked once the crew’s pay is set" : ACTION_STATE[action.status]].filter(Boolean).join(" · ")}
            {action.status === "awaiting_approval" && action.approval ? ` · decide ${minutes}` : ""}
          </p>
        </div>
        {action.status === "awaiting_approval" && action.approval && mayApprove ? (
          <span className="flex items-center gap-1.5">
            <Button size="sm" variant="outline" className={ON_STRIP} loading={busy} onClick={() => void approve("approved")}>
              Approve and carry out
            </Button>
            <Button size="sm" variant="ghost" className={QUIET_ON_STRIP} disabled={busy} onClick={() => void approve("skipped")}>
              Do not do this
            </Button>
          </span>
        ) : null}
        {needsPay && detail.can.owner ? (
          <form
            className="flex flex-wrap items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              const cents = centsFrom(pay);
              if (cents !== null) void run(async () => setTold((await setPay({ companyId, actionId: action.actionId as Id<"retentionActions">, payBasisCents: cents })).detail));
            }}
          >
            <span className="w-30 text-foreground">
              <MoneyField aria-label="Crew pay for this visit is worked out from" placeholder="Crew’s pay" value={pay} onChange={(text) => setPayText(text)} />
            </span>
            <Button type="submit" size="sm" variant="outline" className={ON_STRIP} loading={busy} disabled={centsFrom(pay) === null}>
              Book it
            </Button>
          </form>
        ) : null}
        {action.status === "proposed" && detail.can.manage && !needsPay ? (
          <Button size="sm" variant="outline" className={ON_STRIP} loading={busy} onClick={() => void run(async () => setTold((await submit({ companyId, actionId: action.actionId as Id<"retentionActions">, ...(action.message && body !== action.message.body ? { body } : {}) })).detail))}>
            Submit
          </Button>
        ) : null}
      </div>

      <div className="grid gap-2.5 px-3.5 py-3 text-[13px] leading-snug">
        {told ? <p className="text-sm font-medium text-strong" role="status">{told}</p> : null}
        <FormError message={error} />
        <p className="text-sm leading-relaxed text-foreground">{action.reason}</p>
        {needsPay ? (
          <p className="text-muted-foreground">
            {detail.can.owner
              ? `Used the way the price is on a paid visit: each cleaner's pay for the correction comes from this amount. The customer is charged nothing.${action.visit?.payHintCents ? ` For reference, the original price in proportion to the time is ${money(action.visit.payHintCents)}.` : ""}`
              : "The Owner sets what the crew is paid for each correction visit. It is booked once that is set."}
          </p>
        ) : null}
        {action.message ? (
          action.status === "proposed" && detail.can.manage ? (
            <Field label={`The ${action.message.channel === "sms" ? "text" : "email"} to the customer`} hint={action.message.hasLink ? "{link} is replaced by the customer's private link when it is sent." : "Edit it if you wish. Approval is of exactly these words."}>
              <TextArea rows={3} value={body} onChange={(event) => setBody(event.target.value)} />
            </Field>
          ) : (
            <Quote>{action.message.body}</Quote>
          )
        ) : null}
        {action.status === "awaiting_approval" && action.approval && !mayApprove ? <p className="text-muted-foreground">{action.permission.ownerOnly ? "Only the Owner approves this." : "An Owner or Manager approves this."}</p> : null}
        {action.status === "proposed" && detail.can.manage && !needsPay ? <p className="text-muted-foreground">Submitting routes it by your permission settings: it is carried out, or it goes to Approvals.</p> : null}
        {action.handoff ? (
          <p className="text-muted-foreground">
            <span className="font-medium text-strong">
              With {action.handoff.toWords}, {action.handoff.status === "open" ? "not back yet" : action.handoff.status === "returned" ? "returned" : "did not happen"}.
            </span>{" "}
            {action.handoff.result ?? `Expected back: ${action.handoff.expected}`}
          </p>
        ) : null}
        {action.delivery ? <p className={cn(action.delivery.state === "failed" || action.delivery.state === "not_sent" ? "font-medium text-destructive-foreground" : "text-muted-foreground")}>Message: {action.delivery.words}</p> : null}
        {action.result && !action.handoff && !needsPay ? <p className="text-muted-foreground">{action.result}</p> : null}
        {action.stale && live ? (
          <p className="flex items-start gap-1.5 font-medium text-warning-foreground">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Something this was prepared against has changed since. It will not be carried out as it stands.
          </p>
        ) : null}
        {action.status === "proposed" && detail.can.manage && (!needsPay || detail.can.owner) ? (
          <Button size="xs" variant="outline" className="h-8 w-fit" disabled={busy} onClick={() => void run(() => discard({ companyId, actionId: action.actionId as Id<"retentionActions"> }))}>
            Set aside
          </Button>
        ) : null}
        <details className="group">
          <summary className="flex min-h-8 w-fit cursor-pointer list-none items-center gap-1 rounded text-[13px] font-medium text-brand-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
            Cost and permission
            <ChevronDown aria-hidden className="size-3.5 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <dl className="mt-1 grid gap-x-3 gap-y-1 sm:grid-cols-[9rem_minmax(0,1fr)] [&_dd]:text-strong [&_dt]:text-muted-foreground">
            {action.visit && action.kind === "correction_visit" ? (
              <>
                <dt>Customer is charged</dt>
                <dd>
                  {/* The amount is the Owner's to see; everyone sees whether it is set (platform review P2-088). */}
                  Nothing{action.visit.payBasisCents !== null ? `. Crew pay is worked out from ${money(action.visit.payBasisCents)}, set by the Owner` : action.visit.paySet ? ". Crew pay is set by the Owner" : ". Crew pay is not set yet"}
                </dd>
              </>
            ) : null}
            {action.money ? (
              <>
                <dt>Amount</dt>
                <dd>{money(action.money.amountCents)}</dd>
              </>
            ) : null}
            <dt>Estimated cost</dt>
            <dd>{action.estimatedCostCents !== null ? money(action.estimatedCostCents) : "No reliable estimate"}</dd>
            {action.actualCostCents !== null ? (
              <>
                <dt>Actual cost</dt>
                <dd>{money(action.actualCostCents)}</dd>
              </>
            ) : null}
            <dt>Permission</dt>
            <dd>
              {action.permission.label}
              {action.permission.ownerOnly ? " (the Owner decides)" : ""}
            </dd>
            {action.handoff?.result ? (
              <>
                <dt>Expected back</dt>
                <dd>{action.handoff.expected}</dd>
              </>
            ) : null}
            <dt>Prepared</dt>
            <dd>{whenLabel(action.createdAt, now, timezone)}</dd>
          </dl>
          {action.costBasis ? <p className="mt-1.5 text-muted-foreground">{action.costBasis}</p> : null}
        </details>
      </div>
    </li>
  );
}

/** A person proposes a remedy. Proposing is not approving: it is routed like any other. */
function ProposeRemedy({ detail, timezone }: { detail: Detail; timezone: string }) {
  const { companyId } = useCompany();
  const propose = useMutation(api.retentionAgent.proposeRemedy);
  const { busy, error, run } = useRun();
  const [kind, setKind] = useState<"correction_visit" | "credit" | "refund" | "inspection" | "message" | "different_cleaner">("correction_visit");
  const [reason, setReason] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("10:00");
  const [minutes, setMinutes] = useState("60");
  const [amount, setAmount] = useState("");
  const [invoice, setInvoice] = useState("");
  const [body, setBody] = useState("");
  const [avoid, setAvoid] = useState("");
  const [ask, setAsk] = useState(false);
  const [crewPay, setCrewPay] = useState("");
  const [told, setTold] = useState<string | null>(null);
  const caseId = detail.card.caseId as Id<"retentionCases">;
  const send = () =>
    run(async () => {
      const startsAt = kind === "correction_visit" ? zonedInstant(date, time, timezone) : null;
      const result = await propose({
        companyId,
        caseId,
        kind,
        reason,
        ...(kind === "correction_visit" ? { startsAt: startsAt ?? 0, minutes: Number(minutes), askCustomerFirst: ask, ...(detail.can.owner && centsFrom(crewPay) !== null ? { payBasisCents: centsFrom(crewPay)! } : {}) } : {}),
        ...(kind === "credit" || kind === "refund" ? { amountCents: centsFrom(amount) ?? 0, ...(invoice ? { invoiceId: invoice as Id<"invoices"> } : {}) } : {}),
        ...(kind === "message" ? { body } : {}),
        ...(kind === "different_cleaner" && avoid ? { avoidCleanerIds: [avoid as Id<"cleaners">] } : {}),
      });
      setTold(result.detail);
      setReason("");
    });
  return (
    <details className="rounded-xl border border-border bg-card">
      <summary className="cursor-pointer px-3.5 py-2 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">Propose a different step</summary>
      <div className="grid gap-3 border-t border-border p-3.5">
        <Field label="What">
          <Select value={kind} onValueChange={(next) => setKind((next ?? "") as typeof kind)} options={[{ value: "correction_visit", label: "Correction visit, at no charge" }, { value: "inspection", label: "Inspection" }, { value: "different_cleaner", label: "Different cleaner" }, { value: "credit", label: "Credit on an invoice" }, { value: "refund", label: "Refund" }, { value: "message", label: "Message to the customer" }]} />
        </Field>
        {kind === "correction_visit" ? (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Day">
                <TextInput type="date" value={date} onChange={(event) => setDate(event.target.value)} />
              </Field>
              <Field label="Start">
                <TextInput type="time" value={time} onChange={(event) => setTime(event.target.value)} />
              </Field>
              <Field label="Minutes">
                <DurationField value={minutes} onChange={(text) => setMinutes(text)} stepper />
              </Field>
            </div>
            {detail.can.owner ? (
              <Field label="Crew pay is worked out from" hint="Your decision for this visit. Leave it empty to set it later; the visit is not booked until it is set.">
                <MoneyField placeholder="0.00" value={crewPay} onChange={(text) => setCrewPay(text)} />
              </Field>
            ) : (
              <p className="text-xs text-muted-foreground">The Owner sets what the crew is paid for a correction visit before it is booked.</p>
            )}
            <label className="flex items-start gap-2 text-sm text-foreground">
              <Checkbox className="mt-1" checked={ask} onCheckedChange={(checked) => setAsk(checked)} />
              <span>Ask the customer first. They review it on a private page, and nothing is booked until they accept.</span>
            </label>
          </>
        ) : null}
        {kind === "credit" || kind === "refund" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Amount" hint={kind === "refund" ? "The Owner approves every refund and issues it in Revenue." : "The Owner records the credit in Revenue's ledger."}>
              <MoneyField placeholder="0.00" value={amount} onChange={(text) => setAmount(text)} />
            </Field>
            {detail.invoices ? (
              <Field label="Invoice">
                <Select value={invoice} onValueChange={(next) => setInvoice(next ?? "")} options={detail.invoices.map((row) => ({ value: row.invoiceId, label: `${row.number} · ${money(row.balanceCents)} owed` }))} emptyLabel="Not chosen" placeholder="Not chosen" searchable="auto" />
              </Field>
            ) : null}
          </div>
        ) : null}
        {kind === "different_cleaner" ? (
          <Field label="Who the customer asked not to have back" hint="This changes who Dispatch offers this property's visits to. It changes nothing about anyone's pay or standing.">
            <Select value={avoid} onValueChange={(next) => setAvoid(next ?? "")} options={detail.crew.map((member) => ({ value: member.cleanerId, label: member.name }))} emptyLabel="Choose" placeholder="Choose" searchable="auto" />
          </Field>
        ) : null}
        {kind === "message" ? (
          <Field label="Message">
            <TextArea rows={4} value={body} onChange={(event) => setBody(event.target.value)} />
          </Field>
        ) : null}
        <Field label="Why">
          <TextArea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" loading={busy} disabled={!reason.trim()} onClick={() => void send()}>
            Prepare and submit
          </Button>
          {told ? <span className="text-xs font-medium text-strong" role="status">{told}</span> : null}
        </div>
        <FormError message={error} />
      </div>
    </details>
  );
}

/** Who has the case: the person takes it, or hands it back. */
function Holder({ detail }: { detail: Detail }) {
  const { companyId } = useCompany();
  const caseId = detail.card.caseId as Id<"retentionCases">;
  const takeOver = useMutation(api.retentionAgent.takeOver);
  const handBack = useMutation(api.retentionAgent.handBack);
  const { busy, error, run } = useRun();
  if (detail.card.status === "closed") return null;
  return (
    <>
      {detail.heldBy ? (
        <Button size="sm" variant="outline" className="w-fit" loading={busy} disabled={detail.serious !== null} onClick={() => void run(() => handBack({ companyId, caseId }))}>
          Hand back to Retention
        </Button>
      ) : (
        <Button size="sm" variant={detail.serious ? "primary" : "outline"} className="w-fit" loading={busy} onClick={() => void run(() => takeOver({ companyId, caseId }))}>
          <Hand aria-hidden />
          Take this case over
        </Button>
      )}
      <FormError message={error} />
    </>
  );
}

function Controls({ detail }: { detail: Detail }) {
  const { companyId } = useCompany();
  const caseId = detail.card.caseId as Id<"retentionCases">;
  const recordAnswer = useMutation(api.retentionAgent.recordAnswer);
  const close = useMutation(api.retentionAgent.close);
  const addNote = useMutation(api.retentionAgent.addNote);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const [outcome, setOutcome] = useState("handled_by_person");
  const [answer, setAnswer] = useState<"resolved" | "not_resolved">("resolved");
  if (detail.card.status === "closed") return null;
  return (
    <div className="grid gap-3">
      <Field label="Note, or what the customer told you">
        <TextArea rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <div className="flex flex-wrap items-end gap-2">
        <Button size="sm" variant="outline" disabled={busy || !note.trim()} onClick={() => void run(async () => (await addNote({ companyId, caseId, body: note }), setNote("")))}>
          Add as a note
        </Button>
        {detail.verification?.correctionCompletedAt && !detail.verification.customerAnswer ? (
          <span className="flex items-end gap-2">
            <Select value={answer} onValueChange={(next) => setAnswer((next ?? "") as typeof answer)} options={[{ value: "resolved", label: "They said it is put right" }, { value: "not_resolved", label: "They said it is not put right" }]} aria-label="What the customer said about the correction" />
            <Button size="sm" variant="outline" disabled={busy || !note.trim()} onClick={() => void run(async () => (await recordAnswer({ companyId, caseId, answer, note }), setNote("")))}>
              Record their answer
            </Button>
          </span>
        ) : null}
      </div>
      {detail.can.manage ? (
        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
          <Field label="Close the case as" className="min-w-56 flex-1">
            <Select value={outcome} onValueChange={(next) => setOutcome(next ?? "")} options={detail.outcomeChoices.map((choice) => ({ value: choice.code, label: choice.words }))} searchable="auto" />
          </Field>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => (await close({ companyId, caseId, outcome: outcome as never, ...(note.trim() ? { note } : {}) }), setNote("")))}>
            Close with this outcome
          </Button>
        </div>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

function AskRetention({ detail, now, timezone }: { detail: Detail; now: number; timezone: string }) {
  const { companyId } = useCompany();
  const runTool = useMutation(api.retentionAgent.runTool);
  const { busy, error, run } = useRun();
  const [running, setRunning] = useState<string | null>(null);
  const { openPanel } = useChat();
  const offered = useMemo(() => [{ table: "customers" as const, id: detail.card.customerId as string }], [detail.card.customerId]);
  useOfferChatContext(offered);
  const use = (tool: (typeof TOOLS)[number]["id"]) => {
    setRunning(tool);
    void run(() => runTool({ companyId, caseId: detail.card.caseId as Id<"retentionCases">, tool, key: `${tool.slice(0, 20)}-${Date.now().toString(36)}` })).finally(() => setRunning(null));
  };
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {TOOLS.map((tool) => (
          <Button key={tool.id} size="xs" variant="outline" loading={busy && running === tool.id} disabled={busy} onClick={() => use(tool.id)}>
            <Sparkles aria-hidden />
            {tool.label}
          </Button>
        ))}
        <Button size="xs" variant="ghost" onClick={() => openPanel()} title="Opens Company Chat with this customer attached. Chat works with your permissions.">
          <ChatIcon aria-hidden />
          Ask Chat about this customer
        </Button>
      </div>
      <FormError message={error} />
      {detail.toolRuns.length ? (
        <ul className="grid gap-2">
          {detail.toolRuns.map((result) => (
            <li key={result.id} className="rounded-xl border border-border bg-background p-3.5">
              <p className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-strong">
                {result.words}
                <span className="text-2xs font-normal text-muted-foreground">
                  {result.outcome === "proposed" ? "Prepared, not carried out · " : result.outcome === "refused" ? "Not done · " : ""}
                  {whenLabel(result.at, now, timezone)}
                </span>
              </p>
              <ul className="mt-1.5 grid gap-1 text-sm leading-relaxed whitespace-pre-wrap text-foreground">
                {result.result.lines.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">Each of these reads the records again and keeps its answer here. Nothing is sent or booked by asking.</p>
      )}
    </div>
  );
}

function Body({ caseId }: { caseId: Id<"retentionCases"> }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const detail = useStableQuery(api.retentionAgent.caseDetail, now ? { companyId, caseId, asOf: now } : "skip");
  if (!detail) {
    return (
      <div className="grid gap-4 p-6" aria-busy="true" aria-label="Loading the case">
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }
  const { card, relationship, site, diagnosis, verification } = detail;
  const due = until(card.dueAt, now);
  const handoffs = detail.actions.filter((action) => action.handoff);
  const known = detail.timeline.filter((entry) => entry.kind === "evidence" || entry.kind === "note");
  const history = detail.timeline.filter((entry) => entry.kind !== "evidence" && entry.kind !== "note");
  return (
    <div className="pb-6">
      <header className="grid gap-2.5 bg-card px-5 pt-4 pb-3.5 sm:px-6">
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <StatusPill status={card.status} words={card.statusWords} />
          <span className="text-xs text-muted-foreground">
            {card.kindWords} · {card.segmentWords}
          </span>
          {card.status !== "closed" ? <span className={cn("text-xs", card.overdue ? "font-semibold text-destructive-foreground" : "text-muted-foreground")}>{card.overdue ? `Overdue: ${due.text}` : `Due ${due.text}`}</span> : null}
        </div>
        <h2 className="font-heading text-lg leading-tight font-semibold tracking-[-0.02em] text-strong">{card.title}</h2>
        {detail.serious ? (
          <p className="flex items-start gap-2 text-[13px] leading-snug font-medium text-destructive-foreground">
            <ShieldCheck className="mt-px size-4 shrink-0" aria-hidden />
            <span>{detail.serious.reason} Retention organises the evidence and tracks it. It proposes no remedy and writes nothing to the customer.</span>
          </p>
        ) : null}
        {detail.heldBy ? (
          <p className="flex items-center gap-2 text-[13px] leading-snug font-medium text-strong">
            <Hand className="size-4 shrink-0" aria-hidden />
            {detail.heldBy.you ? "You have" : `${detail.heldBy.name} has`} this case. Retention sends nothing to the customer until it is handed back.
          </p>
        ) : null}
        {detail.conversation ? <p className="text-[13px] leading-snug font-medium text-strong">{detail.conversation}</p> : null}
        <dl className="grid gap-x-3 gap-y-1 text-sm leading-snug sm:grid-cols-[7.5rem_minmax(0,1fr)] [&_dt]:text-[13px] [&_dt]:text-muted-foreground">
          <dt>What happened</dt>
          <dd className="text-foreground">{plainDates(card.happened)}</dd>
          <dt>Selestial is</dt>
          <dd className="text-foreground">{card.doing}</dd>
          <dt>Needs you</dt>
          <dd className={cn("font-medium", card.needs ? "text-warning-foreground" : "text-strong")}>{card.needs ?? (card.outcome ? card.outcome.words : "Nothing right now.")}</dd>
        </dl>
        <Holder detail={detail} />
      </header>

      <Section title="The next step">
        {detail.actions.length ? (
          <ul className="grid gap-2">
            {detail.actions.map((action) => (
              <ActionCard key={action.actionId} action={action} detail={detail} now={now} timezone={timezone} />
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-muted-foreground">{detail.serious ? "None. A person decides what to do about a concern like this." : "No step has been prepared yet."}</p>
        )}
        {detail.can.manage && card.status !== "closed" ? <ProposeRemedy detail={detail} timezone={timezone} /> : null}
      </Section>

      <Section title="What we know">
        {known.length ? <Timeline entries={known} now={now} timezone={timezone} /> : <p className="text-[13px] text-muted-foreground">Nothing has been gathered yet.</p>}
        {detail.evidenceGaps.length ? (
          <p className="text-[13px] leading-snug text-muted-foreground">
            <span className="font-medium text-strong">What the record does not hold: </span>
            {detail.evidenceGaps.join(" ")}
          </p>
        ) : null}
      </Section>

      <div className="mt-2 border-b border-border">
        {diagnosis ? (
          <Fold title="Why it happened" note={diagnosis.words}>
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-strong">
              {diagnosis.words}
              <BasisTag basis={diagnosis.basis} />
              <span className="text-xs font-normal text-muted-foreground">Read by {diagnosis.reader === "person" ? "a person" : diagnosis.reader === "rules" ? "the company's rules" : `${diagnosis.reader} (AI), checked by rules`}</span>
            </p>
            <ul className="grid gap-1 text-sm leading-snug text-foreground">
              {diagnosis.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
            {diagnosis.uncertain.length ? (
              <p className="text-[13px] leading-snug text-muted-foreground">
                <span className="font-medium text-strong">Not known: </span>
                {diagnosis.uncertain.join(" ")}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">A diagnosis is about the service. It never changes a cleaner&rsquo;s pay or standing: those are a person&rsquo;s decisions.</p>
          </Fold>
        ) : null}
        {detail.review ? (
          <Fold title="Service review for this term" note={`${detail.review.totals.completed} completed, ${detail.review.totals.openConcerns} still open`} open>
          <dl className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
            {[
              ["Visits completed", detail.review.totals.completed],
              ["Visits cancelled", detail.review.totals.cancelled],
              ["Concerns raised", detail.review.totals.concerns],
              ["Still open", detail.review.totals.openConcerns],
            ].map(([label, value]) => (
              <div key={label} className="flex gap-1.5">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-semibold text-strong tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <table className="w-full text-left text-xs">
            <caption className="sr-only">Each site, by itself</caption>
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">Site</th>
                <th className="py-1 font-medium">Completed</th>
                <th className="py-1 font-medium">Cancelled</th>
                <th className="py-1 font-medium">Concerns</th>
              </tr>
            </thead>
            <tbody>
              {detail.review.sites.map((row) => (
                <tr key={row.propertyId} className="border-t border-border text-strong">
                  <td className="py-1.5">
                    {row.name}
                    {row.active ? "" : " (no longer served)"}
                  </td>
                  <td className="py-1.5 tabular-nums">{row.completed}</td>
                  <td className="py-1.5 tabular-nums">{row.cancelled}</td>
                  <td className="py-1.5 tabular-nums">
                    {row.concerns}
                    {row.openConcerns ? ` (${row.openConcerns} open)` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted-foreground">{detail.review.limits[0]}</p>
          </Fold>
        ) : null}
        <Fold title="Client and property" note={relationship.account.words}>
          <Link href={`/app/clients/${card.customerId}`} className="inline-flex w-fit items-center gap-1 text-[13px] font-medium text-brand-300 underline-offset-4 hover:underline">
            Open the client
            <ArrowUpRight className="size-3" aria-hidden />
          </Link>
        <div className="grid gap-2 text-sm">
          <p className="text-foreground">
            <span className="font-semibold text-strong">{relationship.name}</span> · Account: {relationship.account.words}
            {relationship.account.note ? ` (${relationship.account.note})` : ""}
          </p>
          {detail.service ? (
            <p className="text-foreground">
              About: {detail.service.service}, {detail.service.when}
            </p>
          ) : (
            <p className="text-muted-foreground">No single service is linked to this case.</p>
          )}
        </div>
        <ul className="grid gap-2">
          {relationship.sites.map((row) => (
            <li key={row.propertyId} className={cn("rounded-xl border bg-card px-3.5 py-2", row.propertyId === site?.propertyId ? "border-brand-500/40" : "border-border")}>
              <p className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-semibold text-strong">
                  {row.name}
                  {row.propertyId === site?.propertyId ? <span className="font-normal text-muted-foreground"> · this case</span> : null}
                </span>
                <span className="text-xs text-muted-foreground">
                  {row.segmentWords} · {row.health.words}
                </span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {row.plans.length ? row.plans.map((plan) => `${plan.words} (${plan.cadence.toLowerCase()})`).join("; ") : "No recurring plan"}
                {row.nextVisitAt ? ` · next visit ${whenLabel(row.nextVisitAt, now, timezone)}` : " · no visit booked"}
              </p>
              {row.note ? <p className="mt-1 text-xs text-strong">{row.note}</p> : null}
            </li>
          ))}
        </ul>
        {relationship.agreements.length ? (
          <ul className="grid gap-1 text-xs text-muted-foreground">
            {relationship.agreements.map((agreement) => (
              <li key={agreement.agreementId}>
                Agreement: {agreement.title} · {agreement.words}
                {agreement.noticeBy ? ` · notice by ${agreement.noticeBy}` : ""}
              </li>
            ))}
          </ul>
        ) : null}
        {relationship.contacts.length ? (
          <p className="text-xs text-muted-foreground">
            Contacts:{" "}
            {relationship.contacts
              .map((contact) => `${contact.name} (${contact.roles.join(", ") || "contact"})`)
              .join("; ")}
          </p>
        ) : null}
        </Fold>
        <Fold title="Work with other agents" note={handoffs.length ? handoffs.map((action) => action.handoff!.toWords).join(", ") : "Nothing handed over"}>
        {handoffs.length ? (
          <ul className="grid gap-2">
            {handoffs.map((action) => (
              <li key={action.actionId} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-border bg-background px-3.5 py-3">
                <span className="min-w-0 text-sm">
                  <span className="font-semibold text-strong">{action.handoff!.toWords}</span>
                  <span className="block text-xs text-muted-foreground">Expected back: {action.handoff!.expected}</span>
                  {action.handoff!.result ? <span className="block text-xs text-strong">{action.handoff!.result}</span> : null}
                </span>
                <Flag tone={action.handoff!.status === "failed" ? "danger" : action.handoff!.status === "open" ? "warn" : "neutral"}>{action.handoff!.status === "open" ? "Not back yet" : action.handoff!.status === "returned" ? "Returned" : "Did not happen"}</Flag>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing has been handed to Dispatch, Sales, Quality or Revenue. A handoff is progress, not completion: the case stays open until the result comes back.</p>
        )}
        <div className="mt-3">
          <QualityOnRetentionCase caseId={caseId} />
        </div>
        </Fold>
        <Fold title="Did it work?" note={verification ? (verification.customerAnswer ? (verification.customerAnswer.answer === "resolved" ? "They confirmed it" : "They said it did not") : verification.customerAsked ? "Asked, no answer yet" : "Not asked yet") : "Nothing to verify yet"}>
        {verification ? (
          <ul className="grid gap-2 text-sm">
            {verification.criteria ? <li className="text-foreground">Counts as recovered when: {verification.criteria}</li> : null}
            <li className="flex items-center gap-2">{verification.correctionCompletedAt ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <span aria-hidden className="size-2 rounded-full border border-muted-foreground" />}The correction {verification.correctionCompletedAt ? `was completed ${whenLabel(verification.correctionCompletedAt, now, timezone)}` : "has not been completed"}</li>
            <li className="flex items-center gap-2">{verification.customerAnswer?.answer === "resolved" ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <span aria-hidden className="size-2 rounded-full border border-muted-foreground" />}{verification.customerAnswer ? (verification.customerAnswer.answer === "resolved" ? "The customer confirmed it is put right" : "The customer said it is not put right") : verification.customerAsked ? "The customer was asked and has not answered" : "The customer has not been asked yet"}</li>
            <li className="flex items-center gap-2">{verification.nextService && !verification.nextService.repeatReported ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <span aria-hidden className="size-2 rounded-full border border-muted-foreground" />}{verification.nextService ? (verification.nextService.repeatReported ? "The same issue was reported again on the next service" : "The next service was completed with no repeat report") : "The next ordinary service has not happened yet"}</li>
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing to verify yet. A sent message or a booked visit is not a resolved case.</p>
        )}
        </Fold>
        <Fold title="Ask Retention" note={detail.toolRuns.length ? `${detail.toolRuns.length} answered` : null}>
          <AskRetention detail={detail} now={now} timezone={timezone} />
        </Fold>
        <Fold title={card.status === "closed" ? "History and outcome" : "History, notes and closing"} note={`${history.length} ${history.length === 1 ? "entry" : "entries"}`} open={card.status === "closed"}>
          {card.outcome ? (
            <p className={cn("text-sm font-medium", card.outcome.verified ? "text-success-foreground" : "text-strong")}>
              {card.outcome.words} <span className="font-normal text-muted-foreground">Closed {whenLabel(card.outcome.at, now, timezone)}</span>
            </p>
          ) : null}
          <Timeline entries={history} now={now} timezone={timezone} />
          <Controls detail={detail} />
        </Fold>
      </div>
    </div>
  );
}

export function CaseDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  return (
    <Sheet open={id !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup side="right" className="w-full max-w-2xl bg-background">
        <SheetTitle className="sr-only">Retention case</SheetTitle>
        <ScrollArea className="min-h-0 flex-1">{id ? <Body caseId={id as Id<"retentionCases">} /> : null}</ScrollArea>
      </SheetPopup>
    </Sheet>
  );
}

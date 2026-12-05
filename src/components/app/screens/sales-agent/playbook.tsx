"use client";

/**
 * The Sales Playbook, organized the way an owner thinks about the work: three prepared workflows (a new inquiry, a
 * quote, a booking), how Sales sounds, what pricing and booking need, the answers it may give, and who decides what.
 * Rare settings (who Sales handles, holding times, terms, hand-over words) sit under Detailed controls; connection
 * diagnostics sit under Connections. Nothing was removed: every setting the old form had is still here.
 *
 * What the workflows show is what the server does (convex/lib/sales/actions.ts, agentFollowUps.ts, agent.ts):
 * - Each reminder waits after the message before it, and must wait longer than the one before.
 * - Reminders about booking details use the missing-details timing (agent.ts plans them as "missing_info"), so the
 *   Booking workflow shows that timing read-only. The stored "booking step" timing is not read by any code and is
 *   no longer offered as a control (docs/ux-simplification/README.md, finding UX-003).
 * - Message previews are the real templates (convex/lib/sales/words.ts) in the draft's tone and signature, for a
 *   sample customer. Nothing is sent from a preview.
 *
 * What Sales may do without asking is the same permission every agent has, shown here and changed in one place.
 * Saving checks the revision the owner started from; a save after someone else's is refused, and edits are kept.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { ChangeReview, DetailedControls, DraftState, MessagePreview, RestoreShared, SourceTag, WorkflowSequence, type WorkflowStep } from "@/components/app/guided";
import { StickyBar } from "@/components/app/layout";
import { levelLabel, PermissionRow, type Action } from "@/components/app/screens/agent-permissions";
import { PageHeader, Panel } from "@/components/app/shell";
import { Plus, Trash2 } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MoneyField, NumberField } from "@/components/ui/fields";
import { Checkbox, SegmentedControl, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { centsFrom } from "@/lib/app/format";
import { earliestOffsets, FOLLOW_UP_LIMITS, hoursOf, nextReminderHours, offsetWords, sequenceProblems, waitOf, waitWords, type WaitUnit } from "@/lib/app/follow-up";
import { playbookChanges, timingChanged } from "@/lib/app/sales-playbook";

import { api } from "../../../../../convex/_generated/api";
import type { Requirement } from "../../../../../convex/lib/sales/facts";
import { STOP_CONDITIONS } from "../../../../../convex/lib/sales/followUpWords";
import { bookingHeldMessage, bookingStepsMessage, missingInfoReminder, questionMessage, quoteMessage, quoteReminder, type Voice } from "../../../../../convex/lib/sales/words";
import { ReadinessPanel } from "./shared";

type Playbook = FunctionReturnType<typeof api.salesInquiries.playbook>;
type Settings = Playbook["settings"];
type Kind = Settings["eligibility"]["kinds"][number];
type Tone = Settings["voice"]["tone"];
type Flow = "inquiry" | "quote" | "booking";

const KINDS: { id: Kind; label: string }[] = [
  { id: "residential", label: "Homes" },
  { id: "short_term_rental", label: "Short-term rentals" },
  { id: "commercial", label: "Commercial spaces" },
];
/** What each tone actually changes in the templates (words.ts `opener`, `questionMessage`). */
const TONES: { id: Tone; label: string; what: string }[] = [
  { id: "warm", label: "Warm", what: "“Hi Dana!” and a thank-you when they answer." },
  { id: "direct", label: "Direct", what: "“Hi Dana!” without the extra pleasantries." },
  { id: "formal", label: "Formal", what: "“Hello Dana.” throughout." },
];
const ADVERTISING = "sales.draft_ad_campaign";
const SAMPLE = "Dana Rivera";
/** Sample facts for previews only. Every preview is labeled as a sample and nothing is sent. */
const SAMPLE_ASKS = [{ ask: "How many bedrooms and bathrooms?" }, { ask: "Do you have pets?" }] as unknown as Requirement[];
const SAMPLE_PRICE = 18000;

function validUntil(days: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: timezone }).format(Date.now() + days * 86_400_000);
}

/** One reminder's focused controls: the wait, the message, what stops it, and who decides. */
function ReminderControls({ hours, index, onChange, onRemove, preview, stops, level, disabled }: { hours: number; index: number; onChange: (hours: number) => void; onRemove: () => void; preview: string; stops: readonly string[]; level: string; disabled: boolean }) {
  const start = waitOf(hours);
  const [amount, setAmount] = useState(String(start.amount));
  const [unit, setUnit] = useState<WaitUnit>(start.unit);
  const push = (text: string, nextUnit: WaitUnit) => {
    const value = Number(text);
    onChange(text.trim() && Number.isFinite(value) ? hoursOf({ amount: value, unit: nextUnit }) : 0);
  };
  return (
    <>
      <Field label={index === 0 ? "Wait after the first message" : `Wait after reminder ${index}`}>
        <span className="flex flex-wrap items-center gap-2">
          <NumberField
            value={amount}
            disabled={disabled}
            min={1}
            className="w-24"
            onChange={(text) => {
              setAmount(text);
              push(text, unit);
            }}
          />
          <Select
            aria-label="Unit"
            value={unit}
            disabled={disabled}
            onValueChange={(next) => {
              const nextUnit = (next ?? "days") as WaitUnit;
              setUnit(nextUnit);
              push(amount, nextUnit);
            }}
            options={[
              { value: "days", label: "days" },
              { value: "hours", label: "hours" },
            ]}
          />
        </span>
      </Field>
      <MessagePreview channel="sms" body={preview} />
      <div className="grid gap-1 text-xs text-muted-foreground">
        <p className="font-medium text-strong">Stops early when</p>
        <ul className="grid list-disc gap-0.5 pl-4">
          {stops.map((stop) => (
            <li key={stop}>{stop}</li>
          ))}
        </ul>
        <p className="mt-1">
          <span className="font-medium text-strong">Who decides:</span> sent under “Send follow-up messages”, which is set to {level}. A reminder due in your quiet hours waits until they end.
        </p>
      </div>
      {!disabled ? (
        <div>
          <Button size="xs" variant="ghost" onClick={onRemove}>
            <Trash2 aria-hidden />
            Remove this reminder
          </Button>
        </div>
      ) : null}
    </>
  );
}

function Editor({ playbook, actions, base, justSaved, onSaved, onDirty }: { playbook: Playbook; actions: Action[]; base: number; justSaved: boolean; onSaved: (revision: number) => void; onDirty: (dirty: boolean) => void }) {
  const { companyId, name: company, timezone } = useCompany();
  const save = useMutation(api.salesInquiries.savePlaybook);
  const { busy, error, run, setError } = useRun();
  const [settings, setSettings] = useState<Settings>(playbook.settings);
  const [reviewAbove, setReviewAbove] = useState(playbook.settings.quotes.reviewAboveCents === null ? "" : (playbook.settings.quotes.reviewAboveCents / 100).toFixed(2));
  const [depositAmount, setDepositAmount] = useState(playbook.settings.booking.deposit.kind === "fixed" ? (playbook.settings.booking.deposit.cents / 100).toFixed(2) : "");
  const [flow, setFlow] = useState<Flow>("quote");
  const can = playbook.canEdit;
  const patch = <K extends keyof Settings>(key: K, value: Settings[K]) => setSettings((before) => ({ ...before, [key]: value }));

  // The settings as they would be saved, money fields included, for the review and the dirty check.
  const reviewCents = reviewAbove.trim() ? centsFrom(reviewAbove) : null;
  const depositCents = settings.booking.deposit.kind === "fixed" ? centsFrom(depositAmount) : null;
  const effective: Settings = {
    ...settings,
    quotes: { ...settings.quotes, reviewAboveCents: reviewAbove.trim() ? (reviewCents ?? settings.quotes.reviewAboveCents) : null },
    booking: { ...settings.booking, deposit: settings.booking.deposit.kind === "fixed" ? { kind: "fixed", cents: depositCents ?? settings.booking.deposit.cents } : settings.booking.deposit },
  };
  const changes = playbookChanges(playbook.settings, effective);
  const dirty = changes.length > 0 || (reviewAbove.trim() !== "" && reviewCents === null) || (settings.booking.deposit.kind === "fixed" && depositCents === null);
  const missingProblems = sequenceProblems(settings.followUp.missingInfoHours);
  const quoteProblems = sequenceProblems(settings.followUp.quoteHours);
  const blocked = missingProblems.size > 0 || quoteProblems.size > 0;
  const stale = error?.includes("changed somewhere else") ?? false;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  const level = (key: string) => {
    const action = actions.find((row) => row.key === key);
    return action ? levelLabel(action.level) : "Off";
  };
  const levelTag = (key: string) => (
    <Badge variant="outline" size="sm">
      {level(key)}
    </Badge>
  );
  const voice = (firstContact: boolean): Voice => ({ company, tone: settings.voice.tone, signature: settings.voice.signature?.trim() || null, firstContact, channel: "sms" });
  const service = playbook.services[0]?.name ?? "Standard clean";
  const until = validUntil(settings.quotes.validDays, timezone);
  const bookingNeeds = [...(settings.booking.agreementRequired ? ["sign the service agreement"] : []), "add the service address and how our team gets in", "choose a time that works for you"];

  const submit = () =>
    run(async () => {
      if (reviewAbove.trim() && reviewCents === null) return setError("Enter the review amount in dollars, like 500 or 500.00.");
      let deposit = settings.booking.deposit;
      if (deposit.kind === "fixed") {
        if (depositCents === null || depositCents <= 0) return setError("Enter the deposit as a dollar amount.");
        deposit = { kind: "fixed", cents: depositCents };
      }
      const result = await save({
        companyId,
        expectedRevision: base,
        settings: {
          voice: { tone: settings.voice.tone, ...(settings.voice.signature?.trim() ? { signature: settings.voice.signature.trim() } : {}) },
          eligibility: settings.eligibility,
          answers: settings.answers.filter((row) => row.question.trim() && row.answer.trim()),
          followUp: settings.followUp,
          discounts: { maxPercent: settings.discounts.maxPercent, reasons: settings.discounts.reasons.map((reason) => reason.trim()).filter(Boolean) },
          booking: { ...settings.booking, deposit },
          quotes: { ...settings.quotes, reviewAboveCents: reviewCents },
          escalation: { keywords: settings.escalation.keywords.map((word) => word.trim()).filter(Boolean) },
        },
      });
      onSaved(result.revision);
    });

  /** The reminder steps of one sequence. `editable` false shows them as an explanation with previews. */
  const reminders = (purpose: "missing_info" | "quote", hours: readonly number[], problems: Map<number, string>, after: string, preview: () => string, editable: boolean, readOnlyNote?: string): WorkflowStep[] => {
    const offsets = earliestOffsets(hours);
    const key = purpose === "quote" ? "quoteHours" : "missingInfoHours";
    const set = (next: number[]) => patch("followUp", { ...settings.followUp, [key]: next });
    return hours.map((value, index) => ({
      id: `${purpose}-${index}`,
      kind: "message" as const,
      title: `Reminder ${index + 1}`,
      detail: value > 0 ? `${waitWords(value)} after ${index === 0 ? after : `reminder ${index}`} · ${offsetWords(offsets[index])}` : "Choose how long to wait.",
      tag: levelTag("sales.follow_up"),
      problem: editable ? (problems.get(index) ?? null) : null,
      controlsLabel: editable && can ? ("Edit" as const) : ("Preview" as const),
      controls:
        editable && can ? (
          <ReminderControls key={`${index}-${hours.length}`} hours={value} index={index} disabled={!can} level={level("sales.follow_up")} preview={preview()} stops={STOP_CONDITIONS[purpose]} onChange={(next) => set(hours.map((before, at) => (at === index ? next : before)))} onRemove={() => set(hours.filter((_, at) => at !== index))} />
        ) : (
          <>
            <MessagePreview channel="sms" body={preview()} />
            <p className="text-xs text-muted-foreground">Stops early when: {STOP_CONDITIONS[purpose].join("; ").toLowerCase()}.</p>
            {readOnlyNote ? <p className="text-xs text-muted-foreground">{readOnlyNote}</p> : null}
          </>
        ),
    }));
  };
  const comesToYou = (hours: readonly number[]): WorkflowStep => ({
    id: "you",
    kind: "person",
    title: "Comes to you",
    detail: hours.length ? `If reminder ${hours.length} goes unanswered, Sales stops and asks you to close it, defer it or reach out yourself.` : "If the customer doesn't answer, it comes to you. No reminder is sent.",
    fixed: "Sales never restarts a sequence by itself.",
  });
  const addReminder = (key: "missingInfoHours" | "quoteHours") => {
    const hours = settings.followUp[key];
    if (!can || hours.length >= FOLLOW_UP_LIMITS.reminders) return null;
    return (
      <Button size="xs" variant="outline" onClick={() => patch("followUp", { ...settings.followUp, [key]: [...hours, nextReminderHours(hours)] })}>
        <Plus aria-hidden />
        Add a reminder
      </Button>
    );
  };

  const flows: Record<Flow, { steps: WorkflowStep[]; footer: React.ReactNode }> = {
    inquiry: {
      steps: [
        { id: "arrives", kind: "trigger", title: "A new inquiry arrives", detail: `By text, email or a booking form, for ${settings.eligibility.kinds.map((kind) => KINDS.find((row) => row.id === kind)?.label.toLowerCase()).join(", ") || "no kind of work yet"}. Change this under Detailed controls.` },
        {
          id: "ask",
          kind: "message",
          title: "Sales asks for what's missing",
          detail: "Up to two questions at a time, from the service's own questions.",
          tag: levelTag("sales.reply_and_quote"),
          controlsLabel: "Preview",
          controls: <MessagePreview channel="sms" body={questionMessage(SAMPLE, voice(true), { service, ask: SAMPLE_ASKS, answered: null })} note="A first message names your company and, by text, says how to opt out." />,
        },
        ...reminders("missing_info", settings.followUp.missingInfoHours, missingProblems, "the question", () => missingInfoReminder(SAMPLE, voice(false), { service, ask: SAMPLE_ASKS.slice(0, 1) }), true),
        comesToYou(settings.followUp.missingInfoHours),
      ],
      footer: (
        <div className="grid gap-2">
          <div className="empty:hidden">{addReminder("missingInfoHours")}</div>
          <p>A reply, an opt-out or a person taking over ends the sequence at once. These reminders also cover booking details after a quote is accepted.</p>
        </div>
      ),
    },
    quote: {
      steps: [
        {
          id: "send",
          kind: "message",
          title: "Sales sends the quote",
          detail: `Priced from your published services, open for ${settings.quotes.validDays} days.${effective.quotes.reviewAboveCents !== null ? ` Quotes above $${(effective.quotes.reviewAboveCents / 100).toFixed(0)} come to you first.` : ""}`,
          tag: levelTag("sales.reply_and_quote"),
          controlsLabel: "Preview",
          controls: <MessagePreview channel="sms" body={quoteMessage(SAMPLE, voice(false), { service, totalCents: SAMPLE_PRICE, per: "visit", estimate: false, validUntil: until })} note="Sample price. Real quotes use your published prices." />,
        },
        ...reminders("quote", settings.followUp.quoteHours, quoteProblems, "the quote", () => quoteReminder(SAMPLE, voice(false), { service, totalCents: SAMPLE_PRICE, validUntil: until }), true),
        comesToYou(settings.followUp.quoteHours),
      ],
      footer: (
        <div className="grid gap-2">
          <div className="empty:hidden">{addReminder("quoteHours")}</div>
          <p>A reply, an acceptance, a decline, an opt-out, a revised or expired quote, or a person taking over ends the sequence at once.</p>
        </div>
      ),
    },
    booking: {
      steps: [
        { id: "accepted", kind: "trigger", title: "The customer accepts the quote", fixed: "Acceptance is recorded on the quote page, so the exact price and scope are on record. A “yes” by text gets a link to that page." },
        {
          id: "steps",
          kind: "message",
          title: "Sales asks for what the booking still needs",
          detail: bookingNeeds.length > 2 ? "The address and access, a time, and the signed agreement." : "The address and access, and a time.",
          tag: levelTag("sales.reply_and_quote"),
          controlsLabel: "Preview",
          controls: <MessagePreview channel="sms" body={bookingStepsMessage(SAMPLE, voice(false), bookingNeeds.map((need) => `${need}.`))} />,
        },
        ...reminders("missing_info", settings.followUp.missingInfoHours, new Map(), "the booking steps", () => bookingStepsMessage(SAMPLE, voice(false), bookingNeeds.map((need) => `${need}.`)), false, "Uses the same timing as the missing-details reminders. Change it under New inquiry."),
        {
          id: "hold",
          kind: "message",
          title: "Sales holds the time",
          detail: `When everything is in and enough eligible cleaners are free.${settings.booking.deposit.kind !== "none" ? ` Then the deposit (${settings.booking.deposit.kind === "percent" ? `${settings.booking.deposit.percent}% of the quote` : "a fixed amount"}) is collected by Finance.` : ""}`,
          tag: levelTag("sales.confirm_booking"),
          controlsLabel: "Preview",
          controls: <MessagePreview channel="sms" body={bookingHeldMessage(SAMPLE, voice(false), { when: "Tuesday at 9:00 AM", depositCents: effective.booking.deposit.kind === "fixed" ? effective.booking.deposit.cents : effective.booking.deposit.kind === "percent" ? Math.round((SAMPLE_PRICE * effective.booking.deposit.percent) / 100) : null, agreement: settings.booking.agreementRequired })} note="Sample time and price." />,
        },
        { id: "confirmed", kind: "end", title: "Confirmed and handed to Dispatch", fixed: "Confirmed only when the quote is accepted, your requirements are met and cleaners are free. Dispatch then staffs the visit." },
      ],
      footer: <p>Booking requirements (deposit, agreement) are under Pricing and booking below.</p>,
    },
  };

  return (
    <div className="grid gap-5">
      <Panel title="How Sales works">
        <div className="grid gap-4">
          <SegmentedControl<Flow>
            label="Workflow"
            hideLabel
            value={flow}
            onChange={setFlow}
            options={[
              { id: "inquiry", label: "New inquiry" },
              { id: "quote", label: "Quote" },
              { id: "booking", label: "Booking" },
            ]}
          />
          <WorkflowSequence key={flow} label={`${flow === "inquiry" ? "New inquiry" : flow === "quote" ? "Quote" : "Booking"} workflow`} steps={flows[flow].steps} footer={flows[flow].footer} />
        </div>
      </Panel>

      <Panel title="How Sales sounds">
        <div className="grid gap-4 @3xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="grid gap-3">
            <div className="grid gap-2" role="radiogroup" aria-label="Tone">
              {TONES.map((tone) => (
                <label key={tone.id} className={`grid cursor-pointer gap-0.5 rounded-xl border px-3.5 py-2.5 has-focus-visible:outline-2 has-focus-visible:outline-brand-500 ${settings.voice.tone === tone.id ? "border-brand-500 bg-brand-500/5" : "border-border bg-background"}`}>
                  <span className="flex items-center gap-2 text-sm font-medium text-strong">
                    <input type="radio" name="tone" checked={settings.voice.tone === tone.id} disabled={!can} onChange={() => patch("voice", { ...settings.voice, tone: tone.id })} className="size-4 accent-[var(--color-brand-500)]" />
                    {tone.label}
                  </span>
                  <span className="pl-6 text-xs text-muted-foreground">{tone.what}</span>
                </label>
              ))}
            </div>
            <Field label="Sign messages as" aside={settings.voice.signature?.trim() ? <SourceTag source={{ kind: "custom" }} /> : <SourceTag source={{ kind: "company" }} />}>
              <TextInput value={settings.voice.signature ?? ""} disabled={!can} placeholder={`${company} (from company settings)`} onChange={(event) => patch("voice", { ...settings.voice, signature: event.target.value || null })} />
            </Field>
            {settings.voice.signature?.trim() ? (
              can ? (
                <div>
                  <RestoreShared label={`Use your company name, ${company}`} onRestore={() => patch("voice", { ...settings.voice, signature: null })} />
                </div>
              ) : null
            ) : (
              <p className="text-xs text-muted-foreground">Emails end with “{company}”, your company name in Settings. Texts have no sign-off.</p>
            )}
          </div>
          <MessagePreview channel="sms" body={quoteReminder(SAMPLE, voice(false), { service, totalCents: SAMPLE_PRICE, validUntil: until })} note="Sales writes from these templates. An AI rewording is kept only if it adds no number, link or promise." />
        </div>
      </Panel>

      <Panel title="Pricing and booking">
        <div className="grid gap-4 @3xl/main:grid-cols-2">
          <Field label="Most your team may take off without asking" hint="0 means every price change comes to you. Sales itself never discounts.">
            <span className="flex items-center gap-2">
              <TextInput inputMode="numeric" value={String(settings.discounts.maxPercent)} disabled={!can} onChange={(event) => patch("discounts", { ...settings.discounts, maxPercent: Math.max(0, Math.min(30, Number(event.target.value.replace(/\D/g, "")) || 0)) })} className="w-24" />
              <span className="text-sm text-muted-foreground">% (up to 30)</span>
            </span>
          </Field>
          <Field label="When a discount may be given" hint={settings.discounts.maxPercent > 0 ? "One reason per line. Required when the band is above 0. Shown on the quote." : "One reason per line. Shown on the quote."}>
            <TextArea value={settings.discounts.reasons.join("\n")} disabled={!can} rows={2} placeholder={"First-time customer\nReferred by a customer"} onChange={(event) => patch("discounts", { ...settings.discounts, reasons: event.target.value.split("\n") })} />
          </Field>
          <Field label="Deposit">
            <Select value={settings.booking.deposit.kind} onValueChange={(next) => patch("booking", { ...settings.booking, deposit: (next ?? "") === "percent" ? { kind: "percent", percent: 25 } : (next ?? "") === "fixed" ? { kind: "fixed", cents: 5000 } : { kind: "none" } })} options={[{ value: "none", label: "No deposit" }, { value: "percent", label: "A percent of the quote" }, { value: "fixed", label: "A fixed amount" }]} disabled={!can} />
          </Field>
          {settings.booking.deposit.kind === "percent" ? (
            <Field label="Percent of the quote">
              <TextInput inputMode="numeric" value={String(settings.booking.deposit.percent)} disabled={!can} onChange={(event) => patch("booking", { ...settings.booking, deposit: { kind: "percent", percent: Math.max(1, Math.min(99, Number(event.target.value.replace(/\D/g, "")) || 1)) } })} />
            </Field>
          ) : settings.booking.deposit.kind === "fixed" ? (
            <Field label="Amount ($)">
              <MoneyField value={depositAmount} disabled={!can} placeholder="50.00" onChange={(text) => setDepositAmount(text)} />
            </Field>
          ) : (
            <span className="hidden @3xl/main:block" />
          )}
          <label className="flex items-start gap-2 text-sm text-strong @3xl/main:col-span-2">
            <Checkbox disabled={!can} checked={settings.booking.agreementRequired} onCheckedChange={(checked) => patch("booking", { ...settings.booking, agreementRequired: checked })} className="mt-0.5" />
            <span>
              A signed service agreement before the first visit
              <span className="block text-xs text-muted-foreground">Sales waits for an agreement in force under Agreements. It doesn&apos;t write or send one.</span>
            </span>
          </label>
          <Field label="A quote stays open for" hint="Days from when it is sent.">
            <span className="flex items-center gap-2">
              <TextInput inputMode="numeric" value={String(settings.quotes.validDays)} disabled={!can} className="w-24" onChange={(event) => patch("quotes", { ...settings.quotes, validDays: Math.max(1, Math.min(90, Number(event.target.value.replace(/\D/g, "")) || 1)) })} />
              <span className="text-sm text-muted-foreground">days</span>
            </span>
          </Field>
          <Field label="Always review quotes above ($)" hint="Leave empty to review only what your permissions require.">
            <MoneyField value={reviewAbove} disabled={!can} placeholder="No amount" onChange={(text) => setReviewAbove(text)} />
          </Field>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Finance invoices and collects a deposit; Sales only reads whether it is paid.</p>
      </Panel>

      <Panel
        title={`Answers you approved · ${settings.answers.length}`}
        action={
          can ? (
            <Button size="xs" variant="outline" onClick={() => patch("answers", [...settings.answers, { id: `a${Date.now().toString(36)}`, topic: "", question: "", answer: "" }])}>
              <Plus aria-hidden />
              Add an answer
            </Button>
          ) : null
        }
      >
        <p className="mb-3 text-xs text-muted-foreground">Sales answers only from these and your published services. Anything else comes to you.</p>
        {settings.answers.length === 0 ? (
          <p className="text-sm text-muted-foreground">No approved answer yet. Common ones: are you insured, do you bring supplies, what if I need to reschedule.</p>
        ) : (
          <ul className="grid gap-2.5">
            {settings.answers.map((row, index) => {
              const set = (next: Partial<typeof row>) => patch("answers", settings.answers.map((before, at) => (at === index ? { ...before, ...next } : before)));
              return (
                <li key={row.id} className="grid gap-2.5 rounded-xl border border-border bg-background p-3.5 @3xl/main:grid-cols-[10rem_1fr_auto]">
                  <Field label="Topic">
                    <TextInput value={row.topic} disabled={!can} placeholder="Insurance" onChange={(event) => set({ topic: event.target.value })} />
                  </Field>
                  <div className="grid gap-2.5">
                    <Field label="When a customer asks">
                      <TextInput value={row.question} disabled={!can} placeholder="Are you insured?" onChange={(event) => set({ question: event.target.value })} />
                    </Field>
                    <Field label="Sales answers">
                      <TextArea value={row.answer} disabled={!can} rows={2} onChange={(event) => set({ answer: event.target.value })} />
                    </Field>
                  </div>
                  {can ? (
                    <button type="button" onClick={() => patch("answers", settings.answers.filter((_, at) => at !== index))} aria-label={`Remove the answer about ${row.topic || "this topic"}`} className="self-start rounded-md p-1.5 text-muted-foreground hover:text-destructive-foreground focus-visible:outline-2 focus-visible:outline-brand-500">
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <DetailedControls summary={`Who Sales handles, holding a time (${settings.booking.holdMinutes} min), notice (${settings.booking.minimumNoticeHours} h), quote terms and ${settings.escalation.keywords.filter((word) => word.trim()).length} hand-over words`}>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">Who Sales handles</legend>
          <div className="grid gap-1.5 @3xl/main:grid-cols-3">
            {KINDS.map((kind) => (
              <label key={kind.id} className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm text-strong">
                <Checkbox disabled={!can} checked={settings.eligibility.kinds.includes(kind.id)} onCheckedChange={(checked) => patch("eligibility", { ...settings.eligibility, kinds: checked ? [...settings.eligibility.kinds, kind.id] : settings.eligibility.kinds.filter((value) => value !== kind.id) })} />
                {kind.label}
              </label>
            ))}
          </div>
          <label className="flex items-start gap-2 text-sm text-strong">
            <Checkbox disabled={!can} checked={settings.eligibility.textInquiries} onCheckedChange={(checked) => patch("eligibility", { ...settings.eligibility, textInquiries: checked })} className="mt-0.5" />
            <span>
              Treat a first text from an unknown number as an inquiry
              <span className="block text-xs text-muted-foreground">Texts from existing customers and cleaners never are.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm text-strong">
            <Checkbox disabled={!can} checked={settings.eligibility.commercialNeedsWalkthrough} onCheckedChange={(checked) => patch("eligibility", { ...settings.eligibility, commercialNeedsWalkthrough: checked })} className="mt-0.5" />
            <span>
              Quote commercial work after a walkthrough
              <span className="block text-xs text-muted-foreground">Sales gathers the details and hands it to you to arrange the visit.</span>
            </span>
          </label>
          <p className="text-xs text-muted-foreground">Anything else goes to a person. Returning customers are Retention&apos;s. Sales doesn&apos;t make calls or contact people who haven&apos;t asked.</p>
        </fieldset>
        <div className="grid gap-4 @3xl/main:grid-cols-2">
          <Field label="Hold a chosen time for" hint="Minutes, while the customer finishes the booking steps. 15 to 1440.">
            <TextInput inputMode="numeric" value={String(settings.booking.holdMinutes)} disabled={!can} onChange={(event) => patch("booking", { ...settings.booking, holdMinutes: Math.max(15, Math.min(1440, Number(event.target.value.replace(/\D/g, "")) || 15)) })} />
          </Field>
          <Field label="Earliest a visit may start" hint="Hours after booking.">
            <TextInput inputMode="numeric" value={String(settings.booking.minimumNoticeHours)} disabled={!can} onChange={(event) => patch("booking", { ...settings.booking, minimumNoticeHours: Math.max(0, Math.min(720, Number(event.target.value.replace(/\D/g, "")) || 0)) })} />
          </Field>
          <Field label="Payment terms" className="@3xl/main:col-span-2">
            <TextArea value={settings.quotes.paymentTerms} disabled={!can} rows={2} onChange={(event) => patch("quotes", { ...settings.quotes, paymentTerms: event.target.value })} />
          </Field>
          <Field label="Changes and cancellation" className="@3xl/main:col-span-2">
            <TextArea value={settings.quotes.cancellationTerms} disabled={!can} rows={2} onChange={(event) => patch("quotes", { ...settings.quotes, cancellationTerms: event.target.value })} />
          </Field>
        </div>
        <Field label="Also hand over when a customer mentions" hint="One word or phrase per line. Damage, injury, complaints, refunds, disputes and anything legal always go to a person.">
          <TextArea value={settings.escalation.keywords.join("\n")} disabled={!can} rows={3} placeholder={"mold\nhoarding\nbiohazard"} onChange={(event) => patch("escalation", { keywords: event.target.value.split("\n") })} />
        </Field>
      </DetailedControls>

      {can ? (
        <>
          <ChangeReview
            facts={{
              changes,
              affects: [timingChanged(playbook.settings, effective) ? "Reminders already planned keep their time; the next ones use the new timing." : "", "Applies from Sales's next step."].filter(Boolean),
              communication: "Saving sends nothing. Messages Sales writes after this use these settings.",
            }}
          />
          <StickyBar className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-[0_18px_40px_-24px_rgba(27,14,69,0.5)] backdrop-blur">
            <Button variant="primary" loading={busy} disabled={!dirty || blocked || stale} onClick={() => void submit()}>
              Save changes
            </Button>
            {stale ? (
              <DraftState state="stale" words="Someone else saved the Playbook. Your edits are still here; load the latest to continue." />
            ) : blocked ? (
              <DraftState state="invalid" words="Fix the marked reminder to save." />
            ) : dirty ? (
              <DraftState state="unsaved" words={`${changes.length || 1} ${changes.length === 1 ? "change" : "changes"} not saved yet`} />
            ) : justSaved && !error ? (
              <DraftState state="saved" words="Saved. Sales uses it from its next step." />
            ) : null}
            <div className="w-full empty:hidden">
              <FormError message={stale ? null : error} />
            </div>
          </StickyBar>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Only the Owner changes the Playbook.</p>
      )}
    </div>
  );
}

export function SalesPlaybookScreen() {
  const { companyId, role } = useCompany();
  const playbook = useQuery(api.salesInquiries.playbook, { companyId });
  const permissions = useQuery(api.permissions.list, { companyId });
  const readiness = useQuery(api.salesInquiries.readiness, { companyId });
  // The revision the editor started from, and a save of our own that the live query hasn't caught up with yet.
  const [base, setBase] = useState<number | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [lastSaved, setLastSaved] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const current = playbook?.settings.revision;
  if (current !== undefined && base === null) setBase(current);
  if (current !== undefined && pending !== null && current >= pending) {
    setBase(current);
    setPending(null);
  }
  // Someone else changed it (or an answer was approved here) while edits were open. Clean editors simply follow.
  if (current !== undefined && base !== null && pending === null && current > base && !dirty) setBase(current);
  const behind = current !== undefined && base !== null && pending === null && current > base;

  const mine = (permissions?.actions ?? []).filter((action) => action.agent === "sales") as Action[];
  const own = mine.filter((action) => action.key !== ADVERTISING);
  const advertising = mine.filter((action) => action.key === ADVERTISING);

  return (
    <>
      <PageHeader title="Playbook" lead="How Sales answers inquiries, follows up and books. Changes apply from Sales's next step." />
      <div className="grid gap-5" aria-busy={playbook === undefined || permissions === undefined}>
        {playbook && playbook.settings.proposedAnswers.length > 0 ? <ProposedAnswers proposals={playbook.settings.proposedAnswers} canEdit={playbook.canEdit} /> : null}

        {behind ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/8 px-3.5 py-2.5 text-sm text-strong">
            <span>The Playbook changed while you were editing (saved by someone else, or an answer approved here). Your edits aren&apos;t saved, and saving them would replace that change.</span>
            <Button size="xs" variant="outline" onClick={() => setBase(current ?? null)}>
              Load the latest and discard my edits
            </Button>
          </div>
        ) : null}

        {playbook === undefined || permissions === undefined || base === null ? (
          <Skeleton className="h-96 rounded-2xl" />
        ) : (
          <Editor
            key={base}
            playbook={playbook}
            actions={own}
            base={base}
            justSaved={lastSaved === base}
            onDirty={setDirty}
            onSaved={(revision) => {
              setLastSaved(revision);
              setPending(revision);
            }}
          />
        )}

        <Panel
          title="What Sales may do without asking"
          action={
            <Link href="/app/settings/agents" className="text-xs font-medium text-brand-300 underline-offset-4 hover:underline">
              All agents&apos; permissions
            </Link>
          }
        >
          {permissions === undefined ? (
            <Skeleton className="h-28 rounded-xl" />
          ) : (
            <>
              <p className="text-xs text-muted-foreground">The same permissions as in Settings. Sales&apos;s first messages wait for one review by you, and a quote that needs your eye still comes to you.</p>
              <ul className="mt-1 divide-y divide-border">
                {own.map((action) => (
                  <PermissionRow key={action.key} action={action} canEdit={role === "owner"} />
                ))}
              </ul>
            </>
          )}
        </Panel>

        <DetailedControls title="Connections" summary={readiness ? `${readiness.filter((row) => row.ok).length} of ${readiness.length} ready` : "Checking what Sales can reach"}>
          {readiness ? <ReadinessPanel rows={readiness} /> : <Skeleton className="h-20 rounded-xl" />}
          {advertising.length > 0 ? (
            <div className="rounded-xl border border-dashed border-border px-3.5 py-1">
              <p className="pt-2.5 text-xs text-muted-foreground">Advertising isn&apos;t Sales&apos;s work. This permission stays here so Google lead forms and campaign drafts you already use keep working; it is meant to move to Marketing.</p>
              <ul>
                {advertising.map((action) => (
                  <PermissionRow key={action.key} action={action} canEdit={role === "owner"} />
                ))}
              </ul>
            </div>
          ) : null}
        </DetailedControls>
      </div>
    </>
  );
}

/**
 * Answers Selestial proposed from what the Owner confirmed (their first agent work). Sales uses none of
 * them: each becomes an approved answer only when the Owner approves it here, as written or edited.
 */
function ProposedAnswers({ proposals, canEdit }: { proposals: Settings["proposedAnswers"]; canEdit: boolean }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.salesInquiries.decideProposedAnswer);
  const { busy, error, run } = useRun();
  const [edits, setEdits] = useState<Record<string, string>>({});
  return (
    <section id="proposed" className="scroll-mt-20">
      <Panel title={`Proposed answers · ${proposals.length}`}>
        <p className="mb-3 text-xs text-muted-foreground">Selestial wrote these from details you confirmed. Sales won&apos;t use any until you approve it. Edit the wording first if you like.</p>
        <ul className="grid gap-2.5">
          {proposals.map((row) => (
            <li key={row.id} className="grid gap-2 rounded-xl border border-dashed border-brand-500/40 bg-brand-500/5 p-3.5">
              <p className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
                <SourceTag source={{ kind: "agent", agent: "Selestial" }} />
                {row.topic} · from: {row.basis.toLowerCase()}
              </p>
              <p className="text-sm font-medium text-strong">{row.question}</p>
              <TextArea aria-label={`Answer to: ${row.question}`} value={edits[row.id] ?? row.answer} disabled={!canEdit || busy} onChange={(event) => setEdits((before) => ({ ...before, [row.id]: event.target.value }))} rows={2} />
              {canEdit ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="xs" variant="primary" disabled={busy} onClick={() => run(() => decide({ companyId, id: row.id, decision: "approve", ...(edits[row.id] !== undefined ? { answer: edits[row.id] } : {}) }))}>
                    Approve
                  </Button>
                  <Button size="xs" variant="ghost" disabled={busy} onClick={() => run(() => decide({ companyId, id: row.id, decision: "discard" }))}>
                    Discard
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        <FormError message={error} />
      </Panel>
    </section>
  );
}

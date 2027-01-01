"use client";

/**
 * The Sales Playbook: how Sales handles inquiries, quotes and bookings for one company. These are the
 * Owner's rules; Sales reads them every time it acts.
 *
 * Layout (docs/ux-simplification/README.md): a short "what it does / what comes to you" summary, then the
 * everyday sections (follow-ups as readable workflows, voice and approved answers, pricing and booking),
 * then "More settings" (timing and limits, who Sales handles, permissions, connections). Every
 * editable value is a field of `salesInquiries.savePlaybook`; message previews come from the same
 * templates the agent sends (convex/lib/sales/words.ts) with a sample customer.
 *
 * What Sales may do without asking is not a Playbook setting of its own: it is the same permission
 * every agent has, shown here and changed in the same place as everyone else's.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useMemo, useState } from "react";

import { ChangeReview, HowItWorks, lineAction, MessagePreview, PlaybookHistory, PlaybookSections, PlaybookWaiting, StepFact, StopConditions, type PlaybookFlow, type PlaybookSection, type WorkflowStep } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { PermissionRow, levelLabel, type Action } from "@/components/app/screens/agent-permissions";
import { SaveBar, useSavedDraft, useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Panel } from "@/components/app/shell";
import { Clock, Hand, HistoryIcon, Link2, MessagesSquare, Plus, Trash2, Users, Wallet, Workflow as WorkflowIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ListInput, MoneyField, NumberField } from "@/components/ui/fields";
import { Checkbox, CheckboxRow, Select, SelectionCards } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { changeLines, hoursWords, joinHours, minutesWords, nextReminderHours, SEQUENCE_LIMITS, sequenceProblem, sequenceTimeline, splitHours, type ChangeField, type WaitUnit } from "@/lib/app/agentic";
import { centsFrom } from "@/lib/app/format";

import { api } from "../../../../../convex/_generated/api";
import type { Requirement } from "../../../../../convex/lib/sales/facts";
import { STOP_CONDITIONS } from "../../../../../convex/lib/sales/followUpWords";
import { bookingStepsMessage, missingInfoReminder, questionMessage, quoteReminder, type Voice } from "../../../../../convex/lib/sales/words";
import { QuoteWorkflow } from "./quote-workflow";
import { ReadinessPanel } from "./shared";

type Playbook = FunctionReturnType<typeof api.salesInquiries.playbook>;
type Settings = Playbook["settings"];
type Kind = Settings["eligibility"]["kinds"][number];
type SequenceKey = keyof Settings["followUp"];
type Form = { settings: Settings; reviewAbove: string; depositAmount: string };

const KINDS: { id: Kind; label: string }[] = [
  { id: "residential", label: "Homes" },
  { id: "short_term_rental", label: "Short-term rentals" },
  { id: "commercial", label: "Commercial spaces" },
];
const TONES: { id: Settings["voice"]["tone"]; label: string }[] = [
  { id: "warm", label: "Warm" },
  { id: "direct", label: "Direct" },
  { id: "formal", label: "Formal" },
];
const ADVERTISING = "sales.draft_ad_campaign";
const FOLLOW_UP = "sales.follow_up";
const SAMPLE = "Dana Lee";

const money = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));
const toForm = (settings: Settings): Form => ({ settings, reviewAbove: money(settings.quotes.reviewAboveCents), depositAmount: settings.booking.deposit.kind === "fixed" ? money(settings.booking.deposit.cents) : "" });

/** The three reminder sequences the backend plans, each with what starts it and the template it sends. */
const SEQUENCES: { key: SequenceKey; title: string; start: string; startNoun: string; trigger: string; stops: readonly string[]; preview: (voice: Voice) => string }[] = [
  {
    key: "quoteHours",
    title: "After a quote is sent",
    start: "Quote sent",
    startNoun: "quote",
    trigger: "Sales sent a quote and the customer hasn't accepted, declined or asked about it.",
    stops: STOP_CONDITIONS.quote,
    preview: (voice) => quoteReminder(SAMPLE, voice, { service: "Standard clean", totalCents: 18000, validUntil: "Friday, June 9" }),
  },
  {
    key: "missingInfoHours",
    title: "When details are missing",
    start: "Sales asks for details",
    startNoun: "question",
    trigger: "Sales asked for what it needs to price the cleaning, and the customer hasn't answered.",
    stops: STOP_CONDITIONS.missing_info,
    preview: (voice) => missingInfoReminder(SAMPLE, voice, { service: "Standard clean", ask: [{ ask: "How many bedrooms and bathrooms?" } as Requirement] }),
  },
  {
    key: "bookingHours",
    title: "After a quote is accepted",
    start: "Quote accepted",
    startNoun: "booking steps message",
    trigger: "The customer accepted, but still has to add the address, access or a time before Sales can request the booking.",
    stops: ["The customer replies", "The booking is confirmed or the opportunity closed", "A person takes over"],
    preview: (voice) => bookingStepsMessage(SAMPLE, voice, ["add the service address and how our team gets in."]),
  },
];

/** The fields a change review lists, before and after. */
const REVIEW_FIELDS: ChangeField<Form>[] = [
  { key: "tone", label: "Tone", read: (f) => f.settings.voice.tone, format: (v) => TONES.find((t) => t.id === v)?.label ?? String(v) },
  { key: "signature", label: "Signature", read: (f) => f.settings.voice.signature || null },
  ...SEQUENCES.map((s): ChangeField<Form> => ({ key: s.key, label: s.title, read: (f) => f.settings.followUp[s.key], format: (v) => ((v as number[]).length ? (v as number[]).map(hoursWords).join(", then ") : "No reminders") })),
  { key: "answers", label: "Approved answers", read: (f) => f.settings.answers.filter((a) => a.question.trim() && a.answer.trim()).map((a) => `${a.question}|${a.answer}`), format: (v) => `${(v as string[]).length} answer${(v as string[]).length === 1 ? "" : "s"}` },
  { key: "discount", label: "Discount without asking", read: (f) => f.settings.discounts.maxPercent, format: (v) => (v ? `Up to ${v}%` : "Every change asks you") },
  { key: "reasons", label: "Discount reasons", read: (f) => f.settings.discounts.reasons.map((r) => r.trim()).filter(Boolean) },
  { key: "agreement", label: "Signed agreement first", read: (f) => f.settings.booking.agreementRequired },
  { key: "deposit", label: "Deposit", read: (f) => (f.settings.booking.deposit.kind === "fixed" ? `fixed:${f.depositAmount}` : f.settings.booking.deposit.kind === "percent" ? `percent:${f.settings.booking.deposit.percent}` : "none"), format: (v) => (String(v) === "none" ? "No deposit" : String(v).startsWith("fixed") ? `$${String(v).slice(6)}` : `${String(v).slice(8)}% of the quote`) },
  { key: "review", label: "Always review quotes above", read: (f) => f.reviewAbove.trim() || null, format: (v) => (v ? `$${v}` : "No amount") },
  { key: "payment", label: "Payment terms", read: (f) => f.settings.quotes.paymentTerms, format: (v) => `“${String(v).slice(0, 60)}${String(v).length > 60 ? "…" : ""}”` },
  { key: "cancel", label: "Changes and cancellation", read: (f) => f.settings.quotes.cancellationTerms, format: (v) => `“${String(v).slice(0, 60)}${String(v).length > 60 ? "…" : ""}”` },
  { key: "valid", label: "Quotes stay open", read: (f) => f.settings.quotes.validDays, format: (v) => `${v} days` },
  { key: "hold", label: "Hold a chosen time", read: (f) => f.settings.booking.holdMinutes, format: (v) => minutesWords(Number(v)) },
  { key: "notice", label: "Earliest start", read: (f) => f.settings.booking.minimumNoticeHours, format: (v) => `${hoursWords(Number(v))} after booking` },
  { key: "kinds", label: "Kinds of work", read: (f) => [...f.settings.eligibility.kinds].sort(), format: (v) => (v as Kind[]).map((k) => KINDS.find((row) => row.id === k)?.label ?? k).join(", ") || "None" },
  { key: "texts", label: "First text is an inquiry", read: (f) => f.settings.eligibility.textInquiries },
  { key: "walk", label: "Commercial needs a walkthrough", read: (f) => f.settings.eligibility.commercialNeedsWalkthrough },
  { key: "keywords", label: "Hand over on words", read: (f) => f.settings.escalation.keywords.map((w) => w.trim()).filter(Boolean) },
];

export function SalesPlaybookScreen() {
  const { companyId, role } = useCompany();
  const playbook = useQuery(api.salesInquiries.playbook, { companyId });
  const permissions = useQuery(api.permissions.list, { companyId });
  const readiness = useQuery(api.salesInquiries.readiness, { companyId });
  const mine = useMemo(() => (permissions?.actions ?? []).filter((action) => action.agent === "sales") as Action[], [permissions]);
  const followUpAction = mine.find((action) => action.key === FOLLOW_UP) ?? null;
  const gaps = (readiness ?? []).filter((row) => !row.ok).length;

  const how = (
    <HowItWorks
      does={["Answers new inquiries by text or email and asks only what it needs to price", "Sends quotes from your published services and follows up on your timing", "Holds a time and requests the booking once your requirements are met"]}
      comesToYou={["Anything it has no approved answer for", "Prices outside your discount band or above your review amount", "Damage, complaints, refunds and anything legal", "An opportunity after its last reminder goes unanswered"]}
    />
  );
  const status =
    gaps > 0 ? (
          <p className="text-sm text-strong">
            {gaps} connection{gaps === 1 ? " needs" : "s need"} attention.{" "}
            <a href="#connections" className="font-semibold text-brand-300 underline underline-offset-4">
              See what&apos;s missing
            </a>
          </p>
        ) : null;
  return (
    <div className="grid gap-5" aria-busy={playbook === undefined || permissions === undefined}>
      {playbook === undefined ? <PlaybookWaiting agent="sales" /> : <Editor playbook={playbook} permissions={mine} permissionsLoaded={permissions !== undefined} followUp={followUpAction} readiness={readiness ?? null} canEditPermissions={role === "owner"} how={how} status={status} />}
    </div>
  );
}

function Editor({ playbook, permissions, permissionsLoaded, followUp, readiness, canEditPermissions, how, status }: { playbook: Playbook; permissions: Action[]; permissionsLoaded: boolean; followUp: Action | null; readiness: FunctionReturnType<typeof api.salesInquiries.readiness> | null; canEditPermissions: boolean; how: React.ReactNode; status: React.ReactNode }) {
  const { companyId, name: companyName } = useCompany();
  const save = useMutation(api.salesInquiries.savePlaybook);
  const { busy, error, run, setError } = useRun();
  const saved = useMemo(() => toForm(playbook.settings), [playbook.settings]);
  const draft = useSavedDraft<Form>(saved);
  const form = draft.value ?? saved;
  const settings = form.settings;
  const [notice, setNotice] = useState<string | null>(null);
  const can = playbook.canEdit;
  const leave = useUnsavedWarning(draft.dirty, undefined, "the Sales Playbook");
  const patch = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setNotice(null);
    draft.change((current) => ({ ...current, settings: { ...current.settings, [key]: value } }));
  };
  const setText = (key: "reviewAbove" | "depositAmount", value: string) => {
    setNotice(null);
    draft.change((current) => ({ ...current, [key]: value }));
  };
  const voice: Voice = { company: companyName || "Your company", tone: settings.voice.tone, signature: settings.voice.signature?.trim() || null, firstContact: false, channel: "sms" };

  const problems = [
    ...SEQUENCES.flatMap((s) => {
      const problem = sequenceProblem(settings.followUp[s.key]);
      return problem ? [`${s.title}: ${problem.message}`] : [];
    }),
    ...(form.reviewAbove.trim() && centsFrom(form.reviewAbove) === null ? ["Enter the review amount in dollars, like 500 or 500.00."] : []),
    ...(settings.booking.deposit.kind === "fixed" && !((centsFrom(form.depositAmount) ?? 0) > 0) ? ["Enter the deposit as a dollar amount."] : []),
    ...(settings.discounts.maxPercent > 0 && settings.discounts.reasons.filter((r) => r.trim()).length === 0 ? ["Say when a discount is allowed, or set the discount to 0."] : []),
  ];
  const changes = changeLines(saved, form, REVIEW_FIELDS);
  const timingChanged = changes.some((line) => SEQUENCES.some((s) => s.key === line.key));

  const submit = () =>
    run(async () => {
      const review = form.reviewAbove.trim() ? centsFrom(form.reviewAbove) : null;
      let deposit = settings.booking.deposit;
      if (deposit.kind === "fixed") deposit = { kind: "fixed", cents: centsFrom(form.depositAmount) ?? 0 };
      await save({
        companyId,
        // The revision the edits started from: a save by someone else in between is refused, never overwritten.
        expectedRevision: settings.revision,
        settings: {
          voice: { tone: settings.voice.tone, ...(settings.voice.signature?.trim() ? { signature: settings.voice.signature.trim() } : {}) },
          eligibility: settings.eligibility,
          answers: settings.answers.filter((row) => row.question.trim() && row.answer.trim()),
          followUp: settings.followUp,
          discounts: { maxPercent: settings.discounts.maxPercent, reasons: settings.discounts.reasons.map((reason) => reason.trim()).filter(Boolean) },
          booking: { ...settings.booking, deposit },
          quotes: { ...settings.quotes, reviewAboveCents: review },
          escalation: { keywords: settings.escalation.keywords.map((word) => word.trim()).filter(Boolean) },
        },
      });
      draft.reset();
      setNotice("Saved. Sales uses it from its next step.");
    });

  const flows = SEQUENCES.map((sequence) =>
    sequenceFlow({ sequence, hours: settings.followUp[sequence.key], disabled: !can, voice, followUp, rule: sequence.key === "quoteHours" ? playbook.quoteRule : null, onChange: (next) => patch("followUp", { ...settings.followUp, [sequence.key]: next }) }),
  );

  const voiceSection = (
    <div className="grid gap-5">
      <Panel title="How Sales sounds">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="grid gap-3">
            <SelectionCards compact type="single" aria-label="Tone" value={settings.voice.tone} disabled={!can} onValueChange={(next) => next && patch("voice", { ...settings.voice, tone: next as Settings["voice"]["tone"] })} options={TONES.map((tone) => ({ value: tone.id, label: tone.label }))} />
            <Field label="Sign messages as (optional)" hint="Without it, texts carry no name and emails end with your company’s name.">
              <TextInput value={settings.voice.signature ?? ""} disabled={!can} placeholder={`Maria at ${companyName || "your company"}`} onChange={(event) => patch("voice", { ...settings.voice, signature: event.target.value || null })} />
            </Field>
          </div>
          <MessagePreview channel="sms" body={questionMessage(SAMPLE, { ...voice, firstContact: true }, { service: "a standard clean", ask: [{ ask: "How many bedrooms and bathrooms?" } as Requirement], answered: null })} note="A first reply to a sample inquiry, in this tone." />
        </div>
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
        <p className="mb-3 text-sm text-muted-foreground">Sales answers only from these and your published services. Anything else comes to you.</p>
        {settings.answers.length === 0 ? (
          <p className="text-sm text-muted-foreground">No approved answers yet. Common ones: are you insured, do you bring supplies, can I reschedule.</p>
        ) : (
          <ul className="grid gap-2.5">
            {settings.answers.map((row, index) => {
              const set = (changes: Partial<typeof row>) => patch("answers", settings.answers.map((before, at) => (at === index ? { ...before, ...changes } : before)));
              return (
                <li key={row.id} className="grid gap-2.5 rounded-xl border border-border bg-background p-3.5 sm:grid-cols-[10rem_1fr_auto]">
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
    </div>
  );

  const pricing = (
    <div className="grid gap-5">
      <Panel title="Discounts">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Your team may take off, without asking you" hint="0 means every price change comes to you. Sales itself never discounts.">
            <NumberField value={String(settings.discounts.maxPercent)} min={0} max={30} stepper suffix="%" disabled={!can} onChange={(text) => patch("discounts", { ...settings.discounts, maxPercent: Math.max(0, Math.min(30, Number(text.replace(/\D/g, "")) || 0)) })} />
          </Field>
          <Field label="When a discount may be given" hint="Shown on the quote.">
            <ListInput value={settings.discounts.reasons} disabled={!can} noun="reason" max={10} placeholder="First-time customer" onChange={(next) => patch("discounts", { ...settings.discounts, reasons: next })} />
          </Field>
        </div>
      </Panel>
      <Panel title="What a booking needs">
        <div className="grid gap-3 sm:grid-cols-2">
          <CheckboxRow className="sm:col-span-2" checked={settings.booking.agreementRequired} disabled={!can} onCheckedChange={(checked) => patch("booking", { ...settings.booking, agreementRequired: checked })} title="A signed service agreement before the first visit" description="Sales waits for a signed agreement under Agreements. It doesn't write or send one." />
          <Field label="Deposit" hint="Invoiced and collected by Revenue. Sales only checks it is paid.">
            <Select value={settings.booking.deposit.kind} onValueChange={(next) => patch("booking", { ...settings.booking, deposit: next === "percent" ? { kind: "percent", percent: 25 } : next === "fixed" ? { kind: "fixed", cents: 5000 } : { kind: "none" } })} options={[{ value: "none", label: "No deposit" }, { value: "percent", label: "A percent of the quote" }, { value: "fixed", label: "A fixed amount" }]} disabled={!can} />
          </Field>
          {settings.booking.deposit.kind === "percent" ? (
            <Field label="Percent of the quote">
              <NumberField value={String(settings.booking.deposit.percent)} min={1} max={99} suffix="%" disabled={!can} onChange={(text) => patch("booking", { ...settings.booking, deposit: { kind: "percent", percent: Math.max(1, Math.min(99, Number(text.replace(/\D/g, "")) || 1)) } })} />
            </Field>
          ) : settings.booking.deposit.kind === "fixed" ? (
            <Field label="Deposit amount">
              <MoneyField value={form.depositAmount} disabled={!can} placeholder="50.00" onChange={(text) => setText("depositAmount", text)} />
            </Field>
          ) : (
            <span />
          )}
        </div>
      </Panel>
      <Panel title="Quotes">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Always review quotes above" hint="Leave empty to review only what your permissions require.">
            <MoneyField value={form.reviewAbove} disabled={!can} placeholder="No amount" onChange={(text) => setText("reviewAbove", text)} />
          </Field>
          <span />
          <Field label="Payment terms" className="sm:col-span-2">
            <TextArea value={settings.quotes.paymentTerms} disabled={!can} rows={2} onChange={(event) => patch("quotes", { ...settings.quotes, paymentTerms: event.target.value })} />
          </Field>
          <Field label="Changes and cancellation" className="sm:col-span-2">
            <TextArea value={settings.quotes.cancellationTerms} disabled={!can} rows={2} onChange={(event) => patch("quotes", { ...settings.quotes, cancellationTerms: event.target.value })} />
          </Field>
        </div>
      </Panel>
    </div>
  );

  const timing = (
    <Panel title="Timing and limits">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Quotes stay open for">
          <NumberField value={String(settings.quotes.validDays)} min={1} max={90} suffix="days" disabled={!can} onChange={(text) => patch("quotes", { ...settings.quotes, validDays: Math.max(1, Math.min(90, Number(text.replace(/\D/g, "")) || 1)) })} />
        </Field>
        <Field label="Hold a chosen time for" hint="While the customer finishes the booking steps.">
          <NumberField value={String(settings.booking.holdMinutes)} min={15} max={1440} suffix="minutes" disabled={!can} onChange={(text) => patch("booking", { ...settings.booking, holdMinutes: Math.max(15, Math.min(1440, Number(text.replace(/\D/g, "")) || 15)) })} />
        </Field>
        <Field label="Earliest a visit may start" hint="Counted from the moment of booking.">
          <NumberField value={String(settings.booking.minimumNoticeHours)} min={0} max={720} suffix="hours" disabled={!can} onChange={(text) => patch("booking", { ...settings.booking, minimumNoticeHours: Math.max(0, Math.min(720, Number(text.replace(/\D/g, "")) || 0)) })} />
        </Field>
      </div>
    </Panel>
  );

  const handles = (
    <Panel title="Who Sales handles">
      <div className="grid gap-3">
        <div className="grid gap-1.5 sm:grid-cols-3">
          {KINDS.map((kind) => (
            <label key={kind.id} className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm text-strong">
              <Checkbox disabled={!can} checked={settings.eligibility.kinds.includes(kind.id)} onCheckedChange={(checked) => patch("eligibility", { ...settings.eligibility, kinds: checked ? [...settings.eligibility.kinds, kind.id] : settings.eligibility.kinds.filter((value) => value !== kind.id) })} />
              {kind.label}
            </label>
          ))}
        </div>
        <CheckboxRow checked={settings.eligibility.textInquiries} disabled={!can} onCheckedChange={(checked) => patch("eligibility", { ...settings.eligibility, textInquiries: checked })} title="Treat a first text from an unknown number as an inquiry" description="Texts from existing customers and cleaners never are." />
        <CheckboxRow checked={settings.eligibility.commercialNeedsWalkthrough} disabled={!can} onCheckedChange={(checked) => patch("eligibility", { ...settings.eligibility, commercialNeedsWalkthrough: checked })} title="Quote commercial work after a walkthrough" description="Sales gathers the details and hands it to you to arrange the visit." />
        <Field label="Also hand over when a customer mentions" hint="Damage, injury, complaints, refunds, disputes and anything legal always come to you.">
          <ListInput value={settings.escalation.keywords} disabled={!can} noun="word" max={30} placeholder="mold" onChange={(next) => patch("escalation", { keywords: next })} />
        </Field>
        <p className="text-xs text-muted-foreground">Existing customers rebooking are Retention’s. Sales doesn’t make calls or contact people who haven’t asked.</p>
      </div>
    </Panel>
  );

  const advertising = permissions.filter((action) => action.key === ADVERTISING);
  const own = permissions.filter((action) => action.key !== ADVERTISING);
  const permissionSection = (
    <Panel
      title="What Sales may do without asking"
      action={
        <Link href="/app/settings/agents" className="text-xs font-medium text-brand-300 underline-offset-4 hover:underline">
          All agents’ permissions
        </Link>
      }
    >
      {!permissionsLoaded ? (
        <Skeleton className="h-28 rounded-xl" />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">The same permissions as in Settings. Changes here apply at once. Sales’s first messages still wait for one review by you.</p>
          <ul className="mt-1 divide-y divide-border">
            {own.map((action) => (
              <PermissionRow key={action.key} action={action} canEdit={canEditPermissions} />
            ))}
          </ul>
          {advertising.length > 0 ? (
            <div className="mt-3 rounded-xl border border-dashed border-border px-3.5 py-1">
              <p className="pt-2.5 text-xs text-muted-foreground">Kept under Sales so the Google lead forms and campaign drafts you already use keep working. It belongs to Marketing.</p>
              <ul>
                {advertising.map((action) => (
                  <PermissionRow key={action.key} action={action} canEdit={canEditPermissions} />
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </Panel>
  );

  const waiting = settings.proposedAnswers.length;
  const deposit = settings.booking.deposit;
  const missing = (readiness ?? []).filter((row) => !row.ok);
  const sections: PlaybookSection[] = [
    { id: "follow-ups", label: "Follow-ups", flows, badge: changes.some((l) => SEQUENCES.some((s) => s.key === l.key)) ? "Changed" : undefined },
    {
      id: "voice",
      aliases: ["proposed"],
      label: "Voice & answers",
      icon: MessagesSquare,
      detail: `${TONES.find((tone) => tone.id === settings.voice.tone)?.label ?? "Warm"}${settings.voice.signature?.trim() ? `, signed ${settings.voice.signature.trim()}` : ""}. ${settings.answers.length === 0 ? "No answers approved yet" : `${settings.answers.length} approved answer${settings.answers.length === 1 ? "" : "s"}`}`,
      content: (
        <div className="grid gap-4">
          {waiting > 0 ? <ProposedAnswers proposals={settings.proposedAnswers} canEdit={can} /> : null}
          {voiceSection}
        </div>
      ),
      badge: waiting > 0 ? `${waiting} to review` : settings.answers.length ? String(settings.answers.length) : undefined,
      attention: waiting > 0,
    },
    {
      id: "pricing",
      label: "Pricing & booking",
      icon: Wallet,
      detail: `${deposit.kind === "none" ? "No deposit" : deposit.kind === "percent" ? `${deposit.percent}% deposit` : `$${form.depositAmount || "0"} deposit`}, ${settings.booking.agreementRequired ? "a signed agreement first" : "no agreement needed"}`,
      content: pricing,
    },
    { id: "timing", label: "Timing & limits", icon: Clock, group: "detailed", detail: `Quotes stay open ${settings.quotes.validDays} days`, content: timing },
    { id: "handles", label: "Who Sales handles", icon: Users, group: "detailed", detail: settings.eligibility.kinds.map((kind) => KINDS.find((row) => row.id === kind)?.label ?? kind).join(", ") || "None chosen", content: handles },
    { id: "permissions", label: "Permissions", icon: Hand, group: "detailed", detail: "What Sales may do without asking", content: permissionSection },
    { id: "connections", label: "Connections", icon: Link2, group: "detailed", detail: !readiness ? "Checking" : missing.length ? missing.map((row) => row.label).join(", ") : "Everything is connected", badge: missing.length ? `${missing.length} to fix` : undefined, attention: true, content: <Panel title="What Sales is connected to">{readiness ? <ReadinessPanel rows={readiness} /> : <Skeleton className="h-24 rounded-xl" />}</Panel> },
    { id: "workflows", label: "Workflows", icon: WorkflowIcon, group: "detailed", detail: "Your own rules for following up a quote", content: <QuoteWorkflow /> },
    { id: "history", label: "Change history", icon: HistoryIcon, group: "detailed", detail: "Who changed what, and when", content: <Panel title="Change history"><PlaybookHistory agent="sales" /></Panel> },
  ];

  return (
    <div className="grid gap-5">
      {leave}
      <PlaybookSections agent="sales" sections={sections} how={how} status={status} />
      {can && draft.dirty ? (
        <ChangeReview
          changes={changes}
          affects={timingChanged ? ["Reminders planned from now on"] : changes.length ? ["Sales’s next steps"] : []}
          inFlight={timingChanged ? "Reminders already planned keep their time; the next ones use the new waits." : undefined}
          communication={[]}
          approvals={[]}
        />
      ) : null}
      {can ? (
        <SaveBar quiet canEdit dirty={draft.dirty} saving={busy} error={error} notice={notice} problems={problems} stale={draft.stale} staleMessage="Someone saved the Playbook after you started editing. Your edits are kept. Discard them to see the latest version." saveLabel="Save the Playbook" onSave={() => void submit()} onDiscard={() => { setError(null); draft.reset(); }} />
      ) : (
        <p className="text-sm text-muted-foreground">Only the Owner changes the Playbook.</p>
      )}
    </div>
  );
}

/** One reminder sequence as a line of steps: what starts it, each reminder, and where it ends. */
function sequenceFlow({ sequence, hours, disabled, voice, followUp, rule, onChange }: { sequence: (typeof SEQUENCES)[number]; hours: number[]; disabled: boolean; voice: Voice; followUp: Action | null; rule: Playbook["quoteRule"]; onChange: (next: number[]) => void }): PlaybookFlow {
  const timeline = sequenceTimeline(hours);
  const problem = sequenceProblem(hours);
  const preview = sequence.preview(voice);
  const who = followUp ? (followUp.level === "off" ? "Off: Sales doesn’t send reminders. You’ll see them as tasks." : `${levelLabel(followUp.level)}.`) : "Set under Permissions.";
  const steps: WorkflowStep[] = [
    { id: "start", kind: "trigger", title: sequence.start, when: "First", summary: sequence.trigger, fixed: "Sales starts this sequence itself the moment it sends that message." },
    ...timeline.map((row, index): WorkflowStep => ({
      id: `r${index}`,
      kind: "message",
      title: `Reminder ${row.attempt}`,
      when: `${hoursWords(row.waitHours)} later`,
      summary: `${hoursWords(row.waitHours)} after the ${index === 0 ? sequence.startNoun : "previous reminder"} · about ${hoursWords(row.earliestHours)} in`,
      flag: problem?.index === index ? { label: "Fix the wait", tone: "attention" } : undefined,
      details: (
        <>
          <div className="grid items-start gap-5 @3xl/line:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] @3xl/line:gap-8">
            <MessagePreview channel="sms" linkLabel="quote link" body={preview} note="With a sample customer. Each real reminder is written when it’s due, from the customer’s own quote and details." />
            <div className="grid gap-4">
              <WaitEditor hours={row.waitHours} disabled={disabled} label={`${sequence.title}, reminder ${row.attempt}: wait`} problem={problem?.index === index ? problem.message : null} onChange={(next) => onChange(hours.map((value, at) => (at === index ? next : value)))} />
              <StopConditions conditions={sequence.stops} />
              <StepFact label="Who’s involved">
                {who}{" "}
                <a href="#permissions" className="text-xs font-medium text-brand-300 underline-offset-4 hover:underline">
                  Change
                </a>
              </StepFact>
            </div>
          </div>
          {!disabled ? (
            <div>
              <Button type="button" size="xs" variant="ghost" onClick={() => onChange(hours.filter((_, at) => at !== index))}>
                <Trash2 aria-hidden /> Remove this reminder
              </Button>
            </div>
          ) : null}
        </>
      ),
    })),
    {
      id: "end",
      kind: hours.length ? "person" : "end",
      title: hours.length ? "Comes to you" : "Waits for the customer",
      when: "Then",
      summary: hours.length ? "If the last reminder goes unanswered, you decide what happens next." : "No reminders. The opportunity waits with the customer.",
      fixed: "Sales never restarts a sequence by itself.",
    },
  ];
  return {
    id: sequence.key,
    label: sequence.start === "Sales asks for details" ? "Missing details" : sequence.start,
    title: sequence.title,
    steps,
    note: rule ? (
      <>
        {rule.allKinds ? "Every quote follows" : `Quotes for ${rule.kinds} follow`} your published workflow (revision {rule.revision}): {rule.steps.toLowerCase()}.{" "}
        {rule.allKinds ? "This timing is used again only if Workflows are switched off." : "This timing is for quotes on other kinds of work."} <a href="#workflows">Open Workflows</a>
      </>
    ) : undefined,
    action:
      !disabled && hours.length < SEQUENCE_LIMITS.reminders ? (
        <button type="button" className={lineAction} onClick={() => onChange([...hours, nextReminderHours(hours)])}>
          <Plus aria-hidden className="size-4" /> Add a reminder
        </button>
      ) : undefined,
  };
}

/** A wait as a number and a unit; stored in whole hours. */
function WaitEditor({ hours, disabled, label, problem, onChange }: { hours: number; disabled: boolean; label: string; problem: string | null; onChange: (hours: number) => void }) {
  const split = splitHours(hours);
  const [unit, setUnit] = useState<WaitUnit>(split.unit);
  const amount = unit === "days" ? hours / 24 : hours;
  return (
    <StepFact label="Wait">
      <div className="flex flex-wrap items-center gap-2">
        <NumberField value={Number.isInteger(amount) ? String(amount) : amount.toFixed(1)} min={1} stepper disabled={disabled} aria-label={label} className="w-32" onChange={(text) => {
          const value = Number(text.replace(/[^\d]/g, ""));
          if (value > 0) onChange(joinHours(value, unit));
        }} />
        <Select value={unit} disabled={disabled} density="compact" aria-label="Unit" className="w-28" options={[{ value: "hours", label: "hours" }, { value: "days", label: "days" }]} onValueChange={(next) => {
          const nextUnit = (next === "days" ? "days" : "hours") as WaitUnit;
          setUnit(nextUnit);
          onChange(joinHours(Math.max(1, Math.round(amount)), nextUnit));
        }} />
      </div>
      {problem ? (
        <p role="alert" className="mt-1 text-xs text-destructive-foreground">
          {problem}
        </p>
      ) : null}
    </StepFact>
  );
}

/**
 * Answers Selestial proposed from what the Owner confirmed. Sales uses none of them until the Owner
 * approves each, as written or edited.
 */
function ProposedAnswers({ proposals, canEdit }: { proposals: Settings["proposedAnswers"]; canEdit: boolean }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.salesInquiries.decideProposedAnswer);
  const { busy, error, run } = useRun();
  const [edits, setEdits] = useState<Record<string, string>>({});
  return (
    <section id="proposed" className="scroll-mt-20">
      <Panel title={`Suggested answers to review · ${proposals.length}`}>
        <p className="mb-3 text-sm text-muted-foreground">Written from details you confirmed. Sales won&apos;t use one until you approve it.</p>
        <ul className="grid gap-2.5">
          {proposals.map((row) => (
            <li key={row.id} className="grid gap-2 rounded-xl border border-dashed border-brand-500/40 bg-brand-500/5 p-3.5">
              <p className="text-xs font-medium text-muted-foreground">
                Suggested by Selestial · {row.topic} · from {row.basis.toLowerCase()}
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

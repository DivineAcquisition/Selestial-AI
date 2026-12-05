"use client";

/**
 * The Sales Playbook: how Sales speaks, what it handles, the answers it may give, when it follows up,
 * what it may take off a price, what a booking needs, and what always goes to a person. These are the
 * Owner's rules; Sales reads them every time it acts.
 *
 * What Sales may do without asking is not a Playbook setting of its own: it is the same permission
 * every agent has, shown here in the Owner's words and changed in the same place as everyone else's.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { PermissionRow, type Action } from "@/components/app/screens/agent-permissions";
import { PageHeader, Panel } from "@/components/app/shell";
import { AskAbout } from "@/components/app/guided";
import { Plus, Trash2 } from "@/components/icons";
import { ChangeReview, DetailedControls, DetailSection, SaveState, Workflow } from "@/components/app/guided";
import { playbookChanges } from "@/lib/app/sales-playbook";
import { sequenceProblem } from "@/lib/app/sales-followups";
import { FollowUpSequence, type SequenceKind } from "./follow-up-sequence";
import { questionMessage, quoteMessage } from "../../../../../convex/lib/sales/words";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { centsFrom } from "@/lib/app/format";

import { api } from "../../../../../convex/_generated/api";
import { ReadinessPanel } from "./shared";
import { Checkbox, SegmentedControl, Select, SwitchRow } from "@/components/ui/selection";
import { MoneyField } from "@/components/ui/fields";
import { StickyBar } from "@/components/app/layout";

type Playbook = FunctionReturnType<typeof api.salesInquiries.playbook>;
type Settings = Playbook["settings"];
type Kind = Settings["eligibility"]["kinds"][number];

const KINDS: { id: Kind; label: string }[] = [
  { id: "residential", label: "Homes" },
  { id: "short_term_rental", label: "Short-term rentals" },
  { id: "commercial", label: "Commercial spaces" },
];
const TONES: { id: Settings["voice"]["tone"]; label: string; sample: string }[] = [
  { id: "warm", label: "Warm", sample: "Hi Dana, thanks for reaching out! Happy to help." },
  { id: "direct", label: "Direct", sample: "Hi Dana. Here is what we need to give you a price." },
  { id: "formal", label: "Formal", sample: "Hello Dana, thank you for your inquiry." },
];
const ADVERTISING = "sales.draft_ad_campaign";

function Editor({ playbook, justSaved, onSaved, details }: { playbook: Playbook; justSaved: boolean; onSaved: (revision: number) => void; details: React.ReactNode }) {
  const { companyId, name: companyName } = useCompany();
  const save = useMutation(api.salesInquiries.savePlaybook);
  const { busy, error, run, setError } = useRun();
  const [settings, setSettings] = useState<Settings>(playbook.settings);
  const [revision, setRevision] = useState(playbook.settings.revision);
  const [touched, setTouched] = useState(false);
  const setSaved = (value: boolean) => setTouched(!value);
  const [reviewAbove, setReviewAbove] = useState(playbook.settings.quotes.reviewAboveCents === null ? "" : (playbook.settings.quotes.reviewAboveCents / 100).toFixed(2));
  const [depositAmount, setDepositAmount] = useState(playbook.settings.booking.deposit.kind === "fixed" ? (playbook.settings.booking.deposit.cents / 100).toFixed(2) : "");
  const can = playbook.canEdit;
  const patch = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setSaved(false);
    setSettings((before) => ({ ...before, [key]: value }));
  };
  const saved = justSaved && !touched;
  const onReset = () => {
    setSettings(playbook.settings);
    setReviewAbove(playbook.settings.quotes.reviewAboveCents === null ? "" : (playbook.settings.quotes.reviewAboveCents / 100).toFixed(2));
    setDepositAmount(playbook.settings.booking.deposit.kind === "fixed" ? (playbook.settings.booking.deposit.cents / 100).toFixed(2) : "");
    setTouched(false);
    setError(null);
  };
  const dirty = touched || JSON.stringify(settings) !== JSON.stringify(playbook.settings) || reviewAbove !== (playbook.settings.quotes.reviewAboveCents === null ? "" : (playbook.settings.quotes.reviewAboveCents / 100).toFixed(2));

  const submit = () =>
    run(async () => {
      const review = reviewAbove.trim() ? centsFrom(reviewAbove) : null;
      if (reviewAbove.trim() && review === null) return setError("Enter the review amount in dollars, like 500 or 500.00.");
      let deposit = settings.booking.deposit;
      if (deposit.kind === "fixed") {
        const cents = centsFrom(depositAmount);
        if (cents === null || cents <= 0) return setError("Enter the deposit as a dollar amount.");
        deposit = { kind: "fixed", cents };
      }
      const result = await save({
        companyId,
        expectedRevision: revision,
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
      setRevision(result.revision);
      onSaved(result.revision);
    });

  const [sequence, setSequence] = useState<SequenceKind>("quote");
  const voice = { company: companyName, tone: settings.voice.tone, signature: settings.voice.signature?.trim() || null, firstContact: true, channel: "sms" as const };
  const sequenceKey = { missing_info: "missingInfoHours", quote: "quoteHours", booking: "bookingHours" } as const;
  const sequenceProblems = (Object.keys(sequenceKey) as SequenceKind[]).map((kind) => sequenceProblem(settings.followUp[sequenceKey[kind]])).filter(Boolean);
  const changes = playbookChanges(playbook.settings, settings, { reviewAbove, depositAmount });

  return (
    <div className="grid gap-5">
      <Panel title="From inquiry to booking">
        <Workflow
          label="From inquiry to booking"
          steps={[
            {
              id: "inquiry",
              kind: "trigger",
              title: "Someone asks about cleaning",
              summary: `${settings.eligibility.kinds.map((kind) => KINDS.find((k) => k.id === kind)?.label).filter(Boolean).join(", ") || "No kind of work chosen yet"}${settings.eligibility.textInquiries ? ", including a first text from an unknown number" : ""}. Existing customers go to Retention.`,
              controls: (
                <>
                  <ChoiceChipsRow can={can} kinds={settings.eligibility.kinds} onChange={(kinds) => patch("eligibility", { ...settings.eligibility, kinds })} />
                  <SwitchRow title="Treat a first text from an unknown number as an inquiry" description="Texts from existing customers and cleaners never are." checked={settings.eligibility.textInquiries} onChange={(checked) => patch("eligibility", { ...settings.eligibility, textInquiries: checked })} disabled={!can} effect="on-save" />
                </>
              ),
            },
            {
              id: "details",
              kind: "message",
              title: "Ask only what the price needs",
              summary: settings.eligibility.commercialNeedsWalkthrough ? "At most two questions at a time, from your services. Commercial work comes to you for a walkthrough." : "At most two questions at a time, from your services.",
              controls: (
                <>
                  <MessagePreview body={questionMessage("Dana Lee", voice, { service: "Standard home cleaning", ask: [{ key: "bedrooms", label: "Bedrooms", ask: "How many bedrooms are there?", type: "number" } as never], answered: null })} />
                  <SwitchRow title="Quote commercial work after a walkthrough" description="Sales gathers the details and hands it to you to arrange the visit, instead of pricing it from answers." checked={settings.eligibility.commercialNeedsWalkthrough} onChange={(checked) => patch("eligibility", { ...settings.eligibility, commercialNeedsWalkthrough: checked })} disabled={!can} effect="on-save" />
                </>
              ),
            },
            {
              id: "quote",
              kind: "message",
              title: "Send a quote from your published prices",
              summary: `Valid ${settings.quotes.validDays} days.${reviewAbove.trim() ? ` Quotes above $${reviewAbove} come to you first.` : ""} Sales never discounts or changes a price.`,
              controls: <MessagePreview body={quoteMessage("Dana Lee", { ...voice, firstContact: false }, { service: "Standard home cleaning", totalCents: 18500, per: "visit", estimate: false, validUntil: "Friday, Dec 12", depositCents: settings.booking.deposit.kind === "fixed" ? centsFrom(depositAmount) ?? undefined : undefined })} />,
            },
            {
              id: "book",
              kind: "action",
              title: "Collect what a booking needs",
              summary: [settings.booking.agreementRequired ? "A signed agreement" : null, settings.booking.deposit.kind === "none" ? null : settings.booking.deposit.kind === "percent" ? `a ${settings.booking.deposit.percent}% deposit` : `a $${depositAmount || "?"} deposit`].filter(Boolean).join(" and ") || "Nothing beyond the accepted quote",
              fixed: "A booking is confirmed only when the quote is accepted on its page, these requirements are met, and enough eligible cleaners are free at the chosen time. A time is held, not confirmed, until then. Change the requirements under Money and booking rules.",
            },
            { id: "confirmed", kind: "person", title: "Anything else comes to you", summary: "Damage, injury, complaints, refunds, disputes, legal questions, and anything Sales has no approved answer for." },
          ]}
        />
      </Panel>

      <Panel title="Follow-ups">
        <div className="grid gap-4">
          <SegmentedControl
            label="Which follow-up"
            hideLabel
            value={sequence}
            onChange={setSequence}
            options={[
              { id: "quote", label: `Quote · ${settings.followUp.quoteHours.length}` },
              { id: "missing_info", label: `Missing details · ${settings.followUp.missingInfoHours.length}` },
              { id: "booking", label: `Booking step · ${settings.followUp.bookingHours.length}` },
            ]}
          />
          <FollowUpSequence key={sequence} kind={sequence} hours={settings.followUp[sequenceKey[sequence]]} saved={playbook.settings.followUp[sequenceKey[sequence]]} voice={voice} disabled={!can} onChange={(next) => patch("followUp", { ...settings.followUp, [sequenceKey[sequence]]: next })} />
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
        <p className="mb-3 text-xs text-muted-foreground">Sales answers only from these and your published services. Anything else comes to you.</p>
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

      <Panel title="How Sales sounds">
        <div className="grid gap-3">
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Tone">
            {TONES.map((tone) => (
              <label key={tone.id} className={`grid cursor-pointer gap-1 rounded-xl border px-3.5 py-3 has-focus-visible:outline-2 has-focus-visible:outline-brand-500 ${settings.voice.tone === tone.id ? "border-brand-500 bg-brand-500/5" : "border-border bg-background"}`}>
                <span className="flex items-center gap-2 text-sm font-medium text-strong">
                  <input type="radio" name="tone" checked={settings.voice.tone === tone.id} disabled={!can} onChange={() => patch("voice", { ...settings.voice, tone: tone.id })} className="size-4 accent-[var(--color-brand-500)]" />
                  {tone.label}
                </span>
                <span className="text-xs text-muted-foreground">“{tone.sample}”</span>
              </label>
            ))}
          </div>
          <Field label="Sign messages as (optional)" hint="For example: Maria at Bright Home. Left empty, emails are signed with your company's name.">
            <TextInput value={settings.voice.signature ?? ""} disabled={!can} onChange={(event) => patch("voice", { ...settings.voice, signature: event.target.value || null })} />
          </Field>
        </div>
      </Panel>

      <Panel title="Money and booking rules">
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="The most your team may take off a price without asking you" hint="A percent of the calculated price, up to 30. 0 means every price change comes to you. The Sales agent itself never discounts.">
              <div className="flex items-center gap-2">
                <TextInput inputMode="numeric" value={String(settings.discounts.maxPercent)} disabled={!can} onChange={(event) => patch("discounts", { ...settings.discounts, maxPercent: Math.max(0, Math.min(30, Number(event.target.value.replace(/\D/g, "")) || 0)) })} className="w-24" />
                <span className="text-sm text-muted-foreground">percent</span>
              </div>
            </Field>
            <Field label="Reasons a discount may be given" hint="One per line. Shown on the quote.">
              <TextArea value={settings.discounts.reasons.join("\n")} disabled={!can} rows={3} placeholder={"First-time customer\nReferred by a customer"} onChange={(event) => patch("discounts", { ...settings.discounts, reasons: event.target.value.split("\n") })} />
            </Field>
            <Field label="Always review quotes above ($)" hint="Leave empty to review only what your permissions require.">
              <MoneyField value={reviewAbove} disabled={!can} placeholder="No amount" onChange={(text) => (setSaved(false), setReviewAbove(text))} />
            </Field>
          </div>
          <SwitchRow title="Require a signed service agreement before the first visit" description="Sales waits for an agreement that is signed and in force under Agreements. It doesn't write or send one." checked={settings.booking.agreementRequired} onChange={(checked) => patch("booking", { ...settings.booking, agreementRequired: checked })} disabled={!can} effect="on-save" />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Deposit" hint="Invoiced and collected by Finance. Sales only checks whether it's paid.">
              <Select value={settings.booking.deposit.kind} onValueChange={(next) => patch("booking", { ...settings.booking, deposit: (next ?? "") === "percent" ? { kind: "percent", percent: 25 } : (next ?? "") === "fixed" ? { kind: "fixed", cents: 5000 } : { kind: "none" } })} options={[{ value: "none", label: "No deposit" }, { value: "percent", label: "A percent of the quote" }, { value: "fixed", label: "A fixed amount" }]} disabled={!can} />
            </Field>
            {settings.booking.deposit.kind === "percent" ? (
              <Field label="Percent of the quote">
                <TextInput inputMode="numeric" value={String(settings.booking.deposit.percent)} disabled={!can} onChange={(event) => patch("booking", { ...settings.booking, deposit: { kind: "percent", percent: Math.max(1, Math.min(100, Number(event.target.value.replace(/\D/g, "")) || 1)) } })} />
              </Field>
            ) : settings.booking.deposit.kind === "fixed" ? (
              <Field label="Amount ($)">
                <MoneyField value={depositAmount} disabled={!can} placeholder="50.00" onChange={(text) => (setSaved(false), setDepositAmount(text))} />
              </Field>
            ) : null}
          </div>
        </div>
      </Panel>

      <DetailedControls lead="Timing, quote terms, hand-over words, permissions and connections.">
        <DetailSection kind="timing" summary={`Quotes valid ${settings.quotes.validDays} days · times held ${settings.booking.holdMinutes} minutes · ${settings.booking.minimumNoticeHours} hours' notice`}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="A quote is valid for" hint="Days from when it's sent.">
              <TextInput inputMode="numeric" value={String(settings.quotes.validDays)} disabled={!can} onChange={(event) => patch("quotes", { ...settings.quotes, validDays: Math.max(1, Math.min(90, Number(event.target.value.replace(/\D/g, "")) || 1)) })} />
            </Field>
            <Field label="Hold a chosen time for" hint="Minutes, while the customer finishes the booking steps.">
              <TextInput inputMode="numeric" value={String(settings.booking.holdMinutes)} disabled={!can} onChange={(event) => patch("booking", { ...settings.booking, holdMinutes: Math.max(15, Math.min(1440, Number(event.target.value.replace(/\D/g, "")) || 15)) })} />
            </Field>
            <Field label="Earliest a visit may start" hint="Hours from the moment of booking.">
              <TextInput inputMode="numeric" value={String(settings.booking.minimumNoticeHours)} disabled={!can} onChange={(event) => patch("booking", { ...settings.booking, minimumNoticeHours: Math.max(0, Math.min(720, Number(event.target.value.replace(/\D/g, "")) || 0)) })} />
            </Field>
          </div>
        </DetailSection>
        <DetailSection kind="conditions" title="Quote terms and hand-over words" summary={settings.escalation.keywords.filter((word) => word.trim()).length ? `Hands over on ${settings.escalation.keywords.filter((word) => word.trim()).length} extra words` : "Payment terms, cancellation, extra hand-over words"}>
          <div className="grid gap-3">
            <Field label="Payment terms">
              <TextArea value={settings.quotes.paymentTerms} disabled={!can} rows={2} onChange={(event) => patch("quotes", { ...settings.quotes, paymentTerms: event.target.value })} />
            </Field>
            <Field label="Changes and cancellation">
              <TextArea value={settings.quotes.cancellationTerms} disabled={!can} rows={2} onChange={(event) => patch("quotes", { ...settings.quotes, cancellationTerms: event.target.value })} />
            </Field>
            <Field label="Also hand over when a customer mentions" hint="One word or phrase per line. Damage, injury, complaints, refunds, disputes and legal questions always go to a person.">
              <TextArea value={settings.escalation.keywords.join("\n")} disabled={!can} rows={3} placeholder={"mold\nhoarding\nbiohazard"} onChange={(event) => patch("escalation", { keywords: event.target.value.split("\n") })} />
            </Field>
          </div>
        </DetailSection>
        {details}
      </DetailedControls>

      {can ? (
        <StickyBar active={dirty || saved || Boolean(error)} className={dirty || error ? "grid gap-3 rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-[0_18px_40px_-24px_rgba(27,14,69,0.5)] backdrop-blur" : "flex flex-wrap items-center gap-3"}>
          {dirty ? <ChangeReview title="Review your changes" changes={changes} affects={["Sales uses the new rules from its next step. Messages already sent and quotes already out keep what they said."]} audience="none" approval={changes.some((line) => String(line.label).startsWith("Discount") || String(line.label).startsWith("Deposit") || String(line.label).startsWith("Review quotes")) ? "Money rules change what your team may do without asking you. Sales itself never discounts." : undefined} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" loading={busy} disabled={!dirty || sequenceProblems.length > 0} onClick={() => void submit()}>
              Save changes
            </Button>
            {dirty ? (
              <Button variant="ghost" disabled={busy} onClick={onReset}>
                Undo changes
              </Button>
            ) : null}
            <SaveState state={busy ? "saving" : dirty ? "unsaved" : "saved"} message={saved && !error ? "Saved. Sales uses it from its next step." : !dirty ? "No unsaved changes" : sequenceProblems.length ? String(sequenceProblems[0]) : undefined} />
            <div className="w-full empty:hidden">
              <FormError message={error} />
            </div>
          </div>
        </StickyBar>
      ) : (
        <p className="text-sm text-muted-foreground">Only the Owner changes the Playbook.</p>
      )}
    </div>
  );
}

function MessagePreview({ body }: { body: string }) {
  return (
    <figure className="grid gap-1">
      <figcaption className="text-xs text-muted-foreground">How it reads, for a customer named Dana:</figcaption>
      <blockquote className="rounded-xl bg-muted px-3 py-2 text-sm leading-relaxed whitespace-pre-line text-strong">{body.replace("{link}", "https://…")}</blockquote>
    </figure>
  );
}

function ChoiceChipsRow({ can, kinds, onChange }: { can: boolean; kinds: Kind[]; onChange: (kinds: Kind[]) => void }) {
  return (
    <div className="grid gap-1.5">
      <p className="text-sm font-medium text-strong">What Sales handles</p>
      <div className="grid gap-1.5 sm:grid-cols-3">
        {KINDS.map((kind) => (
          <label key={kind.id} className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm text-strong">
            <Checkbox disabled={!can} checked={kinds.includes(kind.id)} onCheckedChange={(checked) => onChange(checked ? [...kinds, kind.id] : kinds.filter((value) => value !== kind.id))} />
            {kind.label}
          </label>
        ))}
      </div>
    </div>
  );
}

export function SalesPlaybookScreen() {
  const { companyId, role } = useCompany();
  const playbook = useQuery(api.salesInquiries.playbook, { companyId });
  const permissions = useQuery(api.permissions.list, { companyId });
  const readiness = useQuery(api.salesInquiries.readiness, { companyId });
  const [savedRevision, setSavedRevision] = useState<number | null>(null);
  const mine = (permissions?.actions ?? []).filter((action) => action.agent === "sales");
  const own = mine.filter((action) => action.key !== ADVERTISING);
  const advertising = mine.filter((action) => action.key === ADVERTISING);
  const notReady = (readiness ?? []).filter((row) => !row.ok).length;

  const details = (
    <>
      <DetailSection kind="permissions" summary="What Sales may do without asking. The same permissions as in Settings.">
        {permissions === undefined ? (
          <Skeleton className="h-28 rounded-xl" />
        ) : (
          <>
            <p className="text-xs text-muted-foreground">Whatever you choose, Sales&apos;s first messages wait for one review by you, and a quote that needs a person&apos;s eye still comes to you.</p>
            <ul className="mt-1 divide-y divide-border">
              {own.map((action) => (
                <PermissionRow key={action.key} action={action as Action} canEdit={role === "owner"} />
              ))}
            </ul>
            {advertising.length > 0 ? (
              <div className="mt-3 rounded-xl border border-dashed border-border px-3.5 py-1">
                <p className="pt-2.5 text-xs text-muted-foreground">Advertising isn&apos;t Sales&apos;s work. This permission stays here so existing Google lead forms and campaign drafts keep working.</p>
                <ul>
                  {advertising.map((action) => (
                    <PermissionRow key={action.key} action={action as Action} canEdit={role === "owner"} />
                  ))}
                </ul>
              </div>
            ) : null}
            <Link href="/app/settings/agents" className="mt-2 inline-block text-xs font-medium text-brand-300 underline-offset-4 hover:underline">
              All agents&apos; permissions
            </Link>
          </>
        )}
      </DetailSection>
      {readiness ? (
        <DetailSection kind="diagnostics" summary={notReady ? "Something needs attention" : "What Sales is connected to"}>
          <ReadinessPanel rows={readiness} />
        </DetailSection>
      ) : null}
    </>
  );

  return (
    <>
      <PageHeader title="Playbook" lead="How Sales turns inquiries into confirmed bookings." actions={<AskAbout prompt="Suggest approved answers for the questions customers ask us most." label="Ask about these rules" />} />
      <div className="grid gap-5" aria-busy={playbook === undefined || permissions === undefined}>
        {playbook && playbook.settings.proposedAnswers.length > 0 ? <ProposedAnswers proposals={playbook.settings.proposedAnswers} canEdit={playbook.canEdit} /> : null}
        {playbook === undefined ? <Skeleton className="h-96 rounded-2xl" /> : <Editor key={playbook.settings.revision} playbook={playbook} justSaved={savedRevision === playbook.settings.revision} onSaved={setSavedRevision} details={details} />}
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
        <p className="mb-3 text-xs text-muted-foreground">Selestial wrote these from details you confirmed. Sales won&apos;t use any of them until you approve it. Edit the wording first if you like.</p>
        <ul className="grid gap-2.5">
          {proposals.map((row) => (
            <li key={row.id} className="grid gap-2 rounded-xl border border-dashed border-brand-500/40 bg-brand-500/5 p-3.5">
              <p className="text-xs font-medium text-muted-foreground">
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

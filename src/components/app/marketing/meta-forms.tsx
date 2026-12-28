"use client";

/**
 * Results › Lead forms (docs/marketing/04-meta-ads.md): what each of the Page's Instant Forms is for, whether its leads arrive, what
 * stopped the ones that didn't, a test, and earlier leads brought in after a look first. Permission to text or email comes
 * only from a box on the form whose exact words are recorded here: filling in a form is not permission.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { EmptyState } from "@/components/app/agentic";
import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { ExternalLink, RefreshCw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, RadioGroup, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { localDate, whenLabel, zonedInstant } from "@/lib/app/format";
import { recordHref } from "@/lib/app/record-link";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { LEAD_FIELD_WORDS, LEAD_FIELDS, mappingProblem, type LeadField } from "../../../../convex/lib/marketing/leadMapping";
import { CONNECTIONS_PATH } from "./meta-card";
import { plural } from "./shared";

type FormsData = FunctionReturnType<typeof api.marketingLeadDelivery.forms>;
type FormRow = FormsData["forms"][number];
type Delivery = FunctionReturnType<typeof api.marketingLeadDelivery.deliveries>["rows"][number];
type Kind = "residential" | "commercial" | "short_term_rental";
type Consent = { checkboxKey: string; channel: "sms" | "email"; wording: string };

const KINDS: { value: Kind; label: string }[] = [
  { value: "residential", label: "Home cleaning" },
  { value: "commercial", label: "Commercial or office cleaning" },
  { value: "short_term_rental", label: "Short-term rental turnovers" },
];
const FORM_STATE: Record<FormRow["state"], { tone: StatusTone; words: string }> = {
  unassigned: { tone: "attention", words: "Choose what it's for" },
  needs_review: { tone: "attention", words: "Questions changed" },
  active: { tone: "done", words: "Leads go to Sales" },
  paused: { tone: "neutral", words: "Not used" },
};
const DELIVERY: Record<Delivery["state"], { tone: StatusTone; words: string }> = {
  queued: { tone: "working", words: "Reading it" },
  reading: { tone: "working", words: "Reading it" },
  retry: { tone: "attention", words: "Trying again" },
  done: { tone: "done", words: "In Sales" },
  test: { tone: "info", words: "Test, arrived" },
  unassigned: { tone: "attention", words: "Waiting for the form" },
  held: { tone: "attention", words: "On hold" },
  failed: { tone: "failed", words: "Needs you" },
};
const TESTING_TOOL = "https://developers.facebook.com/tools/lead-ads-testing";
const DAY = 24 * 60 * 60 * 1000;

export function FormsView() {
  const { companyId } = useCompany();
  const data = useStableQuery(api.marketingLeadDelivery.forms, { companyId });
  if (!data) return <Skeleton className="h-96 rounded-[1.75rem]" aria-label="Loading lead forms" />;
  if (!data.connected)
    return <EmptyState art="megaphone" title="No Page is connected for leads" detail="Connect the Facebook Page your Instant Form is on. Until then, download the form's leads from Meta and import the file." action={<Button render={<Link href={CONNECTIONS_PATH} />}>Open Ad accounts</Button>} />;
  return (
    <div className="grid min-w-0 gap-5">
      <PageStatus data={data} />
      {data.forms.length ? (
        <ul aria-label="Forms on this Page" className="grid gap-3">
          {data.forms.map((form) => (
            <FormCard key={`${form.id}:${form.questions.length}:${form.state === "needs_review"}`} form={form} data={data} />
          ))}
        </ul>
      ) : (
        <EmptyState art="megaphone" title="No Instant Forms on this Page" detail="Make one in Meta Ads Manager, under a leads campaign, then press Check again." />
      )}
      <TestLead data={data} />
      <Deliveries />
      {data.canBringHistory && data.forms.some((f) => f.state === "active" || f.state === "needs_review") ? <History forms={data.forms.filter((f) => f.state === "active" || f.state === "needs_review")} /> : null}
    </div>
  );
}

function PageStatus({ data }: { data: FormsData }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const refresh = useMutation(api.marketingLeadDelivery.refreshForms);
  const { busy, error, run } = useRun();
  const [asked, setAsked] = useState(false);
  const on = data.notices?.state === "on";
  const problem = data.notices?.problem ?? data.problem;
  return (
    <section aria-label="The connected Page" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5">
      <IntegrationMark id="meta" />
      <div className="min-w-0 flex-[1_1_12rem]">
        <p className="text-base font-semibold text-strong [overflow-wrap:anywhere]">{data.page}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {on ? "Meta tells Selestial when someone fills in a form." : data.notices?.state === "pending" ? "Asking Meta to send this Page's leads." : "Meta isn't sending this Page's leads."}
          {data.notices?.checkedAt && now ? ` Checked ${whenLabel(data.notices.checkedAt, now, timezone)}.` : ""}
        </p>
        {problem ? <p className="mt-1.5 text-sm font-medium text-strong">{problem}</p> : null}
      </div>
      {data.simulated ? <StatusPill tone="info" label="Simulated" /> : null}
      <StatusPill tone={on ? "done" : data.notices?.state === "pending" ? "working" : "failed"} label={on ? "Listening" : data.notices?.state === "pending" ? "Setting up" : "Not listening"} />
      {data.canEdit ? (
        <Button variant="outline" className="max-sm:h-11 max-sm:w-full" loading={busy} onClick={() => void run(async () => { await refresh({ companyId }); setAsked(true); })}>
          <RefreshCw className="size-4" aria-hidden /> Check again
        </Button>
      ) : null}
      {asked ? <p role="status" className="w-full text-sm text-muted-foreground">Checking the Page and its forms with Meta.</p> : null}
      <div className="w-full empty:hidden">
        <FormError message={error} />
      </div>
    </section>
  );
}

function FormCard({ form, data }: { form: FormRow; data: FormsData }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const save = useMutation(api.marketingLeadDelivery.saveForm);
  const pause = useMutation(api.marketingLeadDelivery.pauseForm);
  const { busy, error, run, setError } = useRun();
  const [open, setOpen] = useState(form.state === "unassigned" || form.state === "needs_review");
  const [mapping, setMapping] = useState<Record<string, LeadField>>(() => Object.fromEntries(form.questions.map((q) => [q.key, form.mapping.find((m) => m.key === q.key)?.field ?? "answer"])));
  const [kind, setKind] = useState<Kind | null>((form.kind as Kind | null) ?? null);
  const [owner, setOwner] = useState<string | null>(form.ownerMemberId);
  const [followUp, setFollowUp] = useState<"review" | "sales">(form.followUp);
  const [consents, setConsents] = useState<Consent[]>(form.consents as Consent[]);
  const [saved, setSaved] = useState<string | null>(null);
  const rows = form.questions.map((q) => ({ key: q.key, field: mapping[q.key] ?? ("answer" as const) }));
  const problem = mappingProblem(form.questions, rows);
  const look = FORM_STATE[form.state];
  const reach = rows.some((r) => r.field === "email" || r.field === "phone");
  return (
    <li className="min-w-0 rounded-[1.75rem] border border-border bg-card shadow-(--elevation-xs)">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[1.75rem] p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 sm:p-5">
        <span className="min-w-0 flex-[1_1_14rem]">
          <span className="block text-base font-semibold text-strong [overflow-wrap:anywhere]">{form.name}</span>
          <span className="block text-sm text-muted-foreground">
            {plural(form.questions.length, "question")}
            {form.metaStatus.toUpperCase() !== "ACTIVE" ? `. ${form.metaStatus.toLowerCase()} in Meta` : ""}
            {form.lastLeadAt && now ? `. Last lead ${whenLabel(form.lastLeadAt, now, timezone)}` : ". No lead yet"}
          </span>
        </span>
        <StatusPill tone={look.tone} label={look.words} />
      </button>
      {open ? (
        <form
          className="grid gap-5 border-t border-line-subtle p-4 sm:p-5"
          onSubmit={(event) => {
            event.preventDefault();
            setSaved(null);
            if (!kind) return setError("Choose what people ask for on this form.");
            void run(async () => {
              const { waiting } = await save({ companyId, formId: form.id, mapping: rows, kind, ...(owner ? { ownerMemberId: owner as Id<"members"> } : {}), followUp, consents });
              setSaved(waiting ? `Saved. ${plural(waiting, "waiting lead")} now ${waiting === 1 ? "goes" : "go"} to Sales for a person to answer.` : "Saved. New leads go to Sales.");
            });
          }}
        >
          <fieldset disabled={!data.canEdit || busy} className="grid min-w-0 gap-5">
            {form.state === "needs_review" ? <p className="rounded-xl bg-warning/10 px-3.5 py-2.5 text-sm text-strong">Someone changed this form in Meta. Leads still arrive and wait for a person. Check each question, then save.</p> : null}
            <div>
              <h4 className="text-sm font-semibold text-strong">What each question means</h4>
              <ul className="mt-2 grid gap-2">
                {form.questions.map((q) => (
                  <li key={q.key} className="grid items-center gap-x-4 gap-y-1.5 @2xl/main:grid-cols-[minmax(0,1fr)_15rem]">
                    <span id={`q-${form.id}-${q.key}`} className="text-sm text-strong [overflow-wrap:anywhere]">{q.label || q.key}</span>
                    <Select aria-label={`${q.label || q.key} means`} disabled={!data.canEdit} value={mapping[q.key] ?? "answer"} onValueChange={(field) => field && setMapping({ ...mapping, [q.key]: field })} options={LEAD_FIELDS.map((f) => ({ value: f, label: LEAD_FIELD_WORDS[f] }))} />
                  </li>
                ))}
              </ul>
              {problem ? <p className="mt-2 text-sm font-medium text-strong">{problem}</p> : !reach ? <p className="mt-2 text-sm text-strong">No question asks for a phone or email, so nobody could reply. Those leads still wait for a person.</p> : null}
            </div>
            <div className="grid gap-4 @2xl/main:grid-cols-2">
              <Field label="People on this form want" required>
                <Select value={kind} onValueChange={(value) => setKind(value as Kind)} options={KINDS} disabled={!data.canEdit} />
              </Field>
              <Field label="Who answers them" hint="They are told when a lead arrives. Leave empty for your team.">
                <Select value={owner} onValueChange={setOwner} emptyLabel="Anyone on the team" options={data.members.map((m) => ({ value: m.id, label: m.name }))} disabled={!data.canEdit} />
              </Field>
            </div>
            <ConsentBoxes form={form} consents={consents} onChange={setConsents} disabled={!data.canEdit} />
            <Field label="First reply">
              <RadioGroup
                value={followUp}
                onValueChange={(value) => setFollowUp(value as "review" | "sales")}
                disabled={!data.canEdit}
                options={[
                  { value: "review", label: "A person replies", description: "Sales files the lead and tells you. Nothing is sent." },
                  { value: "sales", label: "Sales replies to people who ticked the box", description: data.salesReady ? "Under your Sales rules and Agent Controls. Everyone else waits for a person." : "Sales is paused or not in your plan now, so these leads wait for a person until it is on.", disabled: !consents.length, disabledReason: "Needs a box on the form that gives permission." },
                ]}
              />
            </Field>
          </fieldset>
          <FormError message={error} />
          {data.canEdit ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" size="lg" variant="primary" className="max-sm:flex-1" loading={busy} disabled={Boolean(problem) || !kind}>
                {form.state === "active" ? "Save" : "Send its leads to Sales"}
              </Button>
              {form.state !== "paused" ? (
                <Button type="button" size="lg" variant="ghost" disabled={busy} onClick={() => void run(async () => { await pause({ companyId, formId: form.id }); setSaved("Not used. Its leads stay in Meta and wait here."); })}>
                  Don&apos;t use this form
                </Button>
              ) : null}
              {saved ? <p role="status" className="text-sm text-success-foreground">{saved}</p> : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">An Owner or Manager changes this.</p>
          )}
        </form>
      ) : null}
    </li>
  );
}

const CHANNELS = [{ id: "sms", label: "Texting" }, { id: "email", label: "Email" }] as const;

/** Which box on the form is permission, and for what. The words beside it are kept word for word as the record. */
function ConsentBoxes({ form, consents, onChange, disabled }: { form: FormRow; consents: Consent[]; onChange: (next: Consent[]) => void; disabled: boolean }) {
  const byHand = consents[0] ?? null;
  const [key, setKey] = useState(byHand?.checkboxKey ?? "");
  const [wording, setWording] = useState(byHand?.wording ?? "");
  const toggle = (box: { key: string; wording: string }, channel: Consent["channel"], on: boolean) => onChange([...consents.filter((c) => !(c.checkboxKey === box.key && c.channel === channel)), ...(on ? [{ checkboxKey: box.key, channel, wording: box.wording }] : [])]);
  const has = (boxKey: string, channel: Consent["channel"]) => consents.some((c) => c.checkboxKey === boxKey && c.channel === channel);
  const retype = (nextKey: string, nextWording: string) => {
    setKey(nextKey);
    setWording(nextWording);
    onChange(consents.map((c) => ({ ...c, checkboxKey: nextKey, wording: nextWording })));
  };
  return (
    <div>
      <h4 className="text-sm font-semibold text-strong">Permission to text or email</h4>
      <p className="mt-0.5 text-sm text-muted-foreground">Filling in a form isn&apos;t permission. Only an unticked box people tick themselves is, for exactly what its words say.</p>
      {form.checkboxes.length ? (
        <ul className="mt-2 grid gap-2">
          {form.checkboxes.map((box) => (
            <li key={box.key} className="grid gap-2 rounded-xl border border-border p-3.5">
              <p className="text-sm text-strong [overflow-wrap:anywhere]">&ldquo;{box.wording}&rdquo;</p>
              <div role="group" aria-label={`"${box.wording.slice(0, 60)}" is permission for`} className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <span className="text-sm text-muted-foreground">This is permission for</span>
                {CHANNELS.map((channel) => (
                  <label key={channel.id} className="flex min-h-9 items-center gap-2 text-sm">
                    <Checkbox checked={has(box.key, channel.id)} disabled={disabled} onCheckedChange={(on) => toggle(box, channel.id, on)} />
                    {channel.label}
                  </label>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <details className="mt-2 rounded-xl border border-border px-3.5 py-1" open={consents.length > 0}>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-strong">Meta listed no box. My form has one.</summary>
          <div className="grid gap-3 pb-3">
            <Field label="The box's name in Meta" hint="In the leads file you download, it is the column title.">
              <TextInput value={key} maxLength={120} onChange={(event) => retype(event.target.value, wording)} />
            </Field>
            <Field label="The exact words beside it">
              <TextArea rows={3} value={wording} maxLength={1000} onChange={(event) => retype(key, event.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-x-5">
              {CHANNELS.map((channel) => (
                <label key={channel.id} className="flex min-h-9 items-center gap-2 text-sm">
                  <Checkbox checked={has(key, channel.id)} disabled={disabled || !key.trim() || wording.trim().length < 20} onCheckedChange={(on) => toggle({ key, wording }, channel.id, on)} />
                  {channel.label}
                </label>
              ))}
            </div>
          </div>
        </details>
      )}
    </div>
  );
}

/** One free test, with Meta's own tool. The row below fills in as soon as it arrives. */
function TestLead({ data }: { data: FormsData }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const deliveries = useQuery(api.marketingLeadDelivery.deliveries, { companyId });
  const test = deliveries?.rows.find((r) => r.state === "test") ?? null;
  return (
    <section id="test" aria-labelledby="test-lead" className="scroll-mt-20 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="test-lead" className="text-base font-semibold text-strong">Send a test lead</h3>
        <span aria-live="polite">{test ? <StatusPill tone="done" label={`Arrived ${now ? whenLabel(test.receivedAt, now, timezone) : ""}`} /> : <StatusPill tone="neutral" label="None arrived yet" />}</span>
      </div>
      <ol className="mt-3 grid list-decimal gap-1.5 pl-5 text-sm text-foreground">
        <li>Open Meta&apos;s Lead Ads Testing Tool, signed in as {data.person ?? "the person who connected the Page"}.</li>
        <li>Choose {data.page ?? "your Page"} and the form.</li>
        <li>Press <b className="font-semibold">Create lead</b>. If one is there already, press <b className="font-semibold">Delete lead</b> first: Meta keeps one test per form.</li>
        <li>Watch here. It takes up to a minute.</li>
      </ol>
      <p className="mt-2 text-sm text-muted-foreground">A test is checked and noted. No customer, inquiry or message is made from it.</p>
      <Button variant="outline" className="mt-3 max-sm:h-11 max-sm:w-full" render={<a href={TESTING_TOOL} target="_blank" rel="noreferrer noopener" />}>
        <ExternalLink className="size-4" aria-hidden /> Open Meta&apos;s testing tool
      </Button>
      <details className="mt-3 text-sm">
        <summary className="flex min-h-9 cursor-pointer items-center font-medium text-strong">Nothing arrived?</summary>
        <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
          <li>Press Check again above. If it says Not listening, reconnect the Page.</li>
          <li>In the testing tool, look at Webhooks status. &ldquo;Success&rdquo; means Meta sent it.</li>
          <li>If your business uses Leads Access in Meta Business settings, give Selestial&apos;s app access there.</li>
        </ul>
      </details>
    </section>
  );
}

function Deliveries() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.marketingLeadDelivery.deliveries, { companyId });
  const retry = useMutation(api.marketingLeadDelivery.retryDelivery);
  const { busy, error, run } = useRun();
  if (!data) return <Skeleton className="h-48 rounded-[1.75rem]" />;
  return (
    <section aria-labelledby="deliveries" className="min-w-0 rounded-[1.75rem] border border-border bg-card shadow-(--elevation-xs)">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 sm:px-5">
        <h3 id="deliveries" className="flex items-center gap-2 text-base font-semibold text-strong">
          <IntegrationMark id="meta" size="xs" /> Leads from Meta
        </h3>
        {data.stuck ? <StatusPill tone="attention" label={`${plural(data.stuck, "lead")} not in Sales`} /> : null}
      </div>
      {data.rows.length ? (
        <ul className="divide-y divide-line-subtle border-t border-line-subtle">
          {data.rows.map((row) => (
            <li key={row.id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
              <div className="min-w-0 flex-[1_1_15rem]">
                <p className="text-sm font-medium text-strong [overflow-wrap:anywhere]">
                  {row.opportunity ? (
                    <Link href={recordHref("opportunity", row.opportunity.id)} className="underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                      {row.opportunity.name}
                    </Link>
                  ) : (
                    `Lead …${row.leadId.slice(-6)}`
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {row.form}
                  {row.campaign ? ` · ${row.campaign.name}` : row.origin === "organic" ? " · Not from an ad" : ""}
                  {now ? ` · ${whenLabel(row.submittedAt ?? row.receivedAt, now, timezone)}` : ""}
                  {row.how === "backfill" ? " · Brought in later" : row.how === "reconcile" ? " · Found by a check" : ""}
                </p>
                {row.problem ? <p className="mt-0.5 text-sm text-strong">{row.problem}</p> : null}
                {row.review.map((line) => (
                  <p key={line} className="mt-0.5 text-xs text-muted-foreground">{line}</p>
                ))}
              </div>
              <StatusPill tone={DELIVERY[row.state].tone} label={DELIVERY[row.state].words} />
              {row.canRetry && data.canRetry && row.state !== "unassigned" ? (
                <Button size="sm" variant="outline" className="max-sm:h-11" loading={busy} aria-label={`Try again: lead ending ${row.leadId.slice(-6)}`} onClick={() => void run(() => retry({ companyId, deliveryId: row.id }))}>
                  Try again
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-line-subtle px-4 py-4 text-sm text-muted-foreground sm:px-5">No lead has arrived from Meta yet.</p>
      )}
      <div className="px-4 pb-4 empty:hidden sm:px-5">
        <FormError message={error} />
      </div>
    </section>
  );
}

/** Earlier leads: count them first, then bring them in. All of them wait for a person. */
function History({ forms }: { forms: FormRow[] }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const preview = useMutation(api.marketingLeadDelivery.previewHistory);
  const bring = useMutation(api.marketingLeadDelivery.bringHistory);
  const { busy, error, run, setError } = useRun();
  const [formId, setFormId] = useState<string | null>(forms.length === 1 ? forms[0].id : null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [runId, setRunId] = useState<Id<"marketingRuns"> | null>(null);
  const seen = useQuery(api.marketingLeadDelivery.history, runId ? { companyId, runId } : "skip");
  const working = seen?.state === "queued" || seen?.state === "running";
  const result = seen?.result ?? null;
  const fresh = result ? result.found - result.known : 0;
  const reset = () => setRunId(null);
  return (
    <details className="rounded-[1.75rem] border border-border bg-card px-4 py-2 shadow-(--elevation-xs) sm:px-5">
      <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold text-strong">Bring in earlier leads</summary>
      <div className="grid gap-4 pb-3">
        <p className="text-sm text-muted-foreground">Meta keeps leads for 90 days. You see how many there are before anything comes in, and nobody is contacted.</p>
        <div className="grid gap-4 @2xl/main:grid-cols-3">
          <Field label="Form">
            <Select value={formId} onValueChange={(value) => { setFormId(value); reset(); }} options={forms.map((f) => ({ value: f.id, label: f.name }))} />
          </Field>
          <Field label="From">
            <TextInput type="date" value={from} min={now ? localDate(now - 89 * DAY, timezone) : undefined} max={now ? localDate(now, timezone) : undefined} onChange={(event) => { setFrom(event.target.value); reset(); }} />
          </Field>
          <Field label="To" hint="Leave blank for now.">
            <TextInput type="date" value={to} max={now ? localDate(now, timezone) : undefined} onChange={(event) => { setTo(event.target.value); reset(); }} />
          </Field>
        </div>
        <Button
          variant="outline"
          className="justify-self-start max-sm:h-11 max-sm:w-full"
          loading={busy || working}
          disabled={!formId || !from}
          onClick={() => {
            const since = zonedInstant(from, "00:00", timezone);
            const until = to ? zonedInstant(to, "23:59", timezone) : Date.now();
            if (since === null || until === null) return setError("Choose the days again.");
            void run(async () => setRunId(await preview({ companyId, formId: formId as Id<"marketingLeadForms">, since, until })));
          }}
        >
          Count them
        </Button>
        {seen && !working ? (
          <div role="status" className="grid gap-3 rounded-xl bg-muted/60 p-3.5 text-sm text-strong">
            {seen.error ? (
              <p>{seen.error}</p>
            ) : result?.brought ? (
              <p>{fresh ? `${plural(fresh, "lead")} coming into Sales, each waiting for a person.` : "Nothing new to bring in."}</p>
            ) : result ? (
              <>
                <p>
                  Meta has {result.found}
                  {result.complete ? "" : " or more"} {result.found === 1 ? "lead" : "leads"} for those days. {result.known} {result.known === 1 ? "is" : "are"} already in Sales.
                </p>
                {!result.complete ? <p>That is as many as one look can bring in. Choose fewer days to be sure of all of them.</p> : null}
                {fresh ? (
                  <Button className="justify-self-start max-sm:h-11 max-sm:w-full" variant="primary" loading={busy} onClick={() => void run(() => bring({ companyId, runId: runId! }))}>
                    Bring in {plural(fresh, "lead")}
                  </Button>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
        <FormError message={error} />
      </div>
    </details>
  );
}

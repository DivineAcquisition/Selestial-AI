"use client";

/**
 * Marketing Playbook: a short form, filled in from the company's records where it can be, that every campaign and
 * draft reads. The claims ads may make are confirmed here, one by one, by an Owner or Manager; nothing else may be
 * claimed. The playbook (what has worked for this company's kind of business) sits at the end, as guidance, not
 * evidence.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { AskAbout, ValueSource, Workflow } from "@/components/app/guided";
import { PageHeader, Panel } from "@/components/app/shell";
import { CheckCircle2, Plus, Save, ShieldCheck, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ChoiceChips, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { centsFrom, longDay } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import { CHANNEL_WORDS, CHANNELS, CLAIM_KINDS, CLAIM_WORDS, GOAL_WORDS, GOALS, SERVICE_KIND_WORDS, SERVICE_KINDS, type Channel, type ClaimKind, type Goal, type ServiceKind } from "../../../../convex/lib/marketing/spec";
import { MarketingResearch } from "./research";
import { dollars, type SetupView } from "./shared";

type Form = {
  goals: Goal[];
  serviceKinds: ServiceKind[];
  focusServiceKeys: string[];
  postalCodes: string;
  cities: string;
  channels: Channel[];
  monthlyBudget: string;
  maxDollarOff: string;
  maxPercentOff: string;
  targetQualified: string;
  targetBooked: string;
  speedToLead: string;
  voice: string;
  avoid: string;
  website: string;
};

const money = (cents: number | null | undefined) => (cents === null || cents === undefined ? "" : (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2));
const list = (text: string) => text.split(/[,\n]/).map((part) => part.trim()).filter(Boolean);

function formFrom(view: SetupView): Form {
  const s = view.setup;
  const g = view.suggested;
  return {
    goals: s?.goals ?? [],
    serviceKinds: s ? s.serviceKinds : g.serviceKinds,
    focusServiceKeys: s ? s.focusServiceKeys : g.focusServiceKeys,
    postalCodes: (s ? s.postalCodes : g.postalCodes).join(", "),
    cities: (s?.cities ?? []).join(", "),
    channels: s?.channels ?? [],
    monthlyBudget: money(s?.monthlyBudgetCents),
    maxDollarOff: money(s?.maxDollarOffCents),
    maxPercentOff: s?.maxPercentOff !== null && s?.maxPercentOff !== undefined ? String(s.maxPercentOff) : g.maxPercentOff !== null && g.maxPercentOff !== undefined ? String(g.maxPercentOff) : "",
    targetQualified: money(s?.targetCostPerQualifiedCents),
    targetBooked: money(s?.targetCostPerBookedCents),
    speedToLead: s?.speedToLeadMinutes ? String(s.speedToLeadMinutes) : "",
    voice: s?.voice ?? "",
    avoid: (s?.avoid ?? []).join(", "),
    website: s ? s.website : g.website,
  };
}

export function MarketingSetupScreen() {
  const { companyId } = useCompany();
  const view = useStableQuery(api.marketing.setup, { companyId });
  if (!view) {
    return (
      <>
        <PageHeader title="Marketing Playbook" />
        <div className="grid gap-4" aria-busy="true" aria-label="Loading Marketing Playbook">
          <Skeleton className="h-72 rounded-2xl" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
      </>
    );
  }
  return <SetupForm key={view.setup?.revision ?? "new"} view={view} />;
}

function SetupForm({ view }: { view: SetupView }) {
  const { companyId, timezone } = useCompany();
  const save = useMutation(api.marketing.saveSetup);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState<Form>(() => formFrom(view));
  const [saved, setSaved] = useState(false);
  const set = (patch: Partial<Form>) => {
    setSaved(false);
    setForm((before) => ({ ...before, ...patch }));
  };
  const canEdit = view.canEdit && view.access.ok;
  const g = view.suggested;
  const fromRecords = !view.setup;
  // Where a prefilled value comes from: the record it was read from while it still matches, "changed" once edited.
  const origin = (matches: boolean, record: string) => (matches ? <ValueSource origin="company" label={record} /> : <ValueSource origin="custom" label="Changed from your records" />);
  const zipsMatch = list(form.postalCodes).join(",") === g.postalCodes.join(",");

  const submit = () =>
    run(async () => {
      const cents = (text: string, label: string) => {
        if (!text.trim()) return undefined;
        const value = centsFrom(text);
        if (value === null) throw new Error(`${label}: write an amount, like 25 or 25.50.`);
        return value;
      };
      const whole = (text: string) => (text.trim() ? Math.round(Number(text)) : undefined);
      const postalCodes = list(form.postalCodes);
      // What was accepted from the records unchanged is recorded as such.
      const prefilled = [
        JSON.stringify(form.serviceKinds) === JSON.stringify(g.serviceKinds) ? "serviceKinds" : null,
        JSON.stringify(form.focusServiceKeys) === JSON.stringify(g.focusServiceKeys) ? "focusServiceKeys" : null,
        JSON.stringify(postalCodes) === JSON.stringify(g.postalCodes) ? "postalCodes" : null,
        form.website === g.website && g.website ? "website" : null,
      ].filter((f): f is string => f !== null);
      await save({
        companyId,
        ...(view.setup ? { revision: view.setup.revision } : {}),
        goals: form.goals,
        serviceKinds: form.serviceKinds,
        focusServiceKeys: form.focusServiceKeys,
        postalCodes,
        cities: list(form.cities),
        channels: form.channels,
        ...opt("monthlyBudgetCents", cents(form.monthlyBudget, "Monthly budget")),
        ...opt("maxDollarOffCents", cents(form.maxDollarOff, "Largest dollar discount")),
        ...opt("maxPercentOff", whole(form.maxPercentOff)),
        ...opt("targetCostPerQualifiedCents", cents(form.targetQualified, "Target cost per qualified lead")),
        ...opt("targetCostPerBookedCents", cents(form.targetBooked, "Target cost per booked job")),
        ...opt("speedToLeadMinutes", whole(form.speedToLead)),
        voice: form.voice,
        avoid: list(form.avoid),
        ...(form.website.trim() ? { website: form.website.trim() } : {}),
        prefilled,
      });
      setSaved(true);
    });

  return (
    <>
      <PageHeader title="Marketing Playbook" lead="What every campaign and draft starts from. Filled in from your records where it could be; nothing here is used until you save it." actions={<AskAbout prompt="Help me prepare a marketing campaign brief from my Marketing Playbook. Don't launch anything." />} />
      <div className="grid gap-5">
        <Panel title="How a campaign gets made">
          <div className="p-4">
            <Workflow
              label="How a campaign gets made"
              steps={[
                { id: "brief", kind: "trigger", title: "You set the brief", summary: "Goals, the work to market, where you work, your limits and how you sound. This page." },
                { id: "draft", kind: "action", title: "Marketing drafts the campaign", summary: "Audience, offer, channel, creative and a tracking code, one stage at a time. Ads make only the claims you confirmed below, and an offer above your discount limits can't be approved." },
                { id: "approve", kind: "person", title: "You review and approve it", summary: "Every stage can be edited before approval. Nothing is shown to customers while it's a draft." },
                { id: "launch", kind: "person", title: "You launch it yourself", summary: "Approval gives you a launch package to use in Meta or Google.", fixed: "Selestial never publishes an ad, turns a campaign on, changes a budget or spends money. A campaign counts as launched only when you record that you launched it." },
                { id: "results", kind: "action", title: "Results come back to the campaign", summary: "Leads and bookings are matched by the campaign's tracking code. What the ad platform reported and what your records show are kept apart." },
              ]}
            />
          </div>
        </Panel>

        {!view.access.ok ? <p className="rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3 text-sm text-strong">{view.access.reason}</p> : null}
        {view.setup?.confirmedAt ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 className="size-4 text-success-foreground" aria-hidden /> Confirmed {longDay(view.setup.confirmedAt, timezone)}
            {view.setup.confirmedBy ? ` by ${view.setup.confirmedBy}` : ""}.
          </p>
        ) : (
          <p className="rounded-xl border border-brand-500/30 bg-brand-500/[0.05] px-3.5 py-3 text-sm text-strong">
            From your records: {g.from.services} published service{g.from.services === 1 ? "" : "s"}, {g.from.areas} service-area ZIP{g.from.areas === 1 ? "" : "s"}
            {g.from.bookingPage ? ", your booking page" : ""}
            {g.from.reviews ? `, ${g.from.reviews} Google reviews` : ""}. Check each, choose your goals, and save.
          </p>
        )}

        <form
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={!canEdit} className="grid gap-5">
            <Panel title="What you want">
              <div className="grid gap-4 p-4">
                <Group label="Goals" hint="Yours to choose. Marketing never picks one for you.">
                  <ChoiceChips aria-label="Goals" density="compact" value={form.goals} onValueChange={(goals) => set({ goals })} options={GOALS.map((value) => ({ value, label: GOAL_WORDS[value] }))} />
                </Group>
                <Group label="Kinds of work to market" hint={fromRecords ? "Suggested from your published services." : undefined} aside={g.serviceKinds.length ? origin(JSON.stringify(form.serviceKinds) === JSON.stringify(g.serviceKinds), "From your published services") : null}>
                  <ChoiceChips aria-label="Kinds of work" density="compact" value={form.serviceKinds} onValueChange={(serviceKinds) => set({ serviceKinds })} options={SERVICE_KINDS.map((value) => ({ value, label: SERVICE_KIND_WORDS[value] }))} />
                </Group>
                {view.services.length ? (
                  <Group label="Services to lead with">
                    <ChoiceChips aria-label="Services to lead with" density="compact" value={form.focusServiceKeys} onValueChange={(focusServiceKeys) => set({ focusServiceKeys })} options={view.services.map((s) => ({ value: s.key, label: s.fromCents ? `${s.name} · from ${dollars(s.fromCents)}` : s.name }))} />
                  </Group>
                ) : null}
                <Group label="Channels you use or want to try">
                  <ChoiceChips aria-label="Channels" density="compact" value={form.channels} onValueChange={(channels) => set({ channels })} options={CHANNELS.map((value) => ({ value, label: CHANNEL_WORDS[value] }))} />
                </Group>
              </div>
            </Panel>

            <Panel title="Where you work">
              <div className="grid gap-4 p-4 sm:grid-cols-2">
                <Field label="ZIP codes" hint={fromRecords && g.postalCodes.length ? "From your service area." : "Separate with commas."} className="sm:col-span-2" aside={g.postalCodes.length ? origin(zipsMatch, "From your service area") : null}>
                  <TextArea rows={2} value={form.postalCodes} onChange={(event) => set({ postalCodes: event.target.value })} />
                </Field>
                <Field label="Cities or neighborhoods" hint="Optional.">
                  <TextInput value={form.cities} onChange={(event) => set({ cities: event.target.value })} />
                </Field>
                <Field label="Website or booking page" hint={fromRecords && g.website ? "Your booking page." : "A full https:// address."} aside={g.website ? origin(form.website === g.website, "Your booking page") : null}>
                  <TextInput type="url" placeholder="https://" value={form.website} onChange={(event) => set({ website: event.target.value })} />
                </Field>
              </div>
            </Panel>

            <Panel title="Limits and targets">
              <div className="grid gap-4 p-4 sm:grid-cols-3">
                <Field label="Largest dollar discount" hint="Per first clean. Offers above it can't be approved.">
                  <TextInput inputMode="decimal" value={form.maxDollarOff} onChange={(event) => set({ maxDollarOff: event.target.value })} />
                </Field>
                <Field label="Largest percent discount" hint={fromRecords && g.maxPercentOff !== null ? "From your Sales discount limit." : "For recurring plans."} aside={g.maxPercentOff !== null && g.maxPercentOff !== undefined ? origin(form.maxPercentOff === String(g.maxPercentOff), "From your Sales discount limit") : null}>
                  <TextInput inputMode="numeric" value={form.maxPercentOff} onChange={(event) => set({ maxPercentOff: event.target.value })} />
                </Field>
                <Field label="Monthly ad budget you plan" hint="You set it in the ad platform. Selestial never spends.">
                  <TextInput inputMode="decimal" value={form.monthlyBudget} onChange={(event) => set({ monthlyBudget: event.target.value })} />
                </Field>
                <Field label="Target cost per qualified lead" hint="The measure you said wins. Weekly reviews compare to it.">
                  <TextInput inputMode="decimal" value={form.targetQualified} onChange={(event) => set({ targetQualified: event.target.value })} />
                </Field>
                <Field label="Target cost per booked job" hint="Optional, shown beside it.">
                  <TextInput inputMode="decimal" value={form.targetBooked} onChange={(event) => set({ targetBooked: event.target.value })} />
                </Field>
                <Field label="First reply within (minutes)" hint="What Sales aims for with campaign leads.">
                  <TextInput inputMode="numeric" value={form.speedToLead} onChange={(event) => set({ speedToLead: event.target.value })} />
                </Field>
              </div>
            </Panel>

            <Panel title="How you sound">
              <div className="grid gap-4 p-4">
                <Field label="Voice" hint="A few words or sentences: friendly and direct, local, no hype.">
                  <TextArea value={form.voice} onChange={(event) => set({ voice: event.target.value })} maxLength={600} />
                </Field>
                <Field label="Never say" hint="Words, promises or topics to keep out of every ad. Separate with commas.">
                  <TextInput value={form.avoid} onChange={(event) => set({ avoid: event.target.value })} />
                </Field>
              </div>
            </Panel>
          </fieldset>
          <FormError message={error} />
          {canEdit ? (
            <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border-t border-border bg-background/95 py-3 backdrop-blur">
              <Button type="submit" loading={busy} disabled={!form.goals.length}>
                <Save className="size-4" aria-hidden /> {view.setup ? "Save changes" : "Confirm Marketing Playbook"}
              </Button>
              <span className="text-xs text-muted-foreground" aria-live="polite">
                {saved ? "Saved." : !form.goals.length ? "Choose at least one goal." : ""}
              </span>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Only Owners and Managers can change Marketing Playbook.</p>
          )}
        </form>

        <Claims view={view} canEdit={canEdit} />

        <MarketingResearch />

        <Panel title="What has worked for companies like yours">
          <div className="grid gap-2 p-4">
            <p className="text-xs text-muted-foreground">From your answers when Marketing was set up. Drafts lean on it; it is not evidence from your records, and it never becomes a claim in an ad.</p>
            <ul className="grid list-disc gap-1 pl-5 text-sm text-foreground">
              {view.playbook.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </Panel>
      </div>
    </>
  );
}

function opt<K extends string>(key: K, value: number | undefined): Partial<Record<K, number>> {
  return value === undefined || !Number.isFinite(value) ? {} : ({ [key]: value } as Record<K, number>);
}

function Group({ label, hint, aside, children }: { label: string; hint?: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5 text-sm">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-strong">{label}</span>
        {aside}
      </span>
      {children}
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

function Claims({ view, canEdit }: { view: SetupView; canEdit: boolean }) {
  const { companyId, timezone } = useCompany();
  const confirm = useMutation(api.marketing.confirmClaim);
  const remove = useMutation(api.marketing.removeClaim);
  const { busy, error, run } = useRun();
  const [kind, setKind] = useState<ClaimKind | null>(null);
  const [text, setText] = useState("");
  const claims = view.setup?.claims ?? [];
  const suggestions = view.suggested.claimSuggestions.filter((s) => !claims.some((c) => c.text.toLowerCase() === s.text.toLowerCase()));
  return (
    <Panel title="Claims your ads may make">
      <div className="grid gap-4 p-4">
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-strong" aria-hidden />
          An ad may say you are insured, bonded, licensed, background-checked, guaranteed or rated only once you confirm it here, in your own words. Marketing never writes testimonials, before-and-after results or certifications you didn&apos;t confirm.
        </p>
        {claims.length ? (
          <ul className="grid gap-2">
            {claims.map((claim) => (
              <li key={claim.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-border px-3.5 py-2.5">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-strong [overflow-wrap:anywhere]">{claim.text}</span>
                  <span className="block text-xs text-muted-foreground">
                    {CLAIM_WORDS[claim.kind]} · confirmed {longDay(claim.confirmedAt, timezone)}
                    {claim.confirmedBy ? ` by ${claim.confirmedBy}` : ""}
                  </span>
                </span>
                {canEdit ? (
                  <Button size="xs" variant="ghost" aria-label={`Remove ${claim.text}`} loading={busy} onClick={() => void run(() => remove({ companyId, claimId: claim.id }))}>
                    <Trash2 className="size-3.5" aria-hidden /> Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No claims confirmed yet, so ads make none.</p>
        )}
        {canEdit && suggestions.length ? (
          <ul className="grid gap-2">
            {suggestions.map((s) => (
              <li key={s.text} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border px-3.5 py-2.5">
                <span className="min-w-0">
                  <span className="block text-sm text-strong">{s.text}</span>
                  <span className="block text-xs text-muted-foreground">{s.why}</span>
                </span>
                <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => confirm({ companyId, kind: s.kind, text: s.text }))}>
                  Confirm it
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {canEdit ? (
          <form
            className="grid gap-3 sm:grid-cols-[14rem_minmax(0,1fr)_auto] sm:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              if (!kind) return;
              void run(async () => {
                await confirm({ companyId, kind, text });
                setText("");
                setKind(null);
              });
            }}
          >
            <Field label="Kind">
              <Select value={kind} onValueChange={setKind} options={CLAIM_KINDS.map((value) => ({ value, label: CLAIM_WORDS[value] }))} placeholder="Choose" />
            </Field>
            <Field label="As the ads may say it">
              <TextInput value={text} onChange={(event) => setText(event.target.value)} maxLength={200} placeholder="Fully insured and bonded" />
            </Field>
            <Button type="submit" variant="outline" disabled={!kind || text.trim().length < 3} loading={busy}>
              <Plus className="size-4" aria-hidden /> Confirm
            </Button>
          </form>
        ) : null}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

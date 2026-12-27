"use client";

import { InputNotice } from "@/lib/app/request-error";

/**
 * Marketing's Playbook: a short form, filled in from the company's records where it can be, that every campaign and
 * draft reads. The claims ads may make are confirmed here, one by one, by an Owner or Manager; nothing else may be
 * claimed. The playbook (what has worked for this company's kind of business) sits at the end, as guidance, not
 * evidence.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { HowItWorks, PlaybookHistory, PlaybookSections, type PlaybookFlow } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { SaveBar, useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Headline } from "@/components/app/one-answer";
import { Panel } from "@/components/app/shell";
import { CheckCircle2, Gauge, HistoryIcon, Megaphone, Plus, Search, ShieldCheck, Target, Trash2 } from "@/components/icons";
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
  // A save starts a new revision, which starts the form afresh; whether it was saved here is kept above it.
  const [savedHere, setSavedHere] = useState(false);
  if (!view) {
    return (
      <>
        <Headline over="Playbook" title="From your goal to a live campaign" />
        <div className="grid gap-4" aria-busy="true" aria-label="Loading Marketing's Playbook">
          <Skeleton className="h-72 rounded-2xl" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
      </>
    );
  }
  return <SetupForm key={view.setup?.revision ?? "new"} view={view} savedHere={savedHere} onSaved={() => setSavedHere(true)} />;
}

/** How a campaign gets made, from what is set here (convex/marketing.ts, convex/marketingReviews.ts). */
function campaignFlow(form: Form): PlaybookFlow {
  const cap = [form.maxDollarOff.trim() ? `$${form.maxDollarOff} off` : null, form.maxPercentOff.trim() ? `${form.maxPercentOff}% off` : null].filter(Boolean).join(" or ");
  return {
    id: "campaign",
    label: "A campaign",
    title: "From your goal to a live campaign",
    steps: [
      { id: "goal", kind: "trigger", when: "First", title: "You set a goal", summary: form.goals.length ? `Now: ${form.goals.map((goal) => GOAL_WORDS[goal]).join(", ")}.` : "No goal is chosen yet. Choose one under Goals & focus.", details: <a href="#goals" className="justify-self-start text-sm font-medium text-brand-300 underline-offset-4 hover:underline">Open Goals &amp; focus</a> },
      { id: "draft", kind: "agent", when: "Then", title: "Marketing drafts it", summary: "The plan, the offer and the words, in your voice and from your own services and areas." },
      { id: "check", kind: "agent", when: "Every draft", title: "Limits and claims are checked", summary: cap ? `Never more than ${cap}, and only claims you confirmed.` : "Against your discount limits, and only claims you confirmed." },
      { id: "approve", kind: "person", when: "Before it goes", title: "You approve it", summary: "Every post and campaign step, unless you let Marketing act in Agent Controls.", fixed: "Ads spend only inside an ad-spend authorization the Owner gives." },
      { id: "review", kind: "agent", when: "Each week", title: "It reviews the results", summary: "Each launched campaign, against your own records.", details: <a href="/app/agents/marketing/results?view=connections" className="justify-self-start text-sm font-medium text-brand-300 underline-offset-4 hover:underline">Connect Meta or Google ad accounts</a> },
    ],
  };
}

function SetupForm({ view, savedHere, onSaved }: { view: SetupView; savedHere: boolean; onSaved: () => void }) {
  const { companyId, timezone } = useCompany();
  const save = useMutation(api.marketing.saveSetup);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState<Form>(() => formFrom(view));
  const set = (patch: Partial<Form>) => setForm((before) => ({ ...before, ...patch }));
  const canEdit = view.canEdit && view.access.ok;
  const g = view.suggested;
  const fromRecords = !view.setup;
  const unsaved = useUnsavedWarning(canEdit && JSON.stringify(form) !== JSON.stringify(formFrom(view)), undefined, "Marketing's Playbook");

  const submit = () =>
    run(async () => {
      const cents = (text: string, label: string) => {
        if (!text.trim()) return undefined;
        const value = centsFrom(text);
        if (value === null) throw new InputNotice(`${label}: write an amount, like 25 or 25.50.`);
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
      onSaved();
    });

  const changed = JSON.stringify(form) !== JSON.stringify(formFrom(view));
  // A first setup is confirmed even when every suggestion is kept as it is.
  const dirty = changed || !view.setup;
  const problems = form.goals.length ? [] : ["Choose at least one goal."];

  const panels = {
    want: (
      <Panel flush title="What you want">
        <div className="grid gap-4 p-4 sm:p-5">
          <Group label="Goals" hint="Yours to choose. Marketing never picks one for you.">
            <ChoiceChips aria-label="Goals" density="compact" value={form.goals} onValueChange={(goals) => set({ goals })} options={GOALS.map((value) => ({ value, label: GOAL_WORDS[value] }))} />
          </Group>
          <Group label="Kinds of work to market" hint={fromRecords ? "Suggested from your published services." : undefined}>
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
    ),
    where: (
      <Panel flush title="Where you work">
        <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
          <Field label="ZIP codes" hint={fromRecords && g.postalCodes.length ? "From your service area." : "Separate with commas."} className="sm:col-span-2">
            <TextArea rows={2} value={form.postalCodes} onChange={(event) => set({ postalCodes: event.target.value })} />
          </Field>
          <Field label="Cities or neighborhoods" hint="Optional.">
            <TextInput value={form.cities} onChange={(event) => set({ cities: event.target.value })} />
          </Field>
          <Field label="Website or booking page" hint={fromRecords && g.website ? "Your booking page." : "A full https:// address."}>
            <TextInput type="url" placeholder="https://" value={form.website} onChange={(event) => set({ website: event.target.value })} />
          </Field>
        </div>
      </Panel>
    ),
    voice: (
      <Panel flush title="How you sound">
        <div className="grid gap-4 p-4 sm:p-5">
          <Field label="Voice" hint="A few words or sentences: friendly and direct, local, no hype.">
            <TextArea value={form.voice} onChange={(event) => set({ voice: event.target.value })} maxLength={600} />
          </Field>
          <Field label="Never say" hint="Words, promises or topics to keep out of every ad. Separate with commas.">
            <TextInput value={form.avoid} onChange={(event) => set({ avoid: event.target.value })} />
          </Field>
        </div>
      </Panel>
    ),
    limits: (
      <div className="grid gap-4">
        <Panel flush title="Discount limits">
          <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
            <Field label="Largest dollar discount" hint="Per first clean. Offers above it can't be approved.">
              <TextInput inputMode="decimal" value={form.maxDollarOff} onChange={(event) => set({ maxDollarOff: event.target.value })} />
            </Field>
            <Field label="Largest percent discount" hint={fromRecords && g.maxPercentOff !== null ? "From your Sales discount limit." : "For recurring plans."}>
              <TextInput inputMode="numeric" value={form.maxPercentOff} onChange={(event) => set({ maxPercentOff: event.target.value })} />
            </Field>
          </div>
        </Panel>
        <Panel flush title="Budget and targets">
          <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
            <p className="text-xs text-muted-foreground sm:col-span-2">All optional. Leave any blank to decide later: weekly reviews then report what each campaign cost without judging it against a target.</p>
            <Field label="Monthly ad budget you plan" hint="For planning. Ads spend only in your ad account, or inside an ad-spend authorization the Owner gives a campaign.">
              <TextInput inputMode="decimal" value={form.monthlyBudget} onChange={(event) => set({ monthlyBudget: event.target.value })} />
            </Field>
            <Field label="Target cost per qualified lead" hint="Optional. Weekly reviews compare to it.">
              <TextInput inputMode="decimal" value={form.targetQualified} onChange={(event) => set({ targetQualified: event.target.value })} />
            </Field>
            <Field label="Target cost per booked job" hint="Optional, shown beside it.">
              <TextInput inputMode="decimal" value={form.targetBooked} onChange={(event) => set({ targetBooked: event.target.value })} />
            </Field>
            <Field label="First reply within (minutes)" hint="Optional. What Sales aims for with campaign leads.">
              <TextInput inputMode="numeric" value={form.speedToLead} onChange={(event) => set({ speedToLead: event.target.value })} />
            </Field>
          </div>
        </Panel>
      </div>
    ),
  };

  return (
    <>
      <div className="grid gap-5">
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
            {g.from.reviews ? `, ${g.from.reviews} Google reviews` : ""}. Check each, choose your goals, and confirm.
          </p>
        )}

        <PlaybookSections
          label="Marketing's Playbook"
          how={
            <HowItWorks
              does={["Prepares campaigns, offers and content from what you set here", "Checks every draft against your discount limits and confirmed claims", "Reviews launched campaigns each week against your records"]}
              comesToYou={["Every post and campaign step, unless you let Marketing act in Agent Controls", "Every dollar: ads spend only inside an ad-spend authorization the Owner gives", "Any claim an ad makes, confirmed by you in your own words"]}
            />
          }
          sections={[
            { id: "steps", label: "Step by step", flows: [campaignFlow(form)] },
            { id: "goals", label: "Goals & focus", icon: Target, detail: form.goals.length ? form.goals.map((goal) => GOAL_WORDS[goal]).join(", ") : "What you want, and where", badge: form.goals.length ? undefined : "Needs a goal", attention: true, content: <Editable canEdit={canEdit}>{panels.want}{panels.where}</Editable> },
            { id: "voice", label: "Voice & claims", icon: Megaphone, detail: "How ads sound, and what they may say", content: <Editable canEdit={canEdit}>{panels.voice}<Claims view={view} canEdit={canEdit} /></Editable> },
            {
              id: "research",
              label: "Research",
              icon: Search,
              detail: "What Marketing can use, and what has worked",
              content: (
                <div className="grid gap-4">
                  <MarketingResearch />
                  <Panel flush title="What has worked for companies like yours">
                    <div className="grid gap-2 p-4 sm:p-5">
                      <p className="text-xs text-muted-foreground">From your answers when Marketing was set up. Drafts lean on it; it is not evidence from your records, and it never becomes a claim in an ad.</p>
                      <ul className="grid list-disc gap-1 pl-5 text-sm text-foreground">
                        {view.playbook.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  </Panel>
                </div>
              ),
            },
            { id: "limits", label: "Limits & targets", icon: Gauge, detail: form.monthlyBudget.trim() ? `$${form.monthlyBudget} a month` : "Budget, discounts and cost targets", group: "detailed", content: <Editable canEdit={canEdit}>{panels.limits}</Editable> },
            {
              id: "history",
              label: "Change history",
              icon: HistoryIcon,
              detail: "Who changed what, and when",
              group: "detailed",
              content: (
                <Panel title="Change history">
                  <PlaybookHistory agent="marketing" />
                </Panel>
              ),
            },
          ]}
        />
        {canEdit ? (
          <SaveBar quiet
            canEdit
            dirty={dirty}
            saving={busy}
            error={error}
            notice={savedHere ? "Saved." : null}
            problems={problems}
            saveLabel={view.setup ? "Save changes" : "Confirm Playbook"}
            onSave={() => void submit()}
            onDiscard={() => setForm(formFrom(view))}
          />
        ) : (
          <p className="text-xs text-muted-foreground">Only Owners and Managers can change Marketing&apos;s Playbook.</p>
        )}
        {unsaved}
      </div>
    </>
  );
}

/**
 * The Playbook's own answers, locked when they can't be changed. Only these: the section tabs, research
 * (which says what can still be added without a plan) and the change history stay usable for reading.
 */
function Editable({ canEdit, children }: { canEdit: boolean; children: React.ReactNode }) {
  return (
    <fieldset disabled={!canEdit} className="grid min-w-0 gap-4">
      {children}
    </fieldset>
  );
}

function opt<K extends string>(key: K, value: number | undefined): Partial<Record<K, number>> {
  return value === undefined || !Number.isFinite(value) ? {} : ({ [key]: value } as Record<K, number>);
}

function Group({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5 text-sm">
      <span className="font-medium text-strong">{label}</span>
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
    <Panel flush title="Claims your ads may make">
      <div className="grid gap-4 p-4 sm:p-5">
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

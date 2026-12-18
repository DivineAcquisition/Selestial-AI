"use client";

/**
 * One editor per campaign stage. Each holds what is on screen until it is saved; a save goes to the version
 * being worked on, and a version waiting for approval or approved is never changed: the save starts a new draft
 * (the server decides, and says so). Limits are the platforms' own and are counted as you type.
 */
import { useMutation, usePaginatedQuery } from "convex/react";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { AlertTriangle, CheckCircle2, Save } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, ChoiceChips, Select } from "@/components/ui/selection";
import { centsFrom } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BUDGET_LIMITS, GOOGLE_LIMITS, META_LIMITS } from "../../../../convex/lib/marketing/stages";
import { CHANNEL_WORDS, CHANNELS, GOAL_WORDS, GOALS, META_CTA_WORDS, META_CTAS, OFFER_KINDS, OFFER_WORDS, SERVICE_KIND_WORDS, SERVICE_KINDS, type Stage, type Stages } from "../../../../convex/lib/marketing/spec";
import { dollars, type CampaignDetail } from "./shared";

type Current = NonNullable<CampaignDetail["current"]>;

// ── Small fields ───────────────────────────────────────────────────────────────────────────────────

const toList = (text: string) => text.split(/\n/).map((line) => line.trim()).filter(Boolean);
const toCommaList = (text: string) => text.split(/[,\n]/).map((line) => line.trim()).filter(Boolean);

/** A list written one item per line, with each line's length against the platform's limit. */
function LinesField({ label, hint, value, onChange, max, chars, shown, rows = 4 }: { label: string; hint?: string; value: string[]; onChange: (next: string[]) => void; max?: number; chars?: number; shown?: number; rows?: number }) {
  const [text, setText] = useState(value.join("\n"));
  const lines = toList(text);
  const over = chars ? lines.filter((line) => line.length > chars) : [];
  const cut = shown ? lines.filter((line) => line.length > shown && (!chars || line.length <= chars)) : [];
  return (
    <Field
      label={label}
      hint={[hint, max ? `${lines.length} of ${max}` : null, chars ? `up to ${chars} characters each` : null].filter(Boolean).join(" · ")}
      error={over.length ? `${over.length} line${over.length === 1 ? " is" : "s are"} over ${chars} characters.` : max && lines.length > max ? `Up to ${max}.` : null}
      aside={cut.length ? <span className="text-xs text-warning-foreground">{cut.length} line{cut.length === 1 ? "" : "s"} longer than about {shown} characters will be cut off on most screens.</span> : undefined}
    >
      <TextArea
        rows={rows}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          onChange(toList(event.target.value));
        }}
      />
    </Field>
  );
}

function CommaField({ label, hint, value, onChange }: { label: string; hint?: string; value: string[]; onChange: (next: string[]) => void }) {
  const [text, setText] = useState(value.join(", "));
  return (
    <Field label={label} hint={hint}>
      <TextInput
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          onChange(toCommaList(event.target.value));
        }}
      />
    </Field>
  );
}

function MoneyField({ label, hint, cents, onChange }: { label: string; hint?: string; cents: number | undefined; onChange: (next: number | undefined) => void }) {
  const [text, setText] = useState(cents === undefined ? "" : (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2));
  const parsed = text.trim() ? centsFrom(text) : undefined;
  return (
    <Field label={label} hint={hint} error={text.trim() && parsed === null ? "Write an amount, like 25 or 25.50." : null}>
      <TextInput
        inputMode="decimal"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          const next = event.target.value.trim() ? centsFrom(event.target.value) : undefined;
          if (next !== null) onChange(next);
        }}
      />
    </Field>
  );
}

function NumberField({ label, hint, value, onChange, min, max }: { label: string; hint?: string; value: number | undefined; onChange: (next: number | undefined) => void; min: number; max: number }) {
  return (
    <Field label={label} hint={hint}>
      <TextInput
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value ?? ""}
        onChange={(event) => {
          const next = event.target.value === "" ? undefined : Number(event.target.value);
          onChange(next === undefined || Number.isFinite(next) ? next : undefined);
        }}
      />
    </Field>
  );
}

// ── The shell every stage shares ───────────────────────────────────────────────────────────────────

/**
 * Holds the stage's value until it is saved. Saving sends the whole stage; the server cleans it, keeps the
 * approved version as it was, and returns the version the save landed in.
 */
function useStageSave<S extends Stage>(campaignId: Id<"marketingCampaigns">, current: Current, stage: S) {
  const { companyId } = useCompany();
  const save = useMutation(api.marketing.saveStage);
  const { busy, error, run } = useRun();
  const [value, setValue] = useState<Stages[S]>(() => structuredClone(current.stages[stage]));
  const [saved, setSaved] = useState<string | null>(null);
  const dirty = JSON.stringify(value) !== JSON.stringify(current.stages[stage]);
  const submit = () =>
    run(async () => {
      const result = await save({ companyId, campaignId, versionId: current.id, revision: current.revision, edit: { stage, value } as never });
      setSaved(result.newVersion ? `Saved as version ${result.number}. The version before it is kept as it was.` : "Saved.");
    });
  const set = (patch: Partial<Stages[S]>) => {
    setSaved(null);
    setValue((before) => ({ ...before, ...patch }));
  };
  return { value, set, dirty, busy, error, saved, submit };
}

function StageShell({ children, dirty, busy, error, saved, onSave, canEdit, locked, problems }: { children: React.ReactNode; dirty: boolean; busy: boolean; error: string | null; saved: string | null; onSave: () => void; canEdit: boolean; locked: string | null; problems: { level: "block" | "warn"; words: string }[] }) {
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty) onSave();
      }}
    >
      {problems.length ? (
        <ul className="grid gap-1.5" aria-label="What this stage still needs">
          {problems.map((p) => (
            <li key={p.words} className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", p.level === "block" ? "border-warning/40 bg-warning/5 text-strong" : "border-border bg-muted/40 text-muted-foreground")}>
              <AlertTriangle className={cn("mt-0.5 size-4 shrink-0", p.level === "block" ? "text-warning-foreground" : "text-muted-foreground")} aria-hidden />
              <span>
                <span className="font-medium">{p.level === "block" ? "Needed before approval: " : "Worth checking: "}</span>
                {p.words}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-2 text-sm text-success-foreground">
          <CheckCircle2 className="size-4" aria-hidden /> Nothing in this stage stops approval.
        </p>
      )}
      <fieldset disabled={!canEdit} className="grid gap-4">
        {children}
      </fieldset>
      <FormError message={error} />
      {canEdit ? (
        <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-card/95 px-4 py-3 backdrop-blur sm:-mx-5 sm:px-5">
          <Button type="submit" disabled={!dirty} loading={busy}>
            <Save className="size-4" aria-hidden /> Save this stage
          </Button>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {saved ?? (dirty ? (locked ? `${locked} Saving starts a new draft version.` : "Not saved yet.") : locked ? locked : "All saved.")}
          </span>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Only Owners and Managers can change a campaign.</p>
      )}
    </form>
  );
}

type StageProps = { campaignId: Id<"marketingCampaigns">; current: Current; detail: CampaignDetail; canEdit: boolean; locked: string | null; problems: { level: "block" | "warn"; words: string }[] };

// ── Stage 1: goal and service ──────────────────────────────────────────────────────────────────────

export function GoalStage(props: StageProps) {
  const s = useStageSave(props.campaignId, props.current, "goal");
  const v = s.value;
  return (
    <StageShell {...props} dirty={s.dirty} busy={s.busy} error={s.error} saved={s.saved} onSave={() => void s.submit()}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Goal" hint="Yours to choose. Marketing never picks one for you.">
          <Select value={v.goal ?? null} onValueChange={(goal) => s.set({ goal: goal ?? undefined })} options={GOALS.map((g) => ({ value: g, label: GOAL_WORDS[g] }))} placeholder="Choose a goal" />
        </Field>
        <Field label="Kind of work">
          <Select value={v.serviceKind ?? null} onValueChange={(kind) => s.set({ serviceKind: kind ?? undefined })} options={SERVICE_KINDS.map((k) => ({ value: k, label: SERVICE_KIND_WORDS[k] }))} placeholder="Choose the kind of work" />
        </Field>
      </div>
      <div className="grid gap-1.5 text-sm">
        <span id="goal-services" className="font-medium text-strong">
          Services it sells
        </span>
        {props.detail.services.length ? (
          <ChoiceChips aria-labelledby="goal-services" density="compact" value={v.serviceKeys} onValueChange={(serviceKeys) => s.set({ serviceKeys })} options={props.detail.services.map((service) => ({ value: service.key, label: service.fromCents ? `${service.name} · from ${dollars(service.fromCents)}` : service.name }))} />
        ) : (
          <p className="text-xs text-muted-foreground">No published services yet. Publish your services so campaigns can name real prices.</p>
        )}
      </div>
      <Field label="Why this campaign, now" hint="In your words. Drafts read it; it never appears in an ad.">
        <TextArea value={v.why} onChange={(event) => s.set({ why: event.target.value })} maxLength={600} />
      </Field>
    </StageShell>
  );
}

// ── Stage 2: audience and area ─────────────────────────────────────────────────────────────────────

export function AudienceStage(props: StageProps) {
  const s = useStageSave(props.campaignId, props.current, "audience");
  const v = s.value;
  const [zipKey, setZipKey] = useState(0);
  const outside = props.detail.serviceAreas.length ? v.postalCodes.filter((zip) => !props.detail.serviceAreas.includes(zip)) : [];
  return (
    <StageShell {...props} dirty={s.dirty} busy={s.busy} error={s.error} saved={s.saved} onSave={() => void s.submit()}>
      <div className="grid gap-1.5">
        <CommaField key={zipKey} label="ZIP codes" hint={`${v.postalCodes.length} chosen. Ads should reach only people you can clean for.`} value={v.postalCodes} onChange={(postalCodes) => s.set({ postalCodes })} />
        {props.detail.serviceAreas.length ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                s.set({ postalCodes: [...props.detail.serviceAreas] });
                setZipKey((k) => k + 1);
              }}
            >
              Use my service area ({props.detail.serviceAreas.length})
            </Button>
            {outside.length ? <span className="text-warning-foreground">{outside.length} ZIP{outside.length === 1 ? " is" : "s are"} outside your service area: {outside.slice(0, 6).join(", ")}</span> : null}
          </div>
        ) : null}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <CommaField label="Cities or neighborhoods" value={v.cities} onChange={(cities) => s.set({ cities })} />
        <NumberField label="Radius (miles)" hint="Optional, around your business address." value={v.radiusMiles} onChange={(radiusMiles) => s.set({ radiusMiles })} min={1} max={100} />
      </div>
      <Field label="Who it is for" hint="In plain words: busy homeowners, property managers, rental hosts. Never age, race, religion or another protected trait.">
        <TextArea value={v.who} onChange={(event) => s.set({ who: event.target.value })} maxLength={600} />
      </Field>
      <CommaField label="Leave out" hint="Existing customers, places you don't serve, job seekers." value={v.exclusions} onChange={(exclusions) => s.set({ exclusions })} />
    </StageShell>
  );
}

// ── Stage 3: offer and message ─────────────────────────────────────────────────────────────────────

export function OfferStage(props: StageProps) {
  const s = useStageSave(props.campaignId, props.current, "offer");
  const v = s.value;
  return (
    <StageShell {...props} dirty={s.dirty} busy={s.busy} error={s.error} saved={s.saved} onSave={() => void s.submit()}>
      <Field label="Offer" hint="Checked against the discount limits in Marketing's Playbook before approval.">
        <Select value={v.kind ?? null} onValueChange={(kind) => s.set({ kind: kind ?? undefined })} options={OFFER_KINDS.map((k) => ({ value: k, label: OFFER_WORDS[k] }))} placeholder="Choose an offer" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        {v.kind === "dollar_off_first" ? <MoneyField label="Amount off" cents={v.amountCents} onChange={(amountCents) => s.set({ amountCents })} /> : null}
        {v.kind === "percent_off_recurring" ? <NumberField label="Percent off" value={v.percent} onChange={(percent) => s.set({ percent })} min={1} max={90} /> : null}
        {v.kind === "free_add_on" ? (
          <Field label="Free add-on">
            <TextInput value={v.addOn ?? ""} onChange={(event) => s.set({ addOn: event.target.value || undefined })} maxLength={80} />
          </Field>
        ) : null}
        <Field label="Ends on" hint="Optional.">
          <TextInput type="date" value={v.expiresOn ?? ""} onChange={(event) => s.set({ expiresOn: event.target.value || undefined })} />
        </Field>
      </div>
      <Field label="The offer in a line" hint="As the ad says it.">
        <TextInput value={v.headline} onChange={(event) => s.set({ headline: event.target.value })} maxLength={120} />
      </Field>
      <Field label="Terms" hint="What Sales will honor: who qualifies, minimums, until when.">
        <TextArea value={v.terms} onChange={(event) => s.set({ terms: event.target.value })} maxLength={600} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="The problem" hint="What the customer is living with.">
          <TextArea value={v.problem} onChange={(event) => s.set({ problem: event.target.value })} maxLength={400} />
        </Field>
        <Field label="The promise" hint="What changes for them. Nothing you can't deliver.">
          <TextArea value={v.promise} onChange={(event) => s.set({ promise: event.target.value })} maxLength={400} />
        </Field>
      </div>
      <LinesField label="Proof" hint="Only confirmed facts: claims you confirmed in Marketing's Playbook, real numbers from your records. Never a made-up review." value={v.proof} onChange={(proof) => s.set({ proof })} max={6} chars={160} rows={3} />
      <Field label="Call to action">
        <TextInput value={v.callToAction} onChange={(event) => s.set({ callToAction: event.target.value })} maxLength={80} />
      </Field>
    </StageShell>
  );
}

// ── Stage 4: channel and budget ────────────────────────────────────────────────────────────────────

export function ChannelStage(props: StageProps) {
  const s = useStageSave(props.campaignId, props.current, "channel");
  const v = s.value;
  const daily = v.dailyBudgetCents;
  const days = v.startOn && v.endOn ? Math.max(0, Math.round((Date.parse(v.endOn) - Date.parse(v.startOn)) / 86_400_000) + 1) : null;
  return (
    <StageShell {...props} dirty={s.dirty} busy={s.busy} error={s.error} saved={s.saved} onSave={() => void s.submit()}>
      <Field label="Channel" hint="One per campaign. Duplicate the campaign to run the same offer on another channel, with its own tracking and results.">
        <Select value={v.channel ?? null} onValueChange={(channel) => s.set({ channel: channel ?? undefined })} options={CHANNELS.map((c) => ({ value: c, label: CHANNEL_WORDS[c] }))} placeholder="Choose a channel" />
      </Field>
      {v.channel === "meta_lead_form" ? (
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">People answer Meta&apos;s instant form instead of visiting a page. You download the leads from Meta, or import them in Results; they reach Sales from there.</p>
      ) : v.channel === "google_lsa" ? (
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">Local Services Ads have no ad copy: Google builds them from your business profile and charges per lead. The package is a setup guide and a checklist.</p>
      ) : (
        <Field label="Where people go" hint="Your booking page or another https page. Tracking is added to it in the launch package.">
          <TextInput type="url" inputMode="url" placeholder="https://" value={v.destinationUrl} onChange={(event) => s.set({ destinationUrl: event.target.value })} />
        </Field>
      )}
      {v.channel !== "organic" ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <MoneyField label="Daily budget you plan" hint={`You set it in the ad platform. ${dollars(BUDGET_LIMITS.minDailyCents)} to ${dollars(BUDGET_LIMITS.maxDailyCents)} a day.`} cents={daily} onChange={(dailyBudgetCents) => s.set({ dailyBudgetCents })} />
          <Field label="Start">
            <TextInput type="date" value={v.startOn ?? ""} onChange={(event) => s.set({ startOn: event.target.value || undefined })} />
          </Field>
          <Field label="End" hint="Optional.">
            <TextInput type="date" value={v.endOn ?? ""} onChange={(event) => s.set({ endOn: event.target.value || undefined })} />
          </Field>
        </div>
      ) : null}
      {daily !== undefined && v.channel !== "organic" ? (
        <p className="text-sm text-muted-foreground">
          About <span className="font-semibold text-strong">{dollars(daily * 30)}</span> over 30 days{days ? `, or ${dollars(daily * days)} for the ${days} days planned` : ""}. Nothing is spent here: it is spent only once the campaign runs, in your ad account or inside an ad-spend authorization the Owner gives.
        </p>
      ) : null}
      <Field label="Notes for whoever launches it">
        <TextArea value={v.notes} onChange={(event) => s.set({ notes: event.target.value })} maxLength={600} />
      </Field>
    </StageShell>
  );
}

// ── Stage 5: creative and destination ──────────────────────────────────────────────────────────────

type LibraryAsset = { assetId: string; kind: string; origin: string; realWork: boolean; label: string; url: string | null; marketingPermission: unknown; adApproval: { state: string } | null };

function AssetPicker({ chosen, onChange }: { chosen: string[]; onChange: (next: string[]) => void }) {
  const { companyId } = useCompany();
  const library = usePaginatedQuery(api.creative.library, { companyId }, { initialNumItems: 48 });
  const assets = library.results as LibraryAsset[];
  if (library.status === "LoadingFirstPage") return <p className="text-xs text-muted-foreground">Loading Creative Studio…</p>;
  if (!assets.length) return <p className="text-xs text-muted-foreground">No assets yet. Add real job photos or video in Creative Studio, then choose them here.</p>;
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
      {assets.map((asset) => {
        const on = chosen.includes(asset.assetId);
        const real = asset.realWork && asset.origin !== "generated";
        const blocked = asset.adApproval?.state === "not_for_ads";
        return (
          <li key={asset.assetId}>
            <label className={cn("grid cursor-pointer gap-1.5 overflow-hidden rounded-xl border bg-background p-1.5 text-xs", on ? "border-brand-500 ring-1 ring-brand-500/40" : "border-border", blocked && "opacity-60")}>
              <span className="relative aspect-square overflow-hidden rounded-lg bg-muted">
                {asset.url && asset.kind !== "video" ? (
                  // eslint-disable-next-line @next/next/no-img-element -- stored files, sized by the card
                  <img src={asset.url} alt={asset.label} className="size-full object-cover" />
                ) : (
                  <span className="flex size-full items-center justify-center text-muted-foreground">{asset.kind === "video" ? "Video" : "No preview"}</span>
                )}
                <span className={cn("absolute top-1 left-1 rounded-full border px-1.5 py-px text-2xs font-semibold", asset.origin === "generated" ? "border-brand-500/40 bg-brand-950/80 text-brand-300" : real ? "border-success/40 bg-background/90 text-success-foreground" : "border-border bg-background/90 text-muted-foreground")}>{asset.origin === "generated" ? "AI generated" : real ? "Real work" : asset.kind === "logo" ? "Logo" : "Composed"}</span>
              </span>
              <span className="flex items-start gap-1.5">
                <Checkbox checked={on} disabled={blocked} onCheckedChange={(next) => onChange(next ? [...chosen, asset.assetId] : chosen.filter((id) => id !== asset.assetId))} aria-label={`Use ${asset.label}`} />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-strong">{asset.label}</span>
                  <span className="block text-muted-foreground">{blocked ? "Marked not for ads" : asset.adApproval?.state === "approved" ? "Approved for ads" : real && !asset.marketingPermission ? "Needs permission" : "Not reviewed for ads"}</span>
                </span>
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

export function CreativeStage(props: StageProps) {
  const s = useStageSave(props.campaignId, props.current, "creative");
  const v = s.value;
  const channel = props.current.stages.channel.channel;
  const meta = channel === "meta_lead_form" || channel === "meta_to_booking";
  const google = channel === "google_search";
  const leadForm = channel === "meta_lead_form";
  const form = v.leadForm ?? { intro: "", questions: [], privacyUrl: "", thankYou: "" };
  return (
    <StageShell {...props} dirty={s.dirty} busy={s.busy} error={s.error} saved={s.saved} onSave={() => void s.submit()}>
      {!channel ? <p className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-strong">Choose a channel first: what the ad needs depends on where it runs.</p> : null}
      {channel === "google_lsa" ? <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">Local Services Ads have no copy to write. Google builds them from your business profile, reviews and verification.</p> : null}
      {meta || channel === "organic" ? (
        <>
          <LinesField label={channel === "organic" ? "Captions" : "Primary text"} hint="One per line." value={v.primaryTexts} onChange={(primaryTexts) => s.set({ primaryTexts })} max={META_LIMITS.primaryTexts.max} chars={META_LIMITS.primaryTexts.chars} shown={META_LIMITS.primaryTexts.shown} rows={5} />
          {meta ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <LinesField label="Headlines" hint="One per line." value={v.headlines} onChange={(headlines) => s.set({ headlines })} max={META_LIMITS.headlines.max} chars={META_LIMITS.headlines.chars} shown={META_LIMITS.headlines.shown} rows={3} />
              <LinesField label="Descriptions" hint="One per line." value={v.descriptions} onChange={(descriptions) => s.set({ descriptions })} max={META_LIMITS.descriptions.max} chars={META_LIMITS.descriptions.chars} shown={META_LIMITS.descriptions.shown} rows={3} />
            </div>
          ) : null}
          {meta ? (
            <Field label="Button">
              <Select value={v.cta ?? null} onValueChange={(cta) => s.set({ cta: cta ?? undefined })} options={META_CTAS.map((c) => ({ value: c, label: META_CTA_WORDS[c] }))} placeholder="Choose a button" />
            </Field>
          ) : null}
        </>
      ) : null}
      {leadForm ? (
        <fieldset className="grid gap-3 rounded-xl border border-border p-3">
          <legend className="px-1 text-sm font-medium text-strong">Instant form</legend>
          <Field label="Intro">
            <TextArea value={form.intro} onChange={(event) => s.set({ leadForm: { ...form, intro: event.target.value } })} maxLength={300} />
          </Field>
          <LinesField label="Questions" hint="One per line. Ask only what Sales needs to quote." value={form.questions} onChange={(questions) => s.set({ leadForm: { ...form, questions } })} max={META_LIMITS.leadQuestions.max} chars={120} rows={4} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Privacy policy address" hint="Meta requires one.">
              <TextInput type="url" placeholder="https://" value={form.privacyUrl} onChange={(event) => s.set({ leadForm: { ...form, privacyUrl: event.target.value } })} />
            </Field>
            <Field label="Thank-you message">
              <TextInput value={form.thankYou} onChange={(event) => s.set({ leadForm: { ...form, thankYou: event.target.value } })} maxLength={200} />
            </Field>
          </div>
        </fieldset>
      ) : null}
      {google ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <LinesField label="Headlines" hint={`At least ${GOOGLE_LIMITS.headlines.min}.`} value={v.headlines} onChange={(headlines) => s.set({ headlines })} max={GOOGLE_LIMITS.headlines.max} chars={GOOGLE_LIMITS.headlines.chars} rows={6} />
            <LinesField label="Descriptions" hint={`At least ${GOOGLE_LIMITS.descriptions.min}.`} value={v.descriptions} onChange={(descriptions) => s.set({ descriptions })} max={GOOGLE_LIMITS.descriptions.max} chars={GOOGLE_LIMITS.descriptions.chars} rows={4} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <LinesField label="Keywords" hint="One per line." value={v.keywords} onChange={(keywords) => s.set({ keywords })} max={GOOGLE_LIMITS.keywords.max} chars={GOOGLE_LIMITS.keywords.chars} rows={6} />
            <LinesField label="Negative keywords" hint="Searches to stay out of: jobs, DIY, free." value={v.negativeKeywords} onChange={(negativeKeywords) => s.set({ negativeKeywords })} max={50} chars={80} rows={6} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Match type">
              <Select value={v.keywordMatch ?? null} onValueChange={(keywordMatch) => s.set({ keywordMatch: keywordMatch ?? undefined })} options={[{ value: "phrase", label: "Phrase match" }, { value: "exact", label: "Exact match" }]} placeholder="Choose" />
            </Field>
            <LinesField label="Callouts" hint="Short facts you confirmed." value={v.callouts} onChange={(callouts) => s.set({ callouts })} max={GOOGLE_LIMITS.callouts.max} chars={GOOGLE_LIMITS.callouts.chars} rows={3} />
          </div>
        </>
      ) : null}
      {meta || channel === "organic" ? (
        <div className="grid gap-1.5 text-sm">
          <span className="font-medium text-strong">Images and video from Creative Studio</span>
          <span className="text-xs text-muted-foreground">Real work and generated images are labelled differently, and a real job photo needs the customer&apos;s permission before an ad can use it.</span>
          <AssetPicker chosen={v.assetIds} onChange={(assetIds) => s.set({ assetIds })} />
        </div>
      ) : null}
    </StageShell>
  );
}

// ── Stage 6: tracking and Sales handoff ────────────────────────────────────────────────────────────

export function TrackingStage(props: StageProps) {
  const s = useStageSave(props.campaignId, props.current, "tracking");
  const v = s.value;
  const channel = props.current.stages.channel.channel;
  const url = props.current.stages.channel.destinationUrl;
  const tagged = useMemo(() => {
    try {
      const parsed = new URL(url);
      parsed.searchParams.set("utm_source", v.source || "unknown");
      parsed.searchParams.set("utm_medium", v.medium || "unknown");
      parsed.searchParams.set("utm_campaign", props.detail.campaign.trackingCode);
      return parsed.toString();
    } catch {
      return null;
    }
  }, [url, v.source, v.medium, props.detail.campaign.trackingCode]);
  return (
    <StageShell {...props} dirty={s.dirty} busy={s.busy} error={s.error} saved={s.saved} onSave={() => void s.submit()}>
      <p className="text-sm text-muted-foreground">
        Bookings and inquiries are matched to this campaign only by its tracking code, <code className="font-mono text-strong">{props.detail.campaign.trackingCode}</code>, so nothing is counted twice or guessed.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Source (utm_source)">
          <TextInput value={v.source} onChange={(event) => s.set({ source: event.target.value })} maxLength={40} />
        </Field>
        <Field label="Medium (utm_medium)">
          <TextInput value={v.medium} onChange={(event) => s.set({ medium: event.target.value })} maxLength={40} />
        </Field>
      </div>
      {tagged ? (
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs break-all text-muted-foreground">
          <span className="font-medium text-strong">The link the ads use: </span>
          {tagged}
        </p>
      ) : null}
      <Field label="What Sales should know" hint="What these leads were promised and how to answer them. Sales sees it with each lead.">
        <TextArea value={v.salesNote} onChange={(event) => s.set({ salesNote: event.target.value })} maxLength={600} />
      </Field>
      <NumberField label="Answer within (minutes)" hint="The first reply Sales aims for." value={v.speedToLeadMinutes} onChange={(speedToLeadMinutes) => s.set({ speedToLeadMinutes })} min={1} max={1440} />
      <div className="grid gap-2 text-sm">
        {channel?.startsWith("google") ? (
          <label className="flex items-start gap-2">
            <Checkbox checked={v.autoTagging} onCheckedChange={(autoTagging) => s.set({ autoTagging })} />
            <span>Auto-tagging is on in my Google Ads account</span>
          </label>
        ) : null}
        {channel?.startsWith("meta") ? (
          <label className="flex items-start gap-2">
            <Checkbox checked={v.pixel} onCheckedChange={(pixel) => s.set({ pixel })} />
            <span>The Meta pixel is on the page people go to (not needed for an instant form)</span>
          </label>
        ) : null}
      </div>
    </StageShell>
  );
}

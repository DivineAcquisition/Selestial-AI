"use client";

/**
 * The builder's right column: the controls for whatever is selected in the preview or the left rail.
 * Words and layout are edited here. Prices, deposits, agreements, hours and areas are never edited here:
 * each says where it comes from and links there, so changing display words can't change what is sold.
 */
import Link from "next/link";
import { useId, useState } from "react";

import { Field, TextArea, TextInput } from "@/components/app/form";
import { Notice, Segmented, Toggle } from "@/components/app/services/shared";
import { ArrowDown, ArrowSquareOut as ExternalLink, ArrowUp, Plus, Trash } from "@phosphor-icons/react";
import { buttonVariants } from "@/components/ui/button-variants";
import { copyText } from "@/lib/app/clipboard";
import { cn } from "@/lib/utils";

import {
  BACKGROUNDS,
  BUTTONS,
  defaultDefinition,
  FIELD_TYPE_LABELS,
  FIELD_TYPES,
  LIMITS, QUESTION_PRESETS,
  RADII,
  SECTION_LABELS,
  SECTION_PLACES,
  STEP_LABELS,
  SURFACES,
  TYPOGRAPHY,
  TYPOGRAPHY_LABELS,
  type CustomQuestion,
  type Definition,
  type ExperienceKind,
  type SectionId,
  type StepId,
  acknowledges,
} from "../../../../convex/lib/booking/definition";
import { paymentFor, policyWords } from "../../../../convex/lib/booking/settings";
import { contrast } from "@/components/booking/theme";
import { PairList, PairPanel } from "./pair-panel";
import { Checkbox, ChoiceChips, Select } from "@/components/ui/selection";
import { Disclosure, StoredNumberField } from "@/components/ui/fields";
import { phoneWords } from "@/lib/app/client-words";

export type BuilderData = {
  kind: ExperienceKind;
  services: { key: string; id: string; name: string; category: string; summary: string; method: string; startingCents: number | null; version: number; included: { label: string; section: string | null }[]; schedules?: { schedule: string; label: string }[]; promotions: { id: string; label: string; approved: boolean }[]; frequencies: string[] }[];
  settings: { capabilities?: { pairs?: boolean; plans?: boolean; auto_balance?: boolean }; handle: string | null; profile: { displayName: string; brandColor: string; accentColor: string; phone?: string; email?: string; website?: string }; paymentPolicies: { id: string; label: string; kind: "none" | "deposit_percent" | "deposit_fixed" | "full"; percent?: number; cents?: number; balanceTerms: string }[]; agreements: { id: string; label: string }[]; scheduling: { mode: string; noticeHours: number; horizonDays: number; holdMinutes: number } };
  inherited: { timezone: string; serviceAreas: number; excludedAreas?: number; radii?: number; hours: { weekday: number; startMinute: number; endMinute: number }[]; canPayByCard: boolean; paymentProvider?: "stripe" | "square"; stripeTestMode?: boolean; plan: string | null };
  canEdit: boolean;
  /** The published page's address, or null while it isn't live. */
  url?: string | null;
  /** What each service's card does for a customer, and where that is changed (convex/lib/booking/readiness.ts offerNotes). */
  offers?: Record<string, { kind: string; badge: string; why: string | null; link: { href: string; label: string } | null }>;
  /** The size cards the preview shows now, worked out from the services. */
  sizeCards?: { key: string; label: string }[];
};

type Props = { def: Definition; change: (mutate: (draft: Definition) => void) => void; data: BuilderData; selected: string };

const RULES = "/app/agents/sales/booking-forms?panel=rules";

function Inherited({ title, children, href, label }: { title: string; children: React.ReactNode; href: string; label: string }) {
  return (
    <div className="rounded-xl border border-border bg-muted/40 px-3.5 py-3 text-sm">
      <p className="font-medium text-strong">{title}</p>
      <div className="mt-0.5 text-muted-foreground">{children}</div>
      <Link href={href} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand-300 hover:underline">
        {label} <ExternalLink className="size-3.5" aria-hidden />
      </Link>
    </div>
  );
}

function Panel({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      <header>
        <h3 className="font-heading text-base tracking-tight text-strong">{title}</h3>
        {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
      </header>
      {children}
    </section>
  );
}

function Count({ value, max }: { value: string; max: number }) {
  return <span className={cn("text-2xs tabular-nums", value.length > max ? "text-destructive-foreground" : "text-muted-foreground")}>{value.length}/{max}</span>;
}

function Text({ label, value, max, onChange, area, disabled }: { label: string; value: string; max: number; onChange: (v: string) => void; area?: boolean; disabled?: boolean }) {
  return (
    <div className="space-y-1">
      <Field label={label} error={value.length > max ? `Keep it under ${max} characters.` : null}>
        {area ? <TextArea value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} /> : <TextInput value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />}
      </Field>
      <div className="text-right">
        <Count value={value} max={max} />
      </div>
    </div>
  );
}

function ResetButton({ onReset }: { onReset: () => void }) {
  return (
    <button type="button" onClick={onReset} className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-strong hover:underline">
      Reset to template
    </button>
  );
}

/** Move a row up or down: the keyboard way to reorder. */
function MoveButtons({ index, count, onMove, label }: { index: number; count: number; onMove: (from: number, to: number) => void; label: string }) {
  return (
    <span className="inline-flex gap-0.5">
      <button type="button" aria-label={`Move ${label} up`} disabled={index === 0} onClick={() => onMove(index, index - 1)} className={buttonVariants({ variant: "ghost", size: "icon-xs" })}>
        <ArrowUp aria-hidden />
      </button>
      <button type="button" aria-label={`Move ${label} down`} disabled={index === count - 1} onClick={() => onMove(index, index + 1)} className={buttonVariants({ variant: "ghost", size: "icon-xs" })}>
        <ArrowDown aria-hidden />
      </button>
    </span>
  );
}

function move<T>(list: T[], from: number, to: number) {
  const [row] = list.splice(from, 1);
  list.splice(to, 0, row);
}

const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 8)}`;

// ── Panels ───────────────────────────────────────────────────────────────────────────────────────

function StepPanel({ def, change, data, step }: Props & { step: StepId }) {
  const index = def.steps.findIndex((s) => s.id === step);
  const s = def.steps[index];
  const template = defaultDefinition(data.kind).steps.find((x) => x.id === step)!;
  const available = (Object.keys(SECTION_PLACES) as SectionId[]).filter((id) => SECTION_PLACES[id].includes(step) && !s.sections.some((x) => x.id === id));
  return (
    <Panel title={`${STEP_LABELS[step]} step`} description="The words customers read on this step, and which optional blocks it shows.">
      <Text label="Headline" value={s.copy.title} max={LIMITS.title} onChange={(v) => change((d) => void (d.steps[index].copy.title = v))} />
      <Text label="Supporting text" value={s.copy.subtitle} max={LIMITS.subtitle} area onChange={(v) => change((d) => void (d.steps[index].copy.subtitle = v))} />
      <Text label="Main button" value={s.copy.button} max={LIMITS.button} onChange={(v) => change((d) => void (d.steps[index].copy.button = v))} />
      <div className="space-y-2">
        <p className="text-sm font-medium text-strong">Blocks on this step</p>
        {s.sections.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : null}
        <ul className="space-y-1.5">
          {s.sections.map((section, i) => (
            <li key={section.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
              <span className={cn("text-sm", section.hidden && "text-muted-foreground line-through")}>{SECTION_LABELS[section.id]}</span>
              <span className="flex items-center gap-1">
                <MoveButtons index={i} count={s.sections.length} label={SECTION_LABELS[section.id]} onMove={(from, to) => change((d) => move(d.steps[index].sections, from, to))} />
                <button type="button" onClick={() => change((d) => void (d.steps[index].sections[i].hidden = !d.steps[index].sections[i].hidden))} className={buttonVariants({ variant: "outline", size: "xs" })}>
                  {section.hidden ? "Show" : "Hide"}
                </button>
              </span>
            </li>
          ))}
        </ul>
        {available.length ? (
          <div className="flex flex-wrap gap-1.5">
            {available.map((id) => (
              <button key={id} type="button" onClick={() => change((d) => void d.steps[index].sections.push({ id, hidden: false }))} className={buttonVariants({ variant: "outline", size: "xs" })}>
                <Plus aria-hidden /> {SECTION_LABELS[id]}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <span className="text-xs text-muted-foreground">Step order: use the arrows in the steps list.</span>
        <ResetButton onReset={() => change((d) => void (d.steps[index] = structuredClone(template)))} />
      </div>
    </Panel>
  );
}

function ThemePanel({ def, change, data }: Props) {
  const t = def.theme;
  const brand = t.useCompanyBrand ? data.settings.profile.brandColor : t.brandColor;
  const ratio = contrast(brand, "#ffffff");
  return (
    <Panel title="Brand & look" description="Colors, type and surfaces. Text colors are adjusted automatically so they stay readable.">
      <Toggle label="Use the company's brand" description={`${data.settings.profile.displayName}'s colors and logo from the booking rules.`} checked={t.useCompanyBrand} onChange={(v) => change((d) => void (d.theme.useCompanyBrand = v))} />
      {t.useCompanyBrand ? (
        <Inherited title="Colors come from the company's public profile" href={`${RULES}`} label="Open booking rules">
          <span className="inline-flex items-center gap-2">
            <span className="inline-block size-4 rounded" style={{ background: data.settings.profile.brandColor }} /> {data.settings.profile.brandColor}
            <span className="inline-block size-4 rounded" style={{ background: data.settings.profile.accentColor }} /> {data.settings.profile.accentColor}
          </span>
        </Inherited>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {(["brandColor", "accentColor"] as const).map((key) => (
            <Field key={key} label={key === "brandColor" ? "Brand color" : "Accent color"}>
              <span className="flex items-center gap-2">
                <input type="color" aria-label={key === "brandColor" ? "Brand color" : "Accent color"} value={t[key]} onChange={(e) => change((d) => void (d.theme[key] = e.target.value))} className="h-10 w-12 cursor-pointer rounded-lg border border-border bg-card" />
                <TextInput aria-label={`${key === "brandColor" ? "Brand color" : "Accent color"} code`} value={t[key]} maxLength={7} onChange={(e) => change((d) => void (d.theme[key] = e.target.value))} />
              </span>
            </Field>
          ))}
        </div>
      )}
      {ratio < 4.5 ? <Notice tone="warning" title="Light brand color">White text on this color is hard to read ({ratio.toFixed(1)}:1), so buttons use dark text and colored text is darkened.</Notice> : null}
      <Segmented label="Type" value={t.typography} options={TYPOGRAPHY.map((id) => ({ id, label: TYPOGRAPHY_LABELS[id] }))} onChange={(v) => change((d) => void (d.theme.typography = v))} />
      <Segmented label="Background" value={t.background} options={BACKGROUNDS.map((id) => ({ id, label: { glow: "Soft glow", plain: "Plain white", tinted: "Tinted" }[id] }))} onChange={(v) => change((d) => void (d.theme.background = v))} />
      <Segmented label="Cards" value={t.surface} options={SURFACES.map((id) => ({ id, label: { raised: "Raised", outlined: "Outlined", flat: "Flat" }[id] }))} onChange={(v) => change((d) => void (d.theme.surface = v))} />
      <Segmented label="Corners" value={t.radius} options={RADII.map((id) => ({ id, label: { rounded: "Rounded", soft: "Soft", square: "Square" }[id] }))} onChange={(v) => change((d) => void (d.theme.radius = v))} />
      <Segmented label="Buttons" value={t.buttonStyle} options={BUTTONS.map((id) => ({ id, label: { gradient: "Gradient", solid: "Solid", outline: "Solid flat" }[id] }))} onChange={(v) => change((d) => void (d.theme.buttonStyle = v))} />
      <Toggle label="Size illustrations" description="The small floor plans on the size cards." checked={t.showIllustrations} onChange={(v) => change((d) => void (d.theme.showIllustrations = v))} />
      <div className="flex justify-end border-t border-border pt-3">
        <ResetButton onReset={() => change((d) => void (d.theme = defaultDefinition(data.kind).theme))} />
      </div>
    </Panel>
  );
}

function HeaderPanel({ def, change, data }: Props) {
  const h = def.header;
  return (
    <Panel title="Header" description="The sticky bar at the top of every step.">
      <Inherited title="Name, logo, phone and website come from the company's public profile" href={RULES} label="Open booking rules">
        {data.settings.profile.displayName}
        {data.settings.profile.phone ? ` · ${phoneWords(data.settings.profile.phone)}` : " · no phone set"}
      </Inherited>
      <Toggle label="Show the phone number" checked={h.showPhone} onChange={(v) => change((d) => void (d.header.showPhone = v))} />
      <Toggle label="Show the website link" checked={h.showWebsite} onChange={(v) => change((d) => void (d.header.showWebsite = v))} />
      <Toggle label="Show progress" description="Counts only the steps this customer will see." checked={h.showProgress} onChange={(v) => change((d) => void (d.header.showProgress = v))} />
      <Text label="Help label" value={h.helpLabel} max={LIMITS.button} onChange={(v) => change((d) => void (d.header.helpLabel = v))} />
      <div className="flex justify-end border-t border-border pt-3">
        <ResetButton onReset={() => change((d) => void (d.header = defaultDefinition(data.kind).header))} />
      </div>
    </Panel>
  );
}

function ServicesPanel({ def, change, data }: Props) {
  const offeredKeys = new Set(def.services.offered.map((o) => o.serviceKey));
  const addable = data.services.filter((s) => !offeredKeys.has(s.key));
  return (
    <Panel title="Services" description="Which published services this page offers, in what order, and which is featured.">
      <Inherited title="Prices, scope and questions come from Services" href="/app/services" label="Open Services">
        Editing a card&apos;s words never changes what is sold or what it costs.
      </Inherited>
      <ul className="space-y-1.5">
        {def.services.offered.map((o, i) => {
          const svc = data.services.find((s) => s.key === o.serviceKey);
          return (
            <li key={o.serviceKey} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
              <span className="min-w-0">
                <span className={cn("block truncate text-sm font-medium text-strong", o.hidden && "text-muted-foreground line-through")}>{o.displayName || svc?.name || o.serviceKey}</span>
                <span className="block text-xs text-muted-foreground">{svc ? `${svc.category} · version ${svc.version}` : "Not published"}{def.services.featuredKey === o.serviceKey ? " · Featured" : ""}{data.offers?.[o.serviceKey] ? ` · ${data.offers[o.serviceKey].badge}` : ""}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <MoveButtons index={i} count={def.services.offered.length} label={o.displayName || svc?.name || "service"} onMove={(from, to) => change((d) => move(d.services.offered, from, to))} />
                <button type="button" onClick={() => change((d) => void (d.services.offered[i].hidden = !d.services.offered[i].hidden))} className={buttonVariants({ variant: "outline", size: "xs" })}>
                  {o.hidden ? "Show" : "Hide"}
                </button>
                <button type="button" aria-label={`Remove ${o.displayName || svc?.name}`} onClick={() => change((d) => {
                  d.services.offered.splice(i, 1);
                  if (d.services.featuredKey === o.serviceKey) d.services.featuredKey = null;
                })} className={buttonVariants({ variant: "ghost", size: "icon-xs" })}>
                  <Trash aria-hidden />
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      {addable.length ? (
        <Field label="Add a published service">
          <Select value={String("")} onValueChange={(next) => (next ?? "") && change((d) => void d.services.offered.push({ serviceKey: next ?? "", displayName: "", blurb: "", benefits: [], badge: "", hidden: false }))} options={addable.map((s) => ({ value: s.key, label: `${s.name} (${s.category})` }))} emptyLabel="Choose…" placeholder="Choose…" searchable="auto" />
        </Field>
      ) : data.services.length === 0 ? (
        <Notice tone="warning" title="No published services yet">Publish a service in Services first.</Notice>
      ) : null}
      <Field label="Featured service">
        <Select value={def.services.featuredKey ?? ""} onValueChange={(next) => change((d) => void (d.services.featuredKey = (next ?? "") || null))} options={def.services.offered.map((o) => ({ value: o.serviceKey, label: o.displayName || data.services.find((s) => s.key === o.serviceKey)?.name || o.serviceKey }))} emptyLabel="None" placeholder="None" searchable="auto" />
      </Field>
      <PairList def={def} change={change} data={data} />
    </Panel>
  );
}

/** What this card does for a customer today, why it is only a request, and where that is changed. */
function OnThePage({ note }: { note?: NonNullable<BuilderData["offers"]>[string] }) {
  if (!note) return null;
  return (
    <Notice tone={note.kind === "book" ? "success" : "warning"} title={`On the page: ${note.badge}`}>
      {note.why ? <p>{note.why}{note.kind === "request" ? " Customers send a request: no time is reserved and nothing is charged." : ""}</p> : <p>Customers reserve a real time and book it.</p>}
      {note.link ? (
        <Link href={note.link.href} className="mt-1 inline-block font-medium text-brand-300 hover:underline">
          {note.link.label}
        </Link>
      ) : null}
    </Notice>
  );
}

const INHERIT = "form";

/** What this service asks for when it is booked: the form's payment, or one of the company's own policies. */
function ServicePayment({ def, change, data, index }: Omit<Props, "selected"> & { index: number }) {
  const own = def.services.offered[index].paymentPolicyId ?? undefined;
  const policies = data.settings.paymentPolicies;
  const form = paymentFor(def.behavior, data.settings);
  const chosen = own === undefined ? form : policies.find((p) => p.id === own);
  const gone = own !== undefined && !chosen;
  const hint = gone ? "The policy this service used was removed from the booking rules. Customers can't book it until you choose another." : chosen ? policyWordsFor(chosen) : undefined;
  return (
    <Field label="Payment for this service" hint={hint}>
      <Select
        value={own === undefined ? INHERIT : `policy:${own}`}
        onValueChange={(next) =>
          change((d) => {
            const card = d.services.offered[index];
            if (!next || next === INHERIT) delete card.paymentPolicyId;
            else card.paymentPolicyId = next.slice("policy:".length);
          })
        }
        options={[{ value: INHERIT, label: `Same as the form${form ? ` (${form.label})` : ""}` }, ...policies.map((p) => ({ value: `policy:${p.id}`, label: p.label }))]}
        searchable="auto"
      />
    </Field>
  );
}

/** Whether a repeating schedule or a monthly plan of this service starts by itself, how later amounts are paid, and how it ends. */
function PlanRule({ def, change, data, index, monthly }: Omit<Props, "selected"> & { index: number; monthly: boolean }) {
  const o = def.services.offered[index];
  const rule = o.repeat;
  const set = (patch: Partial<NonNullable<typeof rule>>) => change((d) => void (d.services.offered[index].repeat = { ...d.services.offered[index].repeat!, ...patch }));
  const on = data.settings.capabilities?.plans === true;
  return (
    <Disclosure title={monthly ? "Monthly plan" : "Repeating visits"} summary={rule ? (on ? "Starts online" : "Set up here, switched off in the booking rules") : "Sent to you as a request"}>
      <div className="grid gap-3">
        <Toggle
          label="Start it online"
          description={`${monthly ? "The first month" : "The first visit"} is booked and paid like any visit, and the plan runs from there. Off: customers send a request and you set it up.`}
          checked={rule !== undefined}
          onChange={(v) => change((d) => { if (v) d.services.offered[index].repeat = { collect: "card", cancellation: "" }; else delete d.services.offered[index].repeat; })}
        />
        {rule ? (
          <>
            {on ? null : <Notice tone="warning" title="Customers still send a request">Turn on recurring visits and monthly plans in the <Link href={RULES} className="font-medium text-brand-300 hover:underline">booking rules</Link>.</Notice>}
            <Field label="How later amounts are paid" hint={rule.collect === "card" ? "The card they pay with today is saved by Stripe, with their agreement. It needs a deposit or full payment when booking." : "Each amount becomes an invoice with a pay link."}>
              <Select value={rule.collect} onValueChange={(next) => next && set({ collect: next })} options={[{ value: "card" as const, label: monthly ? "Charged to their card each month" : "Charged to their card after each visit" }, { value: "link" as const, label: "Invoiced, with a pay link" }]} />
            </Field>
            <Field label="How a customer ends the plan" hint="They agree to these exact words. Say how much notice you need. Don't promise a refund you don't give.">
              <TextArea value={rule.cancellation} maxLength={400} rows={3} onChange={(e) => set({ cancellation: e.target.value })} />
            </Field>
            {monthly ? null : (
              <Field label="Offer another service for the first visit" hint="For example a deep clean. Customers choose it if they want it, at that service's own price.">
                <Select value={rule.firstKey ?? ""} onValueChange={(next) => set({ firstKey: next || undefined })} options={data.services.filter((s) => s.key !== o.serviceKey && s.method !== "recurring_package" && s.method !== "custom_quote").map((s) => ({ value: s.key, label: s.name }))} emptyLabel="No, always this service" placeholder="No, always this service" searchable="auto" />
              </Field>
            )}
          </>
        ) : null}
      </div>
    </Disclosure>
  );
}

/** A link that opens the page with this service, a size or a schedule already picked. Customers still give their ZIP code and can change all of it. */
function CardLink({ def, data, serviceKey, frequencies }: { def: Definition; data: BuilderData; serviceKey: string; frequencies: { schedule: string; label: string }[] }) {
  const [size, setSize] = useState("");
  const [every, setEvery] = useState("");
  const [copied, setCopied] = useState(false);
  if (!data.url) return <p className="text-sm text-muted-foreground">Publish this form to get a link that opens it with this service chosen.</p>;
  // A schedule is only something to pick where choosing one starts a plan online.
  const repeats = frequencies.length > 0 && data.settings.capabilities?.plans === true && def.services.offered.some((o) => o.serviceKey === serviceKey && o.repeat);
  const url = `${data.url}?${new URLSearchParams({ service: serviceKey, ...(size ? { size } : {}), ...(every && repeats ? { every } : {}) }).toString()}`;
  const sizes = (data.sizeCards ?? []).filter((card) => !card.key.endsWith("-custom"));
  return (
    <Disclosure title="Link to this service" summary="For ads, texts and your website">
      <div className="grid gap-3">
        {sizes.length ? (
          <Field label="Size">
            <Select value={size} onValueChange={(next) => setSize(next ?? "")} options={sizes.map((card) => ({ value: card.key, label: card.label }))} emptyLabel="They choose" placeholder="They choose" searchable="auto" />
          </Field>
        ) : null}
        {repeats ? (
          <Field label="How often">
            <Select value={every} onValueChange={(next) => setEvery(next ?? "")} options={frequencies.map((f) => ({ value: f.schedule, label: f.label }))} emptyLabel="They choose" placeholder="They choose" searchable="auto" />
          </Field>
        ) : null}
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs [overflow-wrap:anywhere] text-strong">{url}</p>
        <button type="button" onClick={async () => { setCopied(await copyText(url)); window.setTimeout(() => setCopied(false), 2000); }} className={buttonVariants({ variant: "outline", size: "sm" })}>
          {copied ? "Copied" : "Copy link"}
        </button>
        <p className="text-xs text-muted-foreground">Add your own utm_campaign words for ads. A price or a discount can&apos;t be put in a link: those come from Services. Only what the published page offers is opened.</p>
      </div>
    </Disclosure>
  );
}

function ServiceCardPanel({ def, change, data, serviceKey }: Props & { serviceKey: string }) {
  const index = def.services.offered.findIndex((o) => o.serviceKey === serviceKey);
  const svc = data.services.find((s) => s.key === serviceKey);
  if (index < 0) return <Notice tone="info" title="This card isn't on the page">Add the service under Services.</Notice>;
  const o = def.services.offered[index];
  return (
    <Panel title={svc?.name ?? "Service card"} description="How this service is presented. Its price and scope stay as published.">
      <Inherited title="Price comes from Services" href={svc ? `/app/services/${svc.id}` : "/app/services"} label={`Open ${svc?.name ?? "the service"}`}>
        {svc?.startingCents ? `From $${(svc.startingCents / 100).toFixed(0)} · ` : ""}Version {svc?.version ?? "—"}. Customers see the engine&apos;s price for their property.
      </Inherited>
      <OnThePage note={data.offers?.[serviceKey]} />
      <Text label="Display name" value={o.displayName} max={LIMITS.name} onChange={(v) => change((d) => void (d.services.offered[index].displayName = v))} />
      <Text label="One-line description" value={o.blurb} max={LIMITS.blurb} area onChange={(v) => change((d) => void (d.services.offered[index].blurb = v))} />
      <Text label="Card label (featured card only)" value={o.badge} max={30} onChange={(v) => change((d) => void (d.services.offered[index].badge = v))} />
      {def.behavior.mode === "instant" ? <ServicePayment def={def} change={change} data={data} index={index} /> : null}
      <Toggle label="Featured" checked={def.services.featuredKey === serviceKey} onChange={(v) => change((d) => void (d.services.featuredKey = v ? serviceKey : null))} />
      <div className="space-y-2">
        <p className="text-sm font-medium text-strong">Benefit lines</p>
        <p className="text-xs text-muted-foreground">Empty: the service&apos;s included scope is listed.</p>
        {o.benefits.map((b, i) => (
          <div key={i} className="flex items-center gap-1.5">
            <TextInput aria-label={`Benefit ${i + 1}`} value={b} maxLength={LIMITS.benefit} onChange={(e) => change((d) => void (d.services.offered[index].benefits[i] = e.target.value))} />
            <MoveButtons index={i} count={o.benefits.length} label="benefit" onMove={(from, to) => change((d) => move(d.services.offered[index].benefits, from, to))} />
            <button type="button" aria-label="Remove benefit" onClick={() => change((d) => void d.services.offered[index].benefits.splice(i, 1))} className={buttonVariants({ variant: "ghost", size: "icon-xs" })}>
              <Trash aria-hidden />
            </button>
          </div>
        ))}
        <div className="flex flex-wrap gap-1.5">
          {o.benefits.length < LIMITS.benefits ? (
            <button type="button" onClick={() => change((d) => void d.services.offered[index].benefits.push(""))} className={buttonVariants({ variant: "outline", size: "xs" })}>
              <Plus aria-hidden /> Add a line
            </button>
          ) : null}
          {svc && o.benefits.length === 0 ? (
            <button type="button" onClick={() => change((d) => void (d.services.offered[index].benefits = svc.included.slice(0, 6).map((i) => (i.section ? `${i.section}: ${i.label}` : i.label).slice(0, LIMITS.benefit))))} className={buttonVariants({ variant: "outline", size: "xs" })}>
              Start from its scope
            </button>
          ) : null}
        </div>
      </div>
      {def.behavior.mode === "instant" && svc && (svc.method === "recurring_package" || svc.schedules?.length) ? <PlanRule def={def} change={change} data={data} index={index} monthly={svc.method === "recurring_package"} /> : null}
      <CardLink def={def} data={data} serviceKey={serviceKey} frequencies={svc?.schedules ?? []} />
    </Panel>
  );
}

function ComparisonPanel({ def, change, data }: Props) {
  const keys = def.services.offered.map((o) => o.serviceKey);
  return (
    <Panel title="Service comparison" description="A table customers open from the service step. Build it from what each service really includes.">
      <Text label="Link label" value={def.services.comparison.title} max={LIMITS.title} onChange={(v) => change((d) => void (d.services.comparison.title = v))} />
      <button
        type="button"
        onClick={() =>
          change((d) => {
            const rows = new Map<string, { group: string; included: string[] }>();
            for (const key of keys) for (const item of data.services.find((s) => s.key === key)?.included ?? []) rows.set(item.label, { group: item.section ?? "Everywhere", included: [...(rows.get(item.label)?.included ?? []), key] });
            d.services.comparison.rows = [...rows.entries()].slice(0, LIMITS.comparisonRows).map(([label, row]) => ({ label: label.slice(0, LIMITS.benefit), group: row.group.slice(0, LIMITS.name), included: row.included }));
          })
        }
        className={buttonVariants({ variant: "outline", size: "sm" })}
      >
        Build from the services&apos; scope
      </button>
      <ul className="space-y-2">
        {def.services.comparison.rows.map((row, i) => (
          <li key={i} className="space-y-1.5 rounded-lg border border-border p-2.5">
            <div className="flex gap-1.5">
              <TextInput aria-label="Row" value={row.label} onChange={(e) => change((d) => void (d.services.comparison.rows[i].label = e.target.value))} />
              <button type="button" aria-label="Remove row" onClick={() => change((d) => void d.services.comparison.rows.splice(i, 1))} className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
                <Trash aria-hidden />
              </button>
            </div>
            <ChoiceChips aria-label={`Services included in ${row.label || "this row"}`} density="compact" options={keys.map((k) => ({ value: k, label: data.services.find((s) => s.key === k)?.name ?? k }))} value={row.included} onValueChange={(next) => change((d) => void (d.services.comparison.rows[i].included = next))} />
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => change((d) => void d.services.comparison.rows.push({ label: "New row", group: "Everywhere", included: [] }))} className={buttonVariants({ variant: "outline", size: "xs" })}>
        <Plus aria-hidden /> Add a row
      </button>
    </Panel>
  );
}

function ListPanel({ def, change, kind }: Props & { kind: "trust" | "faqs" | "nextSteps" }) {
  const words = { trust: { title: "Trust statements", description: "Short facts about the company. Each must be true, and you confirm it before it is published.", add: "Add a statement" }, faqs: { title: "Questions and answers", description: "Answers to what customers usually ask.", add: "Add a question" }, nextSteps: { title: "What happens next", description: "The steps after booking, shown at checkout and on the confirmation.", add: "Add a step" } }[kind];
  return (
    <Panel title={words.title} description={words.description}>
      {kind === "trust"
        ? def.content.trust.map((t, i) => (
            <div key={t.id} className="space-y-2 rounded-lg border border-border p-3">
              <TextInput aria-label="Statement" value={t.text} maxLength={LIMITS.trustText} onChange={(e) => change((d) => {
                d.content.trust[i].text = e.target.value;
                d.content.trust[i].confirmed = false;
              })} />
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={t.confirmed} onCheckedChange={(checked) => change((d) => void (d.content.trust[i].confirmed = checked))} />
                  This is true for our company
                </label>
                <span className="flex items-center">
                  <MoveButtons index={i} count={def.content.trust.length} label="statement" onMove={(f, to) => change((d) => move(d.content.trust, f, to))} />
                  <button type="button" aria-label="Remove statement" onClick={() => change((d) => void d.content.trust.splice(i, 1))} className={buttonVariants({ variant: "ghost", size: "icon-xs" })}>
                    <Trash aria-hidden />
                  </button>
                </span>
              </div>
            </div>
          ))
        : kind === "faqs"
          ? def.content.faqs.map((f, i) => (
              <div key={f.id} className="space-y-2 rounded-lg border border-border p-3">
                <TextInput aria-label="Question" value={f.question} maxLength={LIMITS.faqQuestion} onChange={(e) => change((d) => void (d.content.faqs[i].question = e.target.value))} />
                <TextArea aria-label="Answer" value={f.answer} maxLength={LIMITS.faqAnswer} onChange={(e) => change((d) => void (d.content.faqs[i].answer = e.target.value))} />
                <div className="flex justify-end">
                  <MoveButtons index={i} count={def.content.faqs.length} label="question" onMove={(f2, to) => change((d) => move(d.content.faqs, f2, to))} />
                  <button type="button" aria-label="Remove question" onClick={() => change((d) => void d.content.faqs.splice(i, 1))} className={buttonVariants({ variant: "ghost", size: "icon-xs" })}>
                    <Trash aria-hidden />
                  </button>
                </div>
              </div>
            ))
          : def.content.nextSteps.map((n, i) => (
              <div key={n.id} className="space-y-2 rounded-lg border border-border p-3">
                <TextInput aria-label="Step title" value={n.title} maxLength={LIMITS.title} onChange={(e) => change((d) => void (d.content.nextSteps[i].title = e.target.value))} />
                <TextArea aria-label="Step text" value={n.body} maxLength={LIMITS.subtitle} onChange={(e) => change((d) => void (d.content.nextSteps[i].body = e.target.value))} />
                <div className="flex justify-end">
                  <MoveButtons index={i} count={def.content.nextSteps.length} label="step" onMove={(f2, to) => change((d) => move(d.content.nextSteps, f2, to))} />
                  <button type="button" aria-label="Remove step" onClick={() => change((d) => void d.content.nextSteps.splice(i, 1))} className={buttonVariants({ variant: "ghost", size: "icon-xs" })}>
                    <Trash aria-hidden />
                  </button>
                </div>
              </div>
            ))}
      <button
        type="button"
        onClick={() =>
          change((d) => {
            if (kind === "trust" && d.content.trust.length < LIMITS.trust) d.content.trust.push({ id: uid("t"), text: "New statement", confirmed: false });
            if (kind === "faqs" && d.content.faqs.length < LIMITS.faqs) d.content.faqs.push({ id: uid("f"), question: "New question", answer: "The answer." });
            if (kind === "nextSteps" && d.content.nextSteps.length < LIMITS.nextSteps) d.content.nextSteps.push({ id: uid("n"), title: "New step", body: "" });
          })
        }
        className={buttonVariants({ variant: "outline", size: "xs" })}
      >
        <Plus aria-hidden /> {words.add}
      </button>
    </Panel>
  );
}

function SimpleTextPanel({ def, change, which }: Props & { which: "promo" | "outOfArea" | "request" }) {
  if (which === "promo") {
    return (
      <Panel title="Offer banner" description="A short line above the first steps. It is words only: an offer's discount must be an approved promotion in Services.">
        <Text label="Banner text" value={def.content.promo.text} max={LIMITS.subtitle} area onChange={(v) => change((d) => void (d.content.promo.text = v))} />
      </Panel>
    );
  }
  if (which === "outOfArea") {
    return (
      <Panel title="Outside the service area" description="What a visitor sees when their ZIP code isn't one you serve.">
        <Inherited title="Service ZIP codes come from Company profile" href="/app/settings/business" label="Open Company profile">
          Not changed here.
        </Inherited>
        <Text label="Title" value={def.content.outOfAreaTitle} max={LIMITS.title} onChange={(v) => change((d) => void (d.content.outOfAreaTitle = v))} />
        <Text label="Text" value={def.content.outOfAreaBody} max={LIMITS.subtitle} area onChange={(v) => change((d) => void (d.content.outOfAreaBody = v))} />
        <Segmented label="What they can do" value={def.behavior.outOfArea} options={[{ id: "request", label: "Ask about future service" }, { id: "contact_only", label: "Contact you directly" }]} onChange={(v) => change((d) => void (d.behavior.outOfArea = v))} />
        <Toggle label="Offer a waitlist" description="They can leave an email to hear if you start serving their ZIP code. It isn't a question for the team, a customer or a permission for marketing. See who is waiting in Booking Forms." checked={def.behavior.waitlist === true} onChange={(v) => change((d) => { if (v) d.behavior.waitlist = true; else delete d.behavior.waitlist; })} />
      </Panel>
    );
  }
  return (
    <Panel title="Request received" description="What a customer reads after sending a request.">
      <Text label="Title" value={def.content.requestTitle} max={LIMITS.title} onChange={(v) => change((d) => void (d.content.requestTitle = v))} />
      <Text label="Text" value={def.content.requestBody} max={LIMITS.subtitle} area onChange={(v) => change((d) => void (d.content.requestBody = v))} />
    </Panel>
  );
}

function SizesPanel({ def, change, data }: Props) {
  return (
    <Panel title="Size step" description="Every home is asked its square feet. You can relabel the ranges.">
      <Inherited title="Size ranges come from Services" href="/app/services" label="Open Services">
        When a service has its own size bands, those are the ranges. Otherwise the usual ones are asked, for the crew to plan by, and they change no price.
      </Inherited>
      {(data.sizeCards ?? []).length === 0 ? <p className="text-sm text-muted-foreground">The offered services don&apos;t use ranges: they ask for an exact size, or nothing.</p> : null}
      {(data.sizeCards ?? []).map((card) => {
        const own = def.sizes.labels.find((l) => l.key === card.key);
        const upsert = (patch: { label?: string; sublabel?: string }) =>
          change((d) => {
            const row = d.sizes.labels.find((l) => l.key === card.key);
            if (row) Object.assign(row, patch);
            else d.sizes.labels.push({ key: card.key, label: "", sublabel: "", ...patch });
          });
        return (
          <div key={card.key} className="space-y-1.5 rounded-lg border border-border p-2.5">
            <p className="text-xs text-muted-foreground">{card.label}</p>
            <div className="grid grid-cols-2 gap-2">
              <TextInput aria-label={`Label for ${card.label}`} value={own?.label ?? ""} placeholder={card.label} onChange={(e) => upsert({ label: e.target.value })} />
              <TextInput aria-label={`Second line for ${card.label}`} value={own?.sublabel ?? ""} placeholder="e.g. 1–2 bedrooms" onChange={(e) => upsert({ sublabel: e.target.value })} />
            </div>
          </div>
        );
      })}
      <Text label="Larger-than title" value={def.sizes.customQuoteTitle} max={LIMITS.title} onChange={(v) => change((d) => void (d.sizes.customQuoteTitle = v))} />
      <Text label="Larger-than button" value={def.sizes.customQuoteButton} max={LIMITS.button} onChange={(v) => change((d) => void (d.sizes.customQuoteButton = v))} />
      <Field label="Send larger properties to a custom quote at" hint="Leave empty to let the services decide.">
        <StoredNumberField min={1} suffix="sq ft" number={def.behavior.customQuoteAboveArea} onNumber={(n) => change((d) => void (d.behavior.customQuoteAboveArea = n || null))} />
      </Field>
    </Panel>
  );
}

function QuestionsPanel({ def, change, data }: Props) {
  const qs = def.behavior.questions;
  const idBase = useId();
  return (
    <Panel title="Your questions" description="Asked on the details step. Pricing questions come from each service and are asked once, beside the service.">
      {qs.map((q, i) => (
        <QuestionEditor key={q.id} q={q} index={i} count={qs.length} earlier={qs.slice(0, i)} change={change} idBase={`${idBase}-${i}`} />
      ))}
      {qs.length < LIMITS.questions ? (
        <button type="button" onClick={() => change((d) => void d.behavior.questions.push({ id: uid("q"), label: "New question", help: "", type: "short_text", purpose: "general", required: false, options: [], max: 200 }))} className={buttonVariants({ variant: "outline", size: "xs" })}>
          <Plus aria-hidden /> Add a question
        </button>
      ) : null}
      {(() => {
        // One press for the usual property questions. One already asked isn't offered again.
        const left = QUESTION_PRESETS.filter((preset) => !qs.some((q) => q.id === preset.id));
        return left.length && qs.length < LIMITS.questions ? (
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-strong">Add a usual question</p>
            <div className="flex flex-wrap gap-1.5">
              {left.map((preset) => (
                <button key={preset.id} type="button" onClick={() => change((d) => void d.behavior.questions.push(structuredClone(preset)))} className={buttonVariants({ variant: "outline", size: "xs" })}>
                  <Plus aria-hidden /> {preset.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Parking and how the team gets in are shown only to the assigned crew.</p>
          </div>
        ) : null;
      })()}
      <div className="flex justify-end border-t border-border pt-3">
        <ResetButton onReset={() => change((d) => void (d.behavior.questions = defaultDefinition(data.kind).behavior.questions))} />
      </div>
    </Panel>
  );
}

function QuestionEditor({ q, index, count, earlier, change }: { q: CustomQuestion; index: number; count: number; earlier: CustomQuestion[]; change: Props["change"]; idBase: string }) {
  const set = (mutate: (q: CustomQuestion) => void) => change((d) => mutate(d.behavior.questions[index]));
  return (
    <details className="group rounded-lg border border-border bg-card p-3" open={index === count - 1 && q.label === "New question"}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium text-strong">
          {q.label}
          {q.required ? " *" : ""}
          <span className="ml-2 text-xs font-normal text-muted-foreground">{FIELD_TYPE_LABELS[q.type]}{q.purpose === "access" ? " · crew only" : ""}{q.showIf ? " · conditional" : ""}</span>
        </span>
        <span className="flex items-center" onClick={(e) => e.preventDefault()}>
          <MoveButtons index={index} count={count} label={q.label} onMove={(f, to) => change((d) => move(d.behavior.questions, f, to))} />
          <button type="button" aria-label={`Remove ${q.label}`} onClick={() => change((d) => void d.behavior.questions.splice(index, 1))} className={buttonVariants({ variant: "ghost", size: "icon-xs" })}>
            <Trash aria-hidden />
          </button>
        </span>
      </summary>
      <div className="mt-3 space-y-3">
        <Field label="Question">
          <TextInput value={q.label} maxLength={LIMITS.questionLabel} onChange={(e) => set((x) => void (x.label = e.target.value))} />
        </Field>
        <Field label="Help text">
          <TextInput value={q.help} maxLength={LIMITS.subtitle} onChange={(e) => set((x) => void (x.help = e.target.value))} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Answer type">
            <Select value={q.type} onValueChange={(next) => set((x) => {
              x.type = (next ?? "") as CustomQuestion["type"];
              if ((x.type === "choice" || x.type === "multi_choice") && x.options.length < 2) x.options = ["Option 1", "Option 2"];
            })} options={FIELD_TYPES.map((t) => ({ value: t, label: FIELD_TYPE_LABELS[t] }))} />
          </Field>
          <Field label="Who sees the answer">
            <Select value={q.purpose} onValueChange={(next) => set((x) => void (x.purpose = (next ?? "") as CustomQuestion["purpose"]))} options={[{ value: "general", label: "The office" }, { value: "property", label: "The office and crew" }, { value: "scheduling", label: "Scheduling" }, { value: "access", label: "Assigned crew only (access)" }]} />
          </Field>
        </div>
        {q.type === "choice" || q.type === "multi_choice" ? (
          <Field label="Choices (one per line)">
            <TextArea value={q.options.join("\n")} onChange={(e) => set((x) => void (x.options = e.target.value.split("\n").slice(0, LIMITS.options)))} />
          </Field>
        ) : null}
        {q.type === "short_text" || q.type === "long_text" || q.type === "number" ? (
          <Field label={q.type === "number" ? "Highest number" : "Longest answer"}>
            <StoredNumberField min={0} suffix={q.type === "number" ? undefined : "characters"} number={q.max || null} onNumber={(n) => set((x) => void (x.max = n ?? 0))} />
          </Field>
        ) : null}
        <Toggle label="Required" checked={q.required} onChange={(v) => set((x) => void (x.required = v))} />
        <Field label="Show only when" hint="An earlier question's answer.">
          <Select value={q.showIf?.kind === "answer_equals" ? `${q.showIf.questionId}::${q.showIf.value}` : ""} onValueChange={(next) => set((x) => {
            if (!(next ?? "")) delete x.showIf;
            else {
              const [questionId, value] = (next ?? "").split("::");
              x.showIf = { kind: "answer_equals", questionId, value };
            }
          })} options={earlier.flatMap((p) => (p.type === "choice" || p.type === "multi_choice" ? p.options.map((o) => ({ value: `${p.id}::${o}`, label: `${p.label} is "${o}"` })) : p.type === "yes_no" ? [{ value: `${p.id}::true`, label: `${p.label} is yes` }] : [])).map((opt) => ({ value: opt.value, label: opt.label }))} emptyLabel="Always" placeholder="Always" searchable="auto" />
        </Field>
      </div>
    </details>
  );
}

/** What the folded options hold now, so a set campaign or footer is never out of sight without a word. */
function moreWords(b: Props["def"]["behavior"], def: Props["def"]): string {
  return [
    `Office told of requests: ${b.notifyOfficeOnRequest ? "on" : "off"}`,
    `requests acknowledged: ${acknowledges(b) ? "on" : "off"}`,
    `recovery reminders: ${b.offerRecovery ? "on" : "off"}`,
    def.attribution.source || def.attribution.campaign ? `campaign: ${[def.attribution.source, def.attribution.campaign].filter(Boolean).join(" / ")}` : "no campaign",
    def.content.footerNote ? "footer note set" : "no footer note",
  ].join(" · ");
}

/** The policy as the customer meets it: what is paid today, and how the rest is collected. */
function policyWordsFor(policy: BuilderData["settings"]["paymentPolicies"][number]): string {
  return `${policyWords(policy)}.${policy.balanceTerms ? ` The rest: ${policy.balanceTerms.replace(/\.?$/, ".")}` : ""}`;
}

/** Links to the company's own policies, shown before booking. Separate from the agreement, which is signed. */
function PolicyLinks({ def, change }: Pick<Props, "def" | "change">) {
  const policies = def.content.policies ?? [];
  const set = (index: number, patch: Partial<(typeof policies)[number]>) => change((d) => void Object.assign(d.content.policies![index]!, patch));
  return (
    <Disclosure title="Policies to show" summary={policies.length ? policies.map((p) => `${p.label || "Untitled"}${p.acknowledge ? " (must be accepted)" : ""}`).join(" · ") : "None linked"}>
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">Cancellation, satisfaction or privacy pages on your own site. Customers read them before booking; what you publish here is what they are shown.</p>
        {policies.map((p, i) => (
          <div key={p.id} className="space-y-2 rounded-lg border border-border p-3">
            <Field label="Name">
              <TextInput value={p.label} maxLength={LIMITS.policyLabel} placeholder="Cancellation policy" onChange={(e) => set(i, { label: e.target.value })} />
            </Field>
            <Field label="Link">
              <TextInput value={p.url} maxLength={LIMITS.policyUrl} inputMode="url" placeholder="https://example.com/cancellation" onChange={(e) => set(i, { url: e.target.value })} />
            </Field>
            <Toggle label="Customers must accept it to book" checked={p.acknowledge} onChange={(v) => set(i, { acknowledge: v })} />
            <button type="button" onClick={() => change((d) => { d.content.policies!.splice(i, 1); if (!d.content.policies!.length) delete d.content.policies; })} className={buttonVariants({ variant: "ghost", size: "xs" })}>
              <Trash aria-hidden /> Remove
            </button>
          </div>
        ))}
        {policies.length < LIMITS.policies ? (
          <button type="button" onClick={() => change((d) => void (d.content.policies = [...(d.content.policies ?? []), { id: uid("policy"), label: "", url: "", acknowledge: false }]))} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Plus aria-hidden /> Add a policy
          </button>
        ) : null}
      </div>
    </Disclosure>
  );
}

function BehaviorPanel({ def, change, data }: Props) {
  const b = def.behavior;
  const policy = paymentFor(b, data.settings) ?? undefined;
  const missingPolicy = b.mode === "instant" && !policy;
  const provider = data.inherited.paymentProvider === "square" ? "Square" : "Stripe";
  const promotions = data.services.filter((s) => def.services.offered.some((o) => o.serviceKey === s.key)).flatMap((s) => s.promotions.map((p) => ({ ...p, service: s.name })));
  return (
    <Panel title="Booking behavior" description="What finishing this page does. Each rule comes from the company's shared booking rules.">
      <Segmented
        label="When a customer finishes"
        value={b.mode}
        options={[
          { id: "instant", label: "Book instantly" },
          { id: "estimate_request", label: "Ask for an estimate" },
          { id: "walkthrough_request", label: "Ask for a walkthrough" },
        ]}
        onChange={(v) => change((d) => {
          d.behavior.mode = v;
          if (v !== "instant") d.behavior.paymentPolicyId = null;
        })}
      />
      {b.mode === "instant" ? (
        <Field label="Payment when booking" hint={policy ? policyWordsFor(policy) : missingPolicy ? "The policy this form used was removed from the booking rules." : undefined}>
          <Select value={policy?.id ?? ""} onValueChange={(next) => change((d) => void (d.behavior.paymentPolicyId = (next ?? "") || null))} options={data.settings.paymentPolicies.map((p) => ({ value: p.id, label: p.label }))} placeholder="Choose how customers pay" searchable="auto" />
        </Field>
      ) : (
        <p className="text-sm text-muted-foreground">A request doesn&apos;t collect payment. To take a card when customers book, choose &ldquo;Book instantly&rdquo;.</p>
      )}
      {b.mode === "instant" && missingPolicy ? <Notice tone="warning" title="Choose how customers pay">Customers can&apos;t finish booking with a policy that no longer exists. Choose another one, then publish.</Notice> : null}
      {b.mode === "instant" && policy && policy.kind !== "none" ? (
        data.inherited.canPayByCard ? (
          <p className="text-sm text-muted-foreground">
            Paid through your {provider} account{data.inherited.stripeTestMode ? ", in test mode: no real money moves" : ""}. The preview only simulates it: use your published form to see the real checkout.
          </p>
        ) : (
          <Notice tone="warning" title={`${provider} isn't ready to take payments`}>This page can&apos;t be published with a payment until {provider} is set up in Revenue.</Notice>
        )
      ) : null}
      <Inherited title="Deposits and payment policies live in the booking rules" href={RULES} label="Open booking rules">
        {data.settings.paymentPolicies.length} polic{data.settings.paymentPolicies.length === 1 ? "y" : "ies"} defined.
      </Inherited>
      <Field label="Agreement to sign" hint="An approved customer template from Company Agreements, filled with each booking's facts.">
        <Select value={b.agreementId ?? ""} onValueChange={(next) => change((d) => void (d.behavior.agreementId = (next ?? "") || null))} options={data.settings.agreements.map((a) => ({ value: a.id, label: a.label }))} emptyLabel="None" placeholder="None" searchable="auto" />
      </Field>
      <PolicyLinks def={def} change={change} />
      <Segmented label="Property details are taken" value={b.detailsTiming} options={[{ id: "after_payment", label: "After payment" }, { id: "before_payment", label: "Before payment" }]} onChange={(v) => change((d) => void (d.behavior.detailsTiming = v))} />
      {b.detailsTiming === "after_payment" ? <Notice tone="info" title="Paid bookings wait for their details">A visit is created only once the customer adds them. Until then the booking shows as &ldquo;payment received, details incomplete&rdquo;.</Notice> : null}
      <Field label="Apply a promotion" hint="Only approved promotions on the offered services, inside their dates.">
        <Select value={b.promotionId ?? ""} onValueChange={(next) => change((d) => void (d.behavior.promotionId = (next ?? "") || null))} options={promotions.map((p) => ({ value: p.id, label: `${p.label} (${p.service})${p.approved ? "" : " — not approved"}`, disabled: !p.approved }))} emptyLabel="None" placeholder="None" searchable="auto" />
      </Field>
      <Inherited title="Hours, notice, horizon and holds" href={RULES} label="Open booking rules">
        {data.inherited.hours.length ? `${data.inherited.hours.length} booking windows set in Company profile.` : "No booking hours set: Monday to Saturday, 8 AM to 6 PM."} Notice {data.settings.scheduling.noticeHours}h · up to {data.settings.scheduling.horizonDays} days ahead · held {data.settings.scheduling.holdMinutes} min.
      </Inherited>
      <Disclosure title="More options" summary={moreWords(b, def)}>
        <div className="grid gap-4">
          <Toggle
            label="Tell the office about each request"
            description="By email, to people whose notification settings include new booking requests. A to-do is made in Sales either way."
            checked={b.notifyOfficeOnRequest}
            onChange={(v) =>
              change((d) => {
                // One switch used to do both. A form that never chose keeps what its customers get today when the office's changes.
                d.behavior.acknowledgeCustomer ??= acknowledges(d.behavior);
                d.behavior.notifyOfficeOnRequest = v;
              })
            }
          />
          <Toggle label="Acknowledge each request to the customer" description="An email that says you have their request, with a private link to it. It never says the visit is booked." checked={acknowledges(b)} onChange={(v) => change((d) => void (d.behavior.acknowledgeCustomer = v))} />
          <Toggle label="Allow recovery reminders" description="A person can send a customer who stopped part-way a link to finish. It goes by itself only when an Owner turns on Unfinished booking in Settings › Notifications." checked={b.offerRecovery} onChange={(v) => change((d) => void (d.behavior.offerRecovery = v))} />
          <Field label="Campaign source" hint="Added to every booking this page starts, for attribution. No personal information.">
            <TextInput value={def.attribution.source} maxLength={60} onChange={(e) => change((d) => void (d.attribution.source = e.target.value))} />
          </Field>
          <Field label="Campaign name">
            <TextInput value={def.attribution.campaign} maxLength={80} onChange={(e) => change((d) => void (d.attribution.campaign = e.target.value))} />
          </Field>
          <Text label="Footer note" value={def.content.footerNote} max={LIMITS.footer} area onChange={(v) => change((d) => void (d.content.footerNote = v))} />
        </div>
      </Disclosure>
    </Panel>
  );
}

function PaymentPanel(props: Props) {
  return (
    <div className="space-y-6">
      <BehaviorPanel {...props} />
    </div>
  );
}

/** Picks the panel for what is selected. */
export function Inspector(props: Props) {
  const { selected } = props;
  if (selected === "theme") return <ThemePanel {...props} />;
  if (selected === "header") return <HeaderPanel {...props} />;
  if (selected === "services") return <ServicesPanel {...props} />;
  if (selected.startsWith("pair:")) return <Panel title="Two-visit offer"><PairPanel {...props} pairId={selected.slice(5)} /></Panel>;
  if (selected.startsWith("service:")) return <ServiceCardPanel {...props} serviceKey={selected.slice(8)} />;
  if (selected.startsWith("copy:")) return <StepPanel {...props} step={selected.slice(5) as StepId} />;
  if (selected === "section:comparison") return <ComparisonPanel {...props} />;
  if (selected === "section:trust") return <ListPanel {...props} kind="trust" />;
  if (selected === "section:faq") return <ListPanel {...props} kind="faqs" />;
  if (selected === "section:next_steps") return <ListPanel {...props} kind="nextSteps" />;
  if (selected === "section:promo_banner") return <SimpleTextPanel {...props} which="promo" />;
  if (selected === "section:included") return <Notice tone="info" title="What's included">This block lists the chosen service&apos;s included scope from Services.</Notice>;
  if (selected === "content:outOfArea") return <SimpleTextPanel {...props} which="outOfArea" />;
  if (selected === "content:request") return <SimpleTextPanel {...props} which="request" />;
  if (selected === "sizes") return <SizesPanel {...props} />;
  if (selected === "questions") return <QuestionsPanel {...props} />;
  if (selected === "behavior" || selected === "payment" || selected === "agreement" || selected === "schedule") return <PaymentPanel {...props} />;
  return <Notice tone="info" title="Select something">Click a part of the preview, or choose from the list on the left.</Notice>;
}

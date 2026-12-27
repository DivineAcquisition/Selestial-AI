"use client";

/**
 * Prospector's strategy, as one form both onboarding and Adjust strategy use. Onboarding shows the essentials only:
 * who to approach, how Prospector works, what it may offer and claim, who signs the emails and what it may spend.
 * Adjust strategy adds the rest (`full`): the people to reach, the pace, the area's exclusions, account size and
 * the data sources, each with its honest state.
 *
 * What the company's records filled in is marked as such; nothing here is a fact Prospector invented.
 */
import Link from "next/link";
import { createContext, useContext } from "react";

import type { Id } from "../../../../convex/_generated/dataModel";
import { CEILINGS, DEFAULTS, ROLE_WORDS, ROLES, type Role } from "../../../../convex/lib/prospector/spec";
import { Field, TextInput } from "@/components/app/form";
import { Badge } from "@/components/ui/badge";
import { StoredNumberField } from "@/components/ui/fields/number";
import { CheckboxRow, ChoiceChips, FieldSource, SelectionCards, SwitchRow } from "@/components/ui/selection";

import { Note, type Onboarding } from "./shared";

export type Limits = { monthlyCreditCap: number; firstBatch: number; dailyNew: number; dailyNewAfterRamp: number; followUps: number; followUpDays: number[]; coolDownDays: number; sendStartHour: number; sendEndHour: number };

export type StrategyDraft = {
  mode: "focused" | "broader";
  targets: string[];
  customSegments: { key: string; label: string; keywords: string[] }[];
  roles: Role[];
  serviceIds: Id<"services">[];
  claims: string[];
  excludedPostalCodes: string[];
  minEmployees: number | null;
  maxEmployees: number | null;
  limits: Limits;
  senderName: string;
  postalAddress: string;
  sources: { hunter: boolean; apollo: boolean; dataAxle: boolean };
};

const DEFAULT_LIMITS: Limits = {
  monthlyCreditCap: DEFAULTS.monthlyCreditCap,
  firstBatch: DEFAULTS.firstBatch,
  dailyNew: DEFAULTS.dailyNew,
  dailyNewAfterRamp: DEFAULTS.dailyNewAfterRamp,
  followUps: DEFAULTS.followUps,
  followUpDays: [...DEFAULTS.followUpDays],
  coolDownDays: DEFAULTS.coolDownDays,
  sendStartHour: DEFAULTS.sendStartHour,
  sendEndHour: DEFAULTS.sendEndHour,
};

/** What the form starts from: what is saved, or else what the company's records suggest. */
export function draftFrom(onboarding: Onboarding): StrategyDraft {
  const saved = onboarding.settings;
  if (saved) {
    return {
      mode: saved.mode,
      targets: [...saved.targets],
      customSegments: saved.customSegments.map((row) => ({ ...row, keywords: [...row.keywords] })),
      roles: [...saved.roles],
      serviceIds: [...saved.serviceIds],
      claims: [...saved.claims],
      excludedPostalCodes: [...saved.excludedPostalCodes],
      minEmployees: saved.minEmployees,
      maxEmployees: saved.maxEmployees,
      limits: { ...saved.limits, followUpDays: [...saved.limits.followUpDays] },
      senderName: saved.senderName,
      postalAddress: saved.postalAddress,
      sources: { ...saved.sources },
    };
  }
  const s = onboarding.suggestions;
  return {
    mode: "focused",
    targets: [...s.targets],
    customSegments: [],
    roles: [],
    serviceIds: s.services.filter((row) => row.commercial).map((row) => row.id),
    claims: [],
    excludedPostalCodes: [],
    minEmployees: null,
    maxEmployees: null,
    limits: { ...DEFAULT_LIMITS, followUpDays: [...DEFAULT_LIMITS.followUpDays] },
    senderName: s.senderName ?? "",
    postalAddress: s.postalAddress ?? "",
    // Selestial provides every source (decision 10); each is used only once it can be, and each can be turned off.
    sources: { hunter: true, apollo: true, dataAxle: true },
  };
}

/** The form's values as the server's arguments. */
export function argsOf(draft: StrategyDraft) {
  return {
    mode: draft.mode,
    targets: draft.targets,
    customSegments: draft.customSegments,
    roles: draft.roles,
    serviceIds: draft.serviceIds,
    claims: draft.claims,
    excludedPostalCodes: draft.excludedPostalCodes,
    ...(draft.minEmployees ? { minEmployees: draft.minEmployees } : {}),
    ...(draft.maxEmployees ? { maxEmployees: draft.maxEmployees } : {}),
    limits: draft.limits,
    senderName: draft.senderName,
    postalAddress: draft.postalAddress,
    sources: draft.sources,
  };
}

const toggle = <T,>(list: readonly T[], item: T, on: boolean): T[] => (on ? [...new Set([...list, item])] : list.filter((x) => x !== item));

const hourWords = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12}${hour < 12 ? "am" : "pm"}`;

/** The parts of the strategy. The Playbook opens a few at a time; onboarding shows them in order. */
export type StrategyPart = "targets" | "mode" | "offer" | "signature" | "spend" | "roles" | "pace" | "followups" | "area" | "size" | "sources";
const Shown = createContext<readonly StrategyPart[] | null>(null);

function Section({ part, title, lead, children }: { part: StrategyPart; title: string; lead?: string; children: React.ReactNode }) {
  const shown = useContext(Shown);
  if (shown && !shown.includes(part)) return null;
  return (
    <section className="grid gap-3">
      <div>
        <h2 className="text-sm font-semibold text-strong">{title}</h2>
        {lead ? <p className="mt-0.5 text-sm text-muted-foreground">{lead}</p> : null}
      </div>
      {children}
    </section>
  );
}

const FROM_RECORDS = { kind: "onboarding" as const, label: "From your company's records" };

export type ProviderView = Onboarding["providers"][number];

export function StrategyFields({
  onboarding,
  draft,
  onChange,
  full = false,
  readOnly = false,
  sourceAction,
  parts,
}: {
  onboarding: Onboarding;
  draft: StrategyDraft;
  onChange: (next: StrategyDraft) => void;
  full?: boolean;
  readOnly?: boolean;
  /** A control beside a source: connecting or disconnecting the company's own account. */
  sourceAction?: (view: ProviderView) => React.ReactNode;
  /** Only these parts, for a Playbook section. Leave out for all of them. */
  parts?: readonly StrategyPart[];
}) {
  const s = onboarding.suggestions;
  const suggested = new Set<string>(s.targets);
  const set = (patch: Partial<StrategyDraft>) => onChange({ ...draft, ...patch });
  const setLimits = (patch: Partial<Limits>) => onChange({ ...draft, limits: { ...draft.limits, ...patch } });
  const segments = [
    ...onboarding.segments.map((row) => ({ value: row.key as string, label: row.label, description: suggested.has(row.key) ? `${row.blurb} Suggested by your published services.` : row.blurb })),
    ...draft.customSegments.map((row) => ({ value: `custom:${row.key}`, label: row.label, description: `Your own industry: ${row.keywords.join(", ") || "no keywords yet"}.` })),
  ];
  const providers = onboarding.providers;

  return (
    <Shown.Provider value={parts ?? null}>
    <div className="grid gap-7">
      <Section part="targets" title="Who to approach" lead="The kinds of business Prospector researches inside your service area. Choose the ones you want; the marked ones match services you already publish.">
        <SelectionCards type="multiple" columns={2} options={segments} value={draft.targets} onValueChange={(targets) => set({ targets })} readOnly={readOnly} aria-label="Industries to approach" />
        <p className="text-xs text-muted-foreground">{s.area.words}</p>
      </Section>

      <Section part="mode" title="How Prospector works" lead="Both modes check fit, verify every address and honour every opt-out the same way. They differ in depth and in who approves the first email.">
        <SelectionCards
          type="single"
          columns={2}
          options={onboarding.modes.map((row) => ({ value: row.key, label: row.label, description: row.summary }))}
          value={draft.mode}
          onValueChange={(mode) => set({ mode })}
          readOnly={readOnly}
          aria-label="How Prospector works"
        />
      </Section>

      <Section part="offer" title="What it may offer" lead="Prospector offers only the published services you choose here, and makes only the claims you have confirmed.">
        {s.services.length ? (
          <div className="grid gap-2">
            {s.services.map((service) => {
              const on = draft.serviceIds.includes(service.id);
              return (
                <CheckboxRow
                  key={service.id}
                  bordered
                  checked={on}
                  readOnly={readOnly}
                  disabled={!service.commercial && !on}
                  onCheckedChange={(checked) => set({ serviceIds: toggle(draft.serviceIds, service.id, checked) })}
                  title={service.name}
                  description={service.commercial ? "A published commercial service." : "A residential service. Prospector approaches businesses, so it isn't offered."}
                />
              );
            })}
          </div>
        ) : (
          <Note tone="warning" action={<Link className="text-sm font-medium text-brand-300 hover:underline" href="/app/services">Open Services</Link>}>
            You have no published services yet. Prospector offers only what you publish.
          </Note>
        )}
        {s.claims.length ? (
          <div className="grid gap-2">
            <p className="text-xs font-medium text-muted-foreground">Claims emails may make</p>
            {s.claims.map((claim) => (
              <CheckboxRow key={claim.id} checked={draft.claims.includes(claim.id)} readOnly={readOnly} onCheckedChange={(checked) => set({ claims: toggle(draft.claims, claim.id, checked) })} title={claim.text} description="Confirmed in Marketing's Playbook." />
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            No claims are confirmed yet, so emails make none (no &ldquo;insured&rdquo;, no &ldquo;green&rdquo;). Claims are confirmed in{" "}
            <Link className="text-brand-300 hover:underline" href="/app/agents/marketing/setup">
              Marketing&apos;s Playbook
            </Link>
            .
          </p>
        )}
      </Section>

      <Section part="signature" title="Who signs the emails" lead="Every prospecting email carries your business name and a postal address, as the law asks of commercial email.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name" required aside={s.from.includes("senderName") && draft.senderName === (s.senderName ?? "") ? <FieldSource source={FROM_RECORDS} /> : undefined}>
            <TextInput value={draft.senderName} onChange={(e) => set({ senderName: e.target.value })} readOnly={readOnly} maxLength={80} autoComplete="organization" />
          </Field>
          <Field label="Postal address" required aside={s.from.includes("postalAddress") && draft.postalAddress === (s.postalAddress ?? "") ? <FieldSource source={FROM_RECORDS} /> : undefined}>
            <TextInput value={draft.postalAddress} onChange={(e) => set({ postalAddress: e.target.value })} readOnly={readOnly} maxLength={200} autoComplete="street-address" />
          </Field>
        </div>
      </Section>

      <Section part="spend" title="What it may spend" lead="Research, contact lookups and email verification use Selestial Credits. Prospector stops at this limit each month and says so; searches on your own connected accounts don't count against it.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Monthly credit limit" hint={`Up to ${CEILINGS.monthlyCreditCap.toLocaleString()}. 0 means it uses no credits, only your lists and your own accounts.`}>
            <StoredNumberField number={draft.limits.monthlyCreditCap} onNumber={(n) => setLimits({ monthlyCreditCap: n ?? 0 })} min={0} max={CEILINGS.monthlyCreditCap} step={50} readOnly={readOnly} suffix="credits" aria-label="Monthly credit limit" />
          </Field>
          <Field label="First research batch" hint={`From 5 to ${CEILINGS.firstBatch} businesses. Each “Find more” is one batch of this size.`}>
            <StoredNumberField number={draft.limits.firstBatch} onNumber={(n) => setLimits({ firstBatch: n ?? DEFAULTS.firstBatch })} min={5} max={CEILINGS.firstBatch} step={5} readOnly={readOnly} suffix="businesses" aria-label="First research batch" />
          </Field>
        </div>
      </Section>

      {full ? (
        <>
          <Section part="roles" title="Who to write to" lead="The roles Prospector looks for first. Leave them all off and it chooses by industry: the facilities or office manager, or a property's management company.">
            <ChoiceChips options={ROLES.filter((role) => role !== "other").map((role) => ({ value: role, label: ROLE_WORDS[role] }))} value={draft.roles} onValueChange={(roles) => set({ roles })} disabled={readOnly} aria-label="Roles to reach" />
          </Section>

          <Section part="pace" title="Pace" lead="New businesses per weekday per mailbox. The higher number applies once the mailbox has two clean weeks. Emails go on weekdays, in the recipient's own time zone.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="New businesses a day">
                <StoredNumberField number={draft.limits.dailyNew} onNumber={(n) => setLimits({ dailyNew: n ?? DEFAULTS.dailyNew })} min={1} max={CEILINGS.dailyNew} readOnly={readOnly} stepper aria-label="New businesses a day" />
              </Field>
              <Field label="After two clean weeks">
                <StoredNumberField number={draft.limits.dailyNewAfterRamp} onNumber={(n) => setLimits({ dailyNewAfterRamp: n ?? DEFAULTS.dailyNewAfterRamp })} min={1} max={CEILINGS.dailyNew} readOnly={readOnly} stepper aria-label="New businesses a day after two clean weeks" />
              </Field>
              <Field label="Earliest send" hint={hourWords(draft.limits.sendStartHour)}>
                <StoredNumberField number={draft.limits.sendStartHour} onNumber={(n) => setLimits({ sendStartHour: n ?? DEFAULTS.sendStartHour })} min={6} max={20} readOnly={readOnly} stepper suffix=":00" aria-label="Earliest sending hour" />
              </Field>
              <Field label="Latest send" hint={hourWords(draft.limits.sendEndHour)}>
                <StoredNumberField number={draft.limits.sendEndHour} onNumber={(n) => setLimits({ sendEndHour: n ?? DEFAULTS.sendEndHour })} min={7} max={21} readOnly={readOnly} stepper suffix=":00" aria-label="Latest sending hour" />
              </Field>
            </div>
          </Section>

          <Section part="followups" title="Follow-ups" lead="Sent only if nobody has replied. Any reply, from anyone at the business, stops them.">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Follow-ups">
                <StoredNumberField
                  number={draft.limits.followUps}
                  onNumber={(n) => {
                    const count = Math.max(0, Math.min(CEILINGS.followUps, n ?? 0));
                    const days = [...draft.limits.followUpDays];
                    while (days.length < count) days.push(Math.min(CEILINGS.followUpDay, (days.at(-1) ?? 0) + 4));
                    setLimits({ followUps: count, followUpDays: days.slice(0, count) });
                  }}
                  min={0}
                  max={CEILINGS.followUps}
                  readOnly={readOnly}
                  stepper
                  aria-label="Number of follow-ups"
                />
              </Field>
              {draft.limits.followUpDays.map((days, index) => (
                <Field key={index} label={`Follow-up ${index + 1}`} hint="Business days after the previous email.">
                  <StoredNumberField
                    number={days}
                    onNumber={(n) => setLimits({ followUpDays: draft.limits.followUpDays.map((d, i) => (i === index ? (n ?? d) : d)) })}
                    min={1}
                    max={CEILINGS.followUpDay}
                    readOnly={readOnly}
                    suffix="days"
                    aria-label={`Follow-up ${index + 1} wait in business days`}
                  />
                </Field>
              ))}
            </div>
            <Field label="Cool-down" hint="How long a business that didn't answer is left alone before Prospector may write to it again. Your own calls and visits can follow its last email for two weeks.">
              <StoredNumberField number={draft.limits.coolDownDays} onNumber={(n) => setLimits({ coolDownDays: n ?? DEFAULTS.coolDownDays })} min={CEILINGS.coolDownDaysMin} max={CEILINGS.coolDownDaysMax} readOnly={readOnly} suffix="days" aria-label="Cool-down in days" className="sm:max-w-56" />
            </Field>
          </Section>

          <Section part="area" title="Area" lead="Prospector already stays inside your service area. Leave out ZIP codes inside it.">
            <Field label="ZIP codes to leave out" hint="Separate them with commas or spaces.">
              <TextInput
                defaultValue={draft.excludedPostalCodes.join(", ")}
                onBlur={(e) => set({ excludedPostalCodes: [...new Set(e.target.value.split(/[\s,;]+/).map((z) => z.replace(/[^0-9]/g, "").slice(0, 5)).filter((z) => z.length === 5))] })}
                readOnly={readOnly}
                inputMode="numeric"
                placeholder="78701, 78702"
              />
            </Field>
          </Section>

          <Section part="size" title="Size" lead="Limit the size of business it approaches. One whose size isn't known is never left out for it.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Smallest business" hint="Employees. Leave blank for no limit.">
                <StoredNumberField number={draft.minEmployees} onNumber={(n) => set({ minEmployees: n && n > 0 ? n : null })} min={1} max={100000} readOnly={readOnly} suffix="employees" aria-label="Smallest business, in employees" />
              </Field>
              <Field label="Largest business" hint="Employees. Leave blank for no limit.">
                <StoredNumberField number={draft.maxEmployees} onNumber={(n) => set({ maxEmployees: n && n > 0 ? n : null })} min={1} max={100000} readOnly={readOnly} suffix="employees" aria-label="Largest business, in employees" />
              </Field>
            </div>
          </Section>

          <Section part="sources" title="Where it finds businesses" lead="Your own uploaded lists always work and cost nothing. Each source below says plainly whether it can be used today.">
            <div className="grid gap-3">
              {providers.map((view) => {
                const key = view.provider === "data_axle" ? "dataAxle" : (view.provider as "hunter" | "apollo");
                const ready = view.state === "available" || view.state === "connected";
                return (
                  <div key={view.provider} className="rounded-xl border border-border bg-background/60 px-3.5 py-3">
                    <SwitchRow
                      title={
                        <span className="flex flex-wrap items-center gap-2">
                          {view.name}
                          <Badge size="sm" variant={ready ? "success" : view.state === "not_configured" ? "outline" : "warning"}>
                            {view.stateWords}
                          </Badge>
                        </span>
                      }
                      description={`${view.words} ${view.funding === "company" ? "Uses your own account." : "Uses Selestial Credits."}`}
                      checked={draft.sources[key]}
                      onChange={(on) => set({ sources: { ...draft.sources, [key]: on } })}
                      disabled={readOnly || (!ready && !draft.sources[key])}
                    />
                    {sourceAction ? sourceAction(view) : null}
                  </div>
                );
              })}
            </div>
          </Section>
        </>
      ) : null}
    </div>
    </Shown.Provider>
  );
}

"use client";

/**
 * Prospector's strategy, as one form both onboarding and its Playbook use, a few parts at a time (`parts`). What decides the most
 * is drawn: the kinds of business as buildings, the pace as three numbers. Everything else is one line that says what it is set
 * to, and opens to change it, with its explanation inside. Onboarding shows the essentials only.
 *
 * What the company's records filled in is marked as such; nothing here is a fact Prospector invented.
 */
import Link from "next/link";
import { useId, useState } from "react";

import type { Id } from "../../../../convex/_generated/dataModel";
import { CEILINGS, DEFAULTS, ROLE_WORDS, ROLES, type Role } from "../../../../convex/lib/prospector/spec";
import { Field, TextInput } from "@/components/app/form";
import { Check, ChevronRight, Plus } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { StoredNumberField } from "@/components/ui/fields/number";
import { CheckboxRow, ChoiceChips, FieldSource, SelectionCards, SwitchRow } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

import { BuildingScene } from "./look";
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

/** The parts of the strategy. The Playbook opens a few at a time; onboarding shows the essentials. */
export type StrategyPart = "targets" | "mode" | "offer" | "signature" | "spend" | "roles" | "pace" | "followups" | "area" | "size" | "sources";

const quiet = "text-sm text-muted-foreground";

/** One setting as a line: what it is and what it is set to. Pressing it opens the control, with what it means. */
function Setting({ title, value, needed, open, hint, children }: { title: string; value: React.ReactNode; needed?: boolean; open?: boolean; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <details open={open || needed || undefined} className="group/setting border-t border-border first:border-t-0">
      <summary className="flex min-h-15 cursor-pointer list-none items-center gap-3 px-4 py-3 transition-colors hover:bg-state-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="shrink-0 text-base font-semibold tracking-[-0.015em] text-strong">{title}</span>
        <span className={cn("min-w-0 flex-1 truncate text-right text-sm", needed ? "font-semibold text-warning-foreground" : "text-muted-foreground")}>{needed ? "Needed" : value}</span>
        <ChevronRight className="size-4.5 shrink-0 text-muted-foreground transition-transform group-open/setting:rotate-90 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="grid gap-4 px-4 pt-1 pb-5 sm:px-5">
        {hint ? <p className={quiet}>{hint}</p> : null}
        {children}
      </div>
    </details>
  );
}

/** One of the numbers that decide the pace, with what it comes to under it. */
function Dial({ label, note, children }: { label: string; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 content-start gap-2 rounded-[1.35rem] border border-border bg-card p-4 shadow-(--elevation-xs)">
      <p className="text-base font-semibold tracking-[-0.015em] text-strong">{label}</p>
      {children}
      {note ? <div className={quiet}>{note}</div> : null}
    </div>
  );
}

type Segment = { value: string; label: string; what: string; suggested: boolean };

/** The kinds of business, as buildings. The chosen ones show; the rest are one press away. */
function Kinds({ segments, value, onChange, readOnly }: { segments: Segment[]; value: string[]; onChange: (next: string[]) => void; readOnly: boolean }) {
  // One that is taken off stays where it was, so it can be put back. With none chosen there is nothing to show but all of them.
  const [first] = useState(value);
  const [all, setAll] = useState(value.length === 0);
  const id = useId();
  const kept = segments.filter((row) => first.includes(row.value) || value.includes(row.value));
  const rest = segments.length - kept.length;
  const shown = all ? segments : kept;
  return (
    <div className="grid gap-3">
      <div id={id} role="group" aria-label="Kinds of business to approach" className="grid grid-cols-2 gap-3 @xl/main:grid-cols-3 @3xl/main:grid-cols-4 @5xl/main:grid-cols-6">
        {shown.map((row) => {
          const on = value.includes(row.value);
          return (
            <button
              key={row.value}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={readOnly}
              onClick={() => onChange(toggle(value, row.value, !on))}
              className={cn(
                "relative grid min-w-0 overflow-hidden rounded-[1.35rem] border bg-card text-left transition-[border-color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-default motion-reduce:transition-none",
                on ? "border-brand-500 ring-1 ring-brand-500" : "border-border opacity-65 enabled:hover:opacity-100",
              )}
            >
              <BuildingScene target={row.value} className="h-20" />
              <span aria-hidden className={cn("absolute top-2 right-2 grid size-6 place-items-center rounded-full", on ? "bg-brand-500 text-white" : "bg-white/85 ring-1 ring-black/10")}>
                {on ? <Check className="size-3.5" /> : null}
              </span>
              <span className="px-3 py-2.5 text-sm leading-tight font-semibold text-strong">{row.label}</span>
            </button>
          );
        })}
      </div>
      {rest && (!readOnly || all) ? (
        <button type="button" aria-expanded={all} aria-controls={id} onClick={() => setAll(!all)} className="inline-flex min-h-10 items-center gap-1.5 justify-self-start rounded-lg text-sm font-semibold text-brand-300 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
          {all ? "Show only the ones chosen" : <><Plus className="size-4" aria-hidden /> {rest} more kinds</>}
        </button>
      ) : null}
    </div>
  );
}

const FROM_RECORDS = { kind: "onboarding" as const, label: "From your company's records" };

export type ProviderView = Onboarding["providers"][number];

export function StrategyFields({
  onboarding,
  draft,
  onChange,
  readOnly = false,
  sourceAction,
  parts,
  open = [],
  used,
}: {
  onboarding: Onboarding;
  draft: StrategyDraft;
  onChange: (next: StrategyDraft) => void;
  readOnly?: boolean;
  /** A control beside a source: connecting or disconnecting the company's own account. */
  sourceAction?: (view: ProviderView) => React.ReactNode;
  parts: readonly StrategyPart[];
  /** The lines that start open, where there is little else to see. */
  open?: readonly StrategyPart[];
  /** What this month's credits have gone to so far, under their limit. */
  used?: React.ReactNode;
}) {
  const s = onboarding.suggestions;
  const suggested = new Set<string>(s.targets);
  const has = (part: StrategyPart) => parts.includes(part);
  const set = (patch: Partial<StrategyDraft>) => onChange({ ...draft, ...patch });
  const setLimits = (patch: Partial<Limits>) => onChange({ ...draft, limits: { ...draft.limits, ...patch } });
  const { limits } = draft;
  const segments: Segment[] = [
    ...onboarding.segments.map((row) => ({ value: row.key as string, label: row.label, what: row.blurb, suggested: suggested.has(row.key) })),
    ...draft.customSegments.map((row) => ({ value: `custom:${row.key}`, label: row.label, what: `Your own: ${row.keywords.join(", ") || "no keywords yet"}.`, suggested: false })),
  ];
  const offered = s.services.filter((row) => draft.serviceIds.includes(row.id));
  // A home service can't be offered to a business. One chosen earlier still shows, so it can be taken off.
  const choices = s.services.filter((row) => row.commercial || draft.serviceIds.includes(row.id));
  const homes = s.services.filter((row) => !choices.includes(row));
  const mode = onboarding.modes.find((row) => row.key === draft.mode);
  const waits = limits.followUpDays.join(", then ");
  const size = draft.minEmployees && draft.maxEmployees ? `${draft.minEmployees.toLocaleString()} to ${draft.maxEmployees.toLocaleString()} people` : draft.minEmployees ? `${draft.minEmployees.toLocaleString()} people or more` : draft.maxEmployees ? `Up to ${draft.maxEmployees.toLocaleString()} people` : "Any size";
  const credits = <StoredNumberField number={limits.monthlyCreditCap} onNumber={(n) => setLimits({ monthlyCreditCap: n ?? 0 })} min={0} max={CEILINGS.monthlyCreditCap} step={50} readOnly={readOnly} suffix="credits" aria-label="Monthly credit limit" />;
  const batch = (
    <Field label="First research batch" hint={`From 5 to ${CEILINGS.firstBatch}. Each “Find more” is one batch.`}>
      <StoredNumberField number={limits.firstBatch} onNumber={(n) => setLimits({ firstBatch: n ?? DEFAULTS.firstBatch })} min={5} max={CEILINGS.firstBatch} step={5} readOnly={readOnly} suffix="businesses" aria-label="First research batch" />
    </Field>
  );
  const lines = parts.some((part) => part !== "targets" && part !== "sources");

  return (
    <div className="grid gap-5">
      {has("targets") ? <Kinds segments={segments} value={draft.targets} onChange={(targets) => set({ targets })} readOnly={readOnly} /> : null}

      {has("pace") ? (
        <div className="grid gap-3 @2xl/main:grid-cols-3">
          <Dial label="New businesses a day" note={`${limits.dailyNewAfterRamp} a day after two clean weeks`}>
            <StoredNumberField number={limits.dailyNew} onNumber={(n) => setLimits({ dailyNew: n ?? DEFAULTS.dailyNew })} min={1} max={CEILINGS.dailyNew} readOnly={readOnly} stepper aria-label="New businesses a day" />
          </Dial>
          <Dial label="Follow-ups" note={limits.followUps ? "Only if nobody has replied" : "One email, and no more"}>
            <StoredNumberField
              number={limits.followUps}
              onNumber={(n) => {
                const count = Math.max(0, Math.min(CEILINGS.followUps, n ?? 0));
                const days = [...limits.followUpDays];
                while (days.length < count) days.push(Math.min(CEILINGS.followUpDay, (days.at(-1) ?? 0) + 4));
                setLimits({ followUps: count, followUpDays: days.slice(0, count) });
              }}
              min={0}
              max={CEILINGS.followUps}
              readOnly={readOnly}
              stepper
              aria-label="Number of follow-ups"
            />
          </Dial>
          <Dial label="Credits a month" note={used ?? "It stops at this limit and says so"}>
            {credits}
          </Dial>
        </div>
      ) : null}

      {lines ? (
        <div className="overflow-hidden rounded-[1.35rem] border border-border bg-card shadow-(--elevation-xs)">
          {has("targets") ? (
            <Setting title="What each kind means" value={`${segments.filter((row) => row.suggested).length || "None"} fit your services`}>
              <ul className="grid gap-x-6 gap-y-2.5 text-sm @2xl/main:grid-cols-2">
                {segments.map((row) => (
                  <li key={row.value}>
                    <span className="font-semibold text-strong">{row.label}.</span> <span className="text-muted-foreground">{row.what}{row.suggested ? " Fits a service you publish." : ""}</span>
                  </li>
                ))}
              </ul>
            </Setting>
          ) : null}

          {has("roles") ? (
            <Setting title="Who to write to" value={draft.roles.length ? draft.roles.map((role) => ROLE_WORDS[role]).join(", ") : "Chosen by industry"} hint="These are looked for first. With none chosen, it is the facilities or office manager, or the property's management company.">
              <ChoiceChips options={ROLES.filter((role) => role !== "other").map((role) => ({ value: role, label: ROLE_WORDS[role] }))} value={draft.roles} onValueChange={(roles) => set({ roles })} disabled={readOnly} aria-label="Roles to reach" />
            </Setting>
          ) : null}

          {has("area") ? (
            <Setting title="Area" value={draft.excludedPostalCodes.length ? `Your service area, less ${draft.excludedPostalCodes.length} ZIP ${draft.excludedPostalCodes.length === 1 ? "code" : "codes"}` : "All of your service area"} hint={s.area.words}>
              <Field label="ZIP codes to leave out" hint="Separate them with commas or spaces.">
                <TextInput
                  defaultValue={draft.excludedPostalCodes.join(", ")}
                  onBlur={(e) => set({ excludedPostalCodes: [...new Set(e.target.value.split(/[\s,;]+/).map((z) => z.replace(/[^0-9]/g, "").slice(0, 5)).filter((z) => z.length === 5))] })}
                  readOnly={readOnly}
                  inputMode="numeric"
                  placeholder="78701, 78702"
                />
              </Field>
            </Setting>
          ) : null}

          {has("size") ? (
            <Setting title="Size" value={size} hint="Leave a side blank for no limit. A business whose size isn't known is never left out for it.">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Smallest business">
                  <StoredNumberField number={draft.minEmployees} onNumber={(n) => set({ minEmployees: n && n > 0 ? n : null })} min={1} max={100000} readOnly={readOnly} suffix="employees" aria-label="Smallest business, in employees" />
                </Field>
                <Field label="Largest business">
                  <StoredNumberField number={draft.maxEmployees} onNumber={(n) => set({ maxEmployees: n && n > 0 ? n : null })} min={1} max={100000} readOnly={readOnly} suffix="employees" aria-label="Largest business, in employees" />
                </Field>
              </div>
            </Setting>
          ) : null}

          {has("offer") ? (
            <>
              <Setting title="What it may offer" value={offered.map((row) => row.name).join(", ")} needed={!offered.length} open={open.includes("offer")}>
                {choices.length ? (
                  <div className="grid gap-2">
                    {choices.map((service) => (
                      <CheckboxRow key={service.id} bordered checked={draft.serviceIds.includes(service.id)} readOnly={readOnly} onCheckedChange={(checked) => set({ serviceIds: toggle(draft.serviceIds, service.id, checked) })} title={service.name} description={service.commercial ? undefined : "For homes, so it isn't offered to a business."} />
                    ))}
                  </div>
                ) : (
                  <Note tone="warning" action={<Link className="text-sm font-medium text-brand-300 hover:underline" href="/app/services">Open Services</Link>}>
                    You have no published service for businesses yet. Prospector offers only what you publish.
                  </Note>
                )}
                {homes.length ? <p className={quiet}>Not offered, because {homes.length === 1 ? "it is" : "they are"} for homes: {homes.map((row) => row.name).join(", ")}.</p> : null}
              </Setting>
              <Setting title="What it may claim" value={draft.claims.length ? `${draft.claims.length} ${draft.claims.length === 1 ? "claim" : "claims"}` : "Nothing yet"} open={open.includes("offer") && s.claims.length > 0}>
                {s.claims.length ? (
                  <div className="grid gap-2">
                    {s.claims.map((claim) => (
                      <CheckboxRow key={claim.id} checked={draft.claims.includes(claim.id)} readOnly={readOnly} onCheckedChange={(checked) => set({ claims: toggle(draft.claims, claim.id, checked) })} title={claim.text} />
                    ))}
                  </div>
                ) : null}
                <p className={quiet}>
                  {s.claims.length ? "Each was confirmed in " : "Emails say nothing like “insured” or “green” until you confirm it in "}
                  <Link className="font-medium text-brand-300 hover:underline" href="/app/agents/marketing/setup">
                    Marketing&apos;s Playbook
                  </Link>
                  .
                </p>
              </Setting>
            </>
          ) : null}

          {has("signature") ? (
            <Setting title="Signed by" value={draft.senderName} needed={!draft.senderName.trim() || !draft.postalAddress.trim()} hint="The law asks for your business name and a postal address on every email.">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Business name" required aside={s.from.includes("senderName") && draft.senderName === (s.senderName ?? "") ? <FieldSource source={FROM_RECORDS} /> : undefined}>
                  <TextInput value={draft.senderName} onChange={(e) => set({ senderName: e.target.value })} readOnly={readOnly} maxLength={80} autoComplete="organization" />
                </Field>
                <Field label="Postal address" required aside={s.from.includes("postalAddress") && draft.postalAddress === (s.postalAddress ?? "") ? <FieldSource source={FROM_RECORDS} /> : undefined}>
                  <TextInput value={draft.postalAddress} onChange={(e) => set({ postalAddress: e.target.value })} readOnly={readOnly} maxLength={200} autoComplete="street-address" />
                </Field>
              </div>
            </Setting>
          ) : null}

          {has("followups") && limits.followUps ? (
            <Setting title="Time between emails" value={`${waits} days`} hint="Business days. Any reply, from anyone at the business, stops them.">
              <div className="grid gap-4 sm:grid-cols-3">
                {limits.followUpDays.map((days, index) => (
                  <Field key={index} label={index ? `Follow-up ${index + 1}, after the one before` : "Follow-up 1, after the first email"}>
                    <StoredNumberField number={days} onNumber={(n) => setLimits({ followUpDays: limits.followUpDays.map((d, i) => (i === index ? (n ?? d) : d)) })} min={1} max={CEILINGS.followUpDay} readOnly={readOnly} suffix="days" aria-label={`Follow-up ${index + 1} wait in business days`} />
                  </Field>
                ))}
              </div>
            </Setting>
          ) : null}

          {has("pace") ? (
            <>
              <Setting title="When it sends" value={`${hourWords(limits.sendStartHour)} to ${hourWords(limits.sendEndHour)}, weekdays`} hint="On the 24-hour clock, in the recipient's own time zone.">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Earliest send">
                    <StoredNumberField number={limits.sendStartHour} onNumber={(n) => setLimits({ sendStartHour: n ?? DEFAULTS.sendStartHour })} min={6} max={20} readOnly={readOnly} stepper suffix=":00" aria-label="Earliest sending hour" />
                  </Field>
                  <Field label="Latest send">
                    <StoredNumberField number={limits.sendEndHour} onNumber={(n) => setLimits({ sendEndHour: n ?? DEFAULTS.sendEndHour })} min={7} max={21} readOnly={readOnly} stepper suffix=":00" aria-label="Latest sending hour" />
                  </Field>
                  <Field label="New a day after two clean weeks" hint="A new mailbox starts slowly, then may write to this many.">
                    <StoredNumberField number={limits.dailyNewAfterRamp} onNumber={(n) => setLimits({ dailyNewAfterRamp: n ?? DEFAULTS.dailyNewAfterRamp })} min={1} max={CEILINGS.dailyNew} readOnly={readOnly} stepper aria-label="New businesses a day after two clean weeks" />
                  </Field>
                </div>
              </Setting>
              <Setting title="Before writing again" value={`${limits.coolDownDays} days`} hint="How long a business that didn't answer is left alone. Your own calls and visits can follow its last email for two weeks.">
                <StoredNumberField number={limits.coolDownDays} onNumber={(n) => setLimits({ coolDownDays: n ?? DEFAULTS.coolDownDays })} min={CEILINGS.coolDownDaysMin} max={CEILINGS.coolDownDaysMax} readOnly={readOnly} suffix="days" aria-label="Cool-down in days" />
              </Setting>
            </>
          ) : null}

          {has("spend") && !has("pace") ? (
            <Setting title="Credits a month" value={`Up to ${limits.monthlyCreditCap.toLocaleString()}`} hint="Finding businesses and checking addresses use credits. It stops at this limit and says so. Your own lists and connected accounts cost none.">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Monthly credit limit" hint={`Up to ${CEILINGS.monthlyCreditCap.toLocaleString()}. 0 means it uses none.`}>
                  {credits}
                </Field>
                {batch}
              </div>
            </Setting>
          ) : null}

          {has("mode") ? (
            <Setting title="How it researches" value={mode?.label} hint="Either way every address is checked, every opt-out is honored, and you review the first email.">
              <SelectionCards
                type="single"
                columns={2}
                // What both share is said once, above.
                options={onboarding.modes.map((row) => ({ value: row.key, label: row.label, description: row.summary.split(/(?<=\.) /)[0] }))}
                value={draft.mode}
                onValueChange={(next) => set({ mode: next })}
                readOnly={readOnly}
                aria-label="How Prospector works"
              />
              {has("pace") ? (
                <>
                  {batch}
                  <p className={quiet}>Finding businesses and checking addresses use credits, up to {CEILINGS.monthlyCreditCap.toLocaleString()} a month. At 0 it uses none. Credits held for work in progress are given back if they aren&apos;t used. Your own lists and connected accounts cost none.</p>
                </>
              ) : null}
            </Setting>
          ) : null}
        </div>
      ) : null}

      {has("sources") ? (
        <div className="grid gap-3">
          <p className={quiet}>Your own uploaded lists always work and cost nothing.</p>
          {onboarding.providers.map((view) => {
            const key = view.provider === "data_axle" ? "dataAxle" : (view.provider as "hunter" | "apollo");
            const ready = view.state === "available" || view.state === "connected";
            return (
              <div key={view.provider} className="rounded-[1.35rem] border border-border bg-card px-4 py-3">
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
      ) : null}
    </div>
  );
}

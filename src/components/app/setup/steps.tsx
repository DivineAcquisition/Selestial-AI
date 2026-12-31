"use client";

/**
 * The screens of setup before the review: choose outcomes, confirm essentials, add relevant context. Each one only
 * edits the form; saving is the flow's (autosave.ts), so every screen saves the same way.
 */
import { useMutation } from "convex/react";
import { useEffect, useState } from "react";

import { TeamThreads } from "@/components/art/team-threads";
import { Signature, THREAD } from "@/components/art/threads";
import { KindDrawing } from "@/components/art/kinds";
import { AGENT_NAME, AgentAvatar, type AgentId } from "@/components/app/agent";
import { Modal } from "@/components/app/modal";
import { useCompany } from "@/components/app/company";
import { Field, messageOf, TextInput } from "@/components/app/form";
import { ArrowUpRight, Check, ChevronDown, CircleHelp, Globe, PenLine, Plus } from "@/components/icons";
import { SelectionCard, SelectionCards } from "@/components/ui/selection";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { forgetCleanKind, suggestedCleanKind, type CleanKind } from "@/lib/app/clean-suggestion";
import { cn } from "@/lib/utils";
import { timeZoneLabel, timeZoneOptions } from "@/lib/app/timezones";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import { COMMERCIAL_QUESTIONS, commercialAdvice } from "../../../../convex/lib/commercial/advice";
import { activeSecondary } from "../../../../convex/lib/setup/coverage";
import { CATEGORY_CHOICES, SCALE_CHOICES, TOOL_CHOICES, WORKFORCE_CHOICES, type Choice, type FactKey } from "../../../../convex/lib/setup/facts";
import { askedWith, contextFor, contextGroups, pricingPath, UNSURE, type Known, type Question } from "../../../../convex/lib/setup/path";
import { OUTCOMES, outcomeOf, SELECTABLE, type OutcomeAccess, type OutcomeId } from "../../../../convex/lib/setup/outcomes";
import type { Proposal, ProposedDetail, ProposedOutcome } from "../../../../convex/lib/setup/proposal";
import type { Priority } from "../../../../convex/lib/setup/schema";
import { BusinessInputs } from "./business-inputs";
import { TimeZonePicker, zoneHint } from "./time-zone";
import { shortly, WebsiteScreen, type Website } from "./website";
import type { Patch } from "./autosave";

type View = FunctionReturnType<typeof api.setup.state>;
type Value = string | string[];

export type Form = { priority: Priority | null; secondary: Priority[]; /** Chosen outcomes set aside for later. */ deferred: Priority[]; answers: Record<string, Value>; facts: Record<string, Value>; name: string; timezone: string; methods: string[]; firstRequest: string };

const one = (value: Value | undefined) => (typeof value === "string" ? value : "");
const many = (value: Value | undefined) => (Array.isArray(value) ? value : []);
const asOptions = (choices: Choice[]) => choices.map((choice) => ({ value: choice.value, label: choice.label, description: choice.hint }));

/** One question, large, in the middle of the screen. The stage is said to a screen reader; the line of dots shows it. */
export function StepHeading({ eyebrow, title, lead, id }: { eyebrow: string; title: string; lead?: string; id: string }) {
  return (
    <header className="mx-auto grid max-w-2xl gap-3 text-center">
      <h1 id={id} tabIndex={-1} className="font-display text-[1.9rem] leading-[1.1] font-semibold tracking-[-0.03em] text-balance text-strong outline-none sm:text-[2.75rem]">
        <span className="sr-only">{eyebrow}. </span>
        {title}
      </h1>
      {lead ? <p className="text-base text-balance text-muted-foreground sm:text-lg">{lead}</p> : null}
    </header>
  );
}

// ── 1. Outcome ──────────────────────────────────────────────────────────────────────────────────────

const OUTCOME_AGENT: Record<OutcomeId, AgentId> = { sales: "sales", recruiter: "recruiter", dispatch: "dispatch", retention: "retention", marketing: "marketing", prospector: "prospector", care: "customer-care", quality: "quality" };

/** The outcome cards the form has chosen, primary first. An older "pricing" or "booking" choice shows as Sales. */
export function chosenOutcomes(form: Form): OutcomeId[] {
  return [...new Set([form.priority, ...form.secondary].filter((value): value is Priority => Boolean(value)).map(outcomeOf))];
}

/** What a card says about access: nothing when the plan includes it, otherwise the plan it needs, in words. */
function accessLine(row: OutcomeAccess): string | null {
  if (row.state === "included") return null;
  if (row.state === "proposed") return row.plan ? `Included in ${row.plan.name}` : row.words;
  if (row.state === "upgrade") return row.plan ? `Needs ${row.plan.name}` : row.words;
  return row.words;
}

function outcomeOption(row: OutcomeAccess) {
  const line = accessLine(row);
  return {
    value: row.id,
    label: OUTCOMES[row.id].title,
    description: `${row.agentName}${line ? ` · ${line}` : ""}`,
    icon: <AgentAvatar agent={OUTCOME_AGENT[row.id]} size="sm" />,
  };
}

/**
 * Screen 1: what the Owner wants help with. Several outcomes at once, one of them first. The plan's answer for each
 * card comes from the server (setup.state scope.access); a card no plan on sale includes is kept off the main list and
 * named below it, so nothing is offered that checkout would refuse. An outcome can be set aside for later without
 * being unchosen: it stays on this list and nothing is prepared or bought for it.
 */
export function OutcomeStep({ form, update, access, proposal, onLater }: { form: Form; update: (patch: Patch) => void; access: OutcomeAccess[]; proposal: Proposal | null | undefined; onLater: () => void }) {
  const selectable = access.filter((row) => SELECTABLE.includes(row.state));
  // What the plan already covers comes first. What needs a bigger plan is one press below it, never mixed in.
  const main = selectable.filter((row) => row.state !== "upgrade");
  const bigger = selectable.filter((row) => row.state === "upgrade");
  const off = access.filter((row) => !SELECTABLE.includes(row.state));
  const chosen = chosenOutcomes(form).filter((id) => selectable.some((row) => row.id === id));
  const biggerChosen = bigger.filter((row) => chosen.includes(row.id)).length;
  // Decided once, on arrival: clearing a card must not fold the list away under the pointer.
  const [biggerOpen] = useState(biggerChosen > 0);
  const primary = form.priority ? outcomeOf(form.priority) : null;
  const aside = [...new Set(form.deferred.map(outcomeOf))].filter((id) => id !== primary && chosen.includes(id));
  const active = chosen.filter((id) => !aside.includes(id));
  const choose = (next: OutcomeId[]) => {
    // One outcome always stays chosen once there is one (setup can't be saved without a first outcome).
    if (!next.length) return;
    // The first card keeps its place as the main focus; an older pricing or booking choice stays as it was saved.
    const keepPrimary = form.priority && next.includes(outcomeOf(form.priority)) ? form.priority : next[0];
    update({ priority: keepPrimary, secondary: next.filter((id) => id !== outcomeOf(keepPrimary)), ...(form.deferred.length ? { deferred: form.deferred.filter((value) => next.includes(outcomeOf(value)) && outcomeOf(value) !== outcomeOf(keepPrimary)) } : {}) });
  };
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Step 1 · What you want help with" title="What should your team help with?" lead="Pick one to start. You can add more any time." />
      <TeamThreads agents={main.map((row) => ({ agent: OUTCOME_AGENT[row.id], on: chosen.includes(row.id) }))} company={form.name.trim() || undefined}>
        <SelectionCards
          type="multiple"
          aria-label="What you want help with"
          columns={1}
          value={chosen}
          onValueChange={(next) => choose(next as OutcomeId[])}
          options={main.map(outcomeOption)}
        />
      </TeamThreads>
      {bigger.length ? (
        <details className="group rounded-2xl border border-border bg-card" open={biggerOpen}>
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-2xl px-4 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            More with a bigger plan ({bigger.length})
            {biggerChosen ? <span className="text-xs font-normal text-muted-foreground">{biggerChosen} chosen</span> : null}
            <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
          </summary>
          <div className="grid gap-3 border-t border-border p-4">
            <p className="text-sm text-muted-foreground">Your plan doesn’t include these. Choose one and setup shows you the plan it needs before you pay for anything.</p>
            <SelectionCards type="multiple" aria-label="Needs a bigger plan" columns={1} value={chosen} onValueChange={(next) => choose(next as OutcomeId[])} options={bigger.map(outcomeOption)} />
          </div>
        </details>
      ) : null}
      <details className="group rounded-2xl border border-border bg-card" open={Boolean(form.firstRequest.trim()) || undefined}>
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-2xl px-4 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          <PenLine className="size-4 text-brand-600" aria-hidden />
          Or tell us in your own words
          <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
        </summary>
        <div className="border-t border-border p-4">
          <RequestBox form={form} update={update} proposal={proposal} />
        </div>
      </details>
      {active.length > 1 ? (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-base font-semibold text-strong">Which first?</legend>
          <SelectionCards
            type="single"
            aria-label="Prepare first"
            columns={2}
            value={primary}
            onValueChange={(id) => update({ priority: id as Priority, secondary: chosen.filter((value) => value !== id) })}
            options={active.map((id) => ({ value: id, label: OUTCOMES[id].title }))}
          />
        </fieldset>
      ) : null}
      {aside.length ? (
        <section className="grid gap-2 rounded-xl bg-muted/40 px-3.5 py-3 text-sm" aria-labelledby="set-aside">
          <h2 id="set-aside" className="font-medium text-strong">
            Set aside for later
          </h2>
          <ul className="grid gap-1">
            {aside.map((id) => (
              <li key={id} className="flex flex-wrap items-center gap-2">
                <AgentAvatar agent={OUTCOME_AGENT[id]} size="xs" />
                <span className="min-w-0 flex-1 basis-40 text-strong">{OUTCOMES[id].title}</span>
                <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" aria-label={`Take it up now: ${OUTCOMES[id].title}`} onClick={() => update({ deferred: form.deferred.filter((value) => outcomeOf(value) !== id) })}>
                  Take it up now
                </Button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Kept in your setup. Nothing is prepared or bought for these until you take them up.</p>
        </section>
      ) : null}
      {off.length ? (
        <details className="rounded-xl bg-muted/40 px-3 py-2.5 text-sm">
          <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-strong">
            <CircleHelp className="size-4 text-muted-foreground" aria-hidden />
            Not on a plan you can choose today ({off.length})
          </summary>
          <ul className="mt-2 grid gap-1 text-muted-foreground">
            {off.map((row) => (
              <li key={row.id}>
                {OUTCOMES[row.id].title} <span className="text-xs">· {row.words}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {active.length > 1 ? (
        <div>
          <Button variant="ghost" size="sm" className="h-auto min-h-11 whitespace-normal py-2 text-left sm:h-auto sm:min-h-8" onClick={onLater}>
            Start with {primary ? OUTCOMES[primary].title.toLowerCase() : "one"}, set up the rest later
          </Button>
        </div>
      ) : null}
    </>
  );
}

/**
 * Optional: what the Owner wants done first, in their own words, kept as typed. The server reads plain details out of it
 * (lib/setup/proposal.ts: no model, nothing paid, nothing sent) and each one waits here to be confirmed, with why it is
 * suggested. Text never sets a price, a policy or how a worker is engaged, and never spends or sends.
 */
function RequestBox({ form, update, proposal }: { form: Form; update: (patch: Patch) => void; proposal: Proposal | null | undefined }) {
  const [used, setUsed] = useState<string[]>([]);
  const chosen = chosenOutcomes(form);
  const text = form.firstRequest.trim();
  // Only a reading of the words as they are now: while the newest ones are being saved, nothing older is offered.
  const current = proposal && proposal.text === text ? proposal : null;
  const outcomes = (current?.outcomes ?? []).filter((row) => !used.includes(row.key) && !chosen.includes(row.id));
  const details = (current?.details ?? []).filter((row) => !used.includes(row.key));
  const sure = outcomes.filter((row) => !row.optional);
  const confirm = (agents: ProposedOutcome[], known: ProposedDetail[]) => {
    let priority = form.priority;
    const secondary = [...form.secondary];
    for (const row of agents) {
      if (row.priority === priority || secondary.includes(row.priority)) continue;
      if (!priority) priority = row.priority;
      else secondary.push(row.priority);
    }
    const answers: Record<string, Value> = {};
    const facts: Record<string, Value> = {};
    for (const row of known) {
      Object.assign(answers, row.answers ?? {});
      // A category is added to what's there, never replacing it.
      for (const [key, value] of Object.entries(row.facts ?? {})) facts[key] = Array.isArray(value) ? [...new Set([...many(form.facts[key]), ...value])] : value;
    }
    update({ ...(priority ? { priority } : {}), ...(agents.length ? { secondary } : {}), ...(Object.keys(answers).length ? { answers } : {}), ...(Object.keys(facts).length ? { facts } : {}) });
    setUsed([...used, ...agents.map((row) => row.key), ...known.map((row) => row.key)]);
  };
  const dismiss = (key: string) => setUsed([...used, key]);
  return (
    <div className="grid gap-2">
      <Field label="Tell us in your own words" hint="For example: turn more of my estimates into biweekly customers.">
        <TextInput value={form.firstRequest} onChange={(event) => update({ firstRequest: event.target.value })} maxLength={500} />
      </Field>
      {outcomes.length || details.length || current?.yours.length ? (
        <section className="grid gap-3 rounded-xl border border-brand-500/30 bg-brand-subtle px-3.5 py-3" aria-label="From what you wrote">
          <p className="text-xs font-medium text-brand-700" role="status">
            From what you wrote. Confirm what’s right.
          </p>
          {outcomes.length ? (
            <ul className="grid gap-2">
              {outcomes.map((row) => (
                <li key={row.key} className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-xl border border-border bg-card px-3 py-2.5 text-sm">
                  <AgentAvatar agent={OUTCOME_AGENT[row.id]} size="sm" />
                  <div className="min-w-0 flex-1 basis-52">
                    <p className="font-medium text-strong">
                      {row.agentName} · {row.title}
                      {row.optional ? <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground">Optional</span> : null}
                    </p>
                    <p className="text-muted-foreground">{row.reason.replace(/^Optional: /, "")}</p>
                    {row.quote ? <p className="text-xs text-muted-foreground">Because you wrote “{row.quote}”.</p> : null}
                    {row.needs ? <p className="text-xs text-strong">{row.needs}.</p> : null}
                  </div>
                  <span className="flex gap-1.5">
                    <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => confirm([row], [])}>
                      <Plus aria-hidden />
                      Add<span className="sr-only"> {row.agentName}</span>
                    </Button>
                    <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={() => dismiss(row.key)}>
                      No thanks<span className="sr-only">, not {row.agentName}</span>
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {details.length ? (
            <ul className="flex flex-wrap gap-1.5" aria-label="Details to confirm">
              {details.map((row) => (
                <li key={row.key}>
                  <button type="button" onClick={() => confirm([], [row])} className="inline-flex min-h-11 items-center gap-1 rounded-full border border-border bg-card px-3.5 text-sm text-strong hover:border-brand-500 focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-9">
                    <Plus className="size-3.5 text-brand-600" aria-hidden />
                    {row.label}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {current?.yours.length ? <p className="text-xs text-muted-foreground">Left for you to set yourself: {current.yours.map((item) => item.charAt(0).toLowerCase() + item.slice(1)).join("; ")}.</p> : null}
          {sure.length + details.length > 1 ? (
            <div>
              <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => confirm(sure, details)}>
                Use {sure.length === outcomes.length ? "all" : "these"} {sure.length + details.length}
                {sure.length === outcomes.length ? "" : ", without the optional one"}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

// ── 2. Essentials ───────────────────────────────────────────────────────────────────────────────────

/** The parts of "Your company", one to a screen: the website, where they are, what they clean. */
export const COMPANY_PARTS = ["website", "place", "kinds"] as const;
export type CompanyPart = (typeof COMPANY_PARTS)[number];

export function EssentialsStep({ part, view, form, update, website }: { part: CompanyPart; view: View; form: Form; update: (patch: Patch) => void; website: Website }) {
  const fact = (key: FactKey, value: Value) => update({ facts: { [key]: value } });
  if (part === "website")
    return (
      <>
        <StepHeading id="step-heading" eyebrow="Step 2 · Your company" title="What’s your website?" lead={website.found.length ? undefined : "We’ll read it, so you don’t have to type it all."} />
        <WebsiteScreen website={website} />
      </>
    );
  const site = (key: "company.location" | "services.categories") => website.found.find((row) => row.key === key)?.value ?? null;
  if (part === "kinds") return <KindsScreen form={form} onFact={fact} fromSite={site("services.categories")} />;
  return <PlaceScreen view={view} form={form} update={update} onFact={fact} fromSite={site("company.location")} />;
}

/** Something the website said that arrived after its own screen was passed: offered here, used only when pressed. */
export function FromSite({ words, onUse }: { words: string; onUse: () => void }) {
  return <Suggested words={words} where="your website" onUse={onUse} />;
}

function Suggested({ words, where, onUse }: { words: string; where: string; onUse: () => void }) {
  return (
    <button type="button" onClick={onUse} className="mx-auto inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-brand-500/40 bg-state-selected px-4 text-sm font-medium text-strong hover:border-brand-500 focus-visible:outline-2 focus-visible:outline-brand-500">
      <Globe className="size-4 shrink-0 text-brand-600" aria-hidden />
      <span className="truncate">Use {words}, from {where}</span>
    </button>
  );
}

/** What the company already gave is shown to confirm, not asked again. Only what is missing opens as a field. */
function PlaceScreen({ view, form, update, onFact, fromSite }: { view: View; form: Form; update: (patch: Patch) => void; onFact: (key: FactKey, value: Value) => void; fromSite: Value | null }) {
  const knownLocation = one(form.facts["company.location"]).trim();
  const zoneKnown = Boolean(view.company.timezone) && timeZoneOptions(view.company.timezone).some((row) => row.id === view.company.timezone);
  const [editing, setEditing] = useState<{ name: boolean; timezone: boolean; location: boolean }>({ name: !form.name.trim(), timezone: !zoneKnown, location: !knownLocation });
  // Decided once, on arrival: typing the answer must not turn the question into another one.
  const [asking] = useState(!knownLocation);
  const open = (key: keyof typeof editing) => setEditing({ ...editing, [key]: true });
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Step 2 · Your company" title={asking ? "Where are you based?" : "Is this right?"} />
      {typeof fromSite === "string" && !knownLocation ? <FromSite words={fromSite} onUse={() => onFact("company.location", fromSite)} /> : null}
      <div className="mx-auto grid w-full max-w-lg gap-3">
        {editing.location ? (
          <Field label="City and state" required>
            <TextInput value={one(form.facts["company.location"])} onChange={(event) => onFact("company.location", event.target.value)} placeholder="Austin, TX" maxLength={120} autoComplete="address-level2" autoFocus />
          </Field>
        ) : (
          <KnownValue label="Where you're based" value={knownLocation} onChange={() => open("location")} />
        )}
        {editing.name ? (
          <Field label="Company name">
            <TextInput value={form.name} onChange={(event) => update({ company: { name: event.target.value } })} maxLength={160} autoComplete="organization" required />
          </Field>
        ) : (
          <KnownValue label="Company name" value={form.name} onChange={() => open("name")} />
        )}
        {editing.timezone ? (
          <div className="grid content-start gap-1.5">
            <label htmlFor="setup-timezone" className="text-sm font-medium text-strong">
              Time zone
            </label>
            <TimeZonePicker id="setup-timezone" value={form.timezone} onChange={(zone) => update({ company: { timezone: zone } })} describedBy="setup-timezone-hint" />
            <p id="setup-timezone-hint" className="text-xs text-muted-foreground">
              {zoneHint(form.timezone)}
            </p>
          </div>
        ) : (
          <KnownValue label="Time zone" value={timeZoneLabel(form.timezone)} onChange={() => open("timezone")} />
        )}
      </div>
    </>
  );
}

function KindsScreen({ form, onFact, fromSite }: { form: Form; onFact: (key: FactKey, value: Value) => void; fromSite: Value | null }) {
  const chosen = many(form.facts["services.categories"]);
  // The page they signed up from was about one kind of cleaning: offered, and used only when pressed.
  const [fromPage, setFromPage] = useState<CleanKind | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- this device's note can only be read after the page loads
  useEffect(() => setFromPage(suggestedCleanKind()), []);
  const choose = (next: string[]) => {
    forgetCleanKind();
    onFact("services.categories", next);
  };
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Step 2 · Your company" title="What do you clean?" lead="Choose everything you do." />
      {fromPage && !chosen.length && !(Array.isArray(fromSite) && fromSite.length) ? <Suggested words={shortly("services.categories", [fromPage])} where="the page you came from" onUse={() => choose([fromPage])} /> : null}
      {Array.isArray(fromSite) && fromSite.length && !chosen.length ? <FromSite words={shortly("services.categories", fromSite)} onUse={() => onFact("services.categories", fromSite)} /> : null}
      <ul className="mx-auto grid w-full max-w-4xl grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3" aria-label="What do you clean?">
        {CATEGORY_CHOICES.map((choice) => {
          const on = chosen.includes(choice.value);
          return (
            <li key={choice.value}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => choose(on ? chosen.filter((value) => value !== choice.value) : [...chosen, choice.value])}
                className={cn(
                  "relative grid w-full justify-items-center gap-3 rounded-3xl border-2 px-3 pt-6 pb-4 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none sm:pt-8 sm:pb-6",
                  on ? "border-brand-500 bg-state-selected text-brand-600 dark:text-brand-300" : "border-border bg-card text-muted-foreground/70 hover:border-brand-500/50",
                )}
              >
                {on ? (
                  <span className="absolute top-2.5 right-2.5 grid size-6 place-items-center rounded-full bg-brand-500 text-white" aria-hidden>
                    <Check className="size-3.5" />
                  </span>
                ) : null}
                <KindDrawing kind={choice.value} className="w-24 max-w-full sm:w-36" />
                <span className="text-center text-[15px] leading-tight font-semibold text-strong sm:text-lg">{choice.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mx-auto grid w-full max-w-4xl gap-3">
        {chosen.includes("commercial") ? <CommercialWork form={form} onFact={onFact} /> : null}
        <HowYouWork form={form} onFact={onFact} />
      </div>
    </>
  );
}

/** Offices and businesses: a few optional questions, each saved as it's answered, and the smallest plan that covers them. */
function CommercialWork({ form, onFact }: { form: Form; onFact: (key: FactKey, value: Value) => void }) {
  const advice = commercialAdvice(form.facts);
  const known = COMMERCIAL_QUESTIONS.filter(({ key }) => (Array.isArray(form.facts[key]) ? form.facts[key].length : form.facts[key])).length;
  const join = (rows: string[]) => rows.join(", ").replace(/, ([^,]*)$/, " and $1");
  return (
    <details className="group rounded-2xl border border-border bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-2xl px-4 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        Your commercial work <span className="text-xs font-normal text-muted-foreground">{known ? `${known} of ${COMMERCIAL_QUESTIONS.length} answered` : "Optional"}</span>
        <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="grid gap-5 border-t border-border p-4">
        {COMMERCIAL_QUESTIONS.map((question) => (
          <fieldset key={question.key} className="grid gap-2">
            <legend className="mb-1 text-sm font-medium text-strong">{question.title}</legend>
            {question.many ? (
              <SelectionCards type="multiple" aria-label={question.title} columns={2} value={many(form.facts[question.key])} onValueChange={(next) => onFact(question.key, next)} options={asOptions([...question.choices])} />
            ) : (
              <SelectionCards type="single" aria-label={question.title} columns={2} value={one(form.facts[question.key]) || null} onValueChange={(next) => onFact(question.key, next)} options={asOptions([...question.choices])} />
            )}
          </fieldset>
        ))}
        {advice.plan ? (
          <div role="status" className="grid gap-1 rounded-xl bg-muted/50 p-3 text-sm">
            <p className="font-medium text-strong">{advice.plan} covers this.</p>
            {advice.reasons.length ? <p className="text-muted-foreground">Operate adds {join(advice.reasons)}. Launch has the walkthroughs, proposals and recurring visits without them.</p> : null}
            {advice.later.length ? <p className="text-muted-foreground">Not available yet: {join(advice.later)}.</p> : null}
            {advice.startWith ? <p className="text-muted-foreground">{advice.startWith === "bid" ? "A good first job after setup: walk one building and price it, under Sales › Quotes & Proposals." : "A good first job after setup: bring in your clients and their buildings, under Clients."}</p> : null}
          </div>
        ) : null}
      </div>
    </details>
  );
}

/** Three quick, optional facts about how the company runs today, asked once and used by every agent. */
function HowYouWork({ form, onFact }: { form: Form; onFact: (key: FactKey, value: Value) => void }) {
  const known = [one(form.facts["scale.cleaners"]), ...many(form.facts["workforce.arrangement"]), ...many(form.facts["tools.current"])].filter(Boolean).length;
  return (
    <details className="group rounded-2xl border border-border bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-2xl px-4 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        How you work today <span className="text-xs font-normal text-muted-foreground">{known ? "Added" : "Optional"}</span>
        <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="grid gap-5 border-t border-border p-4">
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">How many people clean for you?</legend>
          <SelectionCards type="single" aria-label="How many people clean for you?" columns={2} value={one(form.facts["scale.cleaners"]) || null} onValueChange={(next) => onFact("scale.cleaners", next)} options={asOptions(SCALE_CHOICES)} />
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">Who does the cleaning?</legend>
          <SelectionCards type="multiple" aria-label="Who does the cleaning?" columns={2} value={many(form.facts["workforce.arrangement"])} onValueChange={(next) => onFact("workforce.arrangement", next)} options={asOptions(WORKFORCE_CHOICES)} />
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">What do you run the business on today?</legend>
          <SelectionCards type="multiple" aria-label="What do you run the business on today?" columns={2} value={many(form.facts["tools.current"])} onValueChange={(next) => onFact("tools.current", next)} options={asOptions(TOOL_CHOICES)} />
        </fieldset>
      </div>
    </details>
  );
}

/** A value the company already gave, shown to confirm: the whole row opens it. */
export function KnownValue({ label, value, onChange }: { label: string; value: string; onChange: () => void }) {
  return (
    <button type="button" onClick={onChange} aria-label={`Change ${label.toLowerCase()}`} className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-left hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-500 text-white" aria-hidden>
        <Check className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-muted-foreground">{label}</span>
        <span className="block text-base font-semibold break-words text-strong">{value}</span>
      </span>
      <PenLine aria-hidden className="size-4 text-muted-foreground" />
    </button>
  );
}

// ── 3. Context ──────────────────────────────────────────────────────────────────────────────────────

function QuestionField({ question, form, update }: { question: Question; form: Form; update: (patch: Patch) => void }) {
  const value = question.fact ? form.facts[question.fact] : form.answers[question.id];
  const set = (next: Value) => update(question.fact ? { facts: { [question.fact]: next } } : { answers: { [question.id]: next } });
  // "Decide later" is an answer, and it says what waits because of it.
  const waits = question.delays ?? "It’s marked as open and listed with your results.";
  return (
    <fieldset className="grid gap-2">
      {/* The screen's heading asks it. */}
      <legend className="sr-only">{question.title}</legend>
      {question.kind === "count" ? (
        <CountField question={question} value={one(value)} onChange={set} />
      ) : question.kind === "money" ? (
        <MoneyField question={question} value={one(value)} unit={one(form.answers[question.unitFrom ?? ""])} onChange={set} />
      ) : question.kind === "text" ? (
        <TextInput aria-label={question.title} value={one(value)} onChange={(event) => set(event.target.value)} placeholder={question.placeholder} maxLength={300} />
      ) : question.kind === "multi" ? (
        <div className="grid gap-2">
          <SelectionCards type="multiple" aria-label={question.title} columns={2} value={many(value).filter((item) => item !== UNSURE)} onValueChange={(next) => set(next)} options={asOptions(question.choices)} />
          {!question.fact ? <SelectionCard title="Decide later" description={waits} selected={value === UNSURE} onPress={() => set(UNSURE)} /> : null}
        </div>
      ) : (
        <SelectionCards type="single" aria-label={question.title} value={typeof value === "string" ? value : null} onValueChange={(next) => set(next)} options={[...asOptions(question.choices), ...(question.id === "pricing.path" || question.choices.some((choice) => choice.value === "later") ? [] : [{ value: UNSURE, label: "Decide later", description: waits }])]} />
      )}
      {/* How much, as soon as they say how it's paid. */}
      {typeof value === "string" && value && value !== "later" && value !== UNSURE
        ? askedWith(question.id).map((row) => (
            <div key={row.id} className="mt-2 grid justify-items-center gap-2 rounded-2xl border border-border bg-card px-4 py-5">
              <p className="text-base font-semibold text-strong">
                {row.title} <span className="text-sm font-normal text-muted-foreground">Optional</span>
              </p>
              <MoneyField question={row} value={one(form.answers[row.id])} unit={value} onChange={(next) => update({ answers: { [row.id]: next } })} />
            </div>
          ))
        : null}
    </fieldset>
  );
}

/** A whole number with a stepper: large targets, typed or stepped, kept within the question's range. */
function CountField({ question, value, onChange }: { question: Question; value: string; onChange: (next: string) => void }) {
  const min = question.min ?? 0;
  const max = question.max ?? 99;
  const n = /^\d+$/.test(value) ? Number(value) : null;
  const step = (by: number) => onChange(String(Math.min(max, Math.max(min, (n ?? (by > 0 ? min : min + 1)) + by))));
  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="lg" aria-label={`Fewer: ${question.title}`} disabled={n !== null && n <= min} onClick={() => step(-1)}>
        −
      </Button>
      <TextInput aria-label={question.title} inputMode="numeric" pattern="[0-9]*" className="w-20 text-center" value={value} onChange={(event) => onChange(event.target.value.replace(/[^0-9]/g, "").slice(0, 3))} />
      <Button variant="outline" size="lg" aria-label={`More: ${question.title}`} disabled={n !== null && n >= max} onClick={() => step(1)}>
        +
      </Button>
      {n === 0 ? <span className="text-xs text-muted-foreground">No opening now: keep applicants ready.</span> : null}
    </div>
  );
}

/** A dollar amount or a percent, by the unit chosen with it. The server checks the range again on save. */
function MoneyField({ question, value, unit, onChange }: { question: Question; value: string; unit: string; onChange: (next: string) => void }) {
  if (unit !== "hourly" && unit !== "per_job" && unit !== "share") return <p className="text-xs text-muted-foreground">Choose how the role is paid first.</p>;
  const share = unit === "share";
  return (
    <div className="flex items-center gap-2">
      {share ? null : <span className="text-sm text-muted-foreground">$</span>}
      <TextInput aria-label={question.title} inputMode="decimal" className="w-28" value={value} onChange={(event) => onChange(event.target.value.replace(/[^0-9.]/g, "").slice(0, 8))} placeholder={share ? "45" : unit === "hourly" ? "22.50" : "90"} />
      <span className="text-sm text-muted-foreground">{share ? "% of the job price" : unit === "hourly" ? "an hour" : "per job"}</span>
    </div>
  );
}

/** A link to another page setup sends the owner to: saved first, and remembered so "Return to setup" comes back here. */
export function HandoffButton({ href, children, onLeave, variant = "outline" }: { href: string; children: React.ReactNode; onLeave: (href: string) => void; variant?: "outline" | "ghost" | "primary" }) {
  return (
    <Button variant={variant} size="sm" onClick={() => onLeave(href)}>
      {children}
      <ArrowUpRight aria-hidden className="size-3.5" />
    </Button>
  );
}

/**
 * For an Owner who said their records are in other software: the export guide for that platform and the upload,
 * both in Settings › Import & Migration. Optional here; setup goes on without it and the page stays there for later.
 */
function Switching({ onLeave }: { onLeave: (href: string) => void }) {
  return (
    <div className="grid gap-2 rounded-xl bg-muted/50 p-3">
      <p className="text-sm font-medium text-strong">Switching from other software?</p>
      <p className="text-xs text-muted-foreground">Export your records from the software you use now, then upload the files. Every record is reviewed before anything is created, and nothing is sent to customers.</p>
      <div className="flex flex-wrap gap-2">
        <HandoffButton href="/app/migration?step=source" onLeave={onLeave}>
          View export guide
        </HandoffButton>
        <HandoffButton href="/app/migration?step=files" onLeave={onLeave}>
          Upload a file
        </HandoffButton>
      </div>
      <p className="text-xs text-muted-foreground">Not now? Skip it and carry on. It&apos;s under Settings › Import & Migration whenever you&apos;re ready.</p>
    </div>
  );
}

function FirstService({ prepared }: { prepared: View["prepared"]["service"] }) {
  const { companyId } = useCompany();
  const saveFirst = useMutation(api.setup.saveFirstService);
  const [name, setName] = useState(prepared?.name ?? "");
  const [price, setPrice] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">(prepared ? "saved" : "idle");
  const [error, setError] = useState<string | null>(null);
  const cents = Math.round(Number(price.replace(/[$,\s]/g, "")) * 100);
  return (
    <section className="grid gap-3 glass-card rounded-2xl p-4" aria-labelledby="first-service">
      <div>
        <h2 id="first-service" className="text-base font-semibold text-strong">
          Your first service and its price
        </h2>
        <p className="text-sm text-muted-foreground">One is enough to start. It is saved as a draft: customers see it only after you publish it. Add the rest later, or import a price list in Services.</p>
      </div>
      <form
        className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          setState("saving");
          setError(null);
          saveFirst({ companyId, name, priceCents: cents })
            .then(() => setState("saved"))
            .catch((caught) => {
              setState("failed");
              setError(messageOf(caught));
            });
        }}
      >
        <Field label="Service">
          <TextInput value={name} onChange={(event) => { setName(event.target.value); setState("idle"); }} placeholder="Standard home cleaning" maxLength={80} required />
        </Field>
        <Field label="Price ($)">
          <TextInput value={price} onChange={(event) => { setPrice(event.target.value); setState("idle"); }} inputMode="decimal" placeholder="150" required />
        </Field>
        <Button type="submit" variant="outline" loading={state === "saving"} disabled={!name.trim() || !(cents >= 100)}>
          {prepared ? "Update draft" : "Save as draft"}
        </Button>
      </form>
      <p role="status" className="text-xs text-muted-foreground">
        {state === "saved" ? (prepared ? `Saved as a draft: ${prepared.name}.` : "Saved as a draft.") : state === "failed" ? "" : ""}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-brand-subtle px-3 py-2">
      <p className="text-lg font-semibold text-strong tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

/** One screen of "How it should work": a question, or what the first agent needs from the company's records. */
export type ContextScreen = { id: string; outcome: Priority; question: Question | null; /** Where it is among this agent's own, for how much of its line is drawn. */ at: number; of: number };

/**
 * The questions, one to a screen: the first agent's, then each other chosen agent's, in order. What was open on arrival
 * stays while the Owner is here, so answering one never makes it vanish and Back always finds it; a question another
 * answer opens (how much, once they say how it's paid) joins right after it. An answered one can be asked again.
 */
export function useContextScreens(form: Form, records: Known["records"] | null, hasService: boolean, /** Whether these questions are what's on screen. */ active = true) {
  const [shown, setShown] = useState<Set<string>>(new Set());
  const [current, setCurrent] = useState<string | null>(null);
  const known: Known | null = records ? { answers: form.answers, facts: form.facts, records } : null;
  const outcome = form.priority;
  const groups = known && outcome ? contextGroups(outcome, activeSecondary({ priority: outcome, secondary: form.secondary, deferred: form.deferred }), known) : [];
  const screens: ContextScreen[] = groups.flatMap((group) => {
    const rows = group.rows.filter((row) => row.answeredBy === null || shown.has(row.question.id)).map((row) => ({ id: row.question.id, question: row.question as Question | null }));
    const needs = group.primary && known && recordsNeeded(group.outcome, form, known.records, hasService);
    const all = needs ? [...rows, { id: `records:${group.outcome}`, question: null }] : rows;
    return all.map((row, at) => ({ ...row, outcome: group.outcome, at, of: all.length }));
  });
  const answered = groups.flatMap((group) => group.rows.filter((row) => row.answeredBy !== null && !shown.has(row.question.id)));
  const index = Math.max(0, screens.findIndex((screen) => screen.id === current));
  const screen = screens[index] ?? null;
  const show = (id: string | null) => {
    // Everything open now stays open for this visit, whatever the next answer settles.
    setShown((before) => new Set([...before, ...screens.map((row) => row.id)]));
    setCurrent(id);
  };
  // Opened straight at the questions (a reload, a way back from another page): held open the same as when walked into.
  if (active && current === null && screens.length) show(screens[0].id);
  const value = screen?.question ? (screen.question.fact ? form.facts[screen.question.fact] : form.answers[screen.question.id]) : undefined;
  const empty = value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
  const required = screen !== null && screen.question !== null && screen.outcome === outcome && !screen.question.optional;
  return {
    screens,
    screen,
    index,
    answered,
    empty,
    /** Said beside a Continue that can't go on. Only the first agent's own questions ever hold it up. */
    blocked: required && empty ? "Choose one, or decide later." : null,
    /** Everything after this one is another agent's, and optional: the rest can wait. */
    canFinish: screen !== null && screen.outcome !== outcome,
    next: () => {
      const following = screens[index + 1];
      if (!following) return false;
      show(following.id);
      return true;
    },
    back: () => {
      const before = screens[index - 1];
      if (!before) return false;
      show(before.id);
      return true;
    },
    ask: (id: string) => {
      setShown((before) => new Set([...before, ...screens.map((row) => row.id), id]));
      setCurrent(id);
    },
    /** Entering the step: from its start, or from its end when coming back to it. */
    enter: (from: "start" | "end") => show(from === "end" ? (screens.at(-1)?.id ?? null) : (screens[0]?.id ?? null)),
  };
}
export type ContextScreens = ReturnType<typeof useContextScreens>;

/** Whether the first agent has something to show or take besides its questions: a first price, or the jobs and cleaners it works from. */
function recordsNeeded(outcome: Priority, form: Form, records: Known["records"], hasService: boolean): boolean {
  const path = pricingPath(form.answers);
  if (["pricing", "sales", "booking"].includes(outcome)) return (path === "existing" && records.activeServices === 0 && !hasService) || path === "assist" || outcome === "booking";
  if (outcome === "dispatch") return records.upcomingJobs === 0 || records.readyCleaners === 0;
  if (outcome === "retention") return records.customers === 0;
  if (outcome === "recruiter") return records.hiringInbox !== "connected" && (many(form.answers["hiring.sources"]).includes("email") || records.hiringInbox === "broken");
  return false;
}

const RECORDS_TITLE: Partial<Record<Priority, string>> = { dispatch: "What’s on your schedule?", retention: "Who are your customers?", recruiter: "Where do applications arrive?", booking: "When can people book?" };

export function ContextStep({ view, form, update, records, onLeave, screens }: { view: View; form: Form; update: (patch: Patch) => void; records: Known["records"] | null; onLeave: (href: string) => void; screens: ContextScreens }) {
  const [reviewing, setReviewing] = useState(false);
  if (!form.priority) return null;
  if (!records) return <Skeleton className="h-64 rounded-2xl" />;
  const { screen } = screens;
  const eyebrow = "Step 3 · How it should work";
  const earlier = (
    <>
      {screens.answered.length ? (
        <div className="text-center">
          <Button variant="link" size="sm" className="min-h-11" onClick={() => setReviewing(true)}>
            Change an earlier answer
          </Button>
        </div>
      ) : null}
      <Modal open={reviewing} onClose={() => setReviewing(false)} title="Already answered">
        <Answered
          rows={screens.answered}
          form={form}
          onChange={(id) => {
            setReviewing(false);
            screens.ask(id);
          }}
        />
      </Modal>
    </>
  );
  if (!screen)
    return (
      <>
        <StepHeading id="step-heading" eyebrow={eyebrow} title="Nothing left to ask" lead="What you already gave covers it." />
        {earlier}
      </>
    );
  const agent = OUTCOME_AGENT[outcomeOf(screen.outcome)];
  const name = AGENT_NAME[agent];
  // Drawn up to and including this one once it is answered; the whole line means the agent has what it needs.
  const drawn = (screen.at + (screen.question && !screens.empty ? 1 : 0.35)) / screen.of;
  return (
    <>
      <div className="relative mx-auto w-full max-w-[17rem] sm:max-w-[21rem]">
        <Signature agent={agent} drawn={Math.min(1, drawn)} className="w-full" />
        <span className="absolute bottom-0 left-1/2 inline-flex -translate-x-1/2 rounded-full bg-card" style={{ boxShadow: `0 0 0 3px ${THREAD[agent]}` }}>
          <AgentAvatar agent={agent} size="md" />
        </span>
      </div>
      <StepHeading id="step-heading" eyebrow={eyebrow} title={screen.question?.title ?? RECORDS_TITLE[screen.outcome] ?? "Your first service"} lead={screen.question?.why} />
      <div className="mx-auto w-full max-w-2xl" key={screen.id}>
        {screen.question ? <QuestionField question={screen.question} form={form} update={update} /> : <Records outcome={screen.outcome} view={view} form={form} records={records} onLeave={onLeave} />}
      </div>
      <div className="grid gap-1">
        <p className="text-center text-sm text-muted-foreground">
          {name} · {screen.at + 1} of {screen.of}
        </p>
        {earlier}
      </div>
    </>
  );
}

/** What the first agent works from besides answers: one thing to add, and never a reason to stop. */
function Records({ outcome, view, form, records, onLeave }: { outcome: Priority; view: View; form: Form; records: Known["records"]; onLeave: (href: string) => void }) {
  const path = pricingPath(form.answers);
  if (["pricing", "sales"].includes(outcome) || (outcome === "booking" && path !== "later")) return path === "assist" ? <BusinessInputs compact sections={["costs"]} /> : path === "existing" && records.activeServices === 0 ? <FirstService prepared={view.prepared.service} /> : <BusinessInputs compact sections={["availability"]} />;
  if (outcome === "booking") return <BusinessInputs compact sections={["availability"]} />;
  if (outcome === "dispatch")
    return (
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Count label="Upcoming jobs" value={records.upcomingJobs} />
          <Count label="Cleaners ready" value={records.readyCleaners} />
        </div>
        <p className="text-center text-sm text-muted-foreground">{records.upcomingJobs === 0 ? "Add one job and Dispatch checks who can cover it. You can also do this later." : "Add your cleaners so Dispatch can suggest who covers each job."}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <HandoffButton href="/app/schedule" onLeave={onLeave} variant={records.upcomingJobs === 0 ? "primary" : "outline"}>
            Add one upcoming job
          </HandoffButton>
          <HandoffButton href="/app/cleaners/import" onLeave={onLeave}>
            Import cleaners
          </HandoffButton>
        </div>
        {form.answers["jobs.where"] === "software" ? <Switching onLeave={onLeave} /> : null}
      </div>
    );
  if (outcome === "retention")
    return (
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Count label="Customers" value={records.customers} />
          <Count label="Visits, last 90 days" value={records.completedJobs} />
        </div>
        <p className="text-center text-sm text-muted-foreground">Retention looks through your customers and past visits for real follow-ups. You can also do this later.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <HandoffButton href="/app/migration" onLeave={onLeave} variant="primary">
            Import customers
          </HandoffButton>
          <HandoffButton href="/app/clients" onLeave={onLeave}>
            Add a customer
          </HandoffButton>
        </div>
        {form.answers["customers.where"] === "software" ? <Switching onLeave={onLeave} /> : null}
      </div>
    );
  return (
    <div className="grid justify-items-center gap-4 text-center">
      <p className="text-sm text-muted-foreground">{records.hiringInbox === "broken" ? "Your hiring inbox stopped working. Reconnect it, or carry on: your job post doesn’t need it." : "Recruiter can read one inbox for job applications only, once you allow it. You can also do this later."}</p>
      <HandoffButton href="/app/agents/recruiter/applicants" onLeave={onLeave} variant="primary">
        {records.hiringInbox === "broken" ? "Reconnect your hiring inbox" : "Connect your hiring inbox"}
      </HandoffButton>
    </div>
  );
}

type Asked = ReturnType<typeof contextFor>;

/** What a question was answered with, in the words of its own choices. */
function answerWords(question: Question, form: Form): string | null {
  const value = question.fact ? form.facts[question.fact] : form.answers[question.id];
  if (value === undefined || value === "" || (Array.isArray(value) && !value.length)) return null;
  const label = (item: string) => (item === UNSURE ? "To decide later" : (question.choices.find((choice) => choice.value === item)?.label ?? item));
  return Array.isArray(value) ? value.map(label).join(", ") : label(value);
}

/** The questions already answered, each with its answer and a way to change it here. One a record settles names the record instead. */
function Answered({ rows, form, onChange }: { rows: Asked; form: Form; onChange: (id: string) => void }) {
  return (
    <ul className="mt-2 grid gap-1.5 text-sm">
      {rows.map((row) => {
        const words = answerWords(row.question, form);
        return (
          <li key={row.question.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 flex-1 basis-52">
              <span className="block text-muted-foreground">{row.question.title}</span>
              <span className="block text-strong">{words ?? row.answeredBy}</span>
            </span>
            {words ? (
              <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" aria-label={`Change: ${row.question.title}`} onClick={() => onChange(row.question.id)}>
                <PenLine aria-hidden className="size-3.5" />
                Change
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Whether "Add context" has anything to show. When it doesn't, the flow passes through it. */
export function contextNeeded(outcome: Priority | null, form: Form, records: Known["records"] | null, hasService: boolean): boolean {
  if (!outcome || !records) return true;
  const known: Known = { answers: form.answers, facts: form.facts, records };
  if (contextFor(outcome, known).some((row) => row.answeredBy === null)) return true;
  // Another chosen outcome with something open shows the step too (its group is optional, never blocking).
  if (contextGroups(outcome, activeSecondary({ priority: outcome, secondary: form.secondary, deferred: form.deferred }), known).some((group) => !group.primary && group.open > 0)) return true;
  if (outcome === "dispatch" && (records.upcomingJobs === 0 || records.readyCleaners === 0)) return true;
  if (outcome === "retention" && records.customers === 0) return true;
  const path = pricingPath(form.answers);
  if (["pricing", "sales", "booking"].includes(outcome) && ((path === "existing" && records.activeServices === 0 && !hasService) || path === "assist")) return true;
  return false;
}

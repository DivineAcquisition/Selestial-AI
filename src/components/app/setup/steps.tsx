"use client";

/**
 * The screens of setup: choose an outcome, confirm essentials, add relevant context, build. Each one only
 * edits the form; saving is the flow's (autosave.ts), so every screen saves the same way.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { Field, messageOf, TextInput } from "@/components/app/form";
import { PermissionRow, type Action } from "@/components/app/screens/agent-permissions";
import { ArrowUpRight, Check, ChevronDown, CircleHelp, Info, PenLine, ShieldCheck } from "@/components/icons";
import { SelectionCard, SelectionCards } from "@/components/ui/selection";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { timeZoneLabel, timeZoneOptions } from "@/lib/app/timezones";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import { CATEGORY_CHOICES, type Choice, type FactKey } from "../../../../convex/lib/setup/facts";
import { connectionsFor, contextFor, contextGroups, pricingPath, PRIORITY_INFO, UNSURE, type Known, type Question } from "../../../../convex/lib/setup/path";
import { OUTCOMES, outcomeOf, SELECTABLE, type OutcomeAccess, type OutcomeId } from "../../../../convex/lib/setup/outcomes";
import { suggestionsFrom, type Suggestion } from "../../../../convex/lib/setup/request";
import type { Priority } from "../../../../convex/lib/setup/schema";
import { BusinessInputs } from "./business-inputs";
import { TimeZonePicker, zoneHint } from "./time-zone";
import { WebsitePanel } from "./website-panel";
import type { Patch } from "./autosave";

type View = FunctionReturnType<typeof api.setup.state>;
type Value = string | string[];

export type Form = { priority: Priority | null; secondary: Priority[]; answers: Record<string, Value>; facts: Record<string, Value>; name: string; timezone: string; methods: string[]; firstRequest: string };

const one = (value: Value | undefined) => (typeof value === "string" ? value : "");
const many = (value: Value | undefined) => (Array.isArray(value) ? value : []);
const asOptions = (choices: Choice[]) => choices.map((choice) => ({ value: choice.value, label: choice.label, description: choice.hint }));

export function StepHeading({ eyebrow, title, lead, id }: { eyebrow: string; title: string; lead?: string; id: string }) {
  return (
    <header className="grid gap-1.5">
      <p className="text-xs font-semibold text-[#6838ef]">{eyebrow}</p>
      <h1 id={id} tabIndex={-1} className="font-display text-2xl font-semibold text-balance text-strong outline-none sm:text-3xl">
        {title}
      </h1>
      {lead ? <p className="text-sm text-muted-foreground">{lead}</p> : null}
    </header>
  );
}

function Why({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex gap-2 rounded-xl bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground">
      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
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

/**
 * Screen 1: what the Owner wants help with. Several outcomes at once, one of them first. The plan's answer for each
 * card comes from the server (setup.state scope.access); a card no plan on sale includes is kept off the main list and
 * named below it, so nothing is offered that checkout would refuse.
 */
export function OutcomeStep({ form, update, access, onLater }: { form: Form; update: (patch: Patch) => void; access: OutcomeAccess[]; onLater: () => void }) {
  const main = access.filter((row) => SELECTABLE.includes(row.state));
  const off = access.filter((row) => !SELECTABLE.includes(row.state));
  const chosen = chosenOutcomes(form).filter((id) => main.some((row) => row.id === id));
  const primary = form.priority ? outcomeOf(form.priority) : null;
  const choose = (next: OutcomeId[]) => {
    // One outcome always stays chosen once there is one (setup can't be saved without a first outcome).
    if (!next.length) return;
    // The first card keeps its place as the main focus; an older pricing or booking choice stays as it was saved.
    const keepPrimary = form.priority && next.includes(outcomeOf(form.priority)) ? form.priority : next[0];
    update({ priority: keepPrimary, secondary: next.filter((id) => id !== outcomeOf(keepPrimary)) });
  };
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Step 1 · What you want help with" title="Let’s set up your AI office team." lead="Choose what you want help with first. We’ll use your answers to prepare work you can review." />
      <RequestBox form={form} update={update} selectable={main.map((row) => row.id)} />
      <SelectionCards
        type="multiple"
        aria-label="What you want help with"
        columns={2}
        value={chosen}
        onValueChange={(next) => choose(next as OutcomeId[])}
        options={main.map((row) => {
          const line = accessLine(row);
          return {
            value: row.id,
            label: OUTCOMES[row.id].title,
            description: `${row.agentName} · ${OUTCOMES[row.id].promise}${line ? ` ${line}.` : ""}`,
            icon: <AgentAvatar agent={OUTCOME_AGENT[row.id]} size="sm" />,
          };
        })}
      />
      {chosen.length > 1 ? (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-base font-semibold text-strong">Which should we prepare first?</legend>
          <p className="-mt-1 text-xs text-muted-foreground">It gets most of the next screens. The others are prepared alongside it, or say exactly what they need.</p>
          <SelectionCards
            type="single"
            aria-label="Prepare first"
            columns={2}
            value={primary}
            onValueChange={(id) => update({ priority: id as Priority, secondary: chosen.filter((value) => value !== id) })}
            options={chosen.map((id) => ({ value: id, label: OUTCOMES[id].title }))}
          />
        </fieldset>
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
      {chosen.length > 1 ? (
        <div>
          <Button variant="ghost" size="sm" onClick={onLater}>
            Start with {primary ? OUTCOMES[primary].title.toLowerCase() : "one"}, set up the rest later
          </Button>
        </div>
      ) : null}
    </>
  );
}

/**
 * Optional: what the Owner wants done first, in their own words, kept as typed. Rules read plain details out of it
 * (lib/setup/request.ts: no model, nothing paid, nothing sent) and show them as chips; only the ones the Owner confirms
 * are written into the form. Text never chooses how a worker is engaged, and never spends or sends.
 */
function RequestBox({ form, update, selectable }: { form: Form; update: (patch: Patch) => void; selectable: OutcomeId[] }) {
  const [used, setUsed] = useState<string[]>([]);
  const chosen = chosenOutcomes(form);
  // An outcome already chosen isn't suggested again, and one no plan on sale includes isn't suggested at all.
  const suggestions = suggestionsFrom(form.firstRequest).filter((row) => !used.includes(row.key) && (!row.apply.outcome || (selectable.includes(outcomeOf(row.apply.outcome)) && !chosen.includes(outcomeOf(row.apply.outcome)))));
  const confirm = (rows: Suggestion[]) => {
    let priority = form.priority;
    const secondary = [...form.secondary];
    const answers: Record<string, Value> = {};
    const facts: Record<string, Value> = {};
    for (const row of rows) {
      const outcome = row.apply.outcome;
      if (outcome && outcome !== priority && !secondary.includes(outcome)) {
        if (!priority) priority = outcome;
        else secondary.push(outcome);
      }
      Object.assign(answers, row.apply.answers ?? {});
      for (const [key, value] of Object.entries(row.apply.facts ?? {})) {
        // A category is added to what's there, never replacing it.
        facts[key] = Array.isArray(value) ? [...new Set([...many(form.facts[key]), ...value])] : value;
      }
    }
    update({ ...(priority ? { priority } : {}), secondary, ...(Object.keys(answers).length ? { answers } : {}), ...(Object.keys(facts).length ? { facts } : {}) });
    setUsed([...used, ...rows.map((row) => row.key)]);
  };
  return (
    <div className="grid gap-2">
      <Field label="Or tell us in your own words" hint="Optional. For example: Hire three weekday cleaners in Baltimore. Nothing starts from this; you confirm each detail.">
        <TextInput value={form.firstRequest} onChange={(event) => update({ firstRequest: event.target.value })} maxLength={500} />
      </Field>
      {suggestions.length ? (
        <div className="grid gap-2 rounded-xl border border-brand-500/30 bg-brand-500/5 px-3 py-2.5" role="status" aria-live="polite">
          <p className="text-xs font-medium text-[#5126c7]">From what you wrote. Confirm what’s right.</p>
          <ul className="flex flex-wrap gap-1.5">
            {suggestions.map((row) => (
              <li key={row.key}>
                <button type="button" onClick={() => confirm([row])} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-border bg-white px-3 text-sm text-strong hover:border-brand-500 focus-visible:outline-2 focus-visible:outline-brand-500">
                  <Check className="size-3.5 text-[#6838ef]" aria-hidden />
                  {row.label}
                </button>
              </li>
            ))}
          </ul>
          {suggestions.length > 1 ? (
            <div>
              <Button variant="outline" size="sm" onClick={() => confirm(suggestions)}>
                Use all {suggestions.length}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ── 2. Essentials ───────────────────────────────────────────────────────────────────────────────────

export function EssentialsStep({ view, form, update }: { view: View; form: Form; update: (patch: Patch) => void }) {
  // What the company already gave (its name and time zone at creation, a confirmed location) is shown as a
  // confirmed row with "Change", not asked again. Only what is missing opens as a field.
  const location = view.facts["company.location"];
  const knownLocation = location?.state === "confirmed" ? one(location.value).trim() : "";
  const zoneKnown = Boolean(view.company.timezone) && timeZoneOptions(view.company.timezone).some((row) => row.id === view.company.timezone);
  const [editing, setEditing] = useState<{ name: boolean; timezone: boolean; location: boolean }>({ name: false, timezone: !zoneKnown, location: !knownLocation });
  const open = (key: keyof typeof editing) => setEditing({ ...editing, [key]: true });
  const fact = (key: FactKey, value: Value) => update({ facts: { [key]: value } });
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Step 2 · Essentials" title="Confirm a few essentials" lead="Only what every part of your workspace needs. What you've already told us is shown to confirm, not asked again." />
      <WebsitePanel facts={view.facts} current={form.facts} onUse={(key, value) => fact(key, value)} onStarted={() => update({ methods: [...new Set([...form.methods, "website"])] })} />
      <div className="grid gap-4 sm:grid-cols-2">
        {editing.name ? (
          <Field label="Company name">
            <TextInput value={form.name} onChange={(event) => update({ company: { name: event.target.value } })} maxLength={160} autoComplete="organization" required autoFocus />
          </Field>
        ) : (
          <KnownValue label="Company name" value={form.name} onChange={() => open("name")} />
        )}
        {editing.location ? (
          <Field label="Where you're based" hint="City and state is enough. Recruiter uses it for role locations." required>
            <TextInput value={one(form.facts["company.location"])} onChange={(event) => fact("company.location", event.target.value)} placeholder="Austin, TX" maxLength={120} autoComplete="address-level2" autoFocus={Boolean(knownLocation)} />
          </Field>
        ) : (
          <KnownValue label="Where you're based" value={one(form.facts["company.location"])} onChange={() => open("location")} />
        )}
        {editing.timezone ? (
          <div className="grid content-start gap-1.5 sm:col-span-2">
            <label htmlFor="setup-timezone" className="text-sm font-medium text-strong">
              Time zone
            </label>
            <TimeZonePicker id="setup-timezone" value={form.timezone} onChange={(zone) => update({ company: { timezone: zone } })} describedBy="setup-timezone-hint" />
            <p id="setup-timezone-hint" className="text-xs text-muted-foreground">
              {zoneHint(form.timezone)}
            </p>
          </div>
        ) : (
          <KnownValue label="Time zone" value={timeZoneLabel(form.timezone)} detail={zoneHint(form.timezone)} onChange={() => open("timezone")} />
        )}
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium text-strong">What kinds of cleaning do you do?</legend>
        <SelectionCards type="multiple" aria-label="What kinds of cleaning do you do?" columns={2} value={many(form.facts["services.categories"])} onValueChange={(next) => fact("services.categories", next)} options={asOptions(CATEGORY_CHOICES)} />
      </fieldset>
      <Why>These shape the drafts Selestial prepares. They don&apos;t publish, price or send anything.</Why>
    </>
  );
}

/** A value the company already gave, shown to confirm, with a way to change it. */
function KnownValue({ label, value, detail, onChange }: { label: string; value: string; detail?: string; onChange: () => void }) {
  return (
    <div className="grid content-start gap-1">
      <p className="text-sm font-medium text-strong">{label}</p>
      <p className="flex flex-wrap items-center gap-2 text-sm text-strong">
        {value}
        <Button variant="ghost" size="xs" onClick={onChange} aria-label={`Change ${label.toLowerCase()}`}>
          <PenLine aria-hidden className="size-3.5" />
          Change
        </Button>
      </p>
      {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
    </div>
  );
}

// ── 3. Context ──────────────────────────────────────────────────────────────────────────────────────

function QuestionField({ question, form, update }: { question: Question; form: Form; update: (patch: Patch) => void }) {
  const value = question.fact ? form.facts[question.fact] : form.answers[question.id];
  const set = (next: Value) => update(question.fact ? { facts: { [question.fact]: next } } : { answers: { [question.id]: next } });
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-base font-semibold text-strong">
        {question.title}
        {question.optional ? <span className="ml-2 text-xs font-normal text-muted-foreground">Optional</span> : null}
      </legend>
      <p className="-mt-1 text-xs text-muted-foreground">{question.why}</p>
      {question.kind === "count" ? (
        <CountField question={question} value={one(value)} onChange={set} />
      ) : question.kind === "money" ? (
        <MoneyField question={question} value={one(value)} unit={one(form.answers[question.unitFrom ?? ""])} onChange={set} />
      ) : question.kind === "text" ? (
        <TextInput aria-label={question.title} value={one(value)} onChange={(event) => set(event.target.value)} placeholder={question.placeholder} maxLength={300} />
      ) : question.kind === "multi" ? (
        <div className="grid gap-2">
          <SelectionCards type="multiple" aria-label={question.title} columns={2} value={many(value).filter((item) => item !== UNSURE)} onValueChange={(next) => set(next)} options={asOptions(question.choices)} />
          {!question.fact ? <SelectionCard title="I'm not sure" description="We'll mark it as open and come back to it." selected={value === UNSURE} onPress={() => set(UNSURE)} /> : null}
        </div>
      ) : (
        <SelectionCards type="single" aria-label={question.title} value={typeof value === "string" ? value : null} onValueChange={(next) => set(next)} options={[...asOptions(question.choices), ...(question.id === "pricing.path" ? [] : [{ value: UNSURE, label: "I'm not sure", description: "We'll mark it as open and come back to it." }])]} />
      )}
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
    <section className="grid gap-3 rounded-2xl border border-border bg-white p-4" aria-labelledby="first-service">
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
    <div className="rounded-xl bg-[#f7f5ff] px-3 py-2">
      <p className="text-lg font-semibold text-strong tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

export function ContextStep({ view, form, update, records, onLeave }: { view: View; form: Form; update: (patch: Patch) => void; records: Known["records"] | null; onLeave: (href: string) => void }) {
  if (!form.priority) return null;
  if (!records) return <Skeleton className="h-64 rounded-2xl" />;
  return <ContextQuestions view={view} form={form} update={update} records={records} onLeave={onLeave} outcome={form.priority} />;
}

function ContextQuestions({ view, form, update, records, onLeave, outcome }: { view: View; form: Form; update: (patch: Patch) => void; records: Known["records"]; onLeave: (href: string) => void; outcome: Priority }) {
  const known: Known = { answers: form.answers, facts: form.facts, records };
  const rows = contextFor(outcome, known);
  // What was open on arrival stays on screen while the owner answers it; only what was already known is set aside.
  const [openOnArrival] = useState(() => new Set(rows.filter((row) => row.answeredBy === null).map((row) => row.question.id)));
  const asked = rows.filter((row) => row.answeredBy === null || openOnArrival.has(row.question.id));
  const set = rows.filter((row) => !asked.includes(row));
  const path = pricingPath(form.answers);
  const info = PRIORITY_INFO.find((item) => item.id === outcome)!;
  const connections = connectionsFor(outcome, form.secondary);
  // The other chosen outcomes' questions, each once (a question two agents share is asked under the first), in short
  // groups that say why and how much is still open. None of them holds up Continue.
  const groups = contextGroups(outcome, form.secondary, known)
    .slice(1)
    .filter((group) => group.rows.length > 0);
  // For Dispatch and Retention the records matter most, so what they can see comes before the questions.
  const questionFields = asked.map((row) => <QuestionField key={row.question.id} question={row.question} form={form} update={update} />);
  return (
    <>
      <StepHeading id="step-heading" eyebrow={`Step 3 · ${info.title}`} title="Add what makes your first result useful" lead="Only what changes what Selestial prepares. Everything else can wait." />
      {outcome !== "dispatch" && outcome !== "retention" ? questionFields : null}

      {["pricing", "sales", "booking"].includes(outcome) && path === "existing" && records.activeServices === 0 ? <FirstService prepared={view.prepared.service} /> : null}
      {["pricing", "sales", "booking"].includes(outcome) && path === "assist" ? <BusinessInputs compact sections={["costs"]} /> : null}
      {["pricing", "sales", "booking"].includes(outcome) && path === "later" ? <Why>Customers can ask for a quote until you set prices. Any example prices Selestial prepares are marked as examples and are never published by themselves.</Why> : null}

      {outcome === "booking" ? (
        <details className="group rounded-2xl border border-border bg-white">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            Booking hours and ZIP codes <span className="text-xs font-normal text-muted-foreground">Optional now, needed before publishing</span>
            <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
          </summary>
          <div className="border-t border-border p-3">
            <BusinessInputs compact sections={["availability"]} />
          </div>
        </details>
      ) : null}

      {outcome === "dispatch" ? (
        <section className="grid gap-3 rounded-2xl border border-border bg-white p-4" aria-labelledby="dispatch-records">
          <h2 id="dispatch-records" className="text-base font-semibold text-strong">
            What Dispatch can see
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <Count label="Upcoming jobs, next 2 weeks" value={records.upcomingJobs} />
            <Count label="Cleaners ready for work" value={records.readyCleaners} />
          </div>
          <p className="text-sm text-muted-foreground">
            {records.upcomingJobs === 0
              ? "Add one upcoming job, and Dispatch reviews its coverage. Without one, your dispatch setup is still prepared and the review starts the moment a job is added."
              : records.readyCleaners === 0
                ? "Add your cleaners so Dispatch can propose who could cover each job. It never invents cleaners or availability."
                : "Dispatch has what it needs for a first coverage review. It proposes cleaners; it sends no offers without your permission."}
          </p>
          <div className="flex flex-wrap gap-2">
            <HandoffButton href="/app/schedule" onLeave={onLeave} variant={records.upcomingJobs === 0 ? "primary" : "outline"}>
              Add one upcoming job
            </HandoffButton>
            <HandoffButton href="/app/cleaners/import" onLeave={onLeave}>
              Import cleaners
            </HandoffButton>
            {form.answers["jobs.where"] === "software" ? null : (
              <HandoffButton href="/app/migration" onLeave={onLeave} variant="ghost">
                Bring in your schedule
              </HandoffButton>
            )}
          </div>
          {form.answers["jobs.where"] === "software" ? <Switching onLeave={onLeave} /> : null}
        </section>
      ) : null}

      {outcome === "retention" ? (
        <section className="grid gap-3 rounded-2xl border border-border bg-white p-4" aria-labelledby="retention-records">
          <h2 id="retention-records" className="text-base font-semibold text-strong">
            What Retention can see
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <Count label="Customers" value={records.customers} />
            <Count label="Completed visits, 90 days" value={records.completedJobs} />
          </div>
          <p className="text-sm text-muted-foreground">
            {records.customers === 0 ? "Retention needs your customer list and past visits to find real follow-up opportunities. It never guesses who is at risk." : "Retention reviews these records for follow-ups that are actually due. Nothing is sent to a customer from setup."}
          </p>
          <div className="flex flex-wrap gap-2">
            {form.answers["customers.where"] === "software" ? null : (
              <HandoffButton href="/app/migration" onLeave={onLeave} variant={records.customers === 0 ? "primary" : "outline"}>
                Import customers and past visits
              </HandoffButton>
            )}
            <HandoffButton href="/app/clients" onLeave={onLeave} variant="ghost">
              Add a customer
            </HandoffButton>
          </div>
          {form.answers["customers.where"] === "software" ? <Switching onLeave={onLeave} /> : null}
        </section>
      ) : null}

      {outcome === "dispatch" || outcome === "retention" ? questionFields : null}

      {outcome === "recruiter" && (many(form.answers["hiring.sources"]).includes("email") || records.hiringInbox !== "none") ? (
        <section className="grid gap-2 rounded-2xl border border-border bg-white p-4" aria-labelledby="hiring-inbox">
          <h2 id="hiring-inbox" className="text-base font-semibold text-strong">
            Your hiring inbox {records.hiringInbox === "connected" ? <Check className="inline size-4 text-success" aria-label="connected" /> : null}
          </h2>
          <p className="text-sm text-muted-foreground">
            {records.hiringInbox === "connected"
              ? "Connected. Recruiter reads it only for applications, and invites nobody until a role is open and you allow it."
              : records.hiringInbox === "broken"
                ? "Your hiring inbox stopped working. Reconnect it, or continue: your role draft doesn't need it."
                : "Optional. Recruiter can read it only for job applications, after you authorize it. Nothing is read until then, and your role draft doesn't need it."}
          </p>
          {records.hiringInbox !== "connected" ? (
            <div>
              <HandoffButton href="/app/agents/recruiter/applicants" onLeave={onLeave}>
                {records.hiringInbox === "broken" ? "Reconnect your hiring inbox" : "Connect your hiring inbox"}
              </HandoffButton>
            </div>
          ) : null}
        </section>
      ) : null}

      {groups.map((group) => (
        <OtherOutcome key={group.outcome} outcome={group.outcome} open={group.open} rows={group.rows} form={form} update={update} />
      ))}

      {connections.length ? (
        <details className="group rounded-2xl border border-border bg-white">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            Connections that help (optional)
            <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
          </summary>
          <ul className="grid gap-2 border-t border-border p-3 sm:grid-cols-2">
            {connections.map((connection) => (
              <li key={connection.id} className="grid gap-1 rounded-xl border border-border px-3.5 py-3 text-sm">
                <span className="font-medium text-strong">{connection.title}</span>
                <span className="text-muted-foreground">{connection.does}</span>
                <span>
                  <HandoffButton href={connection.href} onLeave={onLeave} variant="ghost">
                    Set up
                  </HandoffButton>
                </span>
              </li>
            ))}
          </ul>
          <p className="px-4 pb-3 text-xs text-muted-foreground">None is required. If a connection fails, you can come back and continue without it.</p>
        </details>
      ) : null}

      {set.length ? (
        <details className="rounded-xl bg-muted/40 px-3 py-2.5 text-sm">
          <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-strong">
            <CircleHelp className="size-4 text-muted-foreground" aria-hidden />
            Not asked: already known ({set.length})
          </summary>
          <ul className="mt-2 grid gap-1 text-muted-foreground">
            {set.map((row) => (
              <li key={row.question.id}>
                {row.question.title} <span className="text-xs">· {row.answeredBy}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {!asked.length && outcome !== "dispatch" && outcome !== "retention" ? <Why>Nothing else to ask: what you already gave covers it.</Why> : null}
    </>
  );
}

/** One other chosen outcome's questions, collapsed, with why they're asked and how many are still open. */
function OtherOutcome({ outcome, open, rows, form, update }: { outcome: Priority; open: number; rows: ReturnType<typeof contextFor>; form: Form; update: (patch: Patch) => void }) {
  const info = OUTCOMES[outcomeOf(outcome)];
  const later = rows.filter((row) => row.answeredBy === null && row.question.optional);
  return (
    <details className="group rounded-2xl border border-border bg-white">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        <AgentAvatar agent={OUTCOME_AGENT[outcomeOf(outcome)]} size="xs" />
        {info.title}
        <span className="text-xs font-normal text-muted-foreground">{open ? `${open} ${open === 1 ? "decision" : "decisions"} open` : "Nothing open"}</span>
        <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="grid gap-4 border-t border-border p-4">
        <Why>These shape what’s prepared for “{info.title}”. Optional now: anything left open is named in your results.</Why>
        {rows
          .filter((row) => row.answeredBy === null)
          .map((row) => (
            <QuestionField key={row.question.id} question={row.question} form={form} update={update} />
          ))}
        {later.length ? (
          <div>
            <Button variant="ghost" size="sm" onClick={() => update({ answers: Object.fromEntries(later.map((row) => [row.question.id, UNSURE])) })}>
              Decide later
            </Button>
            <p className="mt-1 text-xs text-muted-foreground">{info.title} is still prepared; what these answers shape waits and is listed as a decision for you.</p>
          </div>
        ) : null}
      </div>
    </details>
  );
}

/** Whether "Add context" has anything to show. When it doesn't, the flow passes through it. */
export function contextNeeded(outcome: Priority | null, form: Form, records: Known["records"] | null, hasService: boolean): boolean {
  if (!outcome || !records) return true;
  const known: Known = { answers: form.answers, facts: form.facts, records };
  if (contextFor(outcome, known).some((row) => row.answeredBy === null)) return true;
  // Another chosen outcome with something open shows the step too (its group is optional, never blocking).
  if (contextGroups(outcome, form.secondary, known).some((group) => !group.primary && group.open > 0)) return true;
  if (outcome === "dispatch" && (records.upcomingJobs === 0 || records.readyCleaners === 0)) return true;
  if (outcome === "retention" && records.customers === 0) return true;
  const path = pricingPath(form.answers);
  if (["pricing", "sales", "booking"].includes(outcome) && ((path === "existing" && records.activeServices === 0 && !hasService) || path === "assist")) return true;
  return false;
}

/** Required questions still open, for the Continue button's reason. */
export function contextBlocked(outcome: Priority | null, form: Form, records: Known["records"] | null): string | null {
  if (!outcome || !records) return null;
  const known: Known = { answers: form.answers, facts: form.facts, records };
  const open = contextFor(outcome, known).filter((row) => row.answeredBy === null && !row.question.optional);
  return open.length ? `Answer “${open[0].question.title}”, or choose “I'm not sure”.` : null;
}

// ── 4. Build ────────────────────────────────────────────────────────────────────────────────────────

const AGENT_FOR: Record<Priority, AgentId | null> = { sales: "sales", dispatch: "dispatch", recruiter: "recruiter", retention: "retention", pricing: "sales", booking: "sales", marketing: "marketing", prospector: "prospector", care: "customer-care", quality: "quality" };

function Permissions({ outcome }: { outcome: Priority }) {
  const { companyId } = useCompany();
  const permissions = useQuery(api.permissions.list, { companyId });
  const agent = AGENT_FOR[outcome];
  const actions = (permissions?.actions ?? []).filter((action) => action.agent === agent) as (Action & { agent: string })[];
  return (
    <section className="grid gap-2 rounded-2xl border border-border bg-white p-4" aria-labelledby="control-heading">
      <h2 id="control-heading" className="flex items-center gap-2 text-sm font-semibold text-strong">
        <ShieldCheck className="size-4 text-[#6838ef]" aria-hidden />
        Your agents can prepare work now. You stay in control of what gets published, sent, or spent.
      </h2>
      <ul className="grid gap-1 text-sm text-muted-foreground">
        <li>
          <span className="font-medium text-strong">Prepared for you:</span> drafts, previews and reviews inside your workspace. Nobody outside sees them.
        </li>
        <li>
          <span className="font-medium text-strong">Needs your approval:</span> publishing a service, booking form or role, prices, agreement terms, and anything that costs money.
        </li>
        <li>
          <span className="font-medium text-strong">Sent only with your permission:</span> messages to customers, applicants or cleaners follow the settings below and are checked again when they go.
        </li>
      </ul>
      {actions.length ? (
        <details className="group rounded-xl border border-border">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            What {actions[0] ? (agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : "") : ""} may do on its own
            <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
          </summary>
          <div className="border-t border-border px-3 py-2">
            <p className="text-xs text-muted-foreground">These are your current settings. Building your workspace changes none of them.</p>
            <ul className="divide-y divide-border">
              {actions.map((action) => (
                <PermissionRow key={action.key} action={action} canEdit />
              ))}
            </ul>
          </div>
        </details>
      ) : null}
    </section>
  );
}

type Preview = Extract<NonNullable<FunctionReturnType<typeof api.setup.buildStatus>>, { started: false }>;

const KIND_WORDS: Record<string, string> = { services: "Service drafts", booking: "Booking form preview", agreements: "Agreement drafts", standards: "Job standards" };

type TeamPreview = NonNullable<FunctionReturnType<typeof api.setup.preview>>;

const OTHER_WORDS: Record<TeamPreview["others"][number]["state"], string> = { prepared: "Prepared with your build", set_up_later: "Set up later", needs_plan: "Needs a plan", paused: "Paused" };

/**
 * Screen 5, "Here's what your team can prepare": the first outcome's private preview, made from the Owner's own
 * answers (labeled Preview, never Example), with the decisions still open and an Edit details action; the other
 * chosen outcomes in a compact list. Nothing here is a record, a published page or a sent message.
 */
export function TeamPreviewPanel({ preview, onEdit }: { preview: TeamPreview | null | undefined; onEdit: () => void }) {
  if (preview === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  if (!preview) return null;
  const { primary, others } = preview;
  return (
    <section className="grid gap-3" aria-labelledby="team-preview">
      <h2 id="team-preview" className="text-base font-semibold text-strong">
        Here’s what your team can prepare
      </h2>
      {primary ? (
        <article className="grid gap-4 rounded-2xl border border-brand-500/30 bg-[#fbfaff] p-4 sm:p-5">
          <header className="flex flex-wrap items-start gap-3">
            <AgentAvatar agent={OUTCOME_AGENT[primary.outcome]} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-muted-foreground">{OUTCOMES[primary.outcome].title}</p>
              <h3 className="text-lg font-semibold text-strong">{primary.title}</h3>
            </div>
            <span className="rounded-full bg-[#eee8ff] px-2.5 py-1 text-xs font-semibold text-[#5126c7]">{primary.label}</span>
          </header>
          <div className="grid gap-3 sm:grid-cols-2">
            {primary.sections.map((section) => (
              <div key={section.heading} className="rounded-xl border border-border bg-white px-3.5 py-3">
                <h4 className="text-xs font-semibold text-muted-foreground">{section.heading}</h4>
                <ul className="mt-1.5 grid gap-1 text-sm text-strong">
                  {section.lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          {primary.decisions.length ? (
            <div className="rounded-xl bg-amber-50 px-3.5 py-3 text-sm">
              <p className="font-medium text-strong">{primary.decisions.length === 1 ? "1 decision for you" : `${primary.decisions.length} decisions for you`}</p>
              <ul className="mt-1 grid gap-0.5 text-muted-foreground">
                {primary.decisions.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">{primary.after}</p>
            <Button variant="outline" size="sm" onClick={onEdit}>
              <PenLine aria-hidden />
              Edit details
            </Button>
          </div>
        </article>
      ) : null}
      {others.length ? (
        <ul className="grid gap-1.5" aria-label="Your other choices">
          {others.map((row) => (
            <li key={row.outcome} className="flex items-start gap-3 rounded-xl border border-border bg-white px-3.5 py-2.5 text-sm">
              <AgentAvatar agent={OUTCOME_AGENT[row.outcome]} size="xs" />
              <span className="min-w-0">
                <span className="block font-medium text-strong">
                  {row.title} <span className="text-xs font-normal text-muted-foreground">· {OTHER_WORDS[row.state]}</span>
                </span>
                <span className="block text-xs text-muted-foreground">{row.line}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * The plan step, shown only when the verified plan doesn't open the first outcome: which plan, and that the next
 * dialog is the real purchase (price, taxes, renewal, credits and any card check, from billing). An Owner whose plan
 * already includes it never sees this, and is never asked to verify a card again.
 */
export function PlanStep({ plan, returning }: { plan: { name: string; monthlyCents: number | null }; returning: boolean }) {
  return (
    <section className="grid gap-1.5 rounded-2xl border border-border bg-white px-4 py-3.5 text-sm" aria-labelledby="plan-step">
      <h2 id="plan-step" className="font-semibold text-strong">
        {returning ? `Confirming ${plan.name}…` : `Activate ${plan.name} to build this`}
      </h2>
      <p className="text-muted-foreground">
        {returning
          ? "Billing is confirming your plan. Your preview and answers are saved; this page continues once it's confirmed."
          : `Next you'll see ${plan.name}'s price${plan.monthlyCents ? ` (${(plan.monthlyCents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })} a month before any offer)` : ""}, taxes, what's due today, when it renews, its included credits, and how you'll pay, before you agree to anything. A temporary $1 card check may be held and released; it is never charged.`}
      </p>
    </section>
  );
}

export function BuildStep({ preview, outcome }: { preview: Preview | null | undefined; outcome: Priority }) {
  if (!preview) return <Skeleton className="h-48 rounded-2xl" />;
  const items = [...preview.configure.map((kind) => ({ key: kind, agent: "sales" as AgentId, title: KIND_WORDS[kind] ?? kind, note: null as string | null })), ...preview.tasks.map((task) => ({ key: task.template, agent: task.agent as AgentId, title: task.title, note: task.startsBlocked ? task.blocker : null }))];
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Step 4 · Build" title="Build my workspace" lead={preview.sentence} />
      <section className="grid gap-2" aria-labelledby="will-prepare">
        <h2 id="will-prepare" className="text-xs font-semibold text-muted-foreground">
          What will be prepared
        </h2>
        <ul className="grid gap-2">
          {items.map((item) => (
            <li key={item.key} className={cn("flex items-start gap-3 rounded-xl border border-border bg-white px-3.5 py-3 text-sm")}>
              <AgentAvatar agent={item.agent} size="xs" />
              <span className="min-w-0">
                <span className="block font-medium text-strong">{item.title}</span>
                {item.note ? <span className="block text-xs text-muted-foreground">Will wait: {item.note}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <Permissions outcome={outcome} />
      <Why>It runs in the background: you can leave, and it keeps going. Pressing it again, or refreshing, never makes a second copy of anything.</Why>
    </>
  );
}


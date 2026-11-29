"use client";

/**
 * The question Recruiter asks next, as controls: cards for the kind of role, chips for days, small fields for
 * place and pay. The next question comes from what the role is still missing, so a refresh resumes where the
 * owner left off, and every question can also be answered in the message box. Suggestions are labeled as
 * suggestions; "Decide later" is offered where nothing stops the application from being shared without it.
 */
import { useMutation } from "convex/react";
import { useId, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Lightbulb } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ChoiceChips } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { availabilityWords, control, DAYS } from "./role-preview";
import { Problem, useSaving, type Known, type Setup } from "./shared";

export const KINDS = [
  { key: "residential", label: "Residential cleaner", hint: "Homes and apartments" },
  { key: "commercial", label: "Commercial or office cleaner", hint: "Offices and commercial spaces" },
  { key: "str_turnover", label: "STR turnover cleaner", hint: "Short-term rental resets between guests" },
  { key: "other", label: "Another role", hint: "Tell me which" },
] as const;

export type StepId = "kind" | "headcount" | "location" | "availability" | "responsibilities" | "pay";

/** What to ask next, from what the role still lacks. Null: nothing more is needed to move on. */
export function nextStep(setup: Setup | null, skipped: ReadonlySet<string>): StepId | null {
  const role = setup?.role;
  if (!role) return "kind";
  if (role.status !== "draft") return null;
  const state = (key: string) => role.parts.find((row) => row.key === key)?.state;
  const order: [StepId, boolean][] = [
    ["kind", state("title") === "missing"],
    ["headcount", state("openings") === "missing" || state("engagement") === "missing"],
    ["location", state("location") === "missing"],
    ["availability", state("requiredAvailability") === "missing"],
    ["responsibilities", state("responsibilities") === "missing" || state("responsibilities") === "suggested"],
    ["pay", state("compensation") === "missing"],
  ];
  return order.find(([id, needed]) => needed && !skipped.has(id))?.[0] ?? null;
}

const LATER: Record<StepId, string> = {
  kind: "",
  headcount: "You'll need this before you can publish.",
  location: "You'll need this before you can publish.",
  availability: "You'll need this before you can publish.",
  responsibilities: "You'll need this before you can publish.",
  pay: "Applicants can still apply. No offer can go out until you approve pay.",
};
const REQUIRED_TO_PUBLISH: StepId[] = ["headcount", "location", "availability", "responsibilities"];

function Shell({ id, title, children, onLater, step }: { id: string; title: string; children: React.ReactNode; onLater?: () => void; step: StepId }) {
  return (
    <section aria-labelledby={id} className="grid gap-3 rounded-2xl border border-brand-500/20 bg-card p-4 shadow-sm motion-safe:animate-in motion-safe:fade-in-0">
      <h3 id={id} className="text-sm font-semibold text-strong">
        {title}
      </h3>
      {children}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>Or just tell me in the message box.</span>
        {onLater ? (
          <button type="button" onClick={onLater} className="font-medium text-brand-300 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            Decide later
          </button>
        ) : null}
      </div>
      {onLater ? <p className="text-xs text-muted-foreground">{LATER[step]}</p> : null}
    </section>
  );
}

export function GuidedQuestion({ step, setup, known, skip, owner }: { step: StepId; setup: Setup | null; known: Known; skip: (id: StepId) => void; owner: boolean }) {
  const { companyId } = useCompany();
  const save = useMutation(api.recruiterSetup.saveRoleDraft);
  const setPay = useMutation(api.recruiterSetup.setPay);
  const { busy, problem, run } = useSaving();
  const id = useId();
  const [title, setTitle] = useState("");
  const [other, setOther] = useState(false);
  const [openings, setOpenings] = useState("");
  const [engagement, setEngagement] = useState("");
  const [help, setHelp] = useState(false);
  const [place, setPlace] = useState("");
  const [days, setDays] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [editingText, setEditingText] = useState(false);
  const [amount, setAmount] = useState("");
  const role = setup?.role;
  const baseRev = role?.rev;
  const later = REQUIRED_TO_PUBLISH.includes(step) || step === "pay" ? () => skip(step) : undefined;

  if (step === "kind") {
    return (
      <Shell id={id} title={role ? "What should this role be called?" : "What kind of cleaner do you need?"} step={step}>
        {!other ? (
          <div className="grid gap-2 sm:grid-cols-2" role="group" aria-labelledby={id}>
            {KINDS.map((kind) => (
              <button
                key={kind.key}
                type="button"
                disabled={busy}
                onClick={() => (kind.key === "other" ? setOther(true) : void run(() => save({ companyId, kind: kind.key })))}
                className={cn("rounded-xl border border-border bg-background px-3 py-2.5 text-left text-sm transition-colors hover:border-brand-500/50 hover:bg-brand-950 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-60 motion-reduce:transition-none")}
              >
                <span className="block font-semibold text-strong">{kind.label}</span>
                <span className="block text-xs text-muted-foreground">{kind.hint}</span>
              </button>
            ))}
          </div>
        ) : (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (title.trim()) void run(() => save({ companyId, kind: "other", title: title.trim(), baseRev }));
            }}
          >
            <label className="grid min-w-0 flex-1 gap-1 text-xs text-muted-foreground">
              Role title
              <input className={control} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="For example, Window cleaner" autoFocus />
            </label>
            <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!title.trim()}>
              Start this role
            </Button>
          </form>
        )}
        <Problem problem={problem} />
      </Shell>
    );
  }

  if (step === "headcount") {
    const filled = role?.parts.find((row) => row.key === "openings")?.state !== "missing";
    const engaged = role?.parts.find((row) => row.key === "engagement")?.state !== "missing";
    return (
      <Shell id={id} title="How many people, and how will you work with them?" onLater={later} step={step}>
        <div className="grid gap-3 sm:grid-cols-2">
          {!filled ? (
            <label className="grid gap-1 text-xs text-muted-foreground">
              Openings
              <input className={control} type="number" min={1} max={500} inputMode="numeric" value={openings} onChange={(event) => setOpenings(event.target.value)} />
            </label>
          ) : null}
          {!engaged ? (
            <label className="grid gap-1 text-xs text-muted-foreground">
              Engagement
              <select className={control} value={engagement} onChange={(event) => setEngagement(event.target.value)}>
                <option value="">Choose…</option>
                <option value="contractor">Independent contractor</option>
                <option value="employee">Employee</option>
              </select>
            </label>
          ) : null}
        </div>
        {!engaged ? (
          <div className="grid gap-1.5">
            <button type="button" aria-expanded={help} onClick={() => setHelp((on) => !on)} className="inline-flex items-center gap-1.5 justify-self-start text-xs font-medium text-brand-300 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
              <Lightbulb className="size-3.5" aria-hidden /> Help me decide
            </button>
            {help ? (
              <p className="rounded-lg border border-dashed border-brand-500/40 bg-brand-950/60 px-3 py-2 text-xs text-foreground">
                <span className="font-semibold">Suggestion, not advice:</span> who decides how, when and where the work is done matters, and the rules differ by state. Recruiter won&apos;t choose for you. If you&apos;re unsure, ask your accountant or an employment lawyer before you publish.
              </p>
            ) : null}
          </div>
        ) : null}
        <Problem problem={problem} />
        <div>
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            disabled={(!filled && !Number(openings)) || (!engaged && !engagement)}
            onClick={() => void run(() => save({ companyId, baseRev, ...(!filled ? { openings: Number(openings) } : {}), ...(!engaged ? { engagement: engagement as "contractor" | "employee" } : {}) }))}
          >
            Save
          </Button>
        </div>
      </Shell>
    );
  }

  if (step === "location") {
    const area = known.serviceArea;
    const hasKnown = Boolean(area) || known.postalCodes.length > 0;
    return (
      <Shell id={id} title="Where will they work?" onLater={later} step={step}>
        {hasKnown ? (
          <p className="text-xs text-muted-foreground">
            I have your company name and service area. We can use those or change them for this role.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {area ? (
            <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => save({ companyId, baseRev, location: area, source: "company", sourceNote: "Company profile", ...(known.postalCodes.length ? { coverageAreas: known.postalCodes.slice(0, 50) } : {}) }))}>
              Use {area.length > 40 ? `${area.slice(0, 40)}…` : area}
            </Button>
          ) : null}
        </div>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (place.trim()) void run(() => save({ companyId, baseRev, location: place.trim() }));
          }}
        >
          <label className="grid min-w-0 flex-1 gap-1 text-xs text-muted-foreground">
            City or area for this role
            <input className={control} value={place} onChange={(event) => setPlace(event.target.value)} placeholder="Austin, TX" />
          </label>
          <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!place.trim()}>
            Save
          </Button>
        </form>
        <Problem problem={problem} />
      </Shell>
    );
  }

  if (step === "availability") {
    return (
      <Shell id={id} title="Which days do people need to be available?" onLater={later} step={step}>
        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" variant="outline" onClick={() => setDays(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"])}>
            Weekdays
          </Button>
          <Button size="xs" variant="outline" onClick={() => setDays(["Saturday", "Sunday"])}>
            Weekends
          </Button>
          <Button size="xs" variant="outline" onClick={() => setDays([...DAYS])}>
            Any day
          </Button>
        </div>
        <ChoiceChips aria-label="Days" density="compact" value={days} onValueChange={setDays} options={DAYS.map((day) => ({ value: day, label: day.slice(0, 3) }))} />
        <Problem problem={problem} />
        <div>
          <Button size="sm" variant="primary" loading={busy} disabled={days.length === 0} onClick={() => void run(() => save({ companyId, baseRev, requiredAvailability: availabilityWords(days), availableDays: days }))}>
            Save
          </Button>
        </div>
      </Shell>
    );
  }

  if (step === "responsibilities") {
    const suggestion = role?.suggestions.find((row) => row.field === "responsibilities");
    return (
      <Shell id={id} title="What will they do?" onLater={later} step={step}>
        {suggestion && !editingText ? (
          <div className="grid gap-2">
            <p className="rounded-lg border border-dashed border-brand-500/40 bg-brand-950/60 px-3 py-2 text-sm text-foreground">
              <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-brand-300">
                <Lightbulb className="size-3" aria-hidden /> Suggestion
              </span>
              {suggestion.text}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="primary" loading={busy} onClick={() => void run(() => save({ companyId, baseRev, acceptSuggestions: ["responsibilities"] }))}>
                Use this
              </Button>
              <Button size="sm" variant="outline" onClick={() => { setText(suggestion.text); setEditingText(true); }}>
                Edit it first
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-2">
            <textarea className={control} rows={4} aria-label="Responsibilities" value={text} onChange={(event) => setText(event.target.value)} placeholder="What will this person do on a typical day?" />
            <div>
              <Button size="sm" variant="primary" loading={busy} disabled={!text.trim()} onClick={() => void run(() => save({ companyId, baseRev, responsibilities: text.trim() }))}>
                Save
              </Button>
            </div>
          </div>
        )}
        <Problem problem={problem} />
      </Shell>
    );
  }

  // Pay: the owner's own approval, never a default.
  const contractor = role?.parts.find((row) => row.key === "engagement")?.value?.startsWith("Independent");
  const chosen = role?.parts.find((row) => row.key === "engagement")?.state !== "missing";
  return (
    <Shell id={id} title="What will you pay?" onLater={later} step={step}>
      {!owner ? (
        <p className="text-xs text-muted-foreground">Only the Owner approves pay.</p>
      ) : !chosen ? (
        <p className="text-xs text-warning-foreground">Choose contractor or employee first. Pay is a share of each job for contractors and an hourly rate for employees.</p>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const value = Number(amount);
            if (value > 0) void run(async () => { await setPay({ companyId, pay: contractor ? { kind: "share", shareBps: Math.round(value * 100) } : { kind: "hourly", hourlyCents: Math.round(value * 100) } }); return { ok: true }; });
          }}
        >
          <label className="grid gap-1 text-xs text-muted-foreground">
            {contractor ? "Share of each job (%)" : "Hourly rate ($)"}
            <input className={control} type="number" min={0} step="0.01" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!(Number(amount) > 0)}>
            Approve this pay
          </Button>
        </form>
      )}
      <Problem problem={problem} />
    </Shell>
  );
}

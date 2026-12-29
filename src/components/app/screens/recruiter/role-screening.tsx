"use client";

/**
 * A role's screening, inside the role (Recruiter's Playbook, Roles): what is required, what is preferred and for how many
 * points, what a person checks, and exactly what each reads on the application. A draft until the Owner approves what is
 * on screen. The four examples and the effect on recent applicants come from the same code that screens people.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Check, ChevronDown, Plus, TriangleAlert, X } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields";
import { TimezoneNote } from "@/components/ui/fields/schedule";
import { ChoiceChips, SegmentedControl, Select, SelectionCards, SwitchRow } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { WEEKDAYS } from "../../../../../convex/lib/recruiter/formDefinition";
import { expectation, EQUIPMENT_WORDS, type Rubric, type Rule } from "../../../../../convex/lib/recruiter/match/rules";
import { matchWords } from "../../../../../convex/lib/recruiter/match/evaluate";
import { StandingBadge } from "./match";

type View = FunctionReturnType<typeof api.screeningRules.forRole>;
type Question = View["questions"][number];
type Test = Rule["test"];

export const timeOf = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
export const minuteOf = (value: string): number | null => {
  const found = /^(\d{2}):(\d{2})$/.exec(value);
  return found ? Number(found[1]) * 60 + Number(found[2]) : null;
};
const USE_WORDS: Record<Rule["use"], string> = { required: "Required", preferred: "Preferred", manual: "A person checks" };
const KIND_WORDS: Record<string, string> = { yes_no: "Yes or no", choice: "One choice", multi: "Several choices", number: "A number", date: "A date", hours: "Days and hours" };

/** The company's own switch. Off: applicants are read as they always were. */
export function ScreeningSwitch({ available, on }: { available: boolean; on: boolean }) {
  const { companyId, role } = useCompany();
  const set = useMutation(api.screeningRules.setCompany);
  const { busy, error, run } = useRun();
  return (
    <div>
      <SwitchRow
        title="Screen applicants by rules you approve"
        description="Each role says what is required and what is preferred. Recruiter checks every new application against it, shows you why, and asks for what's missing. A person still decides."
        checked={on}
        disabled={role !== "owner" || busy || (!available && !on)}
        onChange={(next) => void run(() => set({ companyId, on: next }))}
        effect="immediate"
        requirement={!available ? "Not available on Selestial yet." : role !== "owner" ? "Only the Owner changes this." : undefined}
        consequence={on ? "Only roles whose screening you approved use it. Turning it off keeps every result already found." : "Off. Applications show their answers and what is missing, with no score."}
      />
      <FormError message={error} />
    </div>
  );
}

export function RoleScreening({ needId }: { needId: Id<"hiringNeeds"> }) {
  const { companyId } = useCompany();
  const view = useQuery(api.screeningRules.forRole, { companyId, needId });
  const [restarting, setRestarting] = useState(false);
  if (!view) return <Skeleton className="h-96 rounded-2xl" />;
  if (!view.companyOn) return <Panel><ScreeningSwitch available={view.available} on={false} /></Panel>;
  if (!view.rubric || restarting) return <StartScreening needId={needId} view={view} onDone={() => setRestarting(false)} onCancel={view.rubric ? () => setRestarting(false) : undefined} />;
  return <Editor key={needId} needId={needId} view={view} rubric={view.rubric} onRestart={() => setRestarting(true)} />;
}

// ── Starting ─────────────────────────────────────────────────────────────────────────────────────

function StartScreening({ needId, view, onDone, onCancel }: { needId: Id<"hiringNeeds">; view: View; onDone: () => void; onCancel?: () => void }) {
  const { companyId, timezone } = useCompany();
  const start = useMutation(api.screeningRules.start);
  const { busy, error, run, setError } = useRun();
  const [template, setTemplate] = useState<string>(view.templates.find((row) => row.fits)?.key ?? view.templates[0].key);
  const [days, setDays] = useState<string[]>([]);
  const [match, setMatch] = useState<"all" | "any" | "">("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [jobs, setJobs] = useState("");
  const [equipment, setEquipment] = useState<keyof typeof EQUIPMENT_WORDS>("not_said");
  const [experience, setExperience] = useState<"preferred" | "required">("preferred");
  if (!view.canDraft) return <Panel title="Screening"><p className="text-sm text-muted-foreground">No screening yet. An Owner or Manager sets it up.</p></Panel>;
  const [a, b] = [minuteOf(from), minuteOf(to)];
  return (
    <Panel title={onCancel ? "Start over from a template" : "Set up screening"}>
      <form
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!days.length) return setError("Choose the days the shift needs.");
          if (days.length > 1 && !match) return setError("Say whether someone has to work every one of those days, or any of them.");
          if ((a === null) !== (b === null)) return setError("Give both when the shift starts and when it ends, or leave both empty.");
          void run(async () => {
            const done = await start({ companyId, needId, template: template as never, shift: { days, match: match || "all", from: a, to: b }, ...(jobs ? { jobsPerWeek: Number(jobs) } : {}), equipment, experience, ...(view.rubric ? { expectedRevision: view.rubric.draftRevision } : {}) });
            if (!done.ok) setError(done.why);
            else onDone();
          });
        }}
      >
        <SelectionCards type="single" aria-label="What kind of work is it?" value={template} onValueChange={(next) => setTemplate(next)} options={view.templates.map((row) => ({ value: row.key, label: row.name, description: row.blurb }))} />
        <fieldset className="grid gap-3">
          <legend className="mb-1 text-sm font-medium text-strong">When is the shift?</legend>
          <ChoiceChips aria-label="Days" value={days} onValueChange={(next: string[]) => setDays(WEEKDAYS.filter((day) => next.includes(day)))} options={WEEKDAYS.map((day) => ({ value: day, label: day }))} />
          {days.length > 1 ? (
            <SegmentedControl label="Which days must they work?" value={match} onChange={(next) => setMatch(next)} options={[{ id: "all", label: days.length === 2 ? "Both days" : "Every one of these days" }, { id: "any", label: "Any of these days" }]} />
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Starts" hint="Leave both times empty to check only the days.">
              <TextInput type="time" value={from} onChange={(event) => setFrom(event.target.value)} />
            </Field>
            <Field label="Ends" hint={a !== null && b !== null && b <= a ? "Ends the next day." : undefined}>
              <TextInput type="time" value={to} onChange={(event) => setTo(event.target.value)} />
            </Field>
          </div>
          <TimezoneNote timezone={timezone} />
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Fewest jobs a week" hint="Empty: not required.">
            <NumberField value={jobs} onChange={setJobs} min={1} max={60} />
          </Field>
          <Field label="Prior experience">
            <Select value={experience} onValueChange={(next) => setExperience((next ?? "preferred") as "preferred")} options={[{ value: "preferred", label: "Preferred" }, { value: "required", label: "Required" }]} />
          </Field>
          <Field label="Who supplies the equipment?">
            <Select value={equipment} onValueChange={(next) => setEquipment((next ?? "not_said") as "company")} options={Object.entries(EQUIPMENT_WORDS).map(([value, label]) => ({ value, label }))} />
          </Field>
        </div>
        <p className="text-sm text-muted-foreground">This makes a draft and adds the questions it needs to the application&apos;s draft. Applicants see nothing until the Owner approves it.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" variant="primary" loading={busy}>
            Make the draft
          </Button>
          {onCancel ? <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button> : null}
        </div>
        <FormError message={error} />
      </form>
    </Panel>
  );
}

// ── Editing ──────────────────────────────────────────────────────────────────────────────────────

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function Editor({ needId, view, rubric, onRestart }: { needId: Id<"hiringNeeds">; view: View; rubric: NonNullable<View["rubric"]>; onRestart: () => void }) {
  const { companyId, role } = useCompany();
  const save = useMutation(api.screeningRules.save);
  const approve = useMutation(api.screeningRules.approve);
  const setRole = useMutation(api.screeningRules.setRole);
  const { busy, error, run, setError } = useRun();
  const [local, setLocal] = useState<{ rubric: Rubric; revision: number } | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const draft = local?.rubric ?? rubric.draft;
  const dirty = local !== null && !same(local.rubric, rubric.draft);
  const leave = useUnsavedWarning(dirty, undefined, "this role's screening");
  const questions = useMemo(() => new Map(view.questions.map((row) => [row.key, row])), [view.questions]);
  const change = (next: Rubric) => {
    setDone(null);
    setLocal({ rubric: next, revision: local?.revision ?? rubric.draftRevision });
  };
  const changeRule = (key: string, next: Partial<Rule>) => change({ ...draft, rules: draft.rules.map((rule) => (rule.key === key ? { ...rule, ...next } : rule)) });
  const points = draft.rules.filter((rule) => rule.use === "preferred").reduce((sum, rule) => sum + (rule.weight || 0), 0);
  const preferred = draft.rules.some((rule) => rule.use === "preferred");
  const groups = (["required", "preferred", "manual"] as const).map((use) => ({ use, rules: draft.rules.filter((rule) => rule.use === use) }));

  const onSave = () =>
    run(async () => {
      const result = await save({ companyId, needId, rubric: draft, expectedRevision: local?.revision ?? rubric.draftRevision });
      if (!result.ok) return setConflict(result.why);
      setLocal(null);
      setConflict(null);
      setDone("Draft saved. Nothing changed for applicants.");
    });

  return (
    <div className="grid gap-4">
      {leave}
      <Panel
        title="What this role looks for"
        action={
          <div className="flex flex-wrap items-center gap-2">
            {rubric.on ? <Badge variant="success" size="sm">In use, version {rubric.publishedVersion}</Badge> : rubric.publishedVersion ? <Badge variant="outline" size="sm">Off</Badge> : <Badge variant="info" size="sm">Draft, not in use</Badge>}
            {rubric.on && (rubric.differs || dirty) ? <Badge variant="warning" size="sm">Draft waiting for approval</Badge> : null}
          </div>
        }
      >
        <div className="grid gap-5">
          <p className="text-sm text-muted-foreground">
            Requirements come first: no number of points makes up for one that isn&apos;t met. Points only order a list for you to look through. Nobody is turned down by them.
          </p>
          {groups.map(({ use, rules }) =>
            rules.length === 0 ? null : (
              <section key={use} aria-label={USE_WORDS[use]} className="grid gap-2">
                <h3 className="flex flex-wrap items-baseline gap-2 text-sm font-semibold text-strong">
                  {USE_WORDS[use]}
                  {use === "preferred" ? <span className={cn("text-xs font-normal tabular-nums", points === 100 ? "text-muted-foreground" : "text-destructive-foreground")}>{points} of 100 points</span> : null}
                </h3>
                <ul className="grid gap-2">
                  {rules.map((rule) => (
                    <RuleRow key={rule.key} rule={rule} question={questions.get(rule.field) ?? null} questions={view.questions} problems={rubric.problems.filter((row) => row.rule === rule.key)} sample={rubric.examples[0]?.match.results.find((row) => row.key === rule.key) ?? null} editable={view.canDraft} onChange={(next) => changeRule(rule.key, next)} onRemove={() => change({ ...draft, rules: draft.rules.filter((row) => row.key !== rule.key) })} />
                  ))}
                </ul>
              </section>
            ),
          )}
          {view.canDraft ? (
            adding ? (
              <AddRule questions={view.questions} taken={draft.rules.map((rule) => rule.key)} onAdd={(rule) => (change({ ...draft, rules: [...draft.rules, rule] }), setAdding(false))} onCancel={() => setAdding(false)} />
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                  <Plus aria-hidden /> Add a rule
                </Button>
                <Button size="sm" variant="ghost" onClick={onRestart}>
                  Start over from a template
                </Button>
                <Button size="sm" variant="ghost" render={<Link href="/app/agents/recruiter/forms" />}>
                  Open the application
                </Button>
              </div>
            )
          ) : null}
          <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
            {preferred ? (
              <Field label="Shortlist from" hint="Your “Ready to interview” list starts at this many points. It only sorts a list: nothing is sent, offered or declined.">
                <NumberField value={String(draft.threshold)} onChange={(text) => change({ ...draft, threshold: text === "" ? 0 : Math.min(100, Math.max(0, Math.round(Number(text)))) })} min={0} max={100} disabled={!view.canDraft} />
              </Field>
            ) : null}
            <Field label="Who supplies the equipment?" hint="Shown to you here. It isn't scored, and nobody loses points for not having their own.">
              <Select value={draft.equipment} disabled={!view.canDraft} onValueChange={(next) => change({ ...draft, equipment: (next ?? "not_said") as Rubric["equipment"] })} options={Object.entries(EQUIPMENT_WORDS).map(([value, label]) => ({ value, label }))} />
            </Field>
          </div>
          {rubric.problems.filter((row) => row.rule === null).map((row) => <Problem key={row.words} words={row.words} fix={row.fix} />)}
          {conflict ? (
            <div role="alert" className="grid gap-2 rounded-xl border border-warning/50 bg-warning/5 p-3 text-sm">
              <p className="text-strong">{conflict}</p>
              <div><Button size="xs" variant="outline" onClick={() => (setLocal(null), setConflict(null))}>Load the latest and drop my changes</Button></div>
            </div>
          ) : null}
          {view.canDraft ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant={dirty ? "primary" : "outline"} disabled={!dirty} loading={busy} onClick={() => void onSave()}>
                Save the draft
              </Button>
              {dirty ? <Button size="sm" variant="ghost" onClick={() => (setLocal(null), setConflict(null))}>Undo my changes</Button> : null}
              <span role="status" aria-live="polite" className="text-xs text-muted-foreground">{dirty ? "You have unsaved changes." : (done ?? (rubric.draftBy === "recruiter" ? "Drafted by Recruiter when someone asked." : ""))}</span>
            </div>
          ) : null}
          <FormError message={error} />
        </div>
      </Panel>

      <Examples examples={rubric.examples} dirty={dirty} />
      {view.canDraft ? <Effect needId={needId} /> : null}

      <Panel title={rubric.on ? "Approve the changes" : "Approve and use it"}>
        <div className="grid gap-3 text-sm">
          {!rubric.differs ? (
            <p className="text-muted-foreground">Version {rubric.publishedVersion} is approved{rubric.approvedBy ? ` by ${rubric.approvedBy}` : ""}. Nothing is waiting.</p>
          ) : (
            <>
              {rubric.changes.length ? <List title="What changes" items={rubric.changes} /> : null}
              {rubric.adds.length ? <List title="New questions on the application" items={rubric.adds} /> : null}
              {rubric.alsoFor.length ? <p className="text-warning-foreground">The same application is used for: {rubric.alsoFor.join(", ")}. Their applicants would see the new questions too.</p> : null}
              <p className="text-muted-foreground">
                It applies to people who start applying after you approve it.{rubric.inProgress ? ` ${rubric.inProgress} ${rubric.inProgress === 1 ? "person has" : "people have"} started already and ${rubric.inProgress === 1 ? "keeps" : "keep"} the version they started on.` : ""} Nothing is sent to anyone.
              </p>
            </>
          )}
          {role === "owner" ? (
            <div className="flex flex-wrap items-center gap-2">
              {rubric.differs ? (
                <Button size="sm" variant="primary" loading={busy} disabled={dirty || rubric.problems.length > 0} data-testid="approve-screening" onClick={() => void run(async () => { const result = await approve({ companyId, needId, hash: rubric.hash }); setDone(`Approved. Version ${result.version} is in use for new applicants.`); })}>
                  Approve this screening
                </Button>
              ) : null}
              {rubric.publishedVersion ? (
                <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => setRole({ companyId, needId, on: !rubric.on }))}>
                  {rubric.on ? "Turn it off for this role" : "Turn it back on"}
                </Button>
              ) : null}
              <span className="text-xs text-muted-foreground">{dirty ? "Save your changes first." : rubric.problems.length ? "Fix what's marked above first." : ""}</span>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Only the Owner approves it.</p>
          )}
          <p className="text-xs text-muted-foreground">
            Whoever sets requirements is responsible for them being about the job. Laws on screening and automated tools differ by place, so have your counsel look at yours. Selestial hasn&apos;t validated these rules as a hiring test.
          </p>
        </div>
      </Panel>
      {rubric.on && role === "owner" ? <Earlier needId={needId} onError={setError} /> : null}
      {rubric.on && view.canDraft ? <Measures needId={needId} /> : null}
    </div>
  );
}

const List = ({ title, items }: { title: string; items: string[] }) => (
  <div>
    <p className="font-medium text-strong">{title}</p>
    <ul className="mt-1 grid gap-1 text-muted-foreground">{items.map((item) => <li key={item} className="flex gap-2"><span aria-hidden>·</span><span className="min-w-0">{item}</span></li>)}</ul>
  </div>
);

const Problem = ({ words, fix }: { words: string; fix: string }) => (
  <p className="flex items-start gap-1.5 text-xs font-medium text-destructive-foreground" role="alert">
    <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
    <span>{words} <span className="font-normal">{fix}</span></span>
  </p>
);

function RuleRow({ rule, question, questions, problems, sample, editable, onChange, onRemove }: { rule: Rule; question: Question | null; questions: Question[]; problems: { words: string; fix: string }[]; sample: { answer: string; state: string } | null; editable: boolean; onChange: (next: Partial<Rule>) => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const parent = rule.onlyIf ? questions.find((row) => row.key === rule.onlyIf!.field) : null;
  return (
    <li className={cn("grid gap-2 rounded-xl border bg-background px-3 py-3 text-sm", problems.length ? "border-destructive/50" : "border-border")} data-testid={`rule-${rule.key}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-strong">{rule.label}</p>
          <p className="text-xs text-muted-foreground">
            {rule.use === "manual" ? "A person looks at this answer and records what they found." : expectation(rule.test)} · reads “{question?.label ?? "a question that's gone"}”{question ? ` (${KIND_WORDS[question.kind].toLowerCase()})` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {rule.use === "preferred" ? <span className="rounded-md bg-surface-secondary px-1.5 py-0.5 text-xs font-medium tabular-nums">{rule.weight} points</span> : null}
          {editable ? (
            <Button size="xs" variant="ghost" aria-expanded={open} aria-label={`Edit: ${rule.label}`} onClick={() => setOpen(!open)}>
              Edit <ChevronDown aria-hidden className={cn("transition-transform", open && "rotate-180")} />
            </Button>
          ) : null}
        </div>
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2">
        <div><dt className="inline font-medium text-fg-secondary">If it&apos;s missing: </dt><dd className="inline">{rule.use === "manual" ? "you're told it wasn't answered" : rule.use === "required" ? `they need to answer before they're ready. Recruiter asks: “${rule.ask || rule.label}”` : `shown as a possible range, never zero. Recruiter asks: “${rule.ask || rule.label}”`}</dd></div>
        {sample && rule.use !== "manual" ? <div><dt className="inline font-medium text-fg-secondary">An answer that meets it: </dt><dd className="inline">{sample.answer}</dd></div> : null}
        {rule.onlyIf ? <div><dt className="inline font-medium text-fg-secondary">Only when: </dt><dd className="inline">“{parent?.label ?? rule.onlyIf.field}” is “{rule.onlyIf.equals}”. Otherwise it leaves the total.</dd></div> : question?.conditional ? <div><dt className="inline font-medium text-fg-secondary">Seen by: </dt><dd className="inline">{question.conditional.replace(/^Only when/, "only those when")}</dd></div> : null}
        {rule.because ? <div><dt className="inline font-medium text-fg-secondary">Why the job needs it: </dt><dd className="inline">{rule.because}</dd></div> : null}
      </dl>
      {problems.map((row) => <Problem key={row.words} words={row.words} fix={row.fix} />)}
      {open && editable ? (
        <div className="grid gap-3 border-t border-border pt-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="How it counts">
              <Select value={rule.use} onValueChange={(next) => { const use = (next ?? "required") as Rule["use"]; onChange({ use, weight: use === "preferred" ? rule.weight || 10 : 0 }); }} options={(["required", "preferred", "manual"] as const).map((value) => ({ value, label: USE_WORDS[value] }))} />
            </Field>
            {rule.use === "preferred" ? (
              <Field label="Points">
                <NumberField value={String(rule.weight)} onChange={(text) => onChange({ weight: text === "" ? 0 : Number(text) })} min={1} max={100} />
              </Field>
            ) : null}
          </div>
          <Field label="Name"><TextInput value={rule.label} onChange={(event) => onChange({ label: event.target.value })} maxLength={160} /></Field>
          {rule.use !== "manual" && question ? <TestEditor test={rule.test} question={question} onChange={(test) => onChange({ test })} /> : null}
          <Field label="What Recruiter asks when it's missing" hint="Sent in one message with anything else that's missing, with their own link to answer.">
            <TextArea rows={2} value={rule.ask} onChange={(event) => onChange({ ask: event.target.value })} maxLength={400} />
          </Field>
          <Field label="Why the job needs it" hint="Kept for your records."><TextInput value={rule.because ?? ""} onChange={(event) => onChange({ because: event.target.value })} maxLength={300} /></Field>
          <div><Button size="xs" variant="ghost" onClick={onRemove}><X aria-hidden /> Remove this rule</Button></div>
        </div>
      ) : null}
    </li>
  );
}

function defaultTest(question: Question): Test {
  switch (question.kind) {
    case "yes_no":
      return { kind: "one_of", values: ["Yes"] };
    case "choice":
      return { kind: "one_of", values: question.options.slice(0, 1) };
    case "multi":
      return { kind: "includes", values: question.options.slice(0, 1), match: "any" };
    case "number":
      return { kind: "at_least", value: 1 };
    case "date":
      return { kind: "by_date", date: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) };
    case "hours":
      return { kind: "hours", days: ["Saturday"], from: 600, to: 900, match: "all" };
  }
}

/** What an answer has to be, edited the way its question is answered. */
function TestEditor({ test, question, onChange }: { test: Test; question: Question; onChange: (test: Test) => void }) {
  if (test.kind === "one_of")
    return <Field label="Accept these answers"><ChoiceChips aria-label="Accept these answers" value={test.values} onValueChange={(next: string[]) => onChange({ kind: "one_of", values: next })} options={question.options.map((value) => ({ value, label: value }))} /></Field>;
  if (test.kind === "at_least")
    return <Field label="At least"><NumberField value={String(test.value)} onChange={(text) => onChange({ kind: "at_least", value: text === "" ? 0 : Number(text) })} min={0} max={10000} /></Field>;
  if (test.kind === "by_date")
    return <Field label="On or before"><TextInput type="date" value={test.date} onChange={(event) => onChange({ kind: "by_date", date: event.target.value })} /></Field>;
  if (test.kind === "person_reviews") return null;
  const chosen = test.kind === "hours" ? test.days : test.values;
  const options = test.kind === "hours" ? [...WEEKDAYS] : question.options;
  const set = (next: string[]) => {
    const ordered = options.filter((value) => next.includes(value));
    const atLeast = test.atLeast !== undefined && test.atLeast > ordered.length ? undefined : test.atLeast;
    onChange(clean(test.kind === "hours" ? { ...test, days: ordered, atLeast } : { ...test, values: ordered, atLeast }));
  };
  const how = test.match === "all" ? "all" : (test.atLeast ?? 1) > 1 ? "some" : "any";
  return (
    <div className="grid gap-3">
      <ChoiceChips aria-label={test.kind === "hours" ? "Days" : "Answers"} value={chosen} onValueChange={set} options={options.map((value) => ({ value, label: value }))} />
      {chosen.length > 1 ? (
        <div className="flex flex-wrap items-end gap-3">
          <SegmentedControl label="How many of them" value={how} onChange={(next) => onChange(clean({ ...test, match: next === "all" ? "all" : "any", atLeast: next === "some" ? 2 : undefined }))} options={[{ id: "all", label: chosen.length === 2 ? "Both" : "Every one" }, { id: "any", label: "Any one" }, { id: "some", label: "At least…" }]} />
          {how === "some" ? <Field label="At least this many"><NumberField value={String(test.atLeast ?? 2)} onChange={(text) => onChange({ ...test, atLeast: Math.max(1, Math.min(chosen.length, Number(text) || 1)) })} min={1} max={chosen.length} /></Field> : null}
        </div>
      ) : null}
      {test.kind === "hours" ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Starts"><TextInput type="time" value={timeOf(test.from)} onChange={(event) => { const at = minuteOf(event.target.value); if (at !== null) onChange({ ...test, from: at }); }} /></Field>
          <Field label="Ends" hint={test.to <= test.from ? "Ends the next day." : undefined}><TextInput type="time" value={timeOf(test.to)} onChange={(event) => { const at = minuteOf(event.target.value); if (at !== null) onChange({ ...test, to: at }); }} /></Field>
          <Field label="Hours needed within it" hint="Empty: the whole shift."><NumberField value={test.minutes === undefined ? "" : String(test.minutes / 60)} precision={2} onChange={(text) => onChange(clean({ ...test, minutes: text === "" ? undefined : Math.round(Number(text) * 60) }))} min={0.25} max={24} /></Field>
        </div>
      ) : null}
    </div>
  );
}

const clean = <T extends object>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function AddRule({ questions, taken, onAdd, onCancel }: { questions: Question[]; taken: string[]; onAdd: (rule: Rule) => void; onCancel: () => void }) {
  const [field, setField] = useState("");
  const question = questions.find((row) => row.key === field);
  return (
    <div className="grid gap-3 rounded-xl border border-dashed border-border p-3">
      <Field label="Which answer should it read?" hint="Only questions on the job itself can be used. Names, contact details, addresses, files and written answers never are.">
        <Select value={field} onValueChange={(next) => setField(next ?? "")} options={questions.map((row) => ({ value: row.key, label: row.label, description: KIND_WORDS[row.kind] }))} emptyLabel="Choose a question" placeholder="Choose a question" searchable="auto" />
      </Field>
      <div className="flex gap-2">
        <Button size="sm" variant="primary" disabled={!question} onClick={() => {
          if (!question) return;
          const base = question.key.replace(/^[fq]\./, "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^[^a-z]+/, "") || "rule";
          let key = base.slice(0, 34).padEnd(2, "x");
          for (let index = 2; taken.includes(key); index += 1) key = `${base.slice(0, 34)}_${index}`;
          onAdd({ key, label: question.label.slice(0, 160), use: "required", field: question.key, test: defaultTest(question), weight: 0, ask: question.label.slice(0, 400) });
        }}>
          Add it
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// ── What it would say ────────────────────────────────────────────────────────────────────────────

function Examples({ examples, dirty }: { examples: NonNullable<View["rubric"]>["examples"]; dirty: boolean }) {
  return (
    <Panel title="Four example applicants">
      <p className="mb-3 text-sm text-muted-foreground">Made-up people, checked by the same rules as real ones.{dirty ? " Save the draft to see your changes here." : ""}</p>
      <ul className="grid gap-2 @2xl/main:grid-cols-2">
        {examples.map((row) => (
          <li key={row.key} className="grid content-start gap-1.5 rounded-xl border border-border bg-background px-3 py-3 text-sm" data-testid={`example-${row.key}`}>
            <p className="font-medium text-strong">{row.title}</p>
            <p className="flex flex-wrap items-center gap-2">
              <StandingBadge standing={row.standing} />
              <span className="tabular-nums text-muted-foreground">Role match: {matchWords(row.match)}</span>
            </p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The approved rules and the saved draft on this role's own recent applicants. Asked for, so opening the page costs nothing. */
function Effect({ needId }: { needId: Id<"hiringNeeds"> }) {
  const { companyId } = useCompany();
  const [asked, setAsked] = useState(false);
  const told = useQuery(api.screeningRules.simulate, asked ? { companyId, needId } : "skip");
  return (
    <Panel title="On your recent applicants">
      {!asked ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Button size="sm" variant="outline" onClick={() => setAsked(true)}>See what the draft would change</Button>
          <span className="text-muted-foreground">Nobody&apos;s result changes and nothing is sent.</span>
        </div>
      ) : told === undefined ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : told === null || told.looked === 0 ? (
        <p className="text-sm text-muted-foreground">Nobody open has sent in an application for this role yet.</p>
      ) : (
        <div className="grid gap-3 text-sm">
          <table className="w-full max-w-md text-left">
            <caption className="sr-only">Results now and with the draft</caption>
            <thead><tr className="text-xs text-muted-foreground"><th scope="col" className="py-1 font-medium">Result</th><th scope="col" className="py-1 text-right font-medium">Now</th><th scope="col" className="py-1 text-right font-medium">With the draft</th></tr></thead>
            <tbody>
              {(Object.keys(told.after) as (keyof typeof told.after)[]).filter((key) => told.before[key] || told.after[key]).map((key) => (
                <tr key={key} className="border-t border-border"><th scope="row" className="py-1.5 font-normal"><StandingBadge standing={key} /></th><td className="py-1.5 text-right tabular-nums">{told.before[key]}</td><td className="py-1.5 text-right font-medium tabular-nums text-strong">{told.after[key]}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="text-muted-foreground">{told.changedCount} of {told.looked}{told.more ? " most recent" : ""} would read differently. {told.effective}</p>
        </div>
      )}
    </Panel>
  );
}

/** People who applied before the rules: screened only when the Owner says so, in batches, with nothing sent or decided. */
function Earlier({ needId, onError }: { needId: Id<"hiringNeeds">; onError: (message: string | null) => void }) {
  const { companyId } = useCompany();
  const seen = useQuery(api.screeningRules.backfillPreview, { companyId, needId });
  const start = useMutation(api.screeningRules.backfill);
  const stop = useMutation(api.screeningRules.stopBackfill);
  const { busy, error, run } = useRun();
  if (!seen || seen.version === null || seen.submitted === 0) return null;
  const latest = seen.latest?.rubricVersion === seen.version ? seen.latest : null;
  return (
    <Panel title="People who applied earlier">
      <div className="grid gap-2 text-sm">
        <p className="text-muted-foreground">{seen.submitted}{seen.more ? "+" : ""} open {seen.submitted === 1 ? "application was" : "applications were"} sent in for this role. You can check them against version {seen.version} too. Nobody is contacted, moved or turned down, and questions they weren&apos;t asked are shown as unknown.</p>
        {latest?.status === "running" ? (
          <p role="status" className="flex flex-wrap items-center gap-2">Checking… {latest.looked} looked at so far. <Button size="xs" variant="ghost" onClick={() => void run(() => stop({ companyId, backfillId: latest._id }))}>Stop</Button></p>
        ) : latest ? (
          <p className="flex items-center gap-1.5 text-muted-foreground"><Check aria-hidden className="size-4" /> {latest.status === "done" ? "Done" : "Stopped"}: {latest.screened} checked of {latest.looked} looked at.</p>
        ) : (
          <div><Button size="sm" variant="outline" loading={busy} onClick={() => (onError(null), void run(() => start({ companyId, needId, version: seen.version! })))}>Check earlier applications</Button></div>
        )}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

function Measures({ needId }: { needId: Id<"hiringNeeds"> }) {
  const { companyId } = useCompany();
  const [open, setOpen] = useState(false);
  const told = useQuery(api.screeningRules.measures, open ? { companyId, needId } : "skip");
  const stops = useQuery(api.screeningRules.dropOff, open ? { companyId, needId } : "skip");
  return (
    <Panel title="How it's going">
      {!open ? (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Show the numbers</Button>
      ) : !told || !stops ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : (
        <div className="grid gap-4 text-sm">
          <dl className="grid grid-cols-2 gap-2 @xl/main:grid-cols-4">
            {([["Started", told.started], ["Sent in", told.submitted], ["Checked by rules", told.screened], ["Missing an answer", told.incomplete], ["Corrected since", told.corrected], ["Set aside by a person", told.overrides], ["Waiting on you, past due", told.overdue], ["Hours to a first decision, middle", told.medianHoursToFirstDecision ?? "–"]] as const).map(([label, value]) => (
              <div key={label} className="rounded-xl bg-muted/50 px-3 py-2"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-lg font-semibold tabular-nums text-strong">{value}</dd></div>
            ))}
          </dl>
          {told.more ? <p className="text-xs text-muted-foreground">Counts are of the {told.counted} most recent.</p> : null}
          {stops.questions.length ? (
            <div>
              <p className="font-medium text-strong">Where unfinished applications stopped</p>
              <ul className="mt-1 grid gap-1 text-muted-foreground">{stops.questions.slice(0, 5).map((row) => <li key={row.key}><span className="tabular-nums text-strong">{row.stopped}</span> at “{row.label}”{row.required ? "" : " (optional)"}</li>)}</ul>
            </div>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

"use client";

/**
 * A role's screening, inside the role (Recruiter's Playbook, Roles): what is required, what is preferred and for how many
 * points, what a person checks, and exactly what each reads on the application. A draft until the Owner approves what is
 * on screen. The four examples and the effect on recent applicants come from the same code that screens people.
 */
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Answer, RoundPress, Side } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { Panel } from "@/components/app/shell";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Check, ChevronRight, Plus, Settings2, TriangleAlert, UserCheckIcon, X } from "@/components/icons";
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
import { Box, Mark, YesMeans, type MarkState } from "./pieces";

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

type Shell = { title: string; back: { href: string; label: string } };

export function RoleScreening({ needId, title, back }: { needId: Id<"hiringNeeds"> } & Shell) {
  const { companyId } = useCompany();
  const view = useQuery(api.screeningRules.forRole, { companyId, needId });
  const [restarting, setRestarting] = useState(false);
  if (!view)
    return (
      <>
        <Answer over={title} title="What it requires." back={back} />
        <Skeleton className="h-96 rounded-3xl" />
      </>
    );
  if (!view.companyOn)
    return (
      <>
        <Answer over={title} title="Check everyone the same way." back={back} />
        <Box trace><ScreeningSwitch available={view.available} on={false} /></Box>
      </>
    );
  if (!view.rubric || restarting)
    return (
      <>
        <Answer over={title} title={view.rubric ? "Start over." : "What does it require?"} back={back} />
        <StartScreening needId={needId} view={view} onDone={() => setRestarting(false)} onCancel={view.rubric ? () => setRestarting(false) : undefined} />
      </>
    );
  return <Editor key={needId} needId={needId} view={view} rubric={view.rubric} onRestart={() => setRestarting(true)} title={title} back={back} />;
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
  if (!view.canDraft) return <Box><p className="text-sm text-muted-foreground">Nothing yet. An Owner or Manager sets it up.</p></Box>;
  const [a, b] = [minuteOf(from), minuteOf(to)];
  return (
    <Box>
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
          <Button type="submit" size="lg" variant="primary" loading={busy}>
            Make the draft
          </Button>
          {onCancel ? <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button> : null}
        </div>
        <FormError message={error} />
      </form>
    </Box>
  );
}

// ── Editing ──────────────────────────────────────────────────────────────────────────────────────

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function Editor({ needId, view, rubric, onRestart, title, back }: { needId: Id<"hiringNeeds">; view: View; rubric: NonNullable<View["rubric"]>; onRestart: () => void } & Shell) {
  const { companyId, role } = useCompany();
  const save = useMutation(api.screeningRules.save);
  const approve = useMutation(api.screeningRules.approve);
  const setRole = useMutation(api.screeningRules.setRole);
  const { busy, error, run, setError } = useRun();
  const [local, setLocal] = useState<{ rubric: Rubric; revision: number } | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** Which kind of rule is being added, which rule is open, and which of the quieter parts is. */
  const [adding, setAdding] = useState<Rule["use"] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [part, setPart] = useState<"examples" | "more" | null>(null);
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
  const of = (use: Rule["use"]) => draft.rules.filter((rule) => rule.use === use);

  const onSave = () =>
    run(async () => {
      const result = await save({ companyId, needId, rubric: draft, expectedRevision: local?.revision ?? rubric.draftRevision });
      if (!result.ok) return setConflict(result.why);
      setLocal(null);
      setConflict(null);
      setDone("Draft saved. Nothing changed for applicants.");
    });

  const problemsOf = (key: string) => rubric.problems.filter((row) => row.rule === key);
  const open = draft.rules.find((rule) => rule.key === editing) ?? null;
  const line = (rule: Rule) => <RuleLine key={rule.key} rule={rule} problems={problemsOf(rule.key)} editable={view.canDraft} onOpen={() => setEditing(rule.key)} onPoints={(weight) => changeRule(rule.key, { weight })} />;
  const add = (use: Rule["use"]) => (view.canDraft ? <Button variant="secondary" className="min-h-10" onClick={() => setAdding(use)} aria-label={`Add something ${use === "required" ? "it must have" : use === "preferred" ? "nice to have" : "a person checks"}`}><Plus aria-hidden /> Add</Button> : null);
  const musts = of("required");
  const checks = of("manual");
  const count = musts.length;
  return (
    <>
      {leave}
      <Answer
        over={<span className="flex flex-wrap items-center gap-2">{title} <span className="rounded-full bg-brand-500/10 px-2 py-0.5 text-xs font-semibold text-brand-300">{rubric.on ? (rubric.differs || dirty ? "A change waits for your yes" : `In use, version ${rubric.publishedVersion}`) : rubric.publishedVersion ? "Turned off" : "Draft, not in use"}</span></span>}
        title="What it requires."
        back={back}
        actions={
          <>
            <Button variant="outline" size="lg" onClick={() => setPart("examples")}><UserCheckIcon aria-hidden /> Try it on someone</Button>
            <RoundPress icon={Settings2} label="More settings" onPress={() => setPart("more")} />
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="grid min-w-0 gap-4">
          <Box label="Must have">
            <Head title="Must have" action={add("required")} />
            {count ? <ul className="mt-2 divide-y divide-strong/8">{musts.map(line)}</ul> : <p className="mt-3 text-sm text-muted-foreground">Nothing yet, so everyone meets it.</p>}
          </Box>
          <Box label="Nice to have">
            <Head title="Nice to have" note={preferred ? <span className={points === 100 ? undefined : "font-medium text-destructive-foreground"}>{points} of 100 points</span> : null} action={add("preferred")} />
            {preferred ? <ul className="mt-2 divide-y divide-strong/8">{of("preferred").map(line)}</ul> : <p className="mt-3 text-sm text-muted-foreground">Nothing is preferred, so nobody gets points.</p>}
            <p className="mt-3 text-sm text-muted-foreground">Points only order a list. They never make up for a must, and never turn anyone down.</p>
          </Box>
          {checks.length ? (
            <Box label="You check these">
              <Head title="You check these" action={add("manual")} />
              <ul className="mt-2 divide-y divide-strong/8">{checks.map(line)}</ul>
            </Box>
          ) : null}
        </div>

        <div className="grid min-w-0 gap-4 @4xl/main:sticky @4xl/main:top-20">
          <OnApplicants needId={needId} rubric={draft} dirty={dirty} musts={count} />
          {rubric.problems.filter((row) => row.rule === null).map((row) => <Problem key={row.words} words={row.words} fix={row.fix} />)}
          {conflict ? (
            <div role="alert" className="grid gap-2 rounded-2xl border border-brand-500/25 bg-brand-500/[.06] p-4 text-sm">
              <p className="text-strong">{conflict}</p>
              <div><Button variant="outline" onClick={() => (setLocal(null), setConflict(null))}>Load the latest and drop my changes</Button></div>
            </div>
          ) : null}
          {dirty ? (
            <div className="grid gap-2.5">
              <Button size="lg" variant="primary" className="w-full" loading={busy} onClick={() => void onSave()}>Save the draft</Button>
              <Button variant="ghost" className="min-h-10 text-brand-300" onClick={() => (setLocal(null), setConflict(null))}>Undo my changes</Button>
              <p className="text-sm text-muted-foreground">Nobody is checked by it until {role === "owner" ? "you approve it" : "the Owner approves it"}.</p>
            </div>
          ) : rubric.differs ? (
            <div className="grid gap-3" data-testid="approve-screening">
              {role === "owner" ? (
                <HoldButton label="Hold to approve" holdingLabel="Keep holding" busy={busy} disabled={rubric.problems.length > 0} className="w-full" onConfirm={() => void run(async () => { const result = await approve({ companyId, needId, hash: rubric.hash }); setDone(`Version ${result.version} is in use.`); })} />
              ) : <p className="text-sm font-medium text-strong">The Owner approves it.</p>}
              <YesMeans>
                everyone who starts applying from now on is checked by exactly this.{rubric.inProgress ? ` ${rubric.inProgress} ${rubric.inProgress === 1 ? "person has" : "people have"} started already and ${rubric.inProgress === 1 ? "keeps" : "keep"} what they started with.` : ""}
                {rubric.problems.length ? <span className="mt-1 block font-medium text-destructive-foreground">Fix what’s marked first.</span> : null}
              </YesMeans>
              {rubric.changes.length ? <List title="What changes" items={rubric.changes} /> : null}
              {rubric.adds.length ? <List title="New questions on the application" items={rubric.adds} /> : null}
              {rubric.alsoFor.length ? <p className="text-sm text-strong">The same application is used for {rubric.alsoFor.join(", ")}. Their applicants would see the new questions too.</p> : null}
              <p className="text-xs leading-relaxed text-muted-foreground">
                Whoever sets requirements is responsible for them being about the job. Laws on screening and automated tools differ by place, so have your counsel look at yours. Selestial hasn&apos;t validated these rules as a hiring test.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Version {rubric.publishedVersion} is approved{rubric.approvedBy ? ` by ${rubric.approvedBy}` : ""}. Nothing is waiting.</p>
          )}
          <span role="status" aria-live="polite" className="text-sm font-medium text-strong empty:hidden">{dirty ? "" : (done ?? "")}</span>
          <FormError message={error} />
        </div>
      </div>

      <Side open={open !== null} onClose={() => setEditing(null)} title={open?.label ?? ""} lead={open ? USE_WORDS[open.use] : undefined} wide>
        {open ? (
          <RuleEditor
            rule={open}
            question={questions.get(open.field) ?? null}
            questions={view.questions}
            problems={problemsOf(open.key)}
            sample={rubric.examples[0]?.match.results.find((row) => row.key === open.key) ?? null}
            onChange={(next) => changeRule(open.key, next)}
            onRemove={() => { change({ ...draft, rules: draft.rules.filter((rule) => rule.key !== open.key) }); setEditing(null); }}
            onDone={() => setEditing(null)}
          />
        ) : null}
      </Side>
      <Side open={adding !== null} onClose={() => setAdding(null)} title={adding === "preferred" ? "Something nice to have" : adding === "manual" ? "Something you check" : "Something it must have"}>
        {adding ? <AddRule use={adding} questions={view.questions} taken={draft.rules.map((rule) => rule.key)} onAdd={(rule) => (change({ ...draft, rules: [...draft.rules, rule] }), setAdding(null), setEditing(rule.key))} onCancel={() => setAdding(null)} /> : null}
      </Side>
      <Side open={part === "examples"} onClose={() => setPart(null)} title="Try it on someone" lead={`Four made-up people, checked by the same rules as real ones.${dirty ? " Save the draft to see your changes here." : ""}`}>
        <Examples examples={rubric.examples} />
      </Side>
      <Side open={part === "more"} onClose={() => setPart(null)} title="More settings" wide>
        <div className="grid gap-6 text-sm">
          <div className="grid gap-4 sm:grid-cols-2">
            {preferred ? (
              <Field label="Shortlist from" hint="Your “Ready to interview” list starts at this many points. It only sorts a list: nothing is sent, offered or declined.">
                <NumberField value={String(draft.threshold)} onChange={(text) => change({ ...draft, threshold: text === "" ? 0 : Math.min(100, Math.max(0, Math.round(Number(text)))) })} min={0} max={100} disabled={!view.canDraft} />
              </Field>
            ) : null}
            <Field label="Who supplies the equipment?" hint="Shown to you here. It isn't scored, and nobody loses points for not having their own.">
              <Select value={draft.equipment} disabled={!view.canDraft} onValueChange={(next) => change({ ...draft, equipment: (next ?? "not_said") as Rubric["equipment"] })} options={Object.entries(EQUIPMENT_WORDS).map(([value, label]) => ({ value, label }))} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            {view.canDraft ? <Button variant="outline" size="lg" onClick={() => (setPart(null), onRestart())}>Start over from a template</Button> : null}
            <Button variant="outline" size="lg" render={<Link href="/app/agents/recruiter/forms" />}>Open the application</Button>
            {role === "owner" && rubric.publishedVersion ? (
              <Button variant="outline" size="lg" loading={busy} onClick={() => void run(() => setRole({ companyId, needId, on: !rubric.on }))}>{rubric.on ? "Turn it off for this role" : "Turn it back on"}</Button>
            ) : null}
          </div>
          {rubric.on && role === "owner" ? <Earlier needId={needId} onError={setError} /> : null}
          {rubric.on && view.canDraft ? <Measures needId={needId} /> : null}
        </div>
      </Side>
    </>
  );
}

const Head = ({ title, note, action }: { title: string; note?: React.ReactNode; action?: React.ReactNode }) => (
  <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
    <h2 className="text-xl leading-tight font-semibold tracking-[-0.035em] text-strong">{title}</h2>
    {note ? <span className="text-sm tabular-nums text-muted-foreground">{note}</span> : null}
    <span className="ml-auto">{action}</span>
  </div>
);

const hourWords = (minute: number) => `${((Math.floor(minute / 60) + 11) % 12) + 1}${minute % 60 ? `:${String(minute % 60).padStart(2, "0")}` : ""} ${minute % 1440 < 720 ? "AM" : "PM"}`;
const listWords = (values: readonly string[], or = false) => (values.length < 3 ? values.join(or ? " or " : " and ") : `${values.slice(0, -1).join(", ")} ${or ? "or" : "and"} ${values.at(-1)}`);

/** A rule as a sentence: what it is about, then the words that can be changed. */
export function sentenceOf(rule: Pick<Rule, "label" | "test">): { lead: string; blanks: string[] } {
  const { test, label } = rule;
  if (test.kind === "hours") {
    const some = test.match === "any" && (test.atLeast ?? 1) > 1 ? `${test.atLeast} of ` : "";
    return { lead: test.minutes === undefined ? "Works" : `Free ${test.minutes / 60} hours of`, blanks: [`${some}${listWords(test.days, test.match === "any")}`, `${hourWords(test.from)} to ${hourWords(test.to)}`] };
  }
  const values = test.kind === "at_least" ? `${test.value} or more` : test.kind === "by_date" ? `by ${test.date}` : test.kind === "person_reviews" ? "you look at it" : listWords(test.values, test.kind === "one_of" || test.match === "any");
  return { lead: label, blanks: [values] };
}

const chipLook = "ml-0.5 inline-block rounded-lg bg-brand-500/[.09] px-2 py-0.5 leading-snug font-semibold text-brand-300 dark:bg-brand-500/20";

function RuleLine({ rule, problems, editable, onOpen, onPoints }: { rule: Rule; problems: { words: string; fix: string }[]; editable: boolean; onOpen: () => void; onPoints: (weight: number) => void }) {
  const said = sentenceOf(rule);
  const preferred = rule.use === "preferred";
  return (
    <li className="grid gap-1.5 py-2.5" data-testid={`rule-${rule.key}`}>
      <div className="flex min-h-11 items-center gap-3">
        <button type="button" onClick={onOpen} aria-label={`${editable ? "Edit" : "See"}: ${rule.label}`} className="min-w-0 flex-1 rounded-lg py-1 text-left text-base leading-[1.9] font-medium tracking-[-0.015em] text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          {said.lead}{" "}
          {preferred && rule.test.kind !== "hours" ? null : said.blanks.map((words, index) => <span key={words}>{index ? ", " : ""}<span className={chipLook}>{words}</span></span>)}
        </button>
        {preferred ? (
          <>
            <span aria-hidden className="hidden h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-brand-500/12 @2xl/main:block"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${Math.min(100, rule.weight || 0)}%` }} /></span>
            <span className="w-20 shrink-0"><NumberField aria-label={`Points for: ${rule.label}`} value={String(rule.weight)} onChange={(text) => onPoints(text === "" ? 0 : Number(text))} min={0} max={100} disabled={!editable} /></span>
          </>
        ) : <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />}
      </div>
      {problems.map((row) => <Problem key={row.words} words={row.words} fix={row.fix} />)}
    </li>
  );
}

type Told = NonNullable<FunctionReturnType<typeof api.screeningRules.simulate>>;

/** What these rules, saved or not, say about the people who applied. Asked once for each change, and nobody's result moves. */
function OnApplicants({ needId, rubric, dirty, musts }: { needId: Id<"hiringNeeds">; rubric: Rubric; dirty: boolean; musts: number }) {
  const { companyId } = useCompany();
  const convex = useConvex();
  const key = JSON.stringify(rubric);
  const [told, setTold] = useState<{ key: string; answer: Told | null } | null>(null);
  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      convex.query(api.screeningRules.simulate, { companyId, needId, ...(dirty ? { rubric: JSON.parse(key) as Rubric } : {}) }).then((answer) => { if (live) setTold({ key, answer }); }, () => { if (live) setTold({ key, answer: null }); });
    }, dirty ? 500 : 0);
    return () => { live = false; clearTimeout(wait); };
  }, [companyId, convex, dirty, key, needId]);
  if (!told) return <Skeleton className="h-56 rounded-3xl" />;
  const answer = told.answer;
  if (!answer || answer.looked === 0) return <Box over="On your applicants" trace testId="on-applicants"><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{answer ? "Nobody open has sent in an application for this role yet." : "This can’t be tried on anyone until what’s marked is fixed."}</p></Box>;
  const { after, looked } = answer;
  const check = after.conflict + after.person;
  return (
    <Box over={`On the ${looked}${answer.more ? " most recent" : ""} who applied`} trace testId="on-applicants" className={told.key === key ? undefined : "opacity-60"}>
      <p className="mt-2 flex items-baseline gap-2.5">
        <span className="text-[3.25rem] leading-none font-semibold tracking-[-0.055em] text-brand-300 tabular-nums">{after.ready}</span>
        <span className="text-base text-muted-foreground">{after.ready === 1 ? "meets" : "meet"} {musts === 0 ? "it" : musts === 1 ? "it" : `all ${musts}`}</span>
      </p>
      <ul className="mt-5 grid gap-3.5 border-t border-strong/8 pt-5">
        {after.needs_information ? <Tally state="unknown" words={`${after.needs_information} ${after.needs_information === 1 ? "is" : "are"} missing an answer`} detail="Recruiter can ask them" /> : null}
        {check ? <Tally state="conflicting" words={`${check} ${check === 1 ? "needs" : "need"} you to check`} detail="Two answers disagree, or it’s yours to judge" /> : null}
        {after.mismatch ? <Tally state="unmet" words={`${after.mismatch} ${after.mismatch === 1 ? "misses" : "miss"} something`} detail="Nobody is turned down. You decide" /> : null}
        {answer.changedCount ? <li className="text-sm leading-relaxed text-muted-foreground">{answer.changedCount} would read differently from today. People who already applied keep what they have.</li> : null}
      </ul>
    </Box>
  );
}
const Tally = ({ state, words, detail }: { state: MarkState; words: string; detail: string }) => (
  <li className="flex items-start gap-3">
    <Mark state={state} />
    <span><span className={cn("block text-[0.95rem] leading-snug font-semibold", state === "unmet" ? "text-destructive-foreground" : "text-strong")}>{words}</span><span className="block text-sm text-muted-foreground">{detail}</span></span>
  </li>
);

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

/** Everything about one rule, at the side: how it counts, what meets it, what Recruiter asks, and why the job needs it. */
function RuleEditor({ rule, question, questions, problems, sample, onChange, onRemove, onDone }: { rule: Rule; question: Question | null; questions: Question[]; problems: { words: string; fix: string }[]; sample: { answer: string; state: string } | null; onChange: (next: Partial<Rule>) => void; onRemove: () => void; onDone: () => void }) {
  const parent = rule.onlyIf ? questions.find((row) => row.key === rule.onlyIf!.field) : null;
  return (
    <div className="grid gap-5 text-sm">
      {problems.map((row) => <Problem key={row.words} words={row.words} fix={row.fix} />)}
      <SegmentedControl label="How it counts" value={rule.use} onChange={(use) => onChange({ use, weight: use === "preferred" ? rule.weight || 10 : 0 })} options={(["required", "preferred", "manual"] as const).map((id) => ({ id, label: USE_WORDS[id] }))} />
      {rule.use === "preferred" ? <Field label="Points" hint="All of them together make 100."><NumberField value={String(rule.weight)} onChange={(text) => onChange({ weight: text === "" ? 0 : Number(text) })} min={1} max={100} /></Field> : null}
      {rule.use !== "manual" && question ? <TestEditor test={rule.test} question={question} onChange={(test) => onChange({ test })} /> : null}
      <Field label="Name"><TextInput value={rule.label} onChange={(event) => onChange({ label: event.target.value })} maxLength={160} /></Field>
      <Field label="What Recruiter asks when it's missing" hint="Sent in one message with anything else that's missing, with their own link to answer.">
        <TextArea rows={2} value={rule.ask} onChange={(event) => onChange({ ask: event.target.value })} maxLength={400} />
      </Field>
      <Field label="Why the job needs it" hint="Kept for your records."><TextInput value={rule.because ?? ""} onChange={(event) => onChange({ because: event.target.value })} maxLength={300} /></Field>
      <dl className="grid gap-1.5 rounded-2xl bg-brand-500/[.05] p-4 leading-relaxed text-muted-foreground">
        <div><dt className="inline font-medium text-strong">Reads: </dt><dd className="inline">“{question?.label ?? "a question that's gone"}”{question ? ` (${KIND_WORDS[question.kind].toLowerCase()})` : ""}. {rule.use === "manual" ? "A person looks at this answer and records what they found." : `Met by ${expectation(rule.test).replace(/^Answers /, "answering ")}.`}</dd></div>
        <div><dt className="inline font-medium text-strong">If it&apos;s missing: </dt><dd className="inline">{rule.use === "manual" ? "you're told it wasn't answered" : rule.use === "required" ? "they need to answer before they're ready" : "its points stay possible until they answer"}.</dd></div>
        {sample && rule.use !== "manual" ? <div><dt className="inline font-medium text-strong">An answer that meets it: </dt><dd className="inline">{sample.answer}</dd></div> : null}
        {rule.onlyIf ? <div><dt className="inline font-medium text-strong">Only when: </dt><dd className="inline">“{parent?.label ?? rule.onlyIf.field}” is “{rule.onlyIf.equals}”. Otherwise it leaves the total.</dd></div> : question?.conditional ? <div><dt className="inline font-medium text-strong">Asked: </dt><dd className="inline">{question.conditional}</dd></div> : null}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="lg" onClick={onDone}>Done</Button>
        <Button variant="ghost" size="lg" className="text-destructive-foreground" onClick={onRemove}><X aria-hidden /> Remove it</Button>
      </div>
    </div>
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

function AddRule({ use, questions, taken, onAdd, onCancel }: { use: Rule["use"]; questions: Question[]; taken: string[]; onAdd: (rule: Rule) => void; onCancel: () => void }) {
  const [field, setField] = useState("");
  const question = questions.find((row) => row.key === field);
  return (
    <div className="grid gap-4">
      <Field label="Which answer should it read?" hint="Only questions on the job itself can be used. Names, contact details, addresses, files and written answers never are.">
        <Select value={field} onValueChange={(next) => setField(next ?? "")} options={questions.map((row) => ({ value: row.key, label: row.label, description: KIND_WORDS[row.kind] }))} emptyLabel="Choose a question" placeholder="Choose a question" searchable="auto" />
      </Field>
      <div className="flex gap-2">
        <Button size="sm" variant="primary" disabled={!question} onClick={() => {
          if (!question) return;
          const base = question.key.replace(/^[fq]\./, "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^[^a-z]+/, "") || "rule";
          let key = base.slice(0, 34).padEnd(2, "x");
          for (let index = 2; taken.includes(key); index += 1) key = `${base.slice(0, 34)}_${index}`;
          onAdd({ key, label: question.label.slice(0, 160), use, field: question.key, test: use === "manual" ? { kind: "person_reviews" } : defaultTest(question), weight: use === "preferred" ? 10 : 0, ask: question.label.slice(0, 400) });
        }}>
          Add it
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// ── What it would say ────────────────────────────────────────────────────────────────────────────

function Examples({ examples }: { examples: NonNullable<View["rubric"]>["examples"] }) {
  return (
    <ul className="grid gap-3">
      {examples.map((row) => (
        <li key={row.key} className="grid gap-2 rounded-2xl border border-border bg-background p-4 text-sm" data-testid={`example-${row.key}`}>
          <p className="text-base font-semibold tracking-[-0.02em] text-strong">{row.title}</p>
          <p className="flex flex-wrap items-center gap-2">
            <StandingBadge standing={row.standing} />
            <span className="tabular-nums text-muted-foreground">Role match: {matchWords(row.match)}</span>
          </p>
        </li>
      ))}
    </ul>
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

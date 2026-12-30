"use client";

/**
 * What opens at the side of a building's pages, each to change one thing: who can't come, the crew, a closed day, how the site
 * runs, who answers for it, and how far Dispatch may go. Each saves only its own part, and says what it changes before it does.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState, type ReactNode } from "react";

import { PRESS, Side, TRACE, Who } from "@/components/app/agreements/look";
import { Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Check } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ListInput, NumberField } from "@/components/ui/fields";
import { MultiSelect, Select } from "@/components/ui/selection";
import { firstName, nightAndHours } from "@/lib/app/building-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Agent, AgentLine, Flow, pic, Row } from "./look";
import type { Site, SiteShift, View } from "./site";

/** One of a few answers, in a panel. */
export function Pick({ on, onPick, title, detail, picture }: { on: boolean; onPick: () => void; title: string; detail?: string; picture?: ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onPick} className={cn("flex w-full cursor-pointer items-center gap-3.5 rounded-2xl px-4 py-3 text-left", PRESS, on && TRACE)}>
      {picture}
      <span className="min-w-0 flex-1">
        <span className="block font-semibold tracking-[-0.02em] text-strong">{title}</span>
        {detail ? <span className="block text-sm text-muted-foreground">{detail}</span> : null}
      </span>
      <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full", on ? "bg-brand-500 text-white" : "border-2 border-[#d3c5fb] dark:border-brand-500/50")}>
        {on ? <Check className="size-3.5" strokeWidth={3} /> : null}
      </span>
    </button>
  );
}

const Foot = ({ label, busy, disabled }: { label: string; busy: boolean; disabled?: boolean }) => (
  <Button type="submit" variant="primary" size="lg" loading={busy} disabled={disabled} className="w-full">
    {label}
  </Button>
);
const form = "grid grid-cols-[minmax(0,1fr)] gap-5";

/** 7.14 Someone who said yes can't come. Only this shift opens; Dispatch starts looking at once. */
export function CantCome({ shift, view, now, onClose }: { shift: SiteShift | null; view: View; now: number; onClose: () => void }) {
  return (
    <Side open={shift !== null} onClose={onClose} title="Who can’t come?" lead={shift ? nightAndHours(shift, now, view.timezone) : undefined}>
      {shift ? <CantComeForm key={shift.jobId} shift={shift} onDone={onClose} /> : null}
    </Side>
  );
}
function CantComeForm({ shift, onDone }: { shift: SiteShift; onDone: () => void }) {
  const { companyId } = useCompany();
  const record = useMutation(api.dispatchOps.recordCannotAttend);
  const { busy, error, run } = useRun();
  const on = shift.crew.filter((row) => row.stage === "accepted");
  const [who, setWho] = useState<Id<"assignments"> | null>(on.length === 1 ? on[0]!.assignmentId : null);
  const [reason, setReason] = useState("");
  const name = on.find((row) => row.assignmentId === who)?.name;
  return (
    <form
      className={form}
      onSubmit={(event) => {
        event.preventDefault();
        if (!who) return;
        void run(async () => {
          await record({ companyId, assignmentId: who, reason });
          onDone();
        });
      }}
    >
      <div role="radiogroup" aria-label="Who can’t come" className="grid gap-2">
        {on.map((row) => (
          <Pick key={row.assignmentId} on={who === row.assignmentId} onPick={() => setWho(row.assignmentId)} picture={<Who name={row.name} />} title={row.name} detail={row.site === "regular" ? "Regular, said yes" : row.site === "backup" ? "Backup, said yes" : "Said yes"} />
        ))}
      </div>
      <Field label={name ? `What did ${firstName(name)} say?` : "What did they say?"}>
        <TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} required placeholder="Sick today" />
      </Field>
      <div className="grid gap-4 rounded-2xl bg-brand-500/[.06] p-4 dark:bg-brand-500/15">
        <AgentLine title="Then Dispatch looks for someone" tone="clear" size="size-9" />
        <Flow
          label="What happens next"
          stops={[
            { key: "looks", picture: pic.agent("dispatch"), label: "Checks who’s free", at: "next" },
            { key: "asks", picture: pic.yourYes, label: "Asks you or them", under: "As you’ve set it", at: "next" },
            { key: "covered", picture: pic.ahead, label: "Covered", at: "next" },
          ]}
        />
      </div>
      <Small>Only this shift changes. Later shifts and the regular crew stay the same.</Small>
      <FormError message={error} />
      <Foot label="Open their spot" busy={busy} disabled={!who || reason.trim().length < 3} />
    </form>
  );
}

type TeamForm = { planId: Id<"recurringPlans"> | null; crewId: Id<"crews"> | null; regularIds: Id<"cleaners">[]; backupIds: Id<"cleaners">[] };
const EMPTY_TEAM: TeamForm = { planId: null, crewId: null, regularIds: [], backupIds: [] };
/** 7.15 Who Dispatch asks first, and who next. One schedule can have a crew of its own. */
export function ChangeCrew({ open, site, onClose, own }: { open: boolean; site: Site; onClose: () => void; /** Start with a crew for one schedule. */ own?: boolean }) {
  return (
    <Side open={open} onClose={onClose} title="Change the crew" lead="Shifts already offered or accepted stay as they are.">
      {open && site.view.options ? <CrewForm site={site} options={site.view.options} onDone={onClose} own={own} /> : null}
    </Side>
  );
}
function CrewForm({ site, options, onDone, own }: { site: Site; options: NonNullable<View["options"]>; onDone: () => void; own?: boolean }) {
  const { companyId } = useCompany();
  const { view } = site;
  const save = useMutation(api.commercialFacilities.save);
  const { busy, error, run } = useRun();
  const [teams, setTeams] = useState<TeamForm[]>(() => {
    const now = view.teams.length ? view.teams.map(({ planId, crewId, regularIds, backupIds }) => ({ planId, crewId, regularIds, backupIds })) : [EMPTY_TEAM];
    const free = view.plans.filter((plan) => !now.some((row) => row.planId === plan.id));
    return own && free.length === 1 ? [...now, { ...EMPTY_TEAM, planId: free[0]!.id }] : now;
  });
  const set = (index: number, patch: Partial<TeamForm>) => setTeams(teams.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  // Someone already on the crew stays listed though they are no longer ready for work.
  const people = [...options.cleaners, ...view.teams.flatMap((team) => [...team.regular, ...team.backup])].map((row) => ({ value: row.id as string, label: row.name })).filter((row, at, list) => list.findIndex((item) => item.value === row.value) === at);
  const without = (ids: string[]) => people.filter((row) => !ids.includes(row.value));
  const free = view.plans.filter((plan) => !teams.some((row) => row.planId === plan.id));
  return (
    <form
      className={form}
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({ companyId, propertyId: site.place.propertyId as Id<"properties">, revision: view.revision, teams: teams.map((row) => ({ ...(row.planId ? { planId: row.planId } : {}), ...(row.crewId ? { crewId: row.crewId } : {}), regularIds: row.regularIds, backupIds: row.backupIds })) });
          onDone();
        });
      }}
    >
      {teams.map((team, index) => (
        <fieldset key={team.planId ?? "site"} className="grid min-w-0 gap-4 border-t border-border pt-4 first:border-0 first:pt-0">
          <legend className="float-left mb-1 w-full text-lg font-semibold tracking-[-0.03em] text-strong">{team.planId ? (view.plans.find((plan) => plan.id === team.planId)?.label ?? "A schedule that ended") : teams.length > 1 ? "Every other shift here" : "Every shift here"}</legend>
          {options.crews.length ? (
            <Field label="A standing crew (optional)" hint="Its members count as regulars, and follow the crew when it changes.">
              <Select value={team.crewId ?? ""} onValueChange={(next) => set(index, { crewId: (next || null) as Id<"crews"> | null })} options={[{ value: "", label: "None" }, ...options.crews.map((row) => ({ value: row.id as string, label: row.name }))]} />
            </Field>
          ) : null}
          <Field label="Dispatch asks first">
            <MultiSelect value={team.regularIds} onValueChange={(next) => set(index, { regularIds: next as Id<"cleaners">[] })} options={without(team.backupIds)} />
          </Field>
          <Field label="Then">
            <MultiSelect value={team.backupIds} onValueChange={(next) => set(index, { backupIds: next as Id<"cleaners">[] })} options={without(team.regularIds)} />
          </Field>
          {team.planId ? (
            <Button variant="ghost" className="justify-self-start pointer-coarse:h-11" onClick={() => setTeams(teams.filter((_, at) => at !== index))}>
              Use the building’s crew for this schedule
            </Button>
          ) : null}
        </fieldset>
      ))}
      {view.plans.length > 1 && free.length ? (
        <Field label="Use a different crew for one schedule">
          <Select value="" placeholder="Choose a schedule" onValueChange={(next) => next && setTeams([...teams, { ...EMPTY_TEAM, planId: next as Id<"recurringPlans"> }])} options={free.map((plan) => ({ value: plan.id as string, label: plan.label }))} />
        </Field>
      ) : null}
      <Small>Dispatch still checks that each person is ready, has the skills and is free.</Small>
      <FormError message={error} />
      <Foot label="Save the crew" busy={busy} />
    </form>
  );
}

/** 7.16 Days the building is closed. Nothing booked is cancelled by it. */
export function CloseDays({ open, site, onClose }: { open: boolean; site: Site; onClose: () => void }) {
  return (
    <Side open={open} onClose={onClose} title="When are they closed?">
      {open ? <CloseForm site={site} onDone={onClose} /> : null}
    </Side>
  );
}
function CloseForm({ site, onDone }: { site: Site; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialFacilities.save);
  const { busy, error, run } = useRun();
  const [value, setValue] = useState({ from: "", to: "", reason: "" });
  return (
    <form
      className={form}
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({ companyId, propertyId: site.place.propertyId as Id<"properties">, revision: site.view.revision, closures: [...site.view.closures, { from: value.from, to: value.to || value.from, reason: value.reason }] });
          onDone();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="First day">
          <TextInput type="date" value={value.from} onChange={(event) => setValue({ ...value, from: event.target.value })} required />
        </Field>
        <Field label="Last day" hint="Leave empty for one day.">
          <TextInput type="date" value={value.to} min={value.from || undefined} onChange={(event) => setValue({ ...value, to: event.target.value })} />
        </Field>
      </div>
      <Field label="Why">
        <TextInput value={value.reason} onChange={(event) => setValue({ ...value, reason: event.target.value })} maxLength={120} required placeholder="Christmas" />
      </Field>
      <Row picture={<Agent className="size-10" />} title="No new visit is booked on those days" detail="One already booked is marked for you. Nothing is cancelled." />
      <FormError message={error} />
      <Foot label="Close these days" busy={busy} disabled={!value.from || !value.reason.trim()} />
    </form>
  );
}

type Details = NonNullable<Parameters<ReturnType<typeof useMutation<typeof api.commercialFacilities.save>>>[0]["details"]>;
/** What is on record for how the building runs, so a panel that changes one part keeps the rest. */
const detailsOf = (view: View): Details => ({
  billingContactId: view.billingContact?.id ?? null,
  managerContactId: view.managerContact?.id ?? null,
  supervisorId: view.supervisor?.id ?? null,
  alertHours: view.alertHours,
  entryRules: view.entryRules ?? "",
  storage: view.storage ?? "",
  equipment: view.equipment ?? "",
  safety: view.safety ?? "",
  requiredSkills: view.requiredSkills,
});
function useSaveDetails(site: Site, onDone: () => void) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialFacilities.save);
  const { busy, error, run } = useRun();
  return { busy, error, save: (change: Partial<Details>) => void run(async () => { await save({ companyId, propertyId: site.place.propertyId as Id<"properties">, revision: site.view.revision, details: { ...detailsOf(site.view), ...change } }); onDone(); }) };
}

/** 7.20 What the crew reads before they go in, and what everyone here needs. */
export function EditGettingIn({ open, site, onClose }: { open: boolean; site: Site; onClose: () => void }) {
  return (
    <Side open={open} onClose={onClose} title="How the crew gets in" lead="Codes go under Codes and keys, never here.">
      {open ? <GettingInForm site={site} onDone={onClose} /> : null}
    </Side>
  );
}
function GettingInForm({ site, onDone }: { site: Site; onDone: () => void }) {
  const { view } = site;
  const { busy, error, save } = useSaveDetails(site, onDone);
  const [value, setValue] = useState({ entryRules: view.entryRules ?? "", safety: view.safety ?? "", storage: view.storage ?? "", equipment: view.equipment ?? "" });
  const [skills, setSkills] = useState<string[]>(view.requiredSkills);
  const line = (key: keyof typeof value, label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <TextArea rows={2} value={value[key]} onChange={(event) => setValue({ ...value, [key]: event.target.value })} maxLength={1000} />
    </Field>
  );
  return (
    <form className={form} onSubmit={(event) => { event.preventDefault(); save({ ...value, requiredSkills: skills }); }}>
      {line("entryRules", "Entry", "Signing in, badges, quiet hours. Never a code.")}
      {line("safety", "Safety", "Where to stay out of, and what to do about spills or alarms.")}
      {line("storage", "Supplies", "Where they are kept.")}
      {line("equipment", "Equipment", "What the client has, and what the crew brings.")}
      <Field label="Everyone here needs" hint="Checked when a shift is offered, and again when they say yes.">
        <ListInput value={skills} onChange={setSkills} />
      </Field>
      <FormError message={error} />
      <Foot label="Save" busy={busy} />
    </form>
  );
}

/** Who to call at the client, who on the team answers for the building, and when they are warned. */
export function EditPeople({ open, site, onClose }: { open: boolean; site: Site; onClose: () => void }) {
  return (
    <Side open={open} onClose={onClose} title="People for this building">
      {open && site.view.options ? <PeopleForm site={site} options={site.view.options} onDone={onClose} /> : null}
    </Side>
  );
}
function PeopleForm({ site, options, onDone }: { site: Site; options: NonNullable<View["options"]>; onDone: () => void }) {
  const { view } = site;
  const { busy, error, save } = useSaveDetails(site, onDone);
  const [value, setValue] = useState({ manager: (view.managerContact?.id ?? "") as string, billing: (view.billingContact?.id ?? "") as string, supervisor: (view.supervisor?.id ?? "") as string, hours: String(view.alertHours) });
  const contacts = [{ value: "", label: "Not set" }, ...options.contacts.map((row) => ({ value: row.id as string, label: row.name }))];
  return (
    <form
      className={form}
      onSubmit={(event) => {
        event.preventDefault();
        save({ managerContactId: (value.manager || null) as Id<"clientContacts"> | null, billingContactId: (value.billing || null) as Id<"clientContacts"> | null, supervisorId: (value.supervisor || null) as Id<"members"> | null, alertHours: Number(value.hours) });
      }}
    >
      <Field label="Their facility manager">
        <Select value={value.manager} onValueChange={(next) => setValue({ ...value, manager: next ?? "" })} options={contacts} />
      </Field>
      <Field label="Who gets their bills">
        <Select value={value.billing} onValueChange={(next) => setValue({ ...value, billing: next ?? "" })} options={contacts} />
      </Field>
      <Field label="Who on your team answers for it">
        <Select value={value.supervisor} onValueChange={(next) => setValue({ ...value, supervisor: next ?? "" })} options={[{ value: "", label: "Nobody yet" }, ...options.members.map((row) => ({ value: row.id as string, label: row.name }))]} />
      </Field>
      <Field label="Tell them when a shift is short" hint="They and the Owner are told once.">
        <NumberField value={value.hours} onChange={(hours) => setValue({ ...value, hours })} min={1} max={72} suffix="hours before" />
      </Field>
      <Small>To add someone new at the client, open the client and add them there.</Small>
      <FormError message={error} />
      <Foot label="Save" busy={busy} />
    </form>
  );
}

// ── What Dispatch may do ─────────────────────────────────────────────────────────────────────────

type Action = FunctionReturnType<typeof api.permissions.list>["actions"][number];
type Level = Action["level"];
export const LEVEL_SAYS: Record<Level, { title: string; detail: string }> = {
  off: { title: "Off", detail: "Dispatch never does this." },
  propose: { title: "Ask me first", detail: "It gets it ready. You say yes." },
  execute_and_report: { title: "Act and notify me", detail: "It does it, and tells you." },
  execute: { title: "Act automatically", detail: "It does it. You can look later." },
};
const ORDER: Level[] = ["off", "propose", "execute_and_report", "execute"];
/** The parts of filling a shift that the Owner sets, in words. */
export const MAY = [
  { key: "dispatch.request_acceptance", title: "Fill a new shift" },
  { key: "dispatch.run_backup_coverage", title: "Replace someone who can’t come" },
  { key: "dispatch.send_replacement_offer", title: "Ask the next one after a no" },
  { key: "dispatch.reassign_confirmed_visit", title: "Change who is on a confirmed shift" },
  { key: "dispatch.send_reminder", title: "Remind the crew" },
] as const;

/** 7.17 How far Dispatch may go, for the whole company. Only the Owner changes it. */
export function DispatchMay({ open, actions, onClose }: { open: boolean; actions: readonly Action[]; onClose: () => void }) {
  return (
    <Side open={open} onClose={onClose} title="What Dispatch may do" lead="For your whole company, not only this building.">
      {open ? <MayForm actions={actions} onDone={onClose} /> : null}
    </Side>
  );
}
function MayForm({ actions, onDone }: { actions: readonly Action[]; onDone: () => void }) {
  const { companyId } = useCompany();
  const set = useMutation(api.permissions.set);
  const { busy, error, run } = useRun();
  const rows = MAY.flatMap((row) => { const action = actions.find((item) => item.key === row.key); return action ? [{ ...row, action }] : []; });
  const [open, setOpen] = useState<string | null>(rows[1]?.key ?? null);
  const [levels, setLevels] = useState<Record<string, Level>>(() => Object.fromEntries(rows.map((row) => [row.key, row.action.level])));
  const changed = rows.filter((row) => levels[row.key] !== row.action.level);
  return (
    <form
      className={form}
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          for (const row of changed) await set({ companyId, action: row.key, level: levels[row.key]! });
          onDone();
        });
      }}
    >
      <div className="flex items-center gap-3">
        <Agent className="size-12" />
        <Small className="min-w-0 flex-1">It never does more than you choose here.</Small>
      </div>
      {rows.map((row) => {
        const level = levels[row.key]!;
        if (open !== row.key) return <Row key={row.key} title={row.title} detail={LEVEL_SAYS[level].title} onPress={() => setOpen(row.key)} right={<span className="text-sm font-medium text-brand-700 dark:text-brand-300">Change</span>} />;
        const most = ORDER.indexOf(row.action.ceiling as Level);
        return (
          <div key={row.key} role="radiogroup" aria-label={row.title} className="grid gap-2">
            <p className="text-sm font-semibold text-strong">{row.title}</p>
            {ORDER.filter((_, at) => most < 0 || at <= most).map((id) => (
              <Pick key={id} on={level === id} onPick={() => setLevels({ ...levels, [row.key]: id })} {...LEVEL_SAYS[id]} />
            ))}
          </div>
        );
      })}
      <FormError message={error} />
      <Foot label={changed.length ? "Save" : "Nothing changed"} busy={busy} disabled={!changed.length} />
    </form>
  );
}

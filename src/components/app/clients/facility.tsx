"use client";

/**
 * Running a building, on its own property page: the next shifts and who has them, the regular crew and backups, and what the
 * site asks for. Offers, callouts and answers are Dispatch's own. Access codes stay in the property's access instructions.
 */
import { useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { useNow } from "@/components/app/use-now";
import { TriangleAlert } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ListInput, NumberField } from "@/components/ui/fields";
import { useConfirm } from "@/components/ui/fields/confirm";
import { MultiSelect, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";
import { shiftTime } from "@/lib/app/shifts";
import { useStableQuery } from "@/lib/app/stable-query";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Card } from "./bits";

type View = Extract<NonNullable<FunctionReturnType<typeof api.commercialFacilities.view>>, { allowed: true }>;
type Shift = View["shifts"][number];
type Team = View["teams"][number];
type PropertyId = Id<"properties">;

const STAGE = { offered: "Offered, no answer yet", accepted: "Accepted", clocked_in: "Clocked in", completed: "Reported done" } as const;
const STAGE_TONE = { offered: "info", accepted: "success", clocked_in: "success", completed: "success" } as const;
const dateWords = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** The building's answer, shared by the sections below. Null for a property that isn't a building, or while it loads. */
export function useFacility(propertyId: PropertyId, site: boolean) {
  const { companyId } = useCompany();
  const now = useNow();
  return useStableQuery(api.commercialFacilities.view, site && now ? { companyId, propertyId, asOf: now } : "skip");
}

// ── Shifts ──────────────────────────────────────────────────────────────────────────────────

function CoverBadge({ shift }: { shift: Shift }) {
  if (shift.status === "completed" || shift.reviewedAt) return <Badge variant="success" size="sm">{shift.reviewedAt ? "Done and reviewed" : "Done, not reviewed"}</Badge>;
  if (shift.open === 0) return <Badge variant="success" size="sm">Covered</Badge>;
  const need = `${shift.accepted} of ${shift.required} accepted`;
  return (
    <Badge variant={shift.alertedAt ? "error" : shift.offersOut >= shift.open ? "info" : "warning"} size="sm">
      {need}
    </Badge>
  );
}

/** Who could take the open place, by Dispatch's rules, and why the building's own people can't. */
function FindCover({ shift }: { shift: Shift }) {
  const { companyId } = useCompany();
  const now = useNow();
  const found = useQuery(api.commercialFacilities.replacements, now ? { companyId, jobId: shift.jobId, asOf: now } : "skip");
  const ask = useMutation(api.commercialFacilities.ask);
  const { busy, error, run } = useRun();
  const [asking, setAsking] = useState<string | null>(null);
  if (found === undefined) return <p className="text-sm text-muted-foreground">Checking who is free…</p>;
  if (found === null) return null;
  return (
    <div className="grid gap-2">
      {found.candidates.length ? (
        <ul className="grid gap-2" aria-label="Who could cover">
          {found.candidates.map((row) => (
            <li key={row.cleanerId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium text-strong">{row.name}</span>
                {row.site ? <span className="text-muted-foreground"> · {row.site === "regular" ? "regular here" : "backup here"}</span> : null}
                {row.payCents !== null ? <span className="text-muted-foreground"> · {money(row.payCents)}</span> : null}
                <span className="block text-xs text-muted-foreground">{row.reasons.filter((words) => !/regular crew|a backup for/.test(words)).join(", ")}</span>
                {row.hours ? <span className="block text-xs text-warning-foreground">{row.hours}</span> : null}
              </span>
              <Button
                size="sm"
                variant="outline"
                loading={busy && asking === row.cleanerId}
                disabled={busy}
                aria-label={`Offer this shift to ${row.name}`}
                onClick={() => {
                  setAsking(row.cleanerId);
                  void run(() => ask({ companyId, jobId: shift.jobId, cleanerId: row.cleanerId }));
                }}
              >
                Offer
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nobody who is ready for work can take this shift.</p>
      )}
      {found.unavailable.length ? <p className="text-xs text-muted-foreground">{found.unavailable.map((row) => `${row.name} ${row.reason}`).join(". ")}.</p> : null}
      <FormError message={error} />
    </div>
  );
}

function CallOut({ assignmentId, name }: { assignmentId: Id<"assignments">; name: string }) {
  const { companyId } = useCompany();
  const record = useMutation(api.dispatchOps.recordCannotAttend);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open)
    return (
      <Button size="xs" variant="outline" onClick={() => setOpen(true)} aria-label={`${name} can't come`}>
        Can&apos;t come
      </Button>
    );
  return (
    <form
      className="grid w-full gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await record({ companyId, assignmentId, reason });
          setOpen(false);
        });
      }}
    >
      <Field label={`What did ${name} say?`} hint="Opens their place on this shift only. Later shifts and the regular crew don't change.">
        <TextInput autoFocus value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} required />
      </Field>
      <FormError message={error} />
      <span className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={reason.trim().length < 3}>
          Open this place
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

function ShiftRow({ shift, view }: { shift: Shift; view: View }) {
  const now = useNow();
  const [covering, setCovering] = useState(false);
  const booked = shift.status === "scheduled" && shift.startsAt > now;
  const flags = [shift.closed ? `The building is closed then: ${shift.closed}.` : null, shift.outside, shift.alertedAt ? "People were told this shift is still short." : null].filter((words) => words !== null);
  return (
    <li className="grid gap-2 rounded-xl border border-border px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-strong">{shiftTime(shift, view.timezone, view.companyTimezone)}</p>
        <CoverBadge shift={shift} />
      </div>
      {shift.crew.length ? (
        <ul className="grid gap-1.5">
          {shift.crew.map((row) => (
            <li key={row.assignmentId} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="text-strong">{row.name}</span>
              <Badge variant={STAGE_TONE[row.stage]} size="sm">
                {STAGE[row.stage]}
              </Badge>
              {row.site ? <span className="text-xs text-muted-foreground">{row.site === "regular" ? "Regular" : "Backup"}</span> : null}
              {view.canManage && booked && row.stage === "accepted" ? <CallOut assignmentId={row.assignmentId} name={row.name} /> : null}
              {row.hours ? <span className="w-full text-xs text-warning-foreground">{row.hours}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {flags.map((words) => (
        <p key={words} className="flex items-start gap-1.5 text-xs text-warning-foreground">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {words}
        </p>
      ))}
      {view.canManage && booked && shift.open > shift.offersOut ? (
        covering ? (
          <FindCover shift={shift} />
        ) : (
          <span>
            <Button size="sm" variant="outline" onClick={() => setCovering(true)}>
              Find someone
            </Button>
          </span>
        )
      ) : null}
    </li>
  );
}

const FIRST = 7;

export function FacilityShifts({ view }: { view: View }) {
  const now = useNow();
  const [all, setAll] = useState(false);
  const ahead = view.shifts.filter((row) => row.endsAt > now || row.status === "in_progress");
  const shown = all ? ahead : ahead.slice(0, FIRST);
  return (
    <Card title="Shifts, next 14 days">
      {view.timezone !== view.companyTimezone ? <p className="mb-2 text-xs text-muted-foreground">Times are on the building&apos;s clock.</p> : null}
      {shown.length ? (
        <ul className="grid gap-2">
          {shown.map((row) => (
            <ShiftRow key={row.jobId} shift={row} view={view} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing booked here.</p>
      )}
      {ahead.length > shown.length ? (
        <Button className="mt-3" size="sm" variant="ghost" onClick={() => setAll(true)}>
          Show {ahead.length - shown.length} more
        </Button>
      ) : null}
    </Card>
  );
}

// ── The crew ──────────────────────────────────────────────────────────────────────────────

function People({ label, people }: { label: string; people: Team["regular"] }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm text-strong">
        {people.length ? (
          <ul>
            {people.map((row) => (
              <li key={row.id}>
                {row.name}
                {row.problem ? <span className="text-xs text-warning-foreground"> · {row.problem}</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-muted-foreground">Nobody yet</span>
        )}
      </dd>
    </div>
  );
}

type TeamForm = { planId: Id<"recurringPlans"> | null; crewId: Id<"crews"> | null; regularIds: Id<"cleaners">[]; backupIds: Id<"cleaners">[] };

function TeamEditor({ view, propertyId, onDone }: { view: View; propertyId: PropertyId; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialFacilities.save);
  const { busy, error, run } = useRun();
  const options = view.options!;
  const [teams, setTeams] = useState<TeamForm[]>(() => (view.teams.length ? view.teams.map(({ planId, crewId, regularIds, backupIds }) => ({ planId, crewId, regularIds, backupIds })) : [{ planId: null, crewId: null, regularIds: [], backupIds: [] }]));
  const set = (index: number, patch: Partial<TeamForm>) => setTeams(teams.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  // Someone already on the team stays listed though they are no longer ready for work.
  const people = [...options.cleaners.map((row) => ({ value: row.id as string, label: row.name })), ...view.teams.flatMap((team) => [...team.regular, ...team.backup]).filter((row) => !options.cleaners.some((item) => item.id === row.id)).map((row) => ({ value: row.id as string, label: row.name }))].filter((row, at, list) => list.findIndex((item) => item.value === row.value) === at);
  const without = (ids: string[]) => people.filter((row) => !ids.includes(row.value));
  const free = view.plans.filter((plan) => !teams.some((row) => row.planId === plan.id));
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({ companyId, propertyId, revision: view.revision, teams: teams.map((row) => ({ ...(row.planId ? { planId: row.planId } : {}), ...(row.crewId ? { crewId: row.crewId } : {}), regularIds: row.regularIds, backupIds: row.backupIds })) });
          onDone();
        });
      }}
    >
      {teams.map((team, index) => (
        <fieldset key={team.planId ?? "site"} className="grid gap-3 rounded-xl border border-border p-3">
          <legend className="px-1 text-sm font-medium text-strong">{team.planId ? (view.plans.find((plan) => plan.id === team.planId)?.label ?? "A schedule that ended") : "Every shift here"}</legend>
          {options.crews.length ? (
            <Field label="Permanent crew (optional)" hint="Its members count as regulars, and follow the crew when it changes.">
              <Select value={team.crewId ?? ""} onValueChange={(next) => set(index, { crewId: (next || null) as Id<"crews"> | null })} options={[{ value: "", label: "None" }, ...options.crews.map((row) => ({ value: row.id as string, label: row.name }))]} />
            </Field>
          ) : null}
          <Field label="Regulars, asked first">
            <MultiSelect value={team.regularIds} onValueChange={(next) => set(index, { regularIds: next as Id<"cleaners">[] })} options={without(team.backupIds)} />
          </Field>
          <Field label="Backups, asked next">
            <MultiSelect value={team.backupIds} onValueChange={(next) => set(index, { backupIds: next as Id<"cleaners">[] })} options={without(team.regularIds)} />
          </Field>
          {team.planId ? (
            <span>
              <Button size="xs" variant="ghost" onClick={() => setTeams(teams.filter((_, at) => at !== index))}>
                Use the building&apos;s crew for this schedule
              </Button>
            </span>
          ) : null}
        </fieldset>
      ))}
      {view.plans.length > 1 && free.length ? (
        <Field label="A different crew for one schedule">
          <Select value="" placeholder="Choose a schedule" onValueChange={(next) => next && setTeams([...teams, { planId: next as Id<"recurringPlans">, crewId: null, regularIds: [], backupIds: [] }])} options={free.map((plan) => ({ value: plan.id as string, label: plan.label }))} />
        </Field>
      ) : null}
      <p className="text-xs text-muted-foreground">Dispatch still checks that each person is ready, has the skills and is free. Shifts already offered or accepted don&apos;t change.</p>
      <FormError message={error} />
      <span className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy}>
          Save the crew
        </Button>
      </span>
    </form>
  );
}

// ── What the site asks for ───────────────────────────────────────────────────────────────────────

function DetailsEditor({ view, propertyId, onDone }: { view: View; propertyId: PropertyId; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialFacilities.save);
  const { busy, error, run } = useRun();
  const options = view.options!;
  const [form, setForm] = useState({
    billing: (view.billingContact?.id ?? "") as string,
    manager: (view.managerContact?.id ?? "") as string,
    supervisor: (view.supervisor?.id ?? "") as string,
    hours: String(view.alertHours),
    entryRules: view.entryRules ?? "",
    storage: view.storage ?? "",
    equipment: view.equipment ?? "",
    safety: view.safety ?? "",
  });
  const [skills, setSkills] = useState<string[]>(view.requiredSkills);
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const contacts = [{ value: "", label: "Not set" }, ...options.contacts.map((row) => ({ value: row.id as string, label: row.name }))];
  const note = (key: "entryRules" | "storage" | "equipment" | "safety", label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <TextArea rows={2} value={form[key]} onChange={(event) => set({ [key]: event.target.value })} maxLength={1000} />
    </Field>
  );
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({
            companyId,
            propertyId,
            revision: view.revision,
            details: {
              billingContactId: (form.billing || null) as Id<"clientContacts"> | null,
              managerContactId: (form.manager || null) as Id<"clientContacts"> | null,
              supervisorId: (form.supervisor || null) as Id<"members"> | null,
              alertHours: Number(form.hours),
              entryRules: form.entryRules,
              storage: form.storage,
              equipment: form.equipment,
              safety: form.safety,
              requiredSkills: skills,
            },
          });
          onDone();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Who answers for this building">
          <Select value={form.supervisor} onValueChange={(next) => set({ supervisor: next ?? "" })} options={[{ value: "", label: "Nobody yet" }, ...options.members.map((row) => ({ value: row.id as string, label: row.name }))]} />
        </Field>
        <Field label="Warn when a shift is short" hint="They and the Owner are told once.">
          <NumberField value={form.hours} onChange={(hours) => set({ hours })} min={1} max={72} suffix="hours before" />
        </Field>
        <Field label="Client's facility manager">
          <Select value={form.manager} onValueChange={(next) => set({ manager: next ?? "" })} options={contacts} />
        </Field>
        <Field label="Client's billing contact">
          <Select value={form.billing} onValueChange={(next) => set({ billing: next ?? "" })} options={contacts} />
        </Field>
      </div>
      {note("entryRules", "Entry rules", "Sign-in, badges, quiet hours. Never a code: codes go in the property's access instructions.")}
      {note("storage", "Storage", "Where supplies are kept.")}
      {note("equipment", "Equipment", "What the client has, and what the crew brings.")}
      {note("safety", "Safety", "Areas to stay out of, and what to do about spills or alarms.")}
      <Field label="Skills everyone here needs" hint="Checked when a shift is offered, and again when it is accepted.">
        <ListInput value={skills} onChange={setSkills} />
      </Field>
      <FormError message={error} />
      <span className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy}>
          Save the building
        </Button>
      </span>
    </form>
  );
}

function Closures({ view, propertyId }: { view: View; propertyId: PropertyId }) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialFacilities.save);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState<{ from: string; to: string; reason: string } | null>(null);
  const change = (closures: View["closures"]) => run(async () => {
    await save({ companyId, propertyId, revision: view.revision, closures });
    setForm(null);
  });
  return (
    <Card title="Days it is closed">
      {view.closures.length ? (
        <ul className="grid gap-1.5 text-sm">
          {view.closures.map((row) => (
            <li key={`${row.from}-${row.reason}`} className="flex items-center justify-between gap-2">
              <span>
                <span className="text-strong">{row.from === row.to ? dateWords(row.from) : `${dateWords(row.from)} to ${dateWords(row.to)}`}</span>
                <span className="text-muted-foreground"> · {row.reason}</span>
              </span>
              {view.canManage ? (
                <Button size="xs" variant="ghost" disabled={busy} aria-label={`Remove the closure for ${row.reason}`} onClick={() => void change(view.closures.filter((item) => item !== row))}>
                  Remove
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">None. Recurring visits aren&apos;t booked on days you add here.</p>
      )}
      {view.canManage && !form ? (
        <Button className="mt-3" size="sm" variant="outline" onClick={() => setForm({ from: "", to: "", reason: "" })}>
          Add a closure
        </Button>
      ) : null}
      {form ? (
        <form
          className="mt-3 grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void change([...view.closures, { from: form.from, to: form.to || form.from, reason: form.reason }]);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="First day">
              <TextInput type="date" value={form.from} onChange={(event) => setForm({ ...form, from: event.target.value })} required />
            </Field>
            <Field label="Last day">
              <TextInput type="date" value={form.to} min={form.from || undefined} onChange={(event) => setForm({ ...form, to: event.target.value })} />
            </Field>
          </div>
          <Field label="Why" hint="Shifts already booked on these days are marked, never cancelled for you.">
            <TextInput value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} maxLength={120} required />
          </Field>
          <span className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" variant="primary" loading={busy}>
              Save the closure
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setForm(null)}>
              Cancel
            </Button>
          </span>
        </form>
      ) : null}
      <FormError message={error} />
    </Card>
  );
}

function FloorPlans({ view, propertyId }: { view: View; propertyId: PropertyId }) {
  const { companyId } = useCompany();
  const uploadUrl = useMutation(api.commercialFacilities.uploadUrl);
  const add = useMutation(api.commercialFacilities.addFile);
  const remove = useMutation(api.commercialFacilities.removeFile);
  const { busy, error, run } = useRun();
  const { ask, element } = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const upload = (file: File) =>
    run(async () => {
      const url = await uploadUrl({ companyId });
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
      if (!response.ok) throw Object.assign(new Error(), { data: { message: "The upload did not go through. Try again." } });
      const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
      await add({ companyId, propertyId, revision: view.revision, storageId, name: file.name });
    });
  return (
    <Card title="Floor plans">
      {element}
      {view.files.length ? (
        <ul className="grid gap-1.5 text-sm">
          {view.files.map((file) => (
            <li key={file.storageId} className="flex items-center justify-between gap-2">
              {file.url ? (
                <a href={file.url} target="_blank" rel="noreferrer" className="min-w-0 truncate text-strong underline-offset-4 hover:underline">
                  {file.name}
                </a>
              ) : (
                <span className="min-w-0 text-muted-foreground">
                  {file.name} · {file.words}
                </span>
              )}
              {view.canManage ? (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={`Remove ${file.name}`}
                  onClick={() => void ask({ title: `Remove ${file.name}?`, body: "The file is deleted and can't be brought back.", confirmLabel: "Remove the file", cancelLabel: "Keep it", action: async () => void (await remove({ companyId, propertyId, revision: view.revision, storageId: file.storageId })) })}
                >
                  Remove
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">None on file. Only your office sees these.</p>
      )}
      {view.canManage ? (
        <>
          <input ref={input} type="file" accept="application/pdf,image/*" className="sr-only" tabIndex={-1} aria-label="Choose a floor plan" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} />
          <Button className="mt-3" size="sm" variant="outline" loading={busy} onClick={() => input.current?.click()}>
            Add a floor plan
          </Button>
        </>
      ) : null}
      <FormError message={error} />
    </Card>
  );
}

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="whitespace-pre-line text-strong">{children ?? <span className="text-muted-foreground">Not set</span>}</dd>
  </div>
);
const contactWords = (row: View["billingContact"]) => (row ? [row.name, row.phone, row.email].filter(Boolean).join(" · ") : null);

/** The side column: the crew, the building, its closures and floor plans. */
export function FacilitySide({ view, propertyId }: { view: View; propertyId: PropertyId }) {
  const [editing, setEditing] = useState<"team" | "details" | null>(null);
  const edit = (what: "team" | "details", label: string) =>
    view.canManage ? (
      <Button size="xs" variant="outline" aria-label={label} onClick={() => setEditing(what)}>
        Edit
      </Button>
    ) : undefined;
  return (
    <>
      <Card title="Regular crew" action={edit("team", "Edit the regular crew")}>
        {view.teams.length ? (
          <div className="grid gap-4">
            {view.teams.map((team) => (
              <dl key={team.planId ?? "site"} className="grid gap-2">
                {view.teams.length > 1 || team.planId ? <p className="text-sm font-medium text-strong">{team.planId ? (view.plans.find((plan) => plan.id === team.planId)?.label ?? "A schedule that ended") : "Every other shift"}</p> : null}
                <People label="Asked first" people={team.regular} />
                <People label="Backups" people={team.backup} />
              </dl>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No regular crew. Dispatch asks whoever fits each shift best.</p>
        )}
      </Card>
      <Card title="Running this building" action={edit("details", "Edit how this building runs")}>
        <dl className="grid gap-3 text-sm">
          <Line label="Answers for it">{view.supervisor?.name}</Line>
          <Line label="Warned when a shift is short">{`${view.alertHours} hour${view.alertHours === 1 ? "" : "s"} before it starts`}</Line>
          <Line label="Client's facility manager">{contactWords(view.managerContact)}</Line>
          <Line label="Client's billing contact">{contactWords(view.billingContact)}</Line>
          <Line label="Entry rules">{view.entryRules}</Line>
          <Line label="Storage">{view.storage}</Line>
          <Line label="Equipment">{view.equipment}</Line>
          <Line label="Safety">{view.safety}</Line>
          <Line label="Skills needed">{view.requiredSkills.length ? view.requiredSkills.join(", ") : null}</Line>
        </dl>
      </Card>
      <Closures view={view} propertyId={propertyId} />
      <FloorPlans view={view} propertyId={propertyId} />
      <Modal open={editing === "team"} onClose={() => setEditing(null)} title="The regular crew" description="Who Dispatch asks first for this building, and who it asks next.">
        {editing === "team" ? <TeamEditor view={view} propertyId={propertyId} onDone={() => setEditing(null)} /> : null}
      </Modal>
      <Modal open={editing === "details"} onClose={() => setEditing(null)} title="Running this building" description="The crew sees entry rules, storage, equipment and safety on a shift they accepted.">
        {editing === "details" ? <DetailsEditor view={view} propertyId={propertyId} onDone={() => setEditing(null)} /> : null}
      </Modal>
    </>
  );
}

export function FacilityLocked({ why }: { why: string }) {
  return (
    <Card title="Building crews and shift coverage">
      <p className="text-sm text-muted-foreground">{why} The visits below and their crews stay as they are.</p>
    </Card>
  );
}

export const FacilityLoading = () => <Skeleton className="h-56 rounded-2xl" />;

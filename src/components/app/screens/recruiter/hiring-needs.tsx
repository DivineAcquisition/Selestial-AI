"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Select } from "@/components/ui/selection";
import { PageHeader, Panel } from "@/components/app/shell";
import { ArrowLeft } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { filterHref } from "../../../../../convex/lib/recruiter/match/link";
import { RolePath } from "./role-path";
import { RoleScreening } from "./role-screening";
import { ProgressRing } from "./shared";
import { NumberField } from "@/components/ui/fields";

type Need = NonNullable<ReturnType<typeof useQuery<typeof api.hiringNeeds.list>>>[number];

const payWords = (need: Need) => {
  const pay = need.compensation?.pay;
  if (!pay) return "Pay not approved yet";
  return pay.kind === "hourly" ? `${money(pay.hourlyCents)} an hour` : `${pay.shareBps / 100}% of each job`;
};

/** Hiring Needs: each open role, how far it is filled, and the pipeline behind it. */
/** `embedded`: shown inside another tab (Applicants, Recruiter's Playbook), without its own page heading. */
export function HiringNeedsScreen({ embedded = false }: { embedded?: boolean } = {}) {
  const { companyId, role } = useCompany();
  const needs = useQuery(api.hiringNeeds.list, { companyId });
  const [creating, setCreating] = useState(false);
  const params = useSearchParams();
  const chosen = needs?.find((need) => need._id === params.get("role"));
  if (needs && chosen) return <RoleDetail need={chosen} section={params.get("section") === "path" ? "path" : "screening"} />;
  if (!needs) {
    return (
      <>
        {embedded ? null : <PageHeader title="Hiring Needs" lead="The roles you are hiring for, and what each one needs." />}
        <Skeleton className="h-80 rounded-2xl" />
      </>
    );
  }
  const order = { draft: 0, open: 1, paused: 2, closed: 3 } as const;
  return (
    <>
      {embedded ? (
        role === "owner" && !creating ? (
          <div className="mb-3 flex justify-end">
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
              New role
            </Button>
          </div>
        ) : null
      ) : (
        <PageHeader
          title="Hiring Needs"
          lead="The roles you are hiring for, and what each one needs."
          actions={
            role === "owner" && !creating ? (
              <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
                New role
              </Button>
            ) : null
          }
        />
      )}
      {creating ? <NewRole onDone={() => setCreating(false)} /> : null}
      {needs.length === 0 && !creating ? (
        <Panel>
          <p className="py-8 text-center text-sm text-muted-foreground">No roles yet. Add the role you are hiring for, and Recruiter matches applications to it.</p>
        </Panel>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {[...needs].sort((a, b) => order[a.status] - order[b.status]).map((need) => (
            <RoleCard key={need._id} need={need} />
          ))}
        </div>
      )}
    </>
  );
}

const roleHref = (id: string, section: "screening" | "path") => `/app/agents/recruiter/hiring-setup?role=${id}&section=${section}#roles`;
const SECTIONS = [
  { id: "screening", label: "Screening" },
  { id: "path", label: "Hiring path" },
] as const;

/** One role's screening and hiring path, in place of the list of roles, at an address of its own. */
function RoleDetail({ need, section }: { need: Need; section: (typeof SECTIONS)[number]["id"] }) {
  const id = need._id as Id<"hiringNeeds">;
  return (
    <section aria-label={need.title} className="grid gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button size="sm" variant="ghost" render={<Link href="/app/agents/recruiter/hiring-setup#roles" />}>
          <ArrowLeft aria-hidden /> All roles
        </Button>
        <h2 className="font-heading text-xl tracking-tight text-strong">{need.title}</h2>
        <span className="text-sm text-muted-foreground">{need.location} · {need.engagement === "employee" ? "Employee" : "Contractor"} · {need.openings} opening{need.openings === 1 ? "" : "s"}</span>
      </div>
      <nav aria-label="Parts of this role" className="flex gap-1 border-b border-border">
        {SECTIONS.map((entry) => (
          <Link key={entry.id} href={roleHref(id, entry.id)} scroll={false} aria-current={section === entry.id ? "page" : undefined} className={cn("-mb-px min-h-11 border-b-2 px-3 py-2.5 text-sm focus-visible:outline-2 focus-visible:outline-brand-500", section === entry.id ? "border-brand-500 font-medium text-strong" : "border-transparent text-muted-foreground hover:text-strong")}>
            {entry.label}
          </Link>
        ))}
      </nav>
      {section === "path" ? <RolePath key={id} needId={id} /> : <RoleScreening key={id} needId={id} />}
    </section>
  );
}

/** Which path the role is on, from the same record its own page, Recruiter's settings and chat read. */
function PathLine({ need }: { need: Need }) {
  const { companyId } = useCompany();
  const view = useQuery(api.hiringPath.company, { companyId });
  const row = view?.roles.find((entry) => entry.needId === need._id);
  if (!view?.screening.on || !row) return null;
  return (
    <p className="text-sm text-muted-foreground">
      <span className="text-strong">{row.pathName}</span>{row.paused ? ", paused" : ""} · {row.screening ? "screened by your rules" : "no screening rules yet"}
    </p>
  );
}

function RoleCard({ need }: { need: Need }) {
  const { companyId, role } = useCompany();
  // Shown once Selestial offers screening by rules. Until then a role is what it was.
  const rules = useQuery(api.hiringPath.company, { companyId })?.screening;
  const offered = rules?.available || rules?.on;
  const setStatus = useMutation(api.hiringNeeds.setStatus);
  const { busy, error, run } = useRun();
  const filled = Math.min(need.hired, need.openings);
  return (
    <section className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-heading text-lg tracking-tight text-strong">{need.title}</h2>
          <p className="text-sm text-muted-foreground">
            {need.location} · {need.engagement === "employee" ? "Employee" : "Contractor"} · {payWords(need)}
          </p>
        </div>
        <ProgressRing done={filled} total={need.openings} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={need.status === "open" ? "success" : need.status === "paused" ? "warning" : need.status === "draft" ? "info" : "outline"} size="sm">
          {need.status === "open" ? "Open" : need.status === "paused" ? "Paused" : need.status === "draft" ? "Draft, not published" : "Closed"}
        </Badge>
        {need.fromTaskId ? <Badge variant="info" size="sm">Requested by Dispatch</Badge> : null}
        {need.targetStartAt ? <span className="text-xs text-muted-foreground">Start by {new Date(need.targetStartAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span> : null}
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        {[
          ["Applied", need.applications],
          ["In progress", need.active],
          ["Hired", need.hired],
        ].map(([label, value]) => (
          <div key={label as string} className="rounded-xl bg-muted/50 px-2 py-2">
            <p className="font-heading text-xl tabular-nums text-strong">{value}</p>
            <p className="text-2xs text-muted-foreground">{label}</p>
          </div>
        ))}
      </div>
      <p className="line-clamp-3 text-sm text-muted-foreground">{need.responsibilities}</p>
      <div className="flex flex-wrap gap-1">
        {need.criteria.map((criterion) => (
          <Badge key={criterion.key} variant="outline" size="sm" title={criterion.fixed ? "A fixed requirement" : "Considered, not required"}>
            {criterion.fixed ? "Required: " : ""}
            {criterion.label}
          </Badge>
        ))}
      </div>
      <PathLine need={need} />
      {role === "owner" && need.status !== "closed" ? <PayApproval need={need} /> : null}
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <Button size="xs" variant="outline" render={<Link href={filterHref({ needId: need._id as Id<"hiringNeeds">, open: true })} />}>
          Applicants
        </Button>
        {offered && need.status !== "closed" ? (
          <>
            <Button size="xs" variant="outline" render={<Link href={roleHref(need._id, "screening")} aria-label={`Screening for ${need.title}`} />}>
              Screening
            </Button>
            <Button size="xs" variant="outline" render={<Link href={roleHref(need._id, "path")} aria-label={`Hiring path for ${need.title}`} />}>
              Hiring path
            </Button>
          </>
        ) : null}
        {role === "owner" && need.status !== "closed" ? <EditWithRecruiter needId={need._id as Id<"hiringNeeds">} /> : null}
        {role === "owner" ? (
          <Select value={need.status} onValueChange={(next) => void run(() => setStatus({ companyId, needId: need._id as Id<"hiringNeeds">, status: (next ?? "") as Need["status"] }))} options={[...(need.status === "draft" ? [{ value: "draft", label: "Draft" }] : []), { value: "open", label: need.status === "draft" ? "Open to applicants" : "Open" }, { value: "paused", label: "Paused" }, { value: "closed", label: "Closed" }]} className="h-8 w-auto" disabled={busy} aria-label="Status" searchable="auto" />
        ) : null}
      </div>
      <FormError message={error} />
    </section>
  );
}

/**
 * The Owner approves the role's pay. It is the only pay an offer for this role can carry, so a role has to
 * have it before anyone can be made an offer. Changing it later doesn't change an offer already accepted.
 */
function PayApproval({ need }: { need: Need }) {
  const { companyId } = useCompany();
  const setCompensation = useMutation(api.hiringNeeds.setCompensation);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState(!need.compensation);
  const [amount, setAmount] = useState("");
  const contractor = need.engagement === "contractor";
  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Approved pay:</span> <span className="text-strong">{payWords(need)}</span>
        <Button size="xs" variant="ghost" onClick={() => setEditing(true)}>
          Change
        </Button>
      </div>
    );
  }
  return (
    <form
      className="grid gap-1.5 rounded-xl border border-warning/40 bg-warning/5 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const value = Number(amount);
        if (!(value > 0)) return;
        void run(async () => {
          await setCompensation({ companyId, needId: need._id as Id<"hiringNeeds">, pay: contractor ? { kind: "share", shareBps: Math.round(value * 100) } : { kind: "hourly", hourlyCents: Math.round(value * 100) } });
          setEditing(false);
          setAmount("");
        });
      }}
    >
      <p className="text-xs text-muted-foreground">{need.compensation ? "Change the approved pay. Offers already accepted keep theirs." : "No pay approved yet. No offer can be made for this role until you approve it."}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs text-muted-foreground">
          {contractor ? "Share of each job (%)" : "Hourly rate ($)"}
          <TextInput type="number" min={0} step="0.01" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} className="w-32" />
        </label>
        <Button type="submit" size="sm" variant="primary" disabled={!(Number(amount) > 0)} loading={busy}>
          Approve pay
        </Button>
        {need.compensation ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        ) : null}
      </div>
      <FormError message={error} />
    </form>
  );
}

/** Opens this role in the Recruiter setup workspace, where its details, application and messages are edited. */
function EditWithRecruiter({ needId }: { needId: Id<"hiringNeeds"> }) {
  const { companyId } = useCompany();
  const open = useMutation(api.recruiterSetup.open);
  const router = useRouter();
  const { busy, run } = useRun();
  return (
    <Button size="xs" variant="outline" loading={busy} onClick={() => void run(async () => { await open({ companyId, needId }); router.push("/app/agents/recruiter/setup"); })}>
      Edit with Recruiter
    </Button>
  );
}

function NewRole({ onDone }: { onDone: () => void }) {
  const { companyId } = useCompany();
  const create = useMutation(api.hiringNeeds.create);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState({ title: "", location: "", responsibilities: "", requiredAvailability: "", engagement: "contractor" as "contractor" | "employee", openings: "1" });
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  return (
    <Panel title="New role" className="mb-5">
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await create({ companyId, title: form.title, location: form.location, responsibilities: form.responsibilities, requiredAvailability: form.requiredAvailability, engagement: form.engagement, openings: Number(form.openings) });
            onDone();
          });
        }}
      >
        <Field label="Role title">
          <TextInput value={form.title} onChange={(event) => set("title", event.target.value)} placeholder="House Cleaner" required />
        </Field>
        <Field label="Where">
          <TextInput value={form.location} onChange={(event) => set("location", event.target.value)} placeholder="Austin, TX" required />
        </Field>
        <Field label="What the work is" className="sm:col-span-2">
          <TextArea value={form.responsibilities} onChange={(event) => set("responsibilities", event.target.value)} required />
        </Field>
        <Field label="Availability needed">
          <TextInput value={form.requiredAvailability} onChange={(event) => set("requiredAvailability", event.target.value)} placeholder="Weekdays, 8am to 4pm" required />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Worker type">
            <Select value={form.engagement} onValueChange={(next) => set("engagement", next ?? "")} options={[{ value: "contractor", label: "Contractor" }, { value: "employee", label: "Employee" }]} />
          </Field>
          <Field label="Openings">
            <NumberField value={form.openings} onChange={(text) => set("openings", text)} />
          </Field>
        </div>
        <p className="text-xs text-muted-foreground sm:col-span-2">Pay, questions and screening criteria are added once the role exists. No criterion may concern a protected characteristic.</p>
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" size="sm" variant="primary" loading={busy}>
            Create role
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
        <FormError message={error} />
      </form>
    </Panel>
  );
}

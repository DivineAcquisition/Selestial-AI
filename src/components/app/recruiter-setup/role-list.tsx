"use client";

/**
 * The roles a company hires for, set up together (convex/recruiterRoles.ts). Each row is one role: its own kind of
 * worker, headcount, kinds of cleaning, place, days and hours, how pay is worked out, and must-haves. Saving gives
 * each role its own draft application and agreement; nothing is published, sent or signed from here. A published
 * role is shown, not edited: it changes on its own screen.
 */
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ChoiceChips, SegmentedControl } from "@/components/ui/selection";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const SERVICES = [
  { value: "residential", label: "Homes" },
  { value: "commercial", label: "Offices and businesses" },
  { value: "short_term_rental", label: "Short-term rentals" },
  { value: "property_management", label: "Property managers" },
  { value: "post_construction", label: "Post-construction" },
  { value: "specialty", label: "Specialty" },
] as const;
const SHIFTS = [
  { id: "daytime", label: "Daytime" },
  { id: "evening", label: "Evenings" },
  { id: "overnight", label: "Overnight" },
  { id: "flexible", label: "Flexible" },
] as const;
const ENGAGEMENTS = [
  { id: "employee", label: "Employee" },
  { id: "contractor", label: "Independent contractor" },
] as const;
const PAY = [
  { id: "hourly", label: "By the hour" },
  { id: "share", label: "Share of each job" },
  { id: "per_job", label: "Set amount per job" },
  { id: "salary", label: "Salary" },
  { id: "unknown", label: "Not decided yet" },
] as const;

type Shift = (typeof SHIFTS)[number]["id"];
type Engagement = (typeof ENGAGEMENTS)[number]["id"];
type PayBasis = (typeof PAY)[number]["id"];

/** One row as typed. Openings stay text until saved, so a half-typed number is never turned into another. */
type Draft = { key: string; title: string; engagement: Engagement | null; openings: string; serviceTypes: string[]; location: string; days: number[]; shift: Shift | null; payBasis: PayBasis | null; requirements: string };

const blank = (n: number): Draft => ({ key: `role_${Date.now().toString(36)}_${n}`, title: "", engagement: null, openings: "1", serviceTypes: [], location: "", days: [], shift: null, payBasis: null, requirements: "" });

export function RoleList() {
  const { companyId, role } = useCompany();
  const owner = role === "owner";
  const data = useQuery(api.recruiterRoles.list, { companyId });
  const save = useMutation(api.recruiterRoles.save);
  const workOn = useMutation(api.recruiterRoles.workOn);
  const retry = useMutation(api.recruiterRoles.retryNotice);
  const router = useRouter();
  const { run, busy, error } = useRun();
  // The Owner's edits, made on one saved revision. A newer save (theirs or another tab's) shows the saved list again.
  const [edits, setEdits] = useState<{ revision: number; rows: Draft[] } | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  if (!data) return <Skeleton className="h-40" />;
  const saved: Draft[] = data.roles
    .filter((r) => r.editable)
    .map((r) => ({
      key: r.definition.key,
      title: r.definition.title,
      engagement: r.definition.engagement,
      openings: String(r.definition.openings),
      serviceTypes: r.definition.serviceTypes,
      location: r.definition.location,
      days: r.definition.days,
      shift: (r.definition.shift as Shift | null) ?? null,
      payBasis: (r.definition.payBasis as PayBasis | null) ?? null,
      requirements: r.definition.requirements.join("\n"),
    }));
  const revision = data.revision;
  const drafts = edits && edits.revision === revision ? edits.rows : saved;
  const setDrafts = (next: (rows: Draft[]) => Draft[]) => setEdits({ revision, rows: next(drafts) });
  // A role keeps its place in the list above (the saved order, which saving keeps); one added here and not saved yet
  // comes after every saved role, as saving appends it.
  const savedAt = new Map(data.roles.map((r, at) => [r.key, at + 1]));
  const numberOf = (key: string) => savedAt.get(key) ?? data.roles.length + drafts.filter((row) => !savedAt.has(row.key)).findIndex((row) => row.key === key) + 1;
  const update = (key: string, patch: Partial<Draft>) => setDrafts((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  async function onSave() {
    const rows = drafts;
    const result = await run(() =>
      save({
        companyId,
        revision,
        // Published roles aren't sent: the list keeps them exactly as they are.
        roles: [
          ...rows.map((row) => ({
            key: row.key,
            title: row.title,
            // Unchosen stays unchosen: the server names what is missing instead of a default being sent.
            engagement: (row.engagement ?? "") as Engagement,
            openings: /^\d+$/.test(row.openings.trim()) ? Number(row.openings.trim()) : Number.NaN,
            serviceTypes: row.serviceTypes,
            location: row.location,
            days: row.days,
            shift: (row.shift ?? "") as Shift,
            payBasis: (row.payBasis ?? "") as PayBasis,
            requirements: row.requirements.split("\n").map((line) => line.trim()).filter(Boolean),
          })),
        ],
      }),
    );
    if (result) {
      const made = result.roles.filter((r) => r.outcome === "created").length;
      setSavedNote(made ? `Saved. ${made === 1 ? "1 new role has" : `${made} new roles have`} a draft application and agreement. Nothing is published or sent.` : "Saved. Nothing is published or sent.");
      setEdits(null);
    }
  }

  return (
    <div className="grid gap-4" aria-labelledby="role-list-title">
      <div className="grid gap-1">
        <h3 id="role-list-title" className="text-sm font-semibold text-strong">
          Who you&apos;re hiring
        </h3>
        <p className="text-sm text-muted-foreground">One row for each group of people you need. Employees and contractors, or day and evening work, are separate roles: each gets its own application and agreement.</p>
      </div>

      {data.roles.length ? (
        <ul className="grid gap-2">
          {data.roles.map((r) => (
            <li key={r.key} className="grid gap-1 rounded-md border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-strong">{r.title}</span>
                <Badge variant="outline">{r.openings} {r.engagement === "employee" ? (r.openings === 1 ? "employee" : "employees") : r.openings === 1 ? "contractor" : "contractors"}</Badge>
                <Badge variant={r.status === "open" ? "default" : "outline"}>{r.status === "open" ? "Taking applications" : r.status === "draft" ? "Draft" : r.status === "paused" ? "Paused" : "Closed"}</Badge>
              </div>
              {r.schedule ? <span className="text-muted-foreground">{r.schedule}</span> : null}
              <span>
                Application: {r.link.url ? <a className="underline" href={r.link.url} target="_blank" rel="noreferrer">{r.link.url}</a> : <span className="text-muted-foreground">{r.link.why}</span>}
              </span>
              <span>
                {r.engagement === "employee" ? "Offer letter" : "Contractor agreement"}: {r.agreement ? <a className="underline" href="/app/agents/recruiter/offers-agreements">Draft, ready for your review</a> : <span className="text-muted-foreground">Not drafted yet</span>}
              </span>
              {owner && r.status === "draft" ? (
                <div>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => { await workOn({ companyId, needId: r.needId as Id<"hiringNeeds"> }); router.push("/app/agents/recruiter/setup"); })}>
                    Review and publish this role
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {data.notice && data.notice.state !== "not_sent_yet" ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
          <span>
            Email to you about these roles: {data.notice.state === "sent" ? "sent" : data.notice.state === "going" ? "on its way" : data.notice.state === "unknown" ? "not known yet" : "didn't go"}
            {data.notice.problem ? `. ${data.notice.problem}` : ""}
          </span>
          {owner && data.notice.canRetry ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => retry({ companyId }))}>
              Send the email again
            </Button>
          ) : null}
        </div>
      ) : null}

      {owner ? (
        <div className="grid gap-4">
          {drafts.map((row) => (
            <fieldset key={row.key} className="grid gap-3 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium text-strong">Role {numberOf(row.key)}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Role name" required>
                  <TextInput value={row.title} maxLength={120} onChange={(e) => update(row.key, { title: e.target.value })} placeholder="Evening office cleaner" />
                </Field>
                <Field label="How many people" required hint="A whole number">
                  <TextInput inputMode="numeric" value={row.openings} onChange={(e) => update(row.key, { openings: e.target.value })} />
                </Field>
              </div>
              <SegmentedControl label="Employee or contractor" value={row.engagement} options={ENGAGEMENTS.map((o) => ({ id: o.id, label: o.label }))} onChange={(engagement) => update(row.key, { engagement: engagement as Engagement, ...(engagement === "employee" && row.payBasis === "share" ? { payBasis: null } : {}) })} />
              <div className="grid gap-1.5 text-sm">
                <span className="font-medium text-strong">Kinds of cleaning</span>
                <ChoiceChips aria-label="Kinds of cleaning" options={SERVICES.map((s) => ({ value: s.value, label: s.label }))} value={row.serviceTypes} onValueChange={(serviceTypes) => update(row.key, { serviceTypes })} />
              </div>
              <Field label="Where" required>
                <TextInput value={row.location} maxLength={200} onChange={(e) => update(row.key, { location: e.target.value })} placeholder="Austin, TX" />
              </Field>
              <div className="grid gap-1.5 text-sm">
                <span className="font-medium text-strong">Days</span>
                <ChoiceChips aria-label="Days" density="compact" options={WEEKDAYS.map((label, day) => ({ value: String(day), label }))} value={row.days.map(String)} onValueChange={(next) => update(row.key, { days: next.map(Number).sort((a, b) => a - b) })} />
              </div>
              <SegmentedControl label="When in the day" value={row.shift} options={SHIFTS.map((o) => ({ id: o.id, label: o.label }))} onChange={(shift) => update(row.key, { shift: shift as Shift })} />
              <SegmentedControl label="How pay is worked out" value={row.payBasis} options={PAY.filter((o) => !(o.id === "share" && row.engagement === "employee")).map((o) => ({ id: o.id, label: o.label }))} onChange={(payBasis) => update(row.key, { payBasis: payBasis as PayBasis })} />
              <Field label="Must-haves" hint="One per line, for example a driver's license. A person reviews each; nobody is declined automatically.">
                <textarea className="min-h-16 rounded-md border border-border bg-background p-2 text-sm" value={row.requirements} onChange={(e) => update(row.key, { requirements: e.target.value })} />
              </Field>
              {!data.roles.some((r) => r.key === row.key) ? (
                <div>
                  <Button size="sm" variant="ghost" onClick={() => setDrafts((rows) => rows.filter((r) => r.key !== row.key))}>
                    Remove this role
                  </Button>
                </div>
              ) : null}
            </fieldset>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => setDrafts((rows) => [...rows, blank(rows.length)])}>
              Add a role
            </Button>
            <Button disabled={busy || drafts.length === 0} onClick={() => void onSave()}>
              Save roles
            </Button>
            <span className="text-xs text-muted-foreground">Pay amounts are approved on each role, never here.</span>
          </div>
          <FormError message={error} />
          {savedNote ? (
            <p className="text-sm text-muted-foreground" role="status">
              {savedNote}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">The Owner sets up roles.</p>
      )}
    </div>
  );
}

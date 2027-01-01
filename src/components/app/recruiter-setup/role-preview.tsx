"use client";

import { useMutation } from "convex/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Check, ExternalLink, PenLine, Sparkles, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ChoiceChips } from "@/components/ui/selection";

import { api } from "../../../../convex/_generated/api";
import { Problem, savedWords, SourceChip, StatusBadge, useSaving, type Part, type Setup } from "./shared";

export const control = "block w-full min-h-10 rounded-lg border border-field bg-card px-3 py-2 text-sm text-strong placeholder:text-placeholder focus-visible:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500/30";
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** "Weekends only", "Weekdays", or the days named, from the days a person ticked. */
export function availabilityWords(days: readonly string[]): string {
  const set = new Set(days);
  if (set.size === 0) return "";
  if (set.size === 2 && set.has("Saturday") && set.has("Sunday")) return "Weekends only";
  if (set.size === 5 && ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].every((day) => set.has(day))) return "Weekdays";
  if (set.size === 7) return "Any day of the week";
  return DAYS.filter((day) => set.has(day)).join(", ");
}

type Kind = "text" | "long" | "number" | "engagement" | "pay" | "requirements";
const EDITABLE: Record<string, { label: string; kind: Kind }> = {
  title: { label: "Role", kind: "text" },
  openings: { label: "Openings", kind: "number" },
  location: { label: "Location or service area", kind: "text" },
  engagement: { label: "Engagement", kind: "engagement" },
  compensation: { label: "Compensation", kind: "pay" },
  requiredAvailability: { label: "Availability", kind: "long" },
  responsibilities: { label: "Responsibilities", kind: "long" },
  requirements: { label: "Requirements", kind: "requirements" },
};

const isContractor = (setup: Setup) => setup.role?.parts.find((row) => row.key === "engagement")?.value?.startsWith("Independent") ?? false;

/** One part of the role: its value, where it came from, and a way to change it right here. */
function PartRow({ part, setup, owner, ask }: { part: Part; setup: Setup; owner: boolean; ask: (text: string) => void }) {
  const { companyId } = useCompany();
  const role = setup.role!;
  const save = useMutation(api.recruiterSetup.saveRoleDraft);
  const setPay = useMutation(api.recruiterSetup.setPay);
  const { busy, problem, run, clear } = useSaving();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [days, setDays] = useState<string[]>([]);
  const [years, setYears] = useState("");
  const [conflicted, setConflicted] = useState(false);
  const field = useRef<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(null);
  const meta = EDITABLE[part.key];
  const draft = role.status === "draft";

  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  const begin = () => {
    clear();
    setConflicted(false);
    const initial = part.key === "engagement" ? (part.value?.startsWith("Employee") ? "employee" : part.value ? "contractor" : "") : part.key === "compensation" || part.key === "requirements" ? "" : (part.value ?? "");
    setValue(part.key === "location" ? initial.replace(/\s*\([^)]*\)\s*$/, "") : initial);
    setDays([]);
    setYears("");
    setEditing(true);
  };

  const submit = async (overwrite = false) => {
    const baseRev = overwrite ? undefined : role.rev;
    const confirmPublished = draft ? undefined : true;
    let result: { ok: boolean; why?: string; conflict?: boolean } | null;
    if (meta.kind === "pay") {
      const amount = Number(value);
      if (!Number.isFinite(amount) || amount <= 0) return;
      result = await run(async () => {
        await setPay({ companyId, pay: isContractor(setup) ? { kind: "share", shareBps: Math.round(amount * 100) } : { kind: "hourly", hourlyCents: Math.round(amount * 100) } });
        return { ok: true };
      });
    } else if (meta.kind === "requirements") {
      result = await run(() => save({ companyId, baseRev, confirmPublished, ...(years.trim() ? { preferredExperienceYears: Number(years) } : {}), ...(days.length ? { availableDays: days } : {}) }));
    } else {
      const args = part.key === "openings" ? { openings: Number(value) } : part.key === "engagement" ? { engagement: value as "contractor" | "employee" } : { [part.key]: value.trim() };
      result = await run(() => save({ companyId, baseRev, confirmPublished, ...args }));
    }
    if (result?.ok) setEditing(false);
    else if (result?.conflict) setConflicted(true);
  };

  const suggested = part.state === "suggested";
  return (
    <div className="grid gap-1.5 border-b border-border/70 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <dt className="text-xs font-semibold text-strong">{part.label}</dt>
        <SourceChip state={part.state} note={part.note} />
        <span className="ml-auto flex gap-1">
          {suggested && part.note && !part.note.includes("accepted") && draft ? (
            <Button size="xs" variant="secondary" loading={busy} onClick={() => void run(() => save({ companyId, acceptSuggestions: [part.key as "responsibilities" | "experience"] }))}>
              <Check aria-hidden /> Use this
            </Button>
          ) : null}
          {meta && !editing && (owner || (meta.kind !== "pay" && draft)) ? (
            <Button size="xs" variant="ghost" onClick={begin} aria-label={`${part.state === "missing" ? "Add" : "Edit"} ${part.label.toLowerCase()}`}>
              <PenLine aria-hidden /> {part.state === "missing" ? "Add" : "Edit"}
            </Button>
          ) : null}
        </span>
      </div>
      {!editing ? (
        <dd className={part.value ? "whitespace-pre-line text-sm text-foreground" : "text-sm text-muted-foreground"}>
          {part.value ?? part.note ?? "Needs your input"}
          {part.value && part.note && suggested ? <span className="mt-1 block text-xs text-muted-foreground">{part.note}</span> : null}
        </dd>
      ) : (
        <dd className="grid gap-2">
          {meta.kind === "text" || meta.kind === "number" ? (
            <input ref={field as React.RefObject<HTMLInputElement>} className={control} type={meta.kind === "number" ? "number" : "text"} min={1} inputMode={meta.kind === "number" ? "numeric" : undefined} aria-label={meta.label} value={value} onChange={(event) => setValue(event.target.value)} />
          ) : meta.kind === "long" ? (
            <textarea ref={field as React.RefObject<HTMLTextAreaElement>} className={control} rows={4} aria-label={meta.label} value={value} onChange={(event) => setValue(event.target.value)} />
          ) : meta.kind === "engagement" ? (
            <div className="grid gap-1.5">
              <select ref={field as React.RefObject<HTMLSelectElement>} className={control} aria-label="Engagement" value={value} onChange={(event) => setValue(event.target.value)}>
                <option value="">Choose…</option>
                <option value="contractor">Independent contractor</option>
                <option value="employee">Employee</option>
              </select>
              <p className="text-xs text-muted-foreground">Recruiter won&apos;t pick this for you. It decides how pay works and which rules apply to you.</p>
            </div>
          ) : meta.kind === "pay" ? (
            <div className="grid gap-1.5">
              {part.note?.includes("Recruiter won") || !role.parts.find((row) => row.key === "engagement")?.value ? (
                <p className="text-xs text-warning-foreground">Choose contractor or employee first. Pay is a share of each job for contractors and an hourly rate for employees.</p>
              ) : (
                <label className="grid gap-1 text-xs text-muted-foreground">
                  {isContractor(setup) ? "Share of each job (%)" : "Hourly rate ($)"}
                  <input ref={field as React.RefObject<HTMLInputElement>} className={control} type="number" min={0} step="0.01" inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} />
                </label>
              )}
              <p className="text-xs text-muted-foreground">Saving approves this pay for the role. It doesn&apos;t block sharing the application, but offers can only use pay you approved.</p>
            </div>
          ) : (
            <div className="grid gap-2">
              <label className="grid gap-1 text-xs text-muted-foreground">
                Preferred years of cleaning experience (a preference, not a rule that turns people away)
                <input className={control} type="number" min={0} max={50} inputMode="numeric" value={years} onChange={(event) => setYears(event.target.value)} />
              </label>
              <ChoiceChips aria-label="Days applicants should be able to work" density="compact" value={days} onValueChange={setDays} options={DAYS.map((day) => ({ value: day, label: day.slice(0, 3) }))} />
            </div>
          )}
          {!draft ? <p className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-xs text-strong">This role is {role.status === "open" ? "open for applicants" : role.status}. Saving changes it right away. Applicants already in progress keep the version of the application they started on.</p> : null}
          {conflicted ? (
            <div role="alert" className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-3 text-xs text-strong">
              <p className="font-semibold">This changed while you were editing.</p>
              <p className="mt-1">Now: {part.value ?? "empty"}</p>
              <p>Yours: {value || "empty"}</p>
              <div className="mt-2 flex gap-1.5">
                <Button size="xs" variant="secondary" loading={busy} onClick={() => void submit(true)}>
                  Keep mine
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>
                  Use the current one
                </Button>
              </div>
            </div>
          ) : (
            <Problem problem={problem} />
          )}
          {!conflicted ? (
            <div className="flex flex-wrap gap-1.5">
              <Button size="xs" variant="primary" loading={busy} onClick={() => void submit()}>
                Save
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>
                <X aria-hidden /> Cancel
              </Button>
              <Button size="xs" variant="ghost" onClick={() => ask(`Update the ${part.label.toLowerCase()}: `)}>
                <Sparkles aria-hidden /> Ask Recruiter
              </Button>
            </div>
          ) : null}
        </dd>
      )}
    </div>
  );
}

export function RolePreview({ setup, owner, ask }: { setup: Setup; owner: boolean; ask: (text: string) => void }) {
  const role = setup.role;
  const { companyId } = useCompany();
  const save = useMutation(api.recruiterSetup.saveRoleDraft);
  const { run } = useSaving();
  if (!role) return <p className="text-sm text-muted-foreground">No role yet. Tell Recruiter who you need and it will appear here.</p>;
  const skills = role.suggestions.find((row) => row.field === "requiredSkills");
  const item = setup.readiness.items.find((row) => row.key === "role")!;
  return (
    <section aria-labelledby="role-title" className="grid gap-3">
      <header className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 id="role-title" tabIndex={-1} className="font-heading text-lg tracking-tight text-strong outline-none">
            {role.title || "New hiring role"}
          </h2>
          <p className="text-xs text-muted-foreground">
            {savedWords(role.savedAt)}
            {role.fromSetup ? "" : " · saved in Recruiter's Playbook"}
          </p>
        </div>
        <StatusBadge status={item.status} label={item.words} />
      </header>
      {item.blockers.length ? <p className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-xs text-strong">To publish: {item.blockers.join(" ")}</p> : null}
      <dl className="rounded-xl white-box px-4">
        {role.parts.map((part) => (
          <PartRow key={part.key} part={part} setup={setup} owner={owner} ask={ask} />
        ))}
      </dl>
      {skills && role.status === "draft" ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-brand-500/40 bg-brand-950/60 px-4 py-3 text-sm">
          <Sparkles className="size-4 text-brand-300" aria-hidden />
          <span className="min-w-0 flex-1 text-strong">
            <span className="font-semibold">Suggested skills:</span> {skills.text}
          </span>
          <Button size="xs" variant="secondary" onClick={() => void run(() => save({ companyId, acceptSuggestions: ["requiredSkills"] }))}>
            Use these
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => ask("Revise the hiring role: ")}>
          <Sparkles aria-hidden /> Ask Recruiter to revise
        </Button>
        <Button size="sm" variant="ghost" render={<Link href="/app/agents/recruiter/playbook#roles" />}>
          Open in Recruiter&apos;s Playbook <ExternalLink aria-hidden />
        </Button>
      </div>
    </section>
  );
}

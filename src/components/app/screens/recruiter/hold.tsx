"use client";

/** Holding someone, the waitlist, and looking at a closed application again. Each is a person's choice with a reason, and sends nothing. */
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Clock } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, SegmentedControl, Select } from "@/components/ui/selection";
import { until, whenLabel } from "@/lib/app/format";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { ApplicationDetail } from "./shared";

export type HoldFields = { kind: "hold" | "waitlist"; reason: string; missing: string; due: string; assigneeId: string; scope: "role" | "capacity" | "area"; area: string; again: boolean };
export const EMPTY_HOLD: HoldFields = { kind: "hold", reason: "", missing: "", due: "", assigneeId: "", scope: "role", area: "", again: false };
const SCOPES = { role: "This role", capacity: "An opening", area: "An area" } as const;

/** What a hold sends, from what was typed. Noon, so the day is the day whichever zone reads it. */
export const holdArgs = (fields: HoldFields) => ({
  ...(fields.due ? { dueAt: new Date(`${fields.due}T12:00`).getTime() } : {}),
  ...(fields.missing.trim() ? { missing: fields.missing.trim() } : {}),
  ...(fields.assigneeId ? { assigneeId: fields.assigneeId as Id<"members"> } : {}),
});

export function HoldInputs({ value, onChange, lockKind = false }: { value: HoldFields; onChange: (value: HoldFields) => void; lockKind?: boolean }) {
  const { companyId } = useCompany();
  const members = useQuery(api.members.list, { companyId });
  const set = (part: Partial<HoldFields>) => onChange({ ...value, ...part });
  return (
    <div className="grid gap-3">
      {lockKind ? null : <SegmentedControl label="Which" value={value.kind} onChange={(kind) => set({ kind })} options={[{ id: "hold", label: "Hold" }, { id: "waitlist", label: "Waitlist" }]} />}
      <Field label="Reason" required><TextInput value={value.reason} onChange={(event) => set({ reason: event.target.value })} maxLength={300} data-testid="hold-reason" /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {value.kind === "hold" ? <Field label="What's missing" hint="Exactly what you're waiting for."><TextInput value={value.missing} onChange={(event) => set({ missing: event.target.value })} maxLength={300} placeholder="Sunday hours" /></Field> : <Field label="Waiting for"><Select value={value.scope} onValueChange={(next) => set({ scope: (next ?? "role") as "role" })} options={Object.entries(SCOPES).map(([key, label]) => ({ value: key, label }))} /></Field>}
        {value.kind === "waitlist" && value.scope === "area" ? <Field label="Which area" required><TextInput value={value.area} onChange={(event) => set({ area: event.target.value })} maxLength={80} /></Field> : null}
        <Field label="Look again on" hint="Empty: in 7 days."><TextInput type="date" value={value.due} onChange={(event) => set({ due: event.target.value })} /></Field>
        <Field label="Who looks at it"><Select value={value.assigneeId} onValueChange={(next) => set({ assigneeId: next ?? "" })} options={(members ?? []).filter((row) => row.status === "active").map((row) => ({ value: row.id, label: row.name }))} emptyLabel="You" placeholder="You" /></Field>
      </div>
      {value.kind === "waitlist" ? <label className="flex items-center gap-2 text-sm"><Checkbox checked={value.again} onCheckedChange={(again) => set({ again })} /> They said we may get back in touch</label> : null}
    </div>
  );
}

/** `plain` is a company that doesn't screen by rules: a reason, and nothing else, as Hold has always been for it. */
export function HoldForm({ applicationId, onDone, plain = false }: { applicationId: Id<"applications">; onDone: () => void; plain?: boolean }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.applications.decide);
  const { busy, error, run } = useRun();
  const [fields, setFields] = useState(EMPTY_HOLD);
  return (
    <form className="grid gap-3 rounded-xl border border-border bg-background p-3" onSubmit={(event) => { event.preventDefault(); void run(async () => { await decide({ companyId, applicationId, decision: "hold", reason: fields.reason, ...(plain ? {} : { hold: { ...holdArgs(fields), ...(fields.kind === "waitlist" ? { waitlist: { scope: fields.scope, mayReconnect: fields.again, ...(fields.area.trim() ? { area: fields.area.trim() } : {}) } } : {}) } }) }); onDone(); }); }}>
      {plain ? <Field label="Reason" required><TextInput value={fields.reason} onChange={(event) => setFields({ ...fields, reason: event.target.value })} maxLength={300} data-testid="hold-reason" /></Field> : <HoldInputs value={fields} onChange={setFields} />}
      <p className="text-xs text-muted-foreground">Nothing is sent. They stop getting reminders and staffing messages until you take them off.</p>
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!fields.reason.trim() || (fields.kind === "waitlist" && fields.scope === "area" && !fields.area.trim())} data-testid="hold-save">{fields.kind === "hold" ? "Hold" : "Add to the waitlist"}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
      <FormError message={error} />
    </form>
  );
}

export function HoldCard({ applicationId, hold, canChange, now, timezone, inside }: { /** In a box that already says what it is and until when. */ inside?: boolean; applicationId: Id<"applications">; hold: NonNullable<ApplicationDetail["hold"]>; canChange: boolean; now: number; timezone: string }) {
  const { companyId } = useCompany();
  const release = useMutation(api.applications.releaseHold);
  const { busy, error, run } = useRun();
  return (
    <section aria-label="Hold" className={inside ? "flex flex-1 flex-col gap-2 text-sm" : "grid gap-1.5 rounded-2xl border border-brand-500/25 bg-brand-500/[.05] p-4 text-sm"} data-testid="hold-card">
      <p className={inside ? "sr-only" : "flex flex-wrap items-center gap-1.5 font-medium text-strong"}><Clock aria-hidden className="size-4" />{hold.kind === "waitlist" ? `On the waitlist${hold.scope === "area" && hold.area ? ` for ${hold.area}` : hold.scope === "capacity" ? " for an opening" : ""}` : "On hold"} · {until(hold.dueAt, now).text}</p>
      <p className="text-strong">{hold.reason}{hold.missing ? ` Waiting for: ${hold.missing}.` : ""}</p>
      <p className="text-xs text-muted-foreground">{hold.assignee ? `${hold.assignee} looks at it ` : "To look at "}{whenLabel(hold.dueAt, now, timezone)}.{hold.kind === "waitlist" ? (hold.mayReconnect ? " They said you may get back in touch." : " They haven't said you may get back in touch, so ask first.") : ""}</p>
      {canChange ? <div className={inside ? "mt-auto pt-3" : undefined}><Button size={inside ? "lg" : "xs"} variant="outline" loading={busy} onClick={() => void run(() => release({ companyId, applicationId }))}>Take off {hold.kind === "waitlist" ? "the waitlist" : "hold"}</Button></div> : null}
      <FormError message={error} />
    </section>
  );
}

/** A new application that names the closed one. The earlier decision stays as it was. */
export function ReopenButton({ applicationId }: { applicationId: Id<"applications"> }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const reopen = useMutation(api.applications.reopen);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open) return <div><Button size="sm" variant="outline" onClick={() => setOpen(true)}>Look at this again</Button></div>;
  return (
    <form className="grid gap-2 text-sm" onSubmit={(event) => { event.preventDefault(); void run(async () => { const done = await reopen({ companyId, applicationId, reason }); router.push(`/app/agents/recruiter/applicants?open=${done.applicationId}`); }); }}>
      <Field label="Why look again?" hint="It starts a new application from what they sent. This one and its decision stay as they are."><TextInput autoFocus value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} /></Field>
      <div className="flex gap-2"><Button type="submit" size="sm" variant="primary" disabled={!reason.trim()} loading={busy}>Look again</Button><Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
      <FormError message={error} />
    </form>
  );
}

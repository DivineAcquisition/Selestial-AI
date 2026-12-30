"use client";

/** Pausing and resuming one person's pay. What's owed stays owed, and a pause always has a reason, a reviewer and a review day. */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Pause, Play } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, RadioGroup, Select } from "@/components/ui/selection";
import { calendarDate, todayKey, usd } from "@/lib/app/finance";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { addDays, type Worker } from "../pay-shared";

export function PauseDialog({ worker, onClose, onDone }: { worker: Worker; onClose: () => void; onDone: () => void }) {
  const { companyId, timezone } = useCompany();
  const members = useQuery(api.members.list, { companyId });
  const pause = useMutation(api.payRelease.pause);
  const { busy, error, run } = useRun();
  const today = todayKey(timezone);
  const open = worker.items.filter((i) => i.state === "ready" || i.state === "excluded" || i.state === "review");
  const [scope, setScope] = useState<"all" | "jobs">("all");
  const [jobs, setJobs] = useState<Id<"earnings">[]>([]);
  const [category, setCategory] = useState<"verification" | "disputed_amount" | "other">("verification");
  const [reason, setReason] = useState("");
  const [reviewer, setReviewer] = useState<string>("");
  const [reviewOn, setReviewOn] = useState(addDays(today, 7));
  const owners = (members ?? []).filter((m) => m.role === "owner");
  return (
    <Modal open onClose={onClose} title={`Pause paying ${worker.name}`} description="What's owed stays owed. A pause is never automatic: it needs a reason, a reviewer and a review day.">
      <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void run(async () => (await pause({ companyId, cleanerId: worker.cleanerId, earningIds: scope === "jobs" ? jobs : [], category, reason, reviewerId: (reviewer || owners[0]?.id) as Id<"members">, reviewOn }), onDone())))}>
        <Field label="Why">
            <RadioGroup value={category} onValueChange={(v) => setCategory(v as typeof category)} options={[{ value: "verification", label: "Checking something first" }, { value: "disputed_amount", label: "An amount is disputed" }, { value: "other", label: "Something else" }]} />
          </Field>
        <Field label="What">
            <RadioGroup value={category === "disputed_amount" ? "jobs" : scope} onValueChange={(v) => setScope(v as typeof scope)} options={[{ value: "all", label: "Everything owed", disabled: category === "disputed_amount" }, { value: "jobs", label: "Only some jobs" }]} />
          </Field>
        {scope === "jobs" || category === "disputed_amount" ? (
          <ul className="grid gap-1">
            {open.map((i) => (
              <li key={i.earningId}>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <Checkbox checked={jobs.includes(i.earningId)} onCheckedChange={(on) => setJobs(on ? [...jobs, i.earningId] : jobs.filter((id) => id !== i.earningId))} />
                  {calendarDate(i.date, false)}, {i.service}, {usd(i.owedCents || (i.totalCents ?? 0))}
                </label>
              </li>
            ))}
          </ul>
        ) : null}
        <Field label="Reason, as it will stay on the record">
          <TextArea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Reviewer">
            <Select value={reviewer || owners[0]?.id || ""} options={owners.map((m) => ({ value: m.id, label: m.name }))} onValueChange={(v) => setReviewer(v ?? "")} />
          </Field>
          <Field label="Review by" hint="Within 30 days.">
            <TextInput type="date" value={reviewOn} min={today} max={addDays(today, 30)} onChange={(e) => setReviewOn(e.target.value)} />
          </Field>
        </div>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!owners.length}>
            <Pause aria-hidden /> Pause
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ResumeDialog({ hold, onClose }: { hold: { holdId: Id<"payHolds">; name: string }; onClose: () => void }) {
  const { companyId } = useCompany();
  const resume = useMutation(api.payRelease.resume);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  return (
    <Modal open onClose={onClose} title={`Resume paying ${hold.name}`} description="The pause ends. They aren't selected for payment by this: choose them in the next review.">
      <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void run(async () => (await resume({ companyId, holdId: hold.holdId, note }), onClose())))}>
        <Field label="What was resolved">
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} required />
        </Field>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            <Play aria-hidden /> Resume
          </Button>
        </div>
      </form>
    </Modal>
  );
}

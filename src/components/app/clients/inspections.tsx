"use client";

/** Inspecting a building: recent visits, which ones the standard asks to inspect, and what was found, task by task. */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { zonedInstant } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Card, day } from "./bits";

type Form = NonNullable<FunctionReturnType<typeof api.commercialInspections.forJob>>;
type Outcome = NonNullable<Form["items"][number]["outcome"]>;
type Answer = { outcome: Outcome | ""; note: string };

const OUTCOMES: { value: Outcome; label: string }[] = [
  { value: "pass", label: "Pass" },
  { value: "issue", label: "Issue" },
  { value: "unavailable", label: "Couldn't check" },
  { value: "not_applicable", label: "Doesn't apply" },
];

function Inspect({ form, timezone, onDone }: { form: Form; timezone: string; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialInspections.save);
  const { busy, error, run } = useRun();
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => Object.fromEntries(form.items.map((item) => [item.itemId, { outcome: item.outcome ?? "", note: item.note ?? "" }])));
  const [note, setNote] = useState(form.note ?? "");
  const [owner, setOwner] = useState<string>(form.corrective?.ownerId ?? "");
  const [due, setDue] = useState("");
  const set = (id: string, patch: Partial<Answer>) => setAnswers({ ...answers, [id]: { ...answers[id]!, ...patch } });
  const issues = form.items.filter((item) => answers[item.itemId]!.outcome === "issue").length;
  const left = form.items.filter((item) => !answers[item.itemId]!.outcome).length;
  const submit = (finish: boolean) =>
    void run(async () => {
      const dueAt = due ? zonedInstant(due, "17:00", timezone) : (form.corrective?.dueAt ?? null);
      await save({
        companyId,
        jobId: form.jobId,
        revision: form.revision,
        items: form.items.map((item) => ({ itemId: item.itemId, ...(answers[item.itemId]!.outcome ? { outcome: answers[item.itemId]!.outcome as Outcome } : {}), note: answers[item.itemId]!.note })),
        note,
        ...(issues && owner && dueAt ? { corrective: { ownerId: owner as Id<"members">, dueAt } } : {}),
        finish,
      });
      onDone();
    });
  return (
    <div className="grid gap-4">
      <ul className="grid gap-3">
        {form.items.map((item) => {
          const answer = answers[item.itemId]!;
          return (
            <li key={item.itemId} className="grid gap-2 rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-strong">{item.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.section ? `${item.section} · ` : ""}
                    {item.crew}
                    {item.photos ? ` · ${item.photos} ${item.photos === 1 ? "photo" : "photos"}` : ""}
                  </p>
                </div>
              </div>
              <div role="group" aria-label={`${item.label}: what you found`} className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
                {OUTCOMES.map((option) => (
                  <Button key={option.value} size="sm" variant={answer.outcome === option.value ? "primary" : "outline"} aria-pressed={answer.outcome === option.value} onClick={() => set(item.itemId, { outcome: option.value })}>
                    {option.label}
                  </Button>
                ))}
              </div>
              {answer.outcome === "issue" || answer.note ? <TextInput aria-label={`What is wrong with ${item.label}`} placeholder="What is wrong?" value={answer.note} onChange={(event) => set(item.itemId, { note: event.target.value })} maxLength={500} /> : null}
            </li>
          );
        })}
      </ul>
      {issues ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={`Who puts the ${issues === 1 ? "issue" : "issues"} right`}>
            <Select value={owner} placeholder="Choose a person" onValueChange={(next) => setOwner(next ?? "")} options={form.members.map((row) => ({ value: row.id as string, label: row.name }))} />
          </Field>
          <Field label="By" hint="5 PM on that day.">
            <TextInput type="date" value={due} onChange={(event) => setDue(event.target.value)} />
          </Field>
        </div>
      ) : null}
      <Field label="Note (optional)" hint="Only your company sees this.">
        <TextArea rows={2} value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} />
      </Field>
      <FormError message={error} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-xs text-muted-foreground">{left ? `${left} left to answer` : "Every task has an answer"}</span>
        <Button variant="outline" disabled={busy} onClick={() => submit(false)}>
          Save for later
        </Button>
        <Button variant="primary" loading={busy} disabled={left > 0} onClick={() => submit(true)}>
          Finish the inspection
        </Button>
      </div>
    </div>
  );
}

export function SiteInspections({ propertyId }: { propertyId: Id<"properties"> }) {
  const { companyId, supervisor } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.commercialInspections.forProperty, now ? { companyId, propertyId, asOf: now } : "skip");
  const [jobId, setJobId] = useState<Id<"jobs"> | null>(null);
  const form = useQuery(api.commercialInspections.forJob, jobId ? { companyId, jobId } : "skip");
  if (!data) return null;
  if (!data.allowed)
    return (
      <Card title="Inspections">
        <p className="text-sm text-muted-foreground">{data.why} Quality&apos;s own reviews stay as they are.</p>
      </Card>
    );
  return (
    <Card title="Inspections">
      {data.visits.length ? (
        <ul className="grid gap-2">
          {data.visits.slice(0, 6).map((visit) => {
            const done = visit.inspection?.status === "complete" ? visit.inspection : null;
            return (
              <li key={visit.jobId} className="grid gap-1.5 rounded-xl border border-border px-3 py-2.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-strong">{day(visit.startsAt, data.timezone)}</span>
                  {done ? (
                    <Badge variant={done.issues.length ? "warning" : "success"} size="sm">
                      {done.issues.length ? `${done.issues.length} ${done.issues.length === 1 ? "issue" : "issues"}` : "Passed"}
                    </Badge>
                  ) : data.canManage ? (
                    <span className="flex items-center gap-2">
                      {visit.due ? (
                        <Badge variant="info" size="sm">
                          Inspection due
                        </Badge>
                      ) : null}
                      <Button size="sm" variant="outline" aria-label={`Inspect the visit on ${day(visit.startsAt, data.timezone)}`} onClick={() => setJobId(visit.jobId)}>
                        {visit.inspection ? "Continue" : "Inspect"}
                      </Button>
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">{visit.due ? "Inspection due" : "Not inspected"}</span>
                  )}
                </div>
                {done?.issues.map((issue) => (
                  <p key={issue.label} className="text-muted-foreground">
                    <span className="text-strong">{issue.label}</span>
                    {issue.note ? `: ${issue.note}` : ""}
                  </p>
                ))}
                {done?.corrective ? (
                  <p className="text-xs text-muted-foreground">
                    {done.corrective.open ? `${done.corrective.owner} puts it right by ${day(done.corrective.dueAt, data.timezone)}.` : "Closed."}{" "}
                    {done.corrective.caseId && !supervisor ? (
                      <Link href={`/app/agents/quality/cases?open=${done.corrective.caseId}`} className="underline underline-offset-4">
                        Open the case
                      </Link>
                    ) : null}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No recent visit to inspect. How often to inspect is set in Quality › Standards.</p>
      )}
      <Modal open={jobId !== null} onClose={() => setJobId(null)} title="Inspect this visit" description="Only the work that was due on it. What you write stays inside your company.">
        {form ? form.items.length ? <Inspect key={`${form.jobId}-${form.revision}`} form={form} timezone={data.timezone} onDone={() => setJobId(null)} /> : <p className="text-sm text-muted-foreground">This visit has no checklist to inspect it against.</p> : <p className="text-sm text-muted-foreground">Opening the visit…</p>}
      </Modal>
    </Card>
  );
}

"use client";

import { InputNotice } from "@/lib/app/request-error";

/**
 * Staff › Growth › Journeys: the automated sequences, as a list and as a visual step editor. Editing changes a
 * working copy; publishing makes an immutable version; turning a journey on is a separate, explicit step, and a
 * journey sends only while Growth automation itself is live. Dry runs are recorded apart and never block a later
 * live enrollment.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { ArrowDown, ArrowUp, CheckCircle2, Clock, ClipboardList, Mail, MessageSquareText, Plus, Sparkles, Trash2, X } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, FilterTabs, ListSkeleton, formatWhen } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Kicker, selectClass } from "./shared";

const MODE_BADGE = { off: { label: "Off", variant: "outline" }, dry_run: { label: "Dry run", variant: "info" }, live: { label: "Live", variant: "success" } } as const;

export function GrowthJourneys() {
  const data = useQuery(api.growthJourneys.list, {});
  const seed = useMutation(api.growthJourneys.seedTemplates);
  const create = useMutation(api.growthJourneys.create);
  const router = useRouter();
  const { run, busy, error } = useRun();
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState("captured");
  return (
    <div className="grid gap-5">
      <PageHeader title="Journeys" lead="Follow-up that runs by itself within your rules. Cal.com sends booking confirmations and reminders; these handle nurture, call prep, recovery and what happens after." />
      {data === undefined ? (
        <ListSkeleton rows={4} />
      ) : (
        <>
          {data.automation !== "live" ? (
            <p className="rounded-xl border border-info/35 bg-info/8 px-4 py-3 text-sm">
              Growth automation is <span className="font-semibold">{data.automation === "off" ? "off" : "in dry run"}</span>: {data.automation === "off" ? "no journey step runs" : "every step is checked and recorded, and nothing is sent"}. Going live is done in{" "}
              <Link href="/staff/growth/settings" className="font-medium underline underline-offset-4">
                Growth settings
              </Link>
              .
            </p>
          ) : null}
          {data.templatesAvailable.length ? (
            <Panel flush title="Starting templates">
              <div className="grid gap-3 p-4 sm:p-5">
                <p className="text-sm text-muted-foreground">
                  {data.templatesAvailable.length} of Selestial&apos;s journey templates aren&apos;t added yet: {data.templatesAvailable.map((t) => t.name).join(", ")}. They arrive switched off and unpublished, for you to read and edit first.
                </p>
                <Button size="sm" className="w-fit" disabled={busy} onClick={() => void run(() => seed({}))}>
                  Add the templates
                </Button>
              </div>
            </Panel>
          ) : null}
          {data.journeys.length === 0 ? (
            <EmptyState title="No journeys yet" body="Add the templates to start from Selestial's ten sequences." />
          ) : (
            <ul className="grid gap-2">
              {data.journeys.map((j) => (
                <li key={j.id}>
                  <Link href={`/staff/growth/journeys/${j.id}`} className="grid gap-2 rounded-xl border border-border bg-card px-4 py-3 hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-brand-500 md:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_auto] md:items-center">
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-strong">{j.name}</span>
                        <Badge size="sm" variant={MODE_BADGE[j.mode].variant}>
                          {MODE_BADGE[j.mode].label}
                        </Badge>
                        {j.customer ? <Badge size="sm" variant="outline">Customers</Badge> : null}
                      </span>
                      <span className="block text-xs text-muted-foreground">{j.description}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      <span className="block">When: {j.triggerWords}</span>
                      <span className="block">
                        {j.steps} step{j.steps === 1 ? "" : "s"} · {j.published ? `v${j.published} published` : "never published"}
                        {j.unpublishedChanges ? " · unpublished changes" : ""}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground md:text-right">
                      {j.active}
                      {j.capped ? "+" : ""} in progress
                      {j.paused ? ` · ${j.paused} paused` : ""}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Panel title="New journey">
            <form
              className="flex flex-wrap items-end gap-2 p-4"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const id = await create({ name, trigger: { kind: trigger as "captured" } });
                  router.push(`/staff/growth/journeys/${id}`);
                });
              }}
            >
              <Field label="Name" className="min-w-56 flex-1">
                <Input value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Starts when">
                <select className={selectClass} value={trigger} onChange={(e) => setTrigger(e.target.value)}>
                  <option value="captured">A prospect is captured</option>
                  <option value="booked">A call is booked</option>
                  <option value="cancelled">A call is cancelled</option>
                  <option value="no_show">A no-show is recorded</option>
                  <option value="call_completed">A call is held</option>
                  <option value="checkout_sent">Checkout is shared</option>
                  <option value="paid">Billing verifies a payment</option>
                  <option value="activation_stalled">Activation stalls</option>
                  <option value="retention_check">A retention check is due</option>
                  <option value="expansion_signal">An expansion signal is recorded</option>
                </select>
              </Field>
              <Button type="submit" size="sm" disabled={busy || !name.trim()}>
                Create
              </Button>
            </form>
          </Panel>
          <FormError message={error} />
        </>
      )}
    </div>
  );
}

// ── The editor ──────────────────────────────────────────────────────────────────────────────────

type Detail = NonNullable<ReturnType<typeof useQuery<typeof api.growthJourneys.detail>>>;
type Step = Detail["draft"][number];

const KIND_ICON = { message: MessageSquareText, wait: Clock, task: ClipboardList, end: CheckCircle2 } as const;
const KIND_WORDS = { message: "Send a message", wait: "Wait", task: "Create a task for a person", end: "End the journey" } as const;

function delayWords(minutes: number) {
  if (!minutes) return "right away";
  if (minutes % 1440 === 0) return `${minutes / 1440} day${minutes === 1440 ? "" : "s"} later`;
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? "" : "s"} later`;
  return `${minutes} min later`;
}

function StepEditor({ step, detail, onChange, onClose }: { step: Step; detail: Detail; onChange: (s: Step) => void; onClose: () => void }) {
  const set = <K extends keyof Step>(key: K, value: Step[K]) => onChange({ ...step, [key]: value });
  const [unit, setUnit] = useState<"min" | "hour" | "day">(step.delayMinutes && step.delayMinutes % 1440 === 0 ? "day" : step.delayMinutes && step.delayMinutes % 60 === 0 ? "hour" : "min");
  const factor = unit === "day" ? 1440 : unit === "hour" ? 60 : 1;
  return (
    <div className="grid gap-3 rounded-xl border border-brand-500/35 bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <Kicker>Edit step</Kicker>
        <Button size="xs" variant="ghost" onClick={onClose} aria-label="Close the step editor">
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Title">
          <Input value={step.title} onChange={(e) => set("title", e.target.value)} />
        </Field>
        <Field label="What it does">
          <select className={selectClass} value={step.kind} onChange={(e) => set("kind", e.target.value as Step["kind"])}>
            {Object.entries(KIND_WORDS).map(([k, w]) => (
              <option key={k} value={k}>
                {w}
              </option>
            ))}
          </select>
        </Field>
        <Field label="When" hint="After the previous step (or the trigger)">
          <div className="flex gap-2">
            <Input type="number" min={0} value={String(Math.round(step.delayMinutes / factor))} onChange={(e) => set("delayMinutes", Math.max(0, Number(e.target.value) || 0) * factor)} className="w-24" />
            <select aria-label="Unit" className={selectClass} value={unit} onChange={(e) => { const next = e.target.value as "min" | "hour" | "day"; const f = next === "day" ? 1440 : next === "hour" ? 60 : 1; setUnit(next); set("delayMinutes", Math.round(step.delayMinutes / factor) * f); }}>
              <option value="min">minutes</option>
              <option value="hour">hours</option>
              <option value="day">days</option>
            </select>
          </div>
        </Field>
        {step.kind === "message" ? (
          <Field label="Channel">
            <select className={selectClass} value={step.channel ?? "sms"} onChange={(e) => set("channel", e.target.value as "sms")}>
              <option value="sms">Text</option>
              <option value="email">Email</option>
            </select>
          </Field>
        ) : null}
      </div>
      {step.kind === "message" ? (
        <>
          {step.channel === "email" ? (
            <Field label="Subject">
              <Input value={step.subject ?? ""} onChange={(e) => set("subject", e.target.value)} />
            </Field>
          ) : null}
          <Field label="Message" hint={`Merge fields: ${detail.mergeFields.map((f) => `{{${f.key}}}`).join(" ")}. A step whose field is missing goes to a person instead of sending.`}>
            <Textarea rows={4} value={step.body ?? ""} onChange={(e) => set("body", e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={step.compose === "ai"} onChange={(e) => set("compose", e.target.checked ? "ai" : "template")} />
            <Sparkles className="size-3.5 text-brand-300" aria-hidden /> Let AI personalise it within approved knowledge (falls back to this text)
          </label>
        </>
      ) : null}
      {step.kind === "task" ? (
        <Field label="What the person should do">
          <Textarea rows={2} value={step.body ?? ""} onChange={(e) => set("body", e.target.value)} />
        </Field>
      ) : null}
      {step.kind !== "end" ? (
        <details className="rounded-lg border border-border px-3 py-2 text-sm">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Only run when… ({step.stages.length + step.conditions.length} rule{step.stages.length + step.conditions.length === 1 ? "" : "s"})</summary>
          <div className="mt-2 grid gap-3">
            <div>
              <p className="mb-1 text-xs text-muted-foreground">They are still in one of these stages (none ticked: any stage that allows sales follow-up)</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {detail.stages.map((s) => (
                  <label key={s} className="flex items-center gap-1.5 text-xs">
                    <input type="checkbox" className="size-3.5" checked={step.stages.includes(s)} onChange={(e) => set("stages", e.target.checked ? [...step.stages, s] : step.stages.filter((x) => x !== s))} />
                    {s.replace(/_/g, " ")}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">And all of these are true</p>
              <div className="grid gap-1">
                {detail.conditions.map((c) => (
                  <label key={c.key} className="flex items-center gap-1.5 text-xs">
                    <input type="checkbox" className="size-3.5" checked={step.conditions.includes(c.key)} onChange={(e) => set("conditions", e.target.checked ? [...step.conditions, c.key] : step.conditions.filter((x) => x !== c.key))} />
                    {c.words}
                  </label>
                ))}
              </div>
            </div>
          </div>
        </details>
      ) : null}
    </div>
  );
}

function DryRun({ detail }: { detail: Detail }) {
  const [text, setText] = useState("");
  const found = useQuery(api.growth.search, text.trim().length >= 2 ? { text } : "skip");
  const dry = useMutation(api.growthJourneys.dryRun);
  const { run, busy, error } = useRun();
  const [done, setDone] = useState<string | null>(null);
  if (!detail.published) return <p className="text-sm text-muted-foreground">Publish a version to dry-run it.</p>;
  return (
    <div className="grid gap-2">
      <p className="text-xs text-muted-foreground">Runs the published version for one contact right away. Every check is recorded; nothing is sent. A test contact with a test address is best.</p>
      <Input aria-label="Find a contact" placeholder="Find a contact" value={text} onChange={(e) => setText(e.target.value)} />
      {found?.rows.length ? (
        <ul className="grid gap-1">
          {found.rows.slice(0, 6).map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate">{r.title}</span>
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(async () => { await dry({ journeyId: detail.id, prospectId: r.id }); setDone(r.title); })}>
                Dry run
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {done ? <p className="text-xs text-success-foreground">Started for {done}. Results appear under People in this journey and on their record.</p> : null}
      <FormError message={error} />
    </div>
  );
}

export function GrowthJourney({ journeyId }: { journeyId: Id<"growthJourneys"> }) {
  const detail = useQuery(api.growthJourneys.detail, { journeyId });
  if (detail === undefined) return <ListSkeleton rows={4} />;
  if (detail === null) return <EmptyState title="This journey no longer exists" />;
  return <Editor key={`${detail.id}-${detail.published ?? 0}`} detail={detail} />;
}

function Editor({ detail }: { detail: Detail }) {
  const save = useMutation(api.growthJourneys.saveDraft);
  const publish = useMutation(api.growthJourneys.publish);
  const setMode = useMutation(api.growthJourneys.setMode);
  const resume = useMutation(api.growthJourneys.resumeEnrollment);
  const exit = useMutation(api.growthJourneys.exitEnrollment);
  const { run, busy, error } = useRun();
  const [steps, setSteps] = useState<Step[]>(detail.draft);
  const [name, setName] = useState(detail.name);
  const [description, setDescription] = useState(detail.description);
  const [onPublish, setOnPublish] = useState(detail.onPublish);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [confirmLive, setConfirmLive] = useState(false);
  const [problems, setProblems] = useState<string[]>(detail.problems);
  const dirty = JSON.stringify(steps) !== JSON.stringify(detail.draft) || name !== detail.name || description !== detail.description || onPublish !== detail.onPublish;
  const [people, setPeople] = useState<"active" | "paused" | "failed" | "done">("active");
  const shownPeople = detail.enrollments.filter((e) => (people === "done" ? e.state === "completed" || e.state === "exited" : e.state === people));

  const update = (index: number, step: Step) => setSteps(steps.map((s, i) => (i === index ? step : s)));
  const moveStep = (index: number, by: number) => {
    const next = [...steps];
    const [s] = next.splice(index, 1);
    next.splice(index + by, 0, s!);
    setSteps(next);
  };
  const addStep = (kind: Step["kind"]) => {
    let n = steps.length + 1;
    while (steps.some((s) => s.id === `step_${n}`)) n += 1;
    const id = `step_${n}`;
    setSteps([...steps, { id, kind, title: KIND_WORDS[kind], delayMinutes: kind === "wait" ? 1440 : 0, stages: [], conditions: [], ...(kind === "message" ? { channel: "sms" as const, body: "", compose: "template" as const } : {}) }]);
    setOpen(id);
  };
  const saveDraft = () =>
    run(async () => {
      const result = await save({ journeyId: detail.id, name, description, steps, onPublish });
      setProblems(result.problems);
    });

  return (
    <div className="grid gap-5">
      <PageHeader
        title={detail.name}
        crumbs={[{ label: "Journeys", href: "/staff/growth/journeys" }, { label: detail.name }]}
        eyebrow={
          <span className="flex flex-wrap gap-1.5">
            <Badge variant={MODE_BADGE[detail.mode].variant}>{MODE_BADGE[detail.mode].label}</Badge>
            <Badge variant="outline">{detail.published ? `v${detail.published} published` : "Never published"}</Badge>
            {detail.changed || dirty ? <Badge variant="warning">Unpublished changes</Badge> : null}
          </span>
        }
        lead={`Starts when: ${detail.triggerWords}.`}
      />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid content-start gap-4">
          <Panel flush title="Steps" action={<Button size="xs" disabled={busy || !dirty} onClick={() => void saveDraft()}>Save draft</Button>}>
            <div className="grid gap-3 p-4 sm:p-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Name">
                  <Input value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
                <Field label="Description">
                  <Input value={description} onChange={(e) => setDescription(e.target.value)} />
                </Field>
              </div>
              <ol className="grid gap-0">
                <li className="flex items-center gap-3 pb-2 text-xs text-muted-foreground">
                  <span className="flex size-7 items-center justify-center rounded-full bg-brand-500/12 text-brand-300">▶</span> {detail.triggerWords}
                </li>
                {steps.map((step, index) => {
                  const Icon = KIND_ICON[step.kind];
                  const isOpen = open === step.id;
                  return (
                    <li key={step.id} className="relative grid gap-2 border-l-2 border-dashed border-border py-2 pl-6 ml-3.5">
                      <span className="absolute top-3 -left-[0.95rem] flex size-7 items-center justify-center rounded-full border border-border bg-card">
                        <Icon className="size-3.5 text-muted-foreground" aria-hidden />
                      </span>
                      <div className={cn("flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2", isOpen ? "border-brand-500/40" : "border-border bg-card")}>
                        <button type="button" onClick={() => setOpen(isOpen ? null : step.id)} className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
                          <span className="block text-sm font-medium text-strong">
                            {index + 1}. {step.title}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {delayWords(step.delayMinutes)} · {step.kind === "message" ? `${step.channel === "email" ? "Email" : "Text"}${step.compose === "ai" ? " (AI-personalised)" : ""}: ${step.body?.slice(0, 80) ?? ""}` : KIND_WORDS[step.kind]}
                            {step.conditions.length || step.stages.length ? ` · ${step.conditions.length + step.stages.length} rule${step.conditions.length + step.stages.length === 1 ? "" : "s"}` : ""}
                          </span>
                        </button>
                        <span className="flex gap-0.5">
                          <Button size="xs" variant="ghost" aria-label="Move up" disabled={index === 0} onClick={() => moveStep(index, -1)}>
                            <ArrowUp className="size-3.5" aria-hidden />
                          </Button>
                          <Button size="xs" variant="ghost" aria-label="Move down" disabled={index === steps.length - 1} onClick={() => moveStep(index, 1)}>
                            <ArrowDown className="size-3.5" aria-hidden />
                          </Button>
                          <Button size="xs" variant="ghost" aria-label="Remove step" onClick={() => setSteps(steps.filter((_, i) => i !== index))}>
                            <Trash2 className="size-3.5" aria-hidden />
                          </Button>
                        </span>
                      </div>
                      {isOpen ? <StepEditor step={step} detail={detail} onChange={(s) => update(index, s)} onClose={() => setOpen(null)} /> : null}
                    </li>
                  );
                })}
              </ol>
              <div className="flex flex-wrap gap-2">
                {(["message", "wait", "task", "end"] as const).map((kind) => (
                  <Button key={kind} size="xs" variant="outline" onClick={() => addStep(kind)}>
                    <Plus className="size-3.5" aria-hidden /> {kind === "message" ? "Message" : kind === "wait" ? "Wait" : kind === "task" ? "Task" : "End"}
                  </Button>
                ))}
              </div>
              {problems.length ? (
                <ul className="grid gap-1 rounded-xl border border-warning/45 bg-warning/6 p-3 text-xs">
                  {problems.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              ) : null}
              <p className="text-[11px] text-muted-foreground">
                Every message is checked again when it is due: consent, opt-outs, quiet hours, spacing, daily caps, a reply or a person taking over. <Mail className="inline size-3" aria-hidden /> Email and texts go from Selestial&apos;s acquisition sender only.
              </p>
            </div>
          </Panel>
          <Panel flush title="People in this journey">
            <div className="grid gap-3 p-4 sm:p-5">
              <FilterTabs
                label="Enrollments"
                value={people}
                onChange={setPeople}
                options={[
                  { value: "active", label: "In progress", count: detail.enrollments.filter((e) => e.state === "active").length },
                  { value: "paused", label: "Paused", count: detail.enrollments.filter((e) => e.state === "paused").length },
                  { value: "failed", label: "Failed", count: detail.enrollments.filter((e) => e.state === "failed").length },
                  { value: "done", label: "Finished" },
                ]}
              />
              {shownPeople.length === 0 ? (
                <p className="text-sm text-muted-foreground">No one here.</p>
              ) : (
                <ul className="grid gap-1.5">
                  {shownPeople.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                      <span className="min-w-0">
                        <Link href={`/staff/growth/contacts/${e.prospectId}`} className="font-medium text-strong hover:underline">
                          {e.title}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {e.mode === "dry_run" ? "Dry run" : "Live"} · v{e.version} · step {e.stepIndex + 1}
                          {e.nextRunAt && e.state === "active" ? ` · next ${formatWhen(e.nextRunAt)}` : ""}
                          {e.reason ? ` · ${e.reason}` : ""}
                        </span>
                      </span>
                      <span className="flex gap-1">
                        {e.state === "paused" ? (
                          <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => resume({ enrollmentId: e.id }))}>
                            Resume
                          </Button>
                        ) : null}
                        {e.state === "active" || e.state === "paused" ? (
                          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => exit({ enrollmentId: e.id }))}>
                            Stop for them
                          </Button>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {detail.failures.length ? (
                <div className="grid gap-1">
                  <Kicker>Recent failed steps</Kicker>
                  {detail.failures.map((f) => (
                    <p key={f.id} className="text-xs">
                      <Link href={`/staff/growth/contacts/${f.prospectId}`} className="underline underline-offset-2">
                        Open contact
                      </Link>{" "}
                      · {f.step} · {f.detail} · {formatWhen(f.at)}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          </Panel>
        </div>
        <div className="grid content-start gap-4">
          <Panel flush title="Publish">
            <div className="grid gap-3 p-4 text-sm sm:p-5">
              <Field label="People already in it when you publish">
                <select className={selectClass} value={onPublish} onChange={(e) => setOnPublish(e.target.value as "exit")}>
                  <option value="finish_on_old">Finish on the version they started</option>
                  <option value="move_to_new">Move to the new version at the same step</option>
                  <option value="exit">Leave the journey</option>
                </select>
              </Field>
              {!dirty && !detail.changed && detail.published !== null ? <p className="text-xs text-muted-foreground">Nothing to publish: the working copy is v{detail.published}.</p> : null}
              <Input aria-label="What changed" placeholder="What changed (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <Button
                size="sm"
                className="w-fit"
                disabled={busy || (!dirty && !detail.changed && detail.published !== null)}
                onClick={() =>
                  void run(async () => {
                    if (dirty) {
                      const result = await save({ journeyId: detail.id, name, description, steps, onPublish });
                      setProblems(result.problems);
                      if (result.problems.length) throw new InputNotice(`Fix before publishing: ${result.problems[0]}`);
                    }
                    await publish({ journeyId: detail.id, note: note || undefined });
                    setNote("");
                  })
                }
              >
                {dirty ? "Save and publish" : "Publish this draft"}
              </Button>
              {detail.versions.length ? (
                <ul className="grid gap-0.5 text-xs text-muted-foreground">
                  {detail.versions.map((ver) => (
                    <li key={ver.version}>
                      v{ver.version} · {formatWhen(ver.at)} · {ver.steps} steps{ver.note ? ` · ${ver.note}` : ""}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </Panel>
          <Panel flush title="Mode">
            <div className="grid gap-3 p-4 text-sm sm:p-5">
              <FilterTabs
                label="Mode"
                value={detail.mode}
                onChange={(mode) => {
                  if (mode === "live") setConfirmLive(true);
                  else void run(() => setMode({ journeyId: detail.id, mode }));
                }}
                options={[
                  { value: "off", label: "Off" },
                  { value: "dry_run", label: "Dry run" },
                  { value: "live", label: "Live" },
                ]}
              />
              {confirmLive ? (
                <div className="grid gap-2 rounded-xl border border-warning/45 bg-warning/6 p-3">
                  <p>New enrollments will receive real messages whenever Growth automation is also live. People already in a dry run stay in it; a dry run never stops them from being enrolled live.</p>
                  <div className="flex gap-2">
                    <Button size="xs" disabled={busy} onClick={() => void run(async () => { await setMode({ journeyId: detail.id, mode: "live" }); setConfirmLive(false); })}>
                      Turn on live
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setConfirmLive(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">Turning a journey off ends it for everyone in it.</p>
            </div>
          </Panel>
          <Panel flush title="Dry run for one contact">
            <div className="p-4 sm:p-5">
              <DryRun detail={detail} />
            </div>
          </Panel>
          <FormError message={error} />
        </div>
      </div>
    </div>
  );
}

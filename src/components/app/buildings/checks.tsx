"use client";

/**
 * Checking a building's visits: the one Quality has waiting, task by task with what the crew marked and photographed, who puts
 * an issue right and by when, and what was found before. What is written here stays inside the company.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { RoundPress, Side, WHITE } from "@/components/app/agreements/look";
import { Box, linkText, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { Check, ChevronRight, MoreHorizontal } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { firstName, plural } from "@/lib/app/building-words";
import { zonedInstant } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Agent, AgentLine, Flow, HAIR, pic, Row, type Stop } from "./look";
import { PhotoGrid } from "./building";
import { column, Named, PartPage, two, type Site } from "./site";

export type ChecksData = FunctionReturnType<typeof api.commercialInspections.forProperty>;
type Visit = Extract<ChecksData, { allowed: true }>["visits"][number];
type Form = NonNullable<FunctionReturnType<typeof api.commercialInspections.forJob>>;
type Outcome = NonNullable<Form["items"][number]["outcome"]>;
type Answer = { outcome: Outcome | ""; note: string };

/** Visits the company's own standard asks someone to check, and nobody has finished checking. */
export const dueVisits = (checks: ChecksData | undefined): Visit[] => (checks?.allowed ? checks.visits.filter((visit) => visit.due && visit.inspection?.status !== "complete") : []);
const dayOf = (at: number, timezone: string, long = false) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: long ? "long" : "short", month: long ? "long" : "short", day: "numeric" }).format(new Date(at));
const SAYS: Record<Outcome, string> = { pass: "Pass", issue: "Issue", unavailable: "Couldn’t check it", not_applicable: "Doesn’t apply" };

export function Checks({ site, checks }: { site: Site; checks: ChecksData | undefined }) {
  const [picked, setPicked] = useState<Id<"jobs"> | null>(null);
  if (checks === undefined)
    return (
      <PartPage site={site} at="checks" title="One moment.">
        <Skeleton className="h-72 rounded-3xl" />
      </PartPage>
    );
  if (!checks.allowed)
    return (
      <PartPage site={site} at="checks" title="Not on your plan yet.">
        <Row picture={<Agent agent="quality" className="size-11" />} title="Checking visits yourself" detail={`${checks.why} Quality’s own reviews stay as they are.`} />
      </PartPage>
    );
  const due = dueVisits(checks);
  const started = checks.visits.filter((visit) => visit.inspection?.status === "draft");
  const current = checks.visits.find((visit) => visit.jobId === picked) ?? (checks.canManage ? (due[0] ?? started[0]) : undefined);
  const rest = checks.visits.filter((visit) => visit.jobId !== current?.jobId);
  const done = rest.filter((visit) => visit.inspection?.status === "complete");
  const open = rest.filter((visit) => visit.inspection?.status !== "complete");
  const title = due.length ? (due.length === 1 ? "Quality has one visit for you." : `Quality has ${due.length} visits for you.`) : started.length ? "One check to finish." : checks.visits.length ? "Nothing is waiting for a check." : "No visit to check yet.";
  return (
    <PartPage site={site} at="checks" title={checks.canManage ? title : due.length ? `${plural(due.length, "visit")} to check.` : title} tell={{ agent: "quality", chips: ["What went wrong here last month?", "How has this building been?"] }}>
      <div className={current || open.length ? two : "grid gap-3"}>
        {current || open.length ? (
          <div className={column}>
            {current && checks.canManage ? <OneVisit key={current.jobId} visit={current} timezone={checks.timezone} onDone={() => setPicked(null)} /> : null}
            {open.map((visit) => (
              <Row
                key={visit.jobId}
                picture={<Agent agent="quality" tone={visit.due ? "you" : "clear"} className="size-10" />}
                title={dayOf(visit.startsAt, checks.timezone)}
                detail={visit.due ? "Due by your standard" : visit.inspection ? "Started, not finished" : "Not checked"}
                right={
                  checks.canManage ? (
                    <Button variant="outline" className="pointer-coarse:h-11" aria-label={`Check the visit on ${dayOf(visit.startsAt, checks.timezone)}`} onClick={() => setPicked(visit.jobId)}>
                      {visit.inspection ? "Go on" : "Check it"}
                    </Button>
                  ) : undefined
                }
              />
            ))}
          </div>
        ) : null}
        <Named title="Checked before">
          {done.length ? (
            <ul>
              {done.map((visit) => (
                <Before key={visit.jobId} visit={visit} timezone={checks.timezone} />
              ))}
            </ul>
          ) : (
            <Small>Nothing yet. How often to check is set in Quality, under Standards.</Small>
          )}
        </Named>
      </div>
    </PartPage>
  );
}

function Before({ visit, timezone }: { visit: Visit; timezone: string }) {
  const { supervisor } = useCompany();
  const [open, setOpen] = useState(false);
  const found = visit.inspection!;
  const words = !found.issues.length ? "Passed" : `${plural(found.issues.length, "issue")}${found.corrective ? (found.corrective.open ? ", being put right" : ", put right") : ""}`;
  if (!found.issues.length)
    return (
      <li className={cn("flex items-center justify-between gap-3 py-2.5 text-sm", HAIR)}>
        <span className="font-medium text-strong">{dayOf(visit.startsAt, timezone)}</span>
        <span className="text-muted-foreground">{words}</span>
      </li>
    );
  return (
    <li className={cn("grid gap-2 py-1 text-sm", HAIR)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-9 cursor-pointer items-center justify-between gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:min-h-11">
        <span className="font-medium text-strong">{dayOf(visit.startsAt, timezone)}</span>
        <span className="flex items-center gap-1.5 text-muted-foreground">
          {words}
          <ChevronRight aria-hidden className={cn("size-3.5 text-brand-300 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
        </span>
      </button>
      {open ? (
        <div className="grid gap-1 pb-2">
          {found.issues.map((issue) => (
            <p key={issue.label} className="text-muted-foreground">
              <span className="font-medium text-strong">{issue.label}</span>
              {issue.note ? `: ${issue.note}` : ""}
            </p>
          ))}
          {found.corrective ? (
            <p className="text-muted-foreground">
              {found.corrective.open ? `${found.corrective.owner} puts it right by ${dayOf(found.corrective.dueAt, timezone)}.` : "Closed."}{" "}
              {found.corrective.caseId && !supervisor ? (
                <Link href={`/app/agents/quality/cases?open=${found.corrective.caseId}`} className={linkText}>
                  Open the case
                </Link>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function OneVisit({ visit, timezone, onDone }: { visit: Visit; timezone: string; onDone: () => void }) {
  const { companyId } = useCompany();
  const form = useQuery(api.commercialInspections.forJob, { companyId, jobId: visit.jobId });
  if (!form) return <Skeleton className="h-72 rounded-3xl" />;
  return <CheckForm key={`${form.jobId}-${form.revision}`} form={form} visit={visit} timezone={timezone} onDone={onDone} />;
}

export function CheckForm({ form, visit, timezone, onDone }: { form: Form; visit: Pick<Visit, "jobId" | "startsAt" | "due">; timezone: string; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialInspections.save);
  const { busy, error, run } = useRun();
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => Object.fromEntries(form.items.map((item) => [item.itemId, { outcome: item.outcome ?? "", note: item.note ?? "" }])));
  const [note, setNote] = useState(form.note ?? "");
  const [owner, setOwner] = useState<string>(form.corrective?.ownerId ?? "");
  const [due, setDue] = useState("");
  const [task, setTask] = useState<number | null>(null);
  const set = (id: string, patch: Partial<Answer>) => setAnswers((now) => ({ ...now, [id]: { ...now[id]!, ...patch } }));
  const issues = form.items.filter((item) => answers[item.itemId]!.outcome === "issue").length;
  const left = form.items.filter((item) => !answers[item.itemId]!.outcome).length;
  const marked = form.items.filter((item) => item.crew === "Marked done").length;
  const fixer = form.members.find((row) => (row.id as string) === owner)?.name;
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
  const stops: Stop[] = [
    { key: "done", picture: pic.count(`${marked}/${form.items.length}`), label: "The crew marked done", at: "done" },
    { key: "you", picture: pic.yourYes, label: "Your check", at: "now" },
    ...(issues ? [{ key: "fix", picture: fixer ? pic.person(fixer) : pic.count("?"), label: fixer ? `${firstName(fixer)} puts it right` : "Someone puts it right", at: "next" } as Stop] : []),
    { key: "closed", picture: pic.ahead, label: "Closed", at: "next" },
  ];
  return (
    <Box trace label={`Check the visit on ${dayOf(visit.startsAt, timezone, true)}`} className="grid gap-5">
      <AgentLine agent="quality" title={`Did ${dayOf(visit.startsAt, timezone, true)} pass?`} state={visit.due ? "Needs you" : form.status === "draft" ? "Started" : undefined} as="h2" />
      {form.items.length ? (
        <>
          <Flow stops={stops} />
          <ul aria-label="What was due on it">
            {form.items.map((item, i) => {
              const answer = answers[item.itemId]!;
              const other = answer.outcome === "unavailable" || answer.outcome === "not_applicable";
              return (
                <li key={item.itemId} className={cn("grid gap-2 py-3", HAIR)}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className="min-w-0 flex-1 basis-32">
                      <span className="block font-semibold tracking-[-0.02em] text-strong">{item.label}</span>
                      <span className="block text-sm text-muted-foreground">{[item.section, item.photos ? plural(item.photos, "photo") : item.crew, other ? SAYS[answer.outcome as Outcome] : null].filter(Boolean).join(", ")}</span>
                    </span>
                    <span role="group" aria-label={`${item.label}: what you found`} className="flex gap-2">
                      <Verdict on={answer.outcome === "pass"} onPick={() => set(item.itemId, { outcome: "pass" })}>
                        <Check aria-hidden className="size-4" />
                        Pass
                      </Verdict>
                      <Verdict bad on={answer.outcome === "issue"} onPick={() => set(item.itemId, { outcome: "issue" })}>
                        Issue
                      </Verdict>
                      <RoundPress icon={MoreHorizontal} label={`Look closer at ${item.label}`} onPress={() => setTask(i)} />
                    </span>
                  </div>
                  {answer.outcome === "issue" || answer.note ? <TextInput aria-label={`What is wrong with ${item.label}`} placeholder="What is wrong?" value={answer.note} onChange={(event) => set(item.itemId, { note: event.target.value })} maxLength={500} /> : null}
                </li>
              );
            })}
          </ul>
          {issues ? (
            <div className="grid gap-3 rounded-2xl bg-brand-500/[.06] p-4 sm:grid-cols-2 dark:bg-brand-500/15">
              <Field label={issues === 1 ? "Who puts it right" : "Who puts them right"}>
                <Select value={owner} placeholder="Choose a person" onValueChange={(next) => setOwner(next ?? "")} options={form.members.map((row) => ({ value: row.id as string, label: row.name }))} />
              </Field>
              <Field label="By" hint={form.corrective && !due ? `Now ${dayOf(form.corrective.dueAt, timezone)}.` : "5 PM that day."}>
                <TextInput type="date" value={due} onChange={(event) => setDue(event.target.value)} />
              </Field>
            </div>
          ) : null}
          <Field label="A note (optional)" hint="Only your company sees this.">
            <TextArea rows={2} value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} />
          </Field>
          <FormError message={error} />
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="lg" className="flex-1" loading={busy} disabled={left > 0} onClick={() => submit(true)}>
              {left ? `${left} left to answer` : "Finish"}
            </Button>
            <Button variant="outline" size="lg" disabled={busy} onClick={() => submit(false)}>
              Save for later
            </Button>
          </div>
          <OneTask form={form} at={task} answers={answers} timezone={timezone} startsAt={visit.startsAt} onSet={set} onMove={setTask} />
        </>
      ) : (
        <Small>This visit has no list of tasks to check it against.</Small>
      )}
    </Box>
  );
}

function Verdict({ on, bad, onPick, children }: { on: boolean; bad?: boolean; onPick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPick} className={cn("inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 pointer-coarse:h-11", on ? (bad ? "bg-destructive/10 text-destructive-foreground shadow-[0_0_0_1.5px_var(--color-destructive)]" : "bg-brand-500 text-white") : cn(WHITE, "text-strong hover:bg-white dark:hover:bg-white/10"))}>
      {children}
    </button>
  );
}

/** 7.21 One task at a time: its photos, what the crew marked, and the two rarer answers. */
function OneTask({ form, at, answers, timezone, startsAt, onSet, onMove }: { form: Form; at: number | null; answers: Record<string, Answer>; timezone: string; startsAt: number; onSet: (id: string, patch: Partial<Answer>) => void; onMove: (at: number | null) => void }) {
  const { companyId, supervisor } = useCompany();
  const now = useNow();
  const item = at === null ? undefined : form.items[at];
  const photos = useStableQuery(api.dispatchViews.jobPhotos, item?.photos && !supervisor && now ? { companyId, jobId: form.jobId, asOf: now } : "skip");
  const mine = photos?.filter((photo) => photo.item === item?.label) ?? [];
  const answer = item ? answers[item.itemId]! : null;
  const next = () => onMove(at! + 1 < form.items.length ? at! + 1 : null);
  const say = (outcome: Outcome) => {
    onSet(item!.itemId, { outcome });
    if (outcome !== "issue") next();
  };
  return (
    <Side open={item !== undefined} onClose={() => onMove(null)} title={item?.label ?? "A task"} lead={at === null ? undefined : `${dayOf(startsAt, timezone, true)}. ${at + 1} of ${form.items.length}.`}>
      {item && answer ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <span aria-hidden className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${form.items.length}, minmax(0, 1fr))` }}>
            {form.items.map((row, i) => (
              <span key={row.itemId} className={cn("h-1.5 rounded-full", i === at ? "bg-brand-500" : answers[row.itemId]!.outcome ? "bg-brand-500/50" : "bg-brand-500/15")} />
            ))}
          </span>
          {mine.length ? <PhotoGrid photos={mine} /> : <Small>{item.photos ? "Loading the photos." : "No photo was added for this task."}</Small>}
          <Row title={item.crew} detail={item.section ? `The crew, ${item.section}` : "What the crew marked"} />
          {answer.outcome === "issue" || answer.note ? (
            <Field label="What is wrong?">
              <TextArea rows={2} value={answer.note} onChange={(event) => onSet(item.itemId, { note: event.target.value })} maxLength={500} />
            </Field>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <Button size="lg" variant="outline" aria-pressed={answer.outcome === "issue"} className={answer.outcome === "issue" ? "text-destructive-foreground shadow-[0_0_0_1.5px_var(--color-destructive)]" : undefined} onClick={() => say("issue")}>
              Issue
            </Button>
            <Button size="lg" variant="primary" aria-pressed={answer.outcome === "pass"} onClick={() => say("pass")}>
              <Check aria-hidden />
              Pass
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {(["unavailable", "not_applicable"] as const).map((outcome) => (
              <Button key={outcome} variant={answer.outcome === outcome ? "secondary" : "ghost"} aria-pressed={answer.outcome === outcome} className="pointer-coarse:h-11" onClick={() => say(outcome)}>
                {SAYS[outcome]}
              </Button>
            ))}
            {answer.outcome === "issue" ? (
              <Button variant="ghost" className="ml-auto pointer-coarse:h-11" onClick={next}>
                {at! + 1 < form.items.length ? "Next task" : "Back to the visit"}
                <ChevronRight aria-hidden />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Side>
  );
}

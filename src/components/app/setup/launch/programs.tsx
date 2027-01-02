"use client";

/** The three repeat-business sequences: who each is for right now, what it says, when it stops, and what is running. */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { StatusPill } from "@/components/app/agentic/status";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields/number";
import { Skeleton } from "@/components/ui/skeleton";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../../convex/_generated/api";
import { LIMITS } from "../../../../../convex/lib/launch/programs";
import { oneStop } from "../../../../../convex/lib/text";
import { Frame, Section, when } from "./shared";

type Program = FunctionReturnType<typeof api.launch.programs>["programs"][number];

const TIMING: Record<string, { label: string; unit: string }> = {
  waitDays: { label: "Wait after the visit", unit: "days" }, offerDays: { label: "Then wait before offering a plan", unit: "days" }, dueHours: { label: "Answer a warning sign within", unit: "hours" },
  seenWithinDays: { label: "Counts as a current client if seen in the last", unit: "days" }, lapseDays: { label: "Counts as gone after", unit: "days" }, followUpDays: { label: "Wait before the second message", unit: "days" },
};
const WHO: Record<Program["key"], (n: number) => string> = {
  first_clean: (n) => `${n} one-time ${n === 1 ? "customer" : "customers"} from the last two weeks`,
  protect_recurring: (n) => `${n} plan ${n === 1 ? "customer" : "customers"} with a warning sign`,
  win_back: (n) => `${n} past ${n === 1 ? "customer" : "customers"} away this long`,
};
const STOPS: Record<Program["key"], string> = {
  first_clean: "Stops when they reply, book, opt out or have a complaint open.", protect_recurring: "Sends the customer nothing. It brings them to you, and stops when you've dealt with it.", win_back: "Stops when they reply, book, opt out or have a complaint open. It goes only to people who agreed to marketing, with a way to stop. Anyone already gone is only counted: nobody is written to because this was turned on.",
};

function Sequence({ program, company, canEdit, isOwner }: { program: Program; company: string; canEdit: boolean; isOwner: boolean }) {
  const { companyId } = useCompany();
  const save = useMutation(api.launch.saveProgram);
  const retry = useMutation(api.launch.retry);
  const { busy, error, run } = useRun();
  const [messages, setMessages] = useState(program.messages);
  const [timing, setTiming] = useState<Record<string, string>>(Object.fromEntries(Object.entries(program.timing).map(([key, value]) => [key, String(value)])));
  const changed = JSON.stringify(messages) !== JSON.stringify(program.messages) || Object.entries(program.timing).some(([key, value]) => timing[key] !== String(value));
  const preview = (text: string) => oneStop(text.replaceAll("{first_name}", "Dana").replaceAll("{company}", company));
  return (
    <Section
      id={program.key}
      title={program.title}
      lead={`${program.about} ${STOPS[program.key]}`}
      aside={<StatusPill tone={program.running ? "done" : "neutral"} label={program.running ? "Running" : program.workflow ? "Not running" : "Saved, not running"} />}
    >
      <p className="text-sm text-strong">
        Today: {WHO[program.key](program.count)}. {program.inside} in the sequence now.{program.nextSendAt ? ` Next step ${when(program.nextSendAt)}.` : ""}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {Object.keys(TIMING).filter((key) => key in program.timing).map((key) => (
          <Field key={key} label={TIMING[key]?.label ?? key}>
            <NumberField value={timing[key]} onChange={(value) => setTiming((now) => ({ ...now, [key]: value }))} min={LIMITS[key as keyof typeof LIMITS]?.[0]} max={LIMITS[key as keyof typeof LIMITS]?.[1]} suffix={TIMING[key]?.unit} readOnly={!canEdit} />
          </Field>
        ))}
      </div>
      {messages.map((message, at) => (
        <div key={message.step} className="grid gap-3 rounded-xl border border-border p-3.5">
          <Field label={`Message ${at + 1}: subject, when it goes by email`}>
            <TextInput value={message.subject} maxLength={80} readOnly={!canEdit} onChange={(event) => setMessages((now) => now.map((row, i) => (i === at ? { ...row, subject: event.target.value } : row)))} />
          </Field>
          <Field label={`Message ${at + 1}`} hint="{first_name} and {company} are filled in for each person.">
            <TextArea value={message.body} rows={3} maxLength={600} readOnly={!canEdit} onChange={(event) => setMessages((now) => now.map((row, i) => (i === at ? { ...row, body: event.target.value } : row)))} />
          </Field>
          <p className="rounded-lg bg-brand-subtle px-3 py-2 text-sm break-words text-strong">
            <span className="block text-xs text-muted-foreground">A customer would read</span>
            {preview(message.body)}
          </p>
        </div>
      ))}
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-2">
        {canEdit ? (
          <Button
            variant="primary"
            size="sm"
            className="min-h-11 sm:min-h-8"
            loading={busy}
            disabled={!changed}
            onClick={() =>
              void run(async () => {
                await save({ companyId, key: program.key, revision: program.revision, messages, timing: Object.fromEntries(Object.entries(timing).map(([key, value]) => [key, Number(value)])) });
                // A running sequence takes the new words as its next revision. People already inside keep the ones they started with.
                if (program.running && isOwner) await retry({ companyId, key: `program:${program.key}` });
              })
            }
          >
            {program.running && isOwner ? "Save and use these words" : "Save"}
          </Button>
        ) : null}
        {program.workflow ? (
          <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" render={<Link href={`/app/workflows/${program.workflow.id}`} />}>
            Open its workflow
          </Button>
        ) : null}
        {changed ? <span className="text-xs text-muted-foreground">Unsaved changes</span> : null}
      </div>
    </Section>
  );
}

export function ProgramsScreen() {
  const { companyId, role } = useCompany();
  const view = useQuery(api.launch.programs, { companyId });
  if (view === undefined) return <Skeleton className="mx-auto mt-8 h-96 w-full max-w-4xl rounded-2xl" />;
  return (
    <Frame
      eyebrow="Retention"
      title="Your repeat-business sequences"
      back={{ label: "Your launch", href: "/app/setup/launch" }}
      lead={view.completed === 0 ? "Ready for your first completed clean. Nobody is in a sequence until a visit is finished." : `Counted from ${view.completed} finished ${view.completed === 1 ? "visit" : "visits"} on record.`}
    >
      {view.programs.map((program) => (
        <Sequence key={`${program.key}:${program.revision}`} program={program} company={view.company} canEdit={role === "owner" || role === "manager"} isOwner={view.isOwner} />
      ))}
    </Frame>
  );
}

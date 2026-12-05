"use client";

/**
 * One Sales follow-up sequence as a readable timeline: what starts it, each wait and reminder (with the message
 * as Sales writes it today, from the same templates the agent uses), what stops it early, and the hand-off
 * to a person. Waits are edited in place; the Playbook's save stores them.
 */
import { useState } from "react";

import { Workflow, type WorkflowStepSpec } from "@/components/app/guided";
import { Plus, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields";
import { cumulative, MAX_HOURS, nextReminder, sequenceProblem, toHours, WAIT_PRESETS, waitWords } from "@/lib/app/sales-followups";
import { cn } from "@/lib/utils";

import { bookingStepsMessage, missingInfoReminder, quoteReminder, type Voice } from "../../../../../convex/lib/sales/words";

export type SequenceKind = "missing_info" | "quote" | "booking";

const START: Record<SequenceKind, { title: string; summary: string; stops: string[] }> = {
  missing_info: {
    title: "Sales asks the customer for details",
    summary: "For example the number of bedrooms, so it can price the visit.",
    stops: ["The customer replies", "The customer declines or opts out", "A person takes over", "The details arrive another way"],
  },
  quote: {
    title: "Sales sends a quote",
    summary: "The customer has the price and a link to accept it.",
    stops: ["The customer replies, accepts or declines", "The quote is revised, withdrawn or expires", "The customer opts out", "A person takes over"],
  },
  booking: {
    title: "The customer accepts, and a booking step is open",
    summary: "For example signing the agreement or paying the deposit.",
    stops: ["The agreement is signed or the deposit paid", "The customer replies", "The booking is confirmed or closed", "A person takes over"],
  },
};

/** The message Sales would send for reminder `n`, from the agent's own templates, for a sample customer. */
export function reminderPreview(kind: SequenceKind, voice: Voice): string {
  const later = { ...voice, firstContact: false };
  if (kind === "missing_info") return missingInfoReminder("Dana Lee", later, { service: "Standard home cleaning", ask: [{ key: "bedrooms", label: "Bedrooms", ask: "How many bedrooms are there?", type: "number" } as never] });
  if (kind === "quote") return quoteReminder("Dana Lee", later, { service: "Standard home cleaning", totalCents: 18500, validUntil: "Friday, Dec 12" });
  return bookingStepsMessage("Dana Lee", later, ["Sign your service agreement."]);
}

function WaitControls({ hours, index, all, onChange, onRemove, disabled }: { hours: number; index: number; all: number[]; onChange: (next: number) => void; onRemove: () => void; disabled: boolean }) {
  const [unit, setUnit] = useState<"hours" | "days">(hours % 24 === 0 ? "days" : "hours");
  const shown = unit === "days" ? hours / 24 : hours;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Wait before reminder ${index + 1}`}>
        {WAIT_PRESETS.map((preset) => (
          <button key={preset.hours} type="button" disabled={disabled} aria-pressed={hours === preset.hours} onClick={() => onChange(preset.hours)} className={cn("h-8 rounded-full border px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50", hours === preset.hours ? "border-brand-500 bg-brand-500/10 text-strong" : "border-border bg-card text-muted-foreground hover:text-strong")}>
            {preset.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Or wait</span>
        <NumberField aria-label={`Wait before reminder ${index + 1}, in ${unit}`} disabled={disabled} value={String(Number.isInteger(shown) ? shown : Math.round(shown * 10) / 10)} onChange={(text) => onChange(Math.max(1, Math.min(MAX_HOURS, toHours(Number(text) || 0, unit))))} className="w-20" />
        <select aria-label="Unit" disabled={disabled} value={unit} onChange={(event) => setUnit(event.target.value as "hours" | "days")} className="h-9 rounded-lg border border-input bg-background px-2 text-sm">
          <option value="hours">hours</option>
          <option value="days">days</option>
        </select>
        <span className="text-muted-foreground">after the previous message.</span>
      </div>
      {index > 0 ? <p className="text-xs text-muted-foreground">Must be longer than the wait before reminder {index} ({waitWords(all[index - 1])}).</p> : null}
      {!disabled ? (
        <div>
          <Button size="xs" variant="ghost" onClick={onRemove}>
            <Trash2 aria-hidden /> Remove this reminder
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function FollowUpSequence({ kind, hours, saved, voice, onChange, disabled }: { kind: SequenceKind; hours: number[]; saved: number[]; voice: Voice; onChange: (next: number[]) => void; disabled: boolean }) {
  const start = START[kind];
  const at = cumulative(hours);
  const problem = sequenceProblem(hours);
  const preview = reminderPreview(kind, voice);
  const steps: WorkflowStepSpec[] = [
    { id: "start", kind: "trigger", title: start.title, summary: start.summary },
    ...hours.flatMap((value, index): WorkflowStepSpec[] => [
      {
        id: `wait-${index}`,
        kind: "wait",
        title: `Wait ${waitWords(value)}`,
        summary: `About ${waitWords(at[index])} after the first message, later if it falls in your quiet hours.`,
        meta: index === 0 ? "after the first message" : `after reminder ${index}`,
        changed: saved[index] !== value,
        controls: <WaitControls hours={value} index={index} all={hours} disabled={disabled} onChange={(next) => onChange(hours.map((before, at) => (at === index ? next : before)))} onRemove={() => onChange(hours.filter((_, at) => at !== index))} />,
      },
      {
        id: `reminder-${index}`,
        kind: "message",
        title: `Reminder ${index + 1} of ${hours.length}`,
        summary: "Sales writes it from your template, in your tone. Open it to see the message.",
        fixed: "The wording comes from Sales's templates in the tone you chose. When an AI reader rewords it, any change that adds a number, a link or a promise is rejected. Whether it goes without asking you follows Sales's permission to follow up.",
        controls: (
          <figure className="grid gap-1">
            <figcaption className="text-xs text-muted-foreground">Example for a customer named Dana:</figcaption>
            <blockquote className="rounded-xl bg-muted px-3 py-2 text-sm leading-relaxed whitespace-pre-line text-strong">{preview.replace("{link}", "https://…")}</blockquote>
          </figure>
        ),
      },
    ]),
    {
      id: "stop",
      kind: "stop",
      title: "Stops early when",
      summary: start.stops.join(" · "),
      fixed: "These are checked again when each reminder comes due, so a reply that arrives just before a reminder cancels it.",
    },
    {
      id: "you",
      kind: "person",
      title: hours.length ? "No answer after the last reminder: it comes to you" : "No reminders: it comes to you when the customer doesn't answer",
      summary: "Sales never restarts a sequence by itself. You can close it, defer it, or reach out yourself.",
    },
  ];
  const next = nextReminder(hours);
  return (
    <div className="grid gap-3">
      <Workflow label={`${start.title}: follow-ups`} steps={steps} />
      {problem ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      ) : null}
      {!disabled && next !== null ? (
        <div>
          <Button size="xs" variant="outline" onClick={() => onChange([...hours, next])}>
            <Plus aria-hidden /> Add a reminder
          </Button>
        </div>
      ) : null}
    </div>
  );
}

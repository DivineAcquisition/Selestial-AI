"use client";

/**
 * One accepted cleaner on a visit, in the Live Jobs drawer: their arrival from the record, what they submitted,
 * the last text, later visits at risk, and the office's arrival actions (text them, record an ETA, they can't
 * come, confirm a no-show).
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields";
import { clock, until, whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";
import { phoneWords } from "@/lib/app/client-words";

import { api } from "../../../../../../convex/_generated/api";
import { deliveryOf } from "../shared";
import { escapeForm, useDraft } from "./drafts";
import { saidWords, stepWords } from "./logic";

type LiveJob = FunctionReturnType<typeof api.fieldOps.visit>["row"];
type Member = LiveJob["crew"][number];
type Arrival = Member["arrival"];
type Variant = NonNullable<BadgeProps["variant"]>;

/**
 * Each state is a fact from the record. "Missing check-in" is not a no-show, and a phone that gave no
 * position at check-in says nothing about where the cleaner is.
 */
export const ARRIVAL: Record<Arrival, { label: string; variant: Variant; rank: number }> = {
  no_show_suspected: { label: "Possible no-show · a person confirms", variant: "error", rank: 0 },
  operator_alerted: { label: "No check-in · operator alerted", variant: "error", rank: 1 },
  cleaner_asked: { label: "No check-in · cleaner asked", variant: "warning", rank: 2 },
  not_checked_in: { label: "No check-in yet", variant: "warning", rank: 3 },
  late_with_eta: { label: "Running late · ETA given", variant: "warning", rank: 4 },
  due: { label: "Due now", variant: "info", rank: 5 },
  not_due: { label: "Not due yet", variant: "outline", rank: 6 },
  checked_in: { label: "Checked in", variant: "success", rank: 7 },
};

const ON_THE_WAY = { label: "On the way", variant: "info" as Variant };

/** Steps where Dispatch tells the office something. Nothing is texted, so an approval or a pause on texts doesn't hold them. */
const WATCHES = new Set(["departure_flag", "alert", "no_show"]);

/** What happened to "Text them", said as it is: queued, already sent a moment ago, or not sent and why. */
export const askedWords = (sent: { repeated: boolean; problem: string | null }) => (sent.problem ? `The text did not go: ${sent.problem}` : sent.repeated ? "A text already went in the last 15 minutes, so no second one was sent." : "Text queued, asking them to check in, send an ETA, or say they cannot come.");

export function CrewMember({ job, member, now, timezone, hold = null, review = null, bare = false }: { job: LiveJob; member: Member; now: number; timezone: string; /** Why Dispatch's texts about visits wait or don't go, when that is so. */ hold?: string | null; /** A text about this cleaner that waits for approval. */ review?: { words: string; decideBy: number } | null; /** Under a row that already names them and says where they stand. */ bare?: boolean }) {
  const { companyId, role } = useCompany();
  const ask = useMutation(api.dispatchOps.askCleaner);
  const coming = useMutation(api.dispatchOps.cleanerIsComing);
  const noShow = useMutation(api.dispatchOps.confirmNoShow);
  const cannot = useMutation(api.dispatchOps.recordCannotAttend);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState<"eta" | "no_show" | "cannot" | null>(null);
  const [words, setWords] = useState("");
  const [eta, setEta] = useState("15");
  const [note, setNote] = useState<string | null>(null);
  // Having left is not having arrived: it is its own state, only until they are due and nothing was heard since.
  const state = member.departed && member.arrival === "not_due" ? ON_THE_WAY : ARRIVAL[member.arrival];
  const manager = canManage(role);
  const step = member.steps && member.arrival !== "not_due" ? stepWords(member.steps, (at) => clock(at, timezone), now) : null;
  const said = member.checkedInAt === null ? saidWords(member, (at) => whenLabel(at, now, timezone), (at) => clock(at, timezone)) : [];
  const waiting = member.checkedInAt === null && member.arrival !== "not_due" && member.arrival !== "due";
  const lastText = member.messages.length > 0 ? deliveryOf(member.messages) : null;
  const unsaved = form !== null && (words.trim() !== "" || (form === "eta" && eta !== "15"));
  useDraft(unsaved);
  const close = () => {
    setForm(null);
    setWords("");
    setEta("15");
  };
  return (
    <li className={cn("grid gap-2 text-sm", !bare && "rounded-xl border border-border bg-background px-3 py-2.5")}>
      {bare ? null : (
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <p>
            <span className="font-medium text-strong">{member.name}</span>
            <span className="text-muted-foreground">{member.role && job.requiredCrew > 1 ? ` · ${member.role}` : ""}</span>
          </p>
          <Badge variant={state.variant} size="sm">
            {state.label}
          </Badge>
        </div>
      )}
      <div className="grid gap-0.5 text-xs text-muted-foreground">
        {member.checkedInAt !== null ? (
          <span>
            Checked in {clock(member.checkedInAt, timezone)} · {member.checkInHasPosition ? "the phone gave a position" : "no position given (that is not evidence of being elsewhere)"}
          </span>
        ) : null}
        {member.late && member.checkedInAt === null ? (
          <span className={cn(now > member.late.etaAt && "font-medium text-destructive-foreground")}>
            ETA {clock(member.late.etaAt, timezone)}
            {member.late.reason ? ` · “${member.late.reason}”` : ""}
            {now > member.late.etaAt ? ` · passed ${until(member.late.etaAt, now).text.replace(" overdue", "")} ago` : ""}
          </span>
        ) : null}
        {member.completion ? <span>{member.completion.incomplete ? "Submitted with work left unfinished" : "Submitted as done"} · {clock(member.completion.submittedAt, timezone)}</span> : member.checkedInAt !== null ? <span>Has not submitted yet</span> : null}
        {said.map((words) => (
          <span key={words} className="tabular-nums">
            {words}
          </span>
        ))}
        {member.departureFlaggedAt !== null && !member.departed && !member.late && member.checkedInAt === null && member.arrival === "not_due" ? <span className="font-medium text-warning-foreground">Hasn’t said they’re on the way. That isn’t lateness.</span> : null}
        {review ? <span className="font-medium text-warning-foreground">Waits for your approval by {clock(review.decideBy, timezone)}: {review.words}.</span> : null}
        {member.next && !step ? (
          <span className="tabular-nums" data-testid="next-step">
            <span className="font-medium text-strong">Next, {whenLabel(member.next.at, now, timezone)}</span>: {member.next.words}.{hold && !WATCHES.has(member.next.key) ? ` ${hold}` : ""}
          </span>
        ) : null}
        {step ? <span className={cn("tabular-nums", step.problem && "font-medium text-warning-foreground")}>{step.words}</span> : null}
        {lastText ? (
          <span className={cn(lastText.failed && "text-destructive-foreground")} title={lastText.problem ?? undefined}>
            Last text: {lastText.label}
          </span>
        ) : null}
        {member.affectedLaterJobs.length > 0 ? (
          <span className="font-medium text-warning-foreground">
            Their later {member.affectedLaterJobs.length === 1 ? "visit is" : "visits are"} at risk: {member.affectedLaterJobs.map((row) => `${clock(row.startsAt, timezone)} (short ${row.shortByMinutes} min)`).join(", ")}
          </span>
        ) : null}
        {member.phone ? (
          <span>
            Phone:{" "}
            <a href={`tel:${member.phone}`} className="font-medium text-brand-300 underline-offset-4 hover:underline">
              {phoneWords(member.phone)}
            </a>
          </span>
        ) : manager && !member.hasPhone ? (
          <span className="text-destructive-foreground">No phone number on record.</span>
        ) : null}
      </div>

      <FormError message={error} />
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}

      {manager && member.checkedInAt === null && (job.status === "scheduled" || job.status === "in_progress") ? (
        form === null ? (
          <div className="flex flex-wrap gap-2">
            {member.hasPhone && member.arrival !== "not_due" ? (
              <Button
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const sent = await ask({ companyId, assignmentId: member.assignmentId });
                    setNote(askedWords(sent));
                  })
                }
              >
                Text them
              </Button>
            ) : null}
            {member.arrival !== "not_due" ? (
              <Button variant="outline" size="xs" onClick={() => setForm("eta")}>
                Record an ETA they gave
              </Button>
            ) : null}
            <Button variant="outline" size="xs" onClick={() => setForm("cannot")}>
              They said they can’t come
            </Button>
            {waiting && now >= job.startsAt ? (
              <Button variant="destructive-outline" size="xs" onClick={() => setForm("no_show")}>
                Confirm no-show
              </Button>
            ) : null}
          </div>
        ) : (
          <form
            className="grid gap-2 rounded-lg border border-border bg-muted p-2.5"
            onKeyDown={escapeForm(unsaved, close)}
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                if (form === "eta") await coming({ companyId, assignmentId: member.assignmentId, note: words.trim(), etaMinutes: Number(eta) });
                if (form === "cannot") await cannot({ companyId, assignmentId: member.assignmentId, reason: words.trim() });
                if (form === "no_show") {
                  const done = await noShow({ companyId, assignmentId: member.assignmentId, note: words.trim() || undefined });
                  setNote(done.stepsComplete ? "Confirmed as a no-show by you. Their place is open and cover has started." : `Confirmed as a no-show by you before every step had run (${done.notMet.join("; ")}). That is recorded. Cover has started.`);
                }
                close();
              });
            }}
          >
            {form === "eta" ? (
              <div className="grid grid-cols-[6rem_1fr] gap-2">
                <NumberField value={eta} onChange={(text) => setEta(text)} aria-label="Minutes until they arrive" required />
                <TextInput autoFocus value={words} onChange={(event) => setWords(event.target.value)} placeholder="What they told you, and how" aria-label="What they told you" required maxLength={500} />
              </div>
            ) : (
              <TextInput autoFocus value={words} onChange={(event) => setWords(event.target.value)} placeholder={form === "cannot" ? "What they told you" : "What you checked before confirming (optional)"} aria-label="Note" required={form === "cannot"} maxLength={500} />
            )}
            {form === "no_show" ? (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {member.noShowNotYet && member.noShowNotYet.length > 0 ? `Not every step has run yet: ${member.noShowNotYet.join("; ")}. ` : "Every configured step has run. "}
                Confirming takes {member.name} off the visit, closes their link, and opens cover for the place. It is recorded as your confirmation, separate from one Dispatch declares.
              </p>
            ) : form === "cannot" ? (
              <p className="text-xs text-muted-foreground">Their place opens and cover starts at once. This is recorded as a drop-out, not a no-show.</p>
            ) : (
              <p className="text-xs text-muted-foreground">Minutes from now. The no-check-in steps wait until this ETA has passed.</p>
            )}
            <div className="flex gap-2">
              <Button type="submit" variant={form === "no_show" ? "destructive-outline" : "primary"} size="xs" loading={busy}>
                {form === "eta" ? "Record the ETA" : form === "cannot" ? "Open their place" : "Confirm no-show"}
              </Button>
              <Button variant="ghost" size="xs" onClick={close}>
                Never mind
              </Button>
            </div>
          </form>
        )
      ) : null}
    </li>
  );
}

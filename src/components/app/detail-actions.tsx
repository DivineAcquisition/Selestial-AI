"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { DispatchView } from "@/components/app/dispatch-view";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { cleanerOption, SearchableSelect } from "@/components/ui/selection";
import { HoldButton } from "@/components/app/hold-button";
import { useNow } from "@/components/app/use-now";
import { Modal } from "@/components/app/modal";
import { ReasonPicker, type PickedReason } from "@/components/app/reason-picker";
import { CancelVisitForm, EditVisitForm, MoveVisitForm } from "@/components/app/screens/visit-forms";
import { Button } from "@/components/ui/button";
import { centsFrom, clock, zonedInstant } from "@/lib/app/format";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { Detail } from "../../../convex/details";
import { DurationField, MoneyField } from "@/components/ui/fields";
import { RuntimeProposal } from "@/components/app/agent-runtime/proposal";

/** A button that first asks for a few words (a reason, a note, an outcome), then acts. */
function WithWords({ label, placeholder, confirm, required = true, variant = "outline", onSubmit }: { label: string; placeholder: string; confirm: string; required?: boolean; variant?: "outline" | "ghost" | "destructive-outline"; onSubmit: (words: string) => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState("");
  const { busy, error, run } = useRun();
  if (!open) {
    return (
      <Button variant={variant} size="sm" onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  }
  return (
    <form
      className="grid w-full gap-2 rounded-xl border border-border bg-muted p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await onSubmit(words.trim());
          setOpen(false);
          setWords("");
        });
      }}
    >
      <TextInput autoFocus value={words} onChange={(event) => setWords(event.target.value)} placeholder={placeholder} aria-label={placeholder} required={required} maxLength={500} />
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" loading={busy}>
          {confirm}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Never mind
        </Button>
      </div>
    </form>
  );
}

function OfferForm({ jobId, now }: { jobId: Id<"jobs">; now: number }) {
  const { companyId } = useCompany();
  const cleaners = useQuery(api.cleaners.list, { companyId, status: "ready" });
  const offer = useMutation(api.assignments.offer);
  const [cleanerId, setCleanerId] = useState("");
  const [pay, setPay] = useState("");
  const settings = useQuery(api.dispatch.settings, { companyId });
  const [typed, setTyped] = useState<string | null>(null);
  // The time to answer starts at the company's own setting, not a number written into this form.
  const minutes = typed ?? (settings ? String(settings.offerWindowMinutes) : "");
  const setMinutes = setTyped;
  const { busy, error, run, setError } = useRun();
  if (cleaners === undefined) return <p data-loading className="text-sm text-muted-foreground">Loading cleaners…</p>;
  if (cleaners.length === 0) return <p className="text-sm text-muted-foreground">No cleaner is marked ready for work yet. Add one under Cleaners, then offer this visit.</p>;
  return (
    <form
      className="grid gap-3 rounded-xl border border-border bg-muted p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const payCents = centsFrom(pay);
        const window = Number(minutes);
        if (!cleanerId) return setError("Choose a cleaner.");
        if (payCents === null) return setError("Enter the cleaner's pay for this visit as an amount in dollars and cents.");
        if (!Number.isInteger(window) || window < 5) return setError("Give the cleaner at least 5 minutes to answer.");
        void run(() => offer({ companyId, jobId, cleanerId: cleanerId as Id<"cleaners">, payCents, respondBy: now + window * 60_000 }));
      }}
    >
      <Field label="Cleaner" hint="Only cleaners marked ready are listed. The offer is refused if they cannot work this time.">
        <SearchableSelect value={cleanerId} onValueChange={(next) => setCleanerId(next ?? "")} options={cleaners.map(cleanerOption)} placeholder="Search cleaners by name or skill" required />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Their pay for this visit">
          <MoneyField value={pay} onChange={(text) => setPay(text)} placeholder="0.00" required />
        </Field>
        <Field label="Minutes to answer">
          <DurationField value={minutes} onChange={(text) => setMinutes(text)} required stepper />
        </Field>
      </div>
      <FormError message={error} />
      <div>
        <Button type="submit" variant="primary" size="sm" loading={busy}>
          Send the offer
        </Button>
      </div>
    </form>
  );
}

const REPORT_KIND: Record<string, string> = { condition: "Condition reported", addon_request: "Add-on requested", incomplete: "Work left unfinished" };
const REPORT_STATUS: Record<string, string> = { awaiting_decision: "Waiting for a decision", acknowledged: "Acknowledged", approved: "Approved", declined: "Declined" };

const PHOTO_KIND: Record<string, string> = { before: "Before", after: "After", item: "Checklist items", issue: "Issues reported" };

/** The crew's photos, grouped as they were taken. Each opens full size in a new tab. */
function Photos({ jobId }: { jobId: Id<"jobs"> }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  // The current minute goes with the request, so the signed addresses refresh before they stop working.
  const photos = useQuery(api.dispatchViews.jobPhotos, now ? { companyId, jobId, asOf: now } : "skip");
  if (photos === undefined) return <div className="h-16 animate-pulse rounded-lg bg-card" />;
  if (photos.length === 0) return <p className="text-xs text-muted-foreground">No photos were added to this visit.</p>;
  return (
    <div className="grid gap-2.5">
      {(["before", "after", "item", "issue"] as const).map((kind) => {
        const group = photos.filter((photo) => photo.kind === kind);
        if (group.length === 0) return null;
        return (
          <div key={kind}>
            <p className="text-xs font-medium text-strong">
              {PHOTO_KIND[kind]} · {group.length}
            </p>
            <ul className="mt-1 grid grid-cols-3 gap-1.5 sm:grid-cols-4">
              {group.map((photo) => (
                <li key={photo.evidenceId}>
                  {photo.url ? (
                    <a href={photo.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-brand-500" title={`${photo.item ? `${photo.item} · ` : ""}${photo.by}, ${clock(photo.uploadedAt, timezone)}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={photo.url} alt={`${PHOTO_KIND[kind]} photo${photo.item ? ` for ${photo.item}` : ""} by ${photo.by}`} className="aspect-square w-full object-cover" loading="lazy" />
                    </a>
                  ) : photo.held ? (
                    <span role="status" className="flex aspect-square items-center justify-center rounded-lg border border-[#e2d9ff] dark:border-border bg-surface-canvas p-1.5 text-center text-2xs leading-snug text-muted-foreground">
                      {photo.held}
                    </span>
                  ) : (
                    <span className="flex aspect-square items-center justify-center rounded-lg border border-dashed border-border text-2xs text-muted-foreground">File missing</span>
                  )}
                  <span className="mt-0.5 block truncate text-2xs text-muted-foreground">
                    {photo.item ?? photo.by} · {clock(photo.uploadedAt, timezone)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The crew's report and a person's decision on it. Submitted is not approved: the visit closes only when
 * a manager reviews it here, or closes it without a review and says why.
 */
function CompletionReview({ detail }: { detail: Detail }) {
  const { companyId, role } = useCompany();
  const job = detail.job!;
  const jobId = detail.ref.id as Id<"jobs">;
  const review = useMutation(api.jobs.reviewCompletion);
  const override = useMutation(api.jobs.closeWithoutReview);
  const decide = useMutation(api.dispatchOps.decideReport);
  const { busy, error, run } = useRun();
  const { completion } = job;
  const manager = canManage(role);
  const waiting = completion.crew.filter((row) => row.submittedAt === null);
  const undecided = completion.reports.filter((row) => row.status === "awaiting_decision");
  // Asked of each cleaner, the visit's total says nothing about who is short, so the rule is said as it is.
  const short = (have: number, need: number) => (need === 0 ? "" : completion.photos.perCleaner ? `, ${need} required from each cleaner` : have < need ? ` of ${need} required` : "");
  return (
    <div className="grid gap-3 rounded-xl border border-border bg-muted p-3">
      <p className="text-sm font-medium text-strong">{completion.reportedAt ? "The crew reported this visit done. Review it before it is closed." : "Completion"}</p>
      <ul className="grid gap-1 text-sm">
        {completion.crew.length === 0 ? <li className="text-muted-foreground">Nobody is accepted on this visit.</li> : null}
        {completion.crew.map((row) => (
          <li key={row.assignmentId} className="leading-relaxed">
            <span className="font-medium text-strong">{row.cleaner}</span>{" "}
            <span className="text-muted-foreground">
              {row.checkedInAt === null ? "has not checked in" : row.submittedAt === null ? "checked in, has not submitted" : row.incomplete ? "submitted with work left unfinished" : "submitted as done"}
              {row.note ? `: “${row.note}”` : ""}
            </span>
          </li>
        ))}
      </ul>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <dt>Checklist</dt>
        <dd className="text-strong">{completion.checklist.total === 0 ? "No checklist set" : `${completion.checklist.done} done · ${completion.checklist.skipped.length} skipped · ${completion.checklist.pending} not answered, of ${completion.checklist.total}`}</dd>
        <dt>Before photos</dt>
        <dd className="text-strong">
          {completion.photos.before}
          {short(completion.photos.before, completion.photos.requiredBefore)}
        </dd>
        <dt>After photos</dt>
        <dd className="text-strong">
          {completion.photos.after}
          {short(completion.photos.after, completion.photos.requiredAfter)}
        </dd>
        {completion.photos.issue > 0 ? (
          <>
            <dt>Issue photos</dt>
            <dd className="text-strong">{completion.photos.issue}</dd>
          </>
        ) : null}
      </dl>
      {completion.checklist.skipped.length > 0 ? (
        <ul className="grid gap-0.5 text-xs leading-relaxed text-muted-foreground">
          {completion.checklist.skipped.map((item) => (
            <li key={item.label}>
              Skipped “{item.label}”{item.by ? ` by ${item.by}` : ""}: {item.reason ?? "no reason given"}
            </li>
          ))}
        </ul>
      ) : null}
      {completion.reports.length > 0 ? (
        <ul className="grid gap-2">
          {completion.reports.map((report) => (
            <li key={report.reportId} className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
              <p className="text-xs text-muted-foreground">
                {REPORT_KIND[report.kind]} by {report.by} · {REPORT_STATUS[report.status]}
              </p>
              <p className="mt-0.5 leading-relaxed text-strong">{report.text}</p>
              {report.status === "awaiting_decision" && manager ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {report.kind === "addon_request" ? (
                    <>
                      <Button variant="outline" size="xs" disabled={busy} onClick={() => void run(() => decide({ companyId, reportId: report.reportId, decision: "approved" }))}>
                        Approve the request
                      </Button>
                      <Button variant="ghost" size="xs" disabled={busy} onClick={() => void run(() => decide({ companyId, reportId: report.reportId, decision: "declined" }))}>
                        Decline
                      </Button>
                    </>
                  ) : (
                    <Button variant="outline" size="xs" disabled={busy} onClick={() => void run(() => decide({ companyId, reportId: report.reportId, decision: "acknowledged" }))}>
                      Acknowledge
                    </Button>
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <Photos jobId={jobId} />
      <p className="text-xs leading-relaxed text-muted-foreground">Closing a visit approves no payment and releases no payout.</p>
      <FormError message={error} />
      {!manager ? (
        <p className="text-sm text-muted-foreground">Owners and Managers review and close visits.</p>
      ) : completion.reportedAt ? (
        <div className="flex flex-wrap items-start gap-2">
          <WithWords label="Close the visit" placeholder="What did you check? (optional)" confirm={undecided.length > 0 ? "Decide the reports first" : "Reviewed: close it"} required={false} variant="outline" onSubmit={(note) => review({ companyId, jobId, decision: "close", note: note || undefined })} />
          <WithWords label="Send back for correction" placeholder="What needs correcting?" confirm="Send it back" onSubmit={(note) => review({ companyId, jobId, decision: "return", note })} />
        </div>
      ) : (
        <div className="grid gap-2">
          <p className="text-sm text-muted-foreground">
            {waiting.length > 0 ? `Waiting on ${waiting.map((row) => row.cleaner).join(", ")} to submit from ${waiting.length === 1 ? "their link" : "their links"}. ` : ""}
            There is nothing to review until everyone on the crew has reported.
          </p>
          <div>
            <WithWords label="Close without a review" placeholder="Why is this visit closed without a review?" confirm="Close without a review" variant="destructive-outline" onSubmit={(reason) => override({ companyId, jobId, reason })} />
          </div>
          <p className="text-xs text-muted-foreground">Closing without a review needs a reason and is recorded as that, never as a review.</p>
        </div>
      )}
    </div>
  );
}

function JobSteps({ detail, now, onCancel }: { detail: Detail; now: number; onCancel: () => void }) {
  const { companyId } = useCompany();
  const job = detail.job!;
  const jobId = detail.ref.id as Id<"jobs">;
  const answer = useMutation(api.assignments.recordAnswer);
  const release = useMutation(api.assignments.release);
  const start = useMutation(api.jobs.start);
  const { busy, error, run } = useRun();
  const [offering, setOffering] = useState(false);
  const [dialog, setDialog] = useState<"move" | "edit" | null>(null);
  const offered = job.assignments.filter((row) => row.status === "offered");
  // Everyone who accepted is on the crew, and each can be released on their own.
  const crew = job.assignments.filter((row) => row.status === "accepted");
  const { staffing } = job;
  if (job.status === "completed" || job.status === "cancelled") return <p className="text-sm text-muted-foreground">This visit is closed. Nothing can be changed here.</p>;
  return (
    <div className="grid gap-3">
      <FormError message={error} />
      {offered.map((row) => (
        <div key={row.id} className="grid gap-2">
          <p className="text-sm text-muted-foreground">
            Record <span className="font-medium text-strong">{row.cleaner}</span>’s own answer if they gave it to you directly. The history says the office recorded it.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" size="sm" loading={busy} onClick={() => void run(() => answer({ companyId, assignmentId: row.id, answer: "accepted" }))}>
              {row.cleaner} accepted
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(() => answer({ companyId, assignmentId: row.id, answer: "declined" }))}>
              {row.cleaner} declined
            </Button>
            <WithWords label="Withdraw the offer" placeholder="Why is the offer withdrawn?" confirm="Withdraw" variant="ghost" onSubmit={(reason) => release({ companyId, assignmentId: row.id, reason })} />
          </div>
        </div>
      ))}
      {job.status === "scheduled" && crew.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {staffing.open === 0 ? (
            <Button variant="primary" size="sm" loading={busy} onClick={() => void run(() => start({ companyId, jobId }))}>
              Start the visit
            </Button>
          ) : null}
          {crew.map((row) => (
            <WithWords key={row.id} label={`Release ${row.cleaner}`} placeholder={`Why is ${row.cleaner} coming off this visit?`} confirm="Release" onSubmit={(reason) => release({ companyId, assignmentId: row.id, reason })} />
          ))}
        </div>
      ) : null}
      {job.status === "in_progress" ? <CompletionReview detail={detail} /> : null}
      {/* Staffing stays available for as long as a place is open, however many cleaners have already accepted or checked in. */}
      {(job.status === "scheduled" || (job.status === "in_progress" && job.completion.reportedAt === null)) && staffing.open > 0 ? (
        <>
          {staffing.required > 1 ? (
            <p className="text-sm font-medium text-strong">
              {staffing.open} of {staffing.required} {staffing.open === 1 ? "place is" : "places are"} still open.
            </p>
          ) : null}
          <DispatchView jobId={jobId} now={now} canOffer />
          {offering ? (
            <OfferForm jobId={jobId} now={now} />
          ) : (
            <div>
              <Button variant="ghost" size="sm" onClick={() => setOffering(true)}>
                Offer to someone else, with pay I enter
              </Button>
            </div>
          )}
        </>
      ) : null}
      <div className="flex flex-wrap gap-2 border-t border-border pt-3">
        {job.status === "scheduled" ? (
          <>
            <Button variant="outline" size="sm" onClick={() => setDialog("move")}>
              Move the visit
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDialog("edit")}>
              Change details
            </Button>
          </>
        ) : null}
        <Button variant="destructive-outline" size="sm" onClick={onCancel}>
          Cancel the visit
        </Button>
      </div>
      <Modal open={dialog === "move"} onClose={() => setDialog(null)} title="Move the visit" description="You see what the move does to each cleaner before anything changes.">
        <MoveVisitForm jobId={jobId} startsAt={job.startsAt} endsAt={job.endsAt} now={now} onDone={() => setDialog(null)} />
      </Modal>
      <Modal open={dialog === "edit"} onClose={() => setDialog(null)} title="Change the visit’s details">
        <EditVisitForm jobId={jobId} onDone={() => setDialog(null)} />
      </Modal>
    </div>
  );
}

/** What can be done about a visit now. The cancel dialog outlives the visit's own steps, so what became of the client's message is read rather than lost as the visit closes. */
function JobActions({ detail, now }: { detail: Detail; now: number }) {
  const [cancelling, setCancelling] = useState(false);
  return (
    <>
      <JobSteps detail={detail} now={now} onCancel={() => setCancelling(true)} />
      <Modal open={cancelling} onClose={() => setCancelling(false)} title="Cancel the visit" description="You see who is told, and the exact message, before anything changes.">
        <CancelVisitForm jobId={detail.ref.id as Id<"jobs">} onDone={() => setCancelling(false)} />
      </Modal>
    </>
  );
}

type ProspectorEmailView = NonNullable<NonNullable<Detail["approval"]>["email"]>;

/**
 * The email a Prospector approval would send, as it stands. On the first-email review the Owner may edit it before
 * approving; the edit changes this email only, and approving then sends exactly the edited words.
 */
function ProspectorEmail({ email, approvalId, decided = false, onEditing }: { email: ProspectorEmailView; approvalId: Id<"approvals">; decided?: boolean; onEditing?: (editing: boolean) => void }) {
  const { companyId } = useCompany();
  const revise = useMutation(api.prospector.reviseFirstEmail);
  const [editing, setEditingState] = useState(false);
  // The decision controls wait while the email is being edited, so approving can't send words the Owner was changing.
  const setEditing = (next: boolean) => {
    setEditingState(next);
    onEditing?.(next);
  };
  const [subject, setSubject] = useState(email.subject);
  const [body, setBody] = useState(email.body);
  const { busy, error, run } = useRun();
  const open = () => {
    setSubject(email.subject);
    setBody(email.body);
    setEditing(true);
  };
  return (
    <section aria-label="The email" className="grid min-w-0 gap-2 rounded-xl border border-border bg-muted/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-muted-foreground">{email.firstReview ? (decided ? "Prospector's first email, as it was reviewed" : email.canEdit ? "Prospector's first email, for your review" : "Prospector's first email, for the Owner's review") : decided ? "The email, as it was decided" : "The email, exactly as it would go"}</p>
        {email.canEdit && !editing ? (
          <Button variant="outline" size="sm" onClick={open}>
            Edit email
          </Button>
        ) : null}
      </div>
      {editing ? (
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await revise({ companyId, approvalId, subject, body });
              setEditing(false);
            });
          }}
        >
          <Field label="Subject" required>
            <TextInput value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={150} required />
          </Field>
          <Field label="Email" hint="Keep your business name, postal address, the business-offer line and the opt-out link. This changes this email only: Prospector writes the later ones itself." required>
            <TextArea value={body} onChange={(event) => setBody(event.target.value)} rows={14} maxLength={5000} required className="font-mono text-xs leading-relaxed" />
          </Field>
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" size="sm" loading={busy}>
              Save the email
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Never mind
            </Button>
          </div>
        </form>
      ) : (
        <div className="grid min-w-0 gap-1.5 text-sm">
          <p className="break-words text-muted-foreground">
            To <span className="font-medium text-strong">{email.to}</span>
          </p>
          <p className="break-words font-medium text-strong">{email.subject}</p>
          <p className="whitespace-pre-wrap break-words leading-relaxed text-foreground">{email.body}</p>
        </div>
      )}
    </section>
  );
}

function ApprovalActions({ detail, now }: { detail: Detail; now: number }) {
  const { companyId, role } = useCompany();
  const decide = useMutation(api.approvals.decide);
  const { busy, error, run } = useRun();
  const approval = detail.approval!;
  const approvalId = detail.ref.id as Id<"approvals">;
  const [editingEmail, setEditingEmail] = useState(false);
  const email = approval.email ? <ProspectorEmail key={`${approval.email.subject}\n${approval.email.body}`} email={approval.email} approvalId={approvalId} decided={!approval.canDecide} onEditing={setEditingEmail} /> : null;
  const proposed = approval.runtime ? <RuntimeProposal approvalId={approvalId} runId={approval.runtime.runId} decided={!approval.canDecide} onEditing={setEditingEmail} /> : null;
  if (!approval.canDecide)
    return (
      <div className="grid gap-3">
        {email}
        {proposed}
        <p className="text-sm text-muted-foreground">This was already decided{approval.note ? `: ${approval.note}` : "."}</p>
      </div>
    );
  if (!canManage(role)) return <p className="text-sm text-muted-foreground">Owners and Managers decide approvals.</p>;
  if (approval.email?.firstReview && role !== "owner")
    return (
      <div className="grid gap-3">
        {email}
        <p className="rounded-lg border border-brand-500/30 bg-brand-500/10 px-3 py-2 text-sm text-brand-300">Only the Owner reviews Prospector&apos;s first email.</p>
      </div>
    );
  return (
    <div className="grid gap-3">
      {email}
      {proposed}
      {approval.email?.firstReview ? <p className="text-sm leading-relaxed text-muted-foreground">Once you approve this email, Prospector&apos;s other first emails, follow-ups and answers go within your limits without asking, unless you set them to Ask me first in Agent Controls.</p> : null}
      <p className="text-sm leading-relaxed text-muted-foreground">
        {approval.carriesOut ? "Approving carries the proposal out right away, after checking it is still valid." : "Approving records your decision. Carrying it out is still on a person."}
      </p>
      <FormError message={error} />
      {editingEmail ? (
        <p role="status" className="text-sm text-muted-foreground">
          Save or discard your edit before deciding.
        </p>
      ) : (
        <div className="flex flex-wrap items-start gap-2">
          <HoldButton label="Hold to approve" holdingLabel="Keep holding" busy={busy} onConfirm={() => void run(() => decide({ companyId, approvalId, decision: "approved" }))} />
          <ReasonPicker
            label="Handle myself"
            question="What will you do instead?"
            reasons={approval.reasons.change}
            confirm="I will handle it"
            otherPlaceholder="What will you do instead?"
            onSubmit={(picked) => decide({ companyId, approvalId, decision: "changed", ...picked })}
          />
          <ReasonPicker
            label={approval.jobId ? "Skip this cleaner, try the next" : "Skip this proposal"}
            question="Why skip it? Optional, but it tells the agent what to avoid."
            reasons={approval.reasons.skip}
            confirm="Skip"
            required={false}
            variant="ghost"
            onSubmit={(picked) => decide({ companyId, approvalId, decision: "skipped", ...picked })}
          />
        </div>
      )}
      {approval.jobId ? <p className="text-xs leading-relaxed text-muted-foreground">Handling it yourself keeps the visit with you until you hand it back. Skipping tells the agent not to ask this cleaner for this visit and to try the next one.</p> : null}
      {approval.jobId ? (
        <div className="border-t border-border pt-3">
          <p className="mb-2 text-sm font-medium text-strong">Alternatives</p>
          <DispatchView jobId={approval.jobId} now={now} canOffer={false} />
        </div>
      ) : null}
    </div>
  );
}

/** Dispatch's reading of a cleaner's text: a person applies it, with every check run again, or dismisses it. */
function ReadingActions({ reading }: { reading: NonNullable<NonNullable<Detail["task"]>["reading"]> }) {
  const { companyId, role } = useCompany();
  const apply = useMutation(api.dispatchReplies.apply);
  const dismiss = useMutation(api.dispatchReplies.dismiss);
  const { busy, error, run } = useRun();
  const [done, setDone] = useState<string | null>(null);
  if (reading.status === "reading") return <p className="text-sm text-muted-foreground">Dispatch is reading the text…</p>;
  if (!canManage(role)) return <p className="text-sm text-muted-foreground">Owners and Managers apply what Dispatch reads from a text.</p>;
  return (
    <div className="grid gap-2 rounded-xl border border-brand-500/30 bg-brand-500/5 p-3">
      <p className="text-xs text-muted-foreground">Read by {reading.reader === "claude" ? "Claude" : "rule"}. Applying runs every check again, the same as the cleaner’s own link.</p>
      <FormError message={error} />
      {done ? <p className="text-sm text-strong">{done}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" loading={busy} onClick={() => void run(async () => setDone((await apply({ companyId, readingId: reading.readingId })).words))}>
          Apply it
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => dismiss({ companyId, readingId: reading.readingId }))}>
          That’s not what they meant
        </Button>
      </div>
    </div>
  );
}

const TASK_OUTCOMES = [
  { code: "resolved_by_phone", label: "Sorted out by phone" },
  { code: "customer_confirmed", label: "The customer confirmed" },
  { code: "cleaner_confirmed", label: "The cleaner confirmed" },
  { code: "done_elsewhere", label: "Already handled elsewhere" },
  { code: "not_needed", label: "No longer needed" },
];

const TASK_CANCEL_REASONS = [
  { code: "duplicate", label: "A duplicate of another task" },
  { code: "customer_cancelled", label: "The customer cancelled" },
  { code: "not_needed", label: "No longer needed" },
  { code: "mistake", label: "Opened by mistake" },
];

/** A task keeps its outcome as words: the picked one, then any detail the person added. */
function taskWords(list: { code: string; label: string }[], picked: PickedReason): string {
  const label = list.find((row) => row.code === picked.reasonCode)?.label;
  if (!label) return picked.note ?? "";
  return picked.note ? `${label}: ${picked.note}` : label;
}

function TaskActions({ detail, timezone }: { detail: Detail; timezone: string }) {
  const { companyId } = useCompany();
  const taskId = detail.ref.id as Id<"tasks">;
  const setNext = useMutation(api.tasks.setNextAction);
  const complete = useMutation(api.tasks.complete);
  const cancel = useMutation(api.tasks.cancel);
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const { busy, error, run, setError } = useRun();
  const status = detail.task!.status;
  const reading = detail.task!.reading;
  if (status === "done" || status === "cancelled") return <p className="text-sm text-muted-foreground">This task is closed.</p>;
  return (
    <div className="grid gap-3">
      {reading && (reading.status === "proposed" || reading.status === "reading") ? <ReadingActions reading={reading} /> : null}
      {open ? (
        <form
          className="grid gap-3 rounded-xl border border-border bg-muted p-3"
          onSubmit={(event) => {
            event.preventDefault();
            const dueAt = zonedInstant(date, time, timezone);
            if (dueAt === null) return setError("Choose the day and time the next step is due.");
            void run(async () => {
              await setNext({ companyId, taskId, nextAction: action, dueAt });
              setOpen(false);
            });
          }}
        >
          <Field label="Next step" hint="Every open task needs a next action and a deadline.">
            <TextInput autoFocus value={action} onChange={(event) => setAction(event.target.value)} required maxLength={500} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Due on">
              <TextInput type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
            </Field>
            <Field label="At">
              <TextInput type="time" value={time} onChange={(event) => setTime(event.target.value)} required />
            </Field>
          </div>
          <FormError message={error} />
          <div className="flex gap-2">
            <Button type="submit" variant="primary" size="sm" loading={busy}>
              Set the next step
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Never mind
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant={status === "needs_decision" ? "primary" : "outline"} size="sm" onClick={() => setOpen(true)}>
            {status === "needs_decision" ? "Decide the next step" : "Change the next step"}
          </Button>
          <ReasonPicker
            label="Close as done"
            question="What was the outcome?"
            reasons={TASK_OUTCOMES}
            confirm="Close the task"
            otherPlaceholder="What was the outcome?"
            onSubmit={(picked) => complete({ companyId, taskId, outcome: taskWords(TASK_OUTCOMES, picked) })}
          />
          <ReasonPicker
            label="Cancel the task"
            question="Why is it cancelled?"
            reasons={TASK_CANCEL_REASONS}
            confirm="Cancel the task"
            variant="ghost"
            otherPlaceholder="Why is it cancelled?"
            onSubmit={(picked) => cancel({ companyId, taskId, reason: taskWords(TASK_CANCEL_REASONS, picked) })}
          />
        </div>
      )}
    </div>
  );
}

/** The ways a person can step in, for whatever the panel is showing. */
export function DetailActions({ detail, now, timezone }: { detail: Detail; now: number; timezone: string }) {
  if (detail.job) return <JobActions detail={detail} now={now} />;
  if (detail.approval) return <ApprovalActions detail={detail} now={now} />;
  if (detail.task) return <TaskActions detail={detail} timezone={timezone} />;
  return null;
}

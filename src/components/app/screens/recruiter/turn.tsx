"use client";

/**
 * "Your turn": the one thing one applicant needs from whoever is looking, with what a yes does beside it. Whose turn it is
 * comes from the record. When it is somebody else's, this says whose and what they are doing, and offers nothing to press but
 * what a person may still change.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { InterviewForm } from "@/components/app/calendar/create-forms";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { Modal } from "@/components/app/modal";
import { BroomIcon, CalendarIcon, CircleDollarSign, Mail, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { until, whenLabel } from "@/lib/app/format";
import { callName } from "@/lib/app/recruiter/front";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { ContactFix, RoleFix } from "./applicant-actions";
import { FindingCard } from "./findings";
import { HoldCard, HoldForm, ReopenButton } from "./hold";
import { RouteCard } from "./match";
import { Box, YesMeans } from "./pieces";
import { CLOSURE_WORDS, type ApplicationDetail } from "./shared";

export const REVIEWABLE = ["screening", "interview", "decision_pending"];
export const isOpen = (detail: Pick<ApplicationDetail, "closure" | "stage">) => !detail.closure && detail.stage !== "closed" && detail.stage !== "withdrawn";
const APPLIED = [...REVIEWABLE, "offer_sent", "accepted", "onboarding_handoff"];
const NEEDS_ADDRESS = ["relay_unverified", "notification_only", "missing", "conflict"];

const Fact = ({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) => (
  <li className="flex items-start gap-2.5 text-[0.95rem] leading-snug font-medium text-strong">
    <Icon className="mt-px size-4.5 shrink-0 text-brand-300" aria-hidden />
    <span className="min-w-0">{children}</span>
  </li>
);

export function YourTurn({ detail, now, timezone, className }: { detail: ApplicationDetail; now: number; timezone: string; className?: string }) {
  const { companyId, role } = useCompany();
  const applicationId = detail.applicationId as Id<"applications">;
  const findings = useQuery(api.recruiterFindings.forApplication, { companyId, applicationId });
  const manager = role !== "office";
  const open = isOpen(detail);
  const who = callName(detail.applicant?.name ?? detail.name);
  const finding = findings?.find((row) => row.status === "ready" || row.status === "needs_attention" || row.status === "scheduled") ?? null;
  // A decision is said once: what a person decides about them is asked below, not repeated as something Recruiter found.
  const found = finding && finding.kind !== "decision_needed" ? finding : null;
  // What Recruiter does later takes nobody's turn. Once they have applied, their decision or offer is what shows, and the plan is said beside it.
  const planned = found?.status === "scheduled" && APPLIED.includes(detail.stage) ? found : null;
  const prepared = planned ? null : found;
  const live = detail.route && !["activated", "manual", "ended"].includes(detail.route.state) ? detail.route : null;
  const routed = live && live.who !== "office" && live.state !== "exception";
  const box = (over: string, title: string, children: React.ReactNode, mine: boolean) => (
    <Box over={over} trace={mine} className={className} label={mine ? "Your turn" : "What happens next"} testId="your-turn">
      <h2 className="mt-2.5 text-[1.35rem] leading-tight font-semibold tracking-[-0.035em] text-balance text-strong">{title}</h2>
      <div className="mt-3.5 flex flex-1 flex-col gap-4">{children}</div>
    </Box>
  );
  if (findings === undefined) return <Skeleton className={`min-h-56 rounded-3xl ${className ?? ""}`} />;

  if (!open)
    return box(
      "Closed",
      detail.stage === "withdrawn" ? `${who} withdrew.` : detail.closure ? `${CLOSURE_WORDS[detail.closure.reason]}.` : "This application is closed.",
      <>
        <p className="text-sm leading-relaxed text-muted-foreground">{detail.closure?.reason === "hired" ? "Their profile, hours and documents are with your cleaners now." : "Its decision and reason stay as they were."}</p>
        {detail.closure?.reason === "hired" && detail.handoff?.cleanerId ? (
          <Button variant="outline" size="lg" render={<Link href={`/app/cleaners/${detail.handoff.cleanerId}`} />}>
            Open their profile
          </Button>
        ) : manager && detail.byRules && detail.stage === "closed" && !detail.detailsRemoved && !detail.applicant?.doNotContact ? (
          <ReopenButton applicationId={applicationId} />
        ) : null}
      </>,
      false,
    );
  if (manager && !detail.detailsRemoved && (NEEDS_ADDRESS.includes(detail.contact.status) || detail.contact.bounced)) return box("Your turn", `How do we reach ${who}?`, <ContactFix detail={detail} />, true);
  if (manager && !detail.detailsRemoved && !detail.role && !detail.completion.submittedAt) return box("Your turn", "Which role is this for?", <RoleFix detail={detail} />, true);
  if (detail.hold) return box(detail.hold.kind === "waitlist" ? "On the waitlist" : "On hold", detail.hold.dueAt <= now ? `Look at ${who} again.` : `Until ${new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "long", day: "numeric" }).format(detail.hold.dueAt)}.`, <HoldCard applicationId={applicationId} hold={detail.hold} canChange={manager} now={now} timezone={timezone} inside />, detail.hold.dueAt <= now);
  if (prepared) return box(prepared.status === "scheduled" ? "Planned" : "Your turn", prepared.status === "scheduled" ? "Recruiter has this planned." : prepared.status === "ready" ? "A message is ready to go." : `${who} needs an answer.`, <FindingCard finding={prepared} />, prepared.status !== "scheduled");
  // "They have 4 steps left: Phone and details, …" is a headline and a list.
  const [head, ...tail] = (live?.what ?? "").split(": ");
  const said = head.replace(/^They have\b/, `${who} has`).replace(/^(?:They're|They’re)\b/, `${who} is`).replace(/[.]?$/, ".");
  const list = tail.length ? <p className="text-sm leading-relaxed text-muted-foreground">{tail.join(": ")}</p> : null;
  if (live && !REVIEWABLE.includes(detail.stage)) return box(!routed ? "Your turn" : live.who === "applicant" ? `Waiting for ${who}` : "Recruiter is on it", said, <>{list}<RouteCard applicationId={applicationId} route={live} now={now} timezone={timezone} inside /></>, !routed);
  if (live && routed) return box("Recruiter is on it", said, <>{list}<RouteCard applicationId={applicationId} route={live} now={now} timezone={timezone} inside /></>, false);
  if (REVIEWABLE.includes(detail.stage))
    return manager ? (
      <Decide detail={detail} who={who} planned={planned?.prepared?.kind === "interview_reminder" ? (planned.scheduledFor ?? null) : null} now={now} timezone={timezone} className={className} route={live ? <RouteCard applicationId={applicationId} route={live} now={now} timezone={timezone} /> : null} />
    ) : (
      box("Waiting for a decision", "An Owner or Manager decides.", null, false)
    );
  if (detail.stage === "offer_sent" || detail.stage === "accepted") return <Offered detail={detail} who={who} now={now} className={className} />;
  if (detail.stage === "onboarding_handoff")
    return box(
      detail.nextAction?.by === "owner" ? "Your turn" : "Getting ready",
      detail.nextAction?.by === "owner" ? detail.nextAction.what : `${who} is doing their first steps.`,
      <Button variant={detail.nextAction?.by === "owner" ? "primary" : "outline"} size="lg" render={<Link href="/app/agents/recruiter/applicants?view=onboarding" />}>
        See what is done
      </Button>,
      detail.nextAction?.by === "owner",
    );
  return <Applying detail={detail} who={who} now={now} className={className} />;
}

const HoldToOffer = ({ busy, disabled, onConfirm }: { busy: boolean; disabled: boolean; onConfirm: () => void }) => (
  <HoldButton label="Hold to offer" holdingLabel="Keep holding" busy={busy} disabled={disabled} onConfirm={onConfirm} className="w-full" />
);

/** Offer, interview, hold or not a fit. The offer is held, because it reaches them the moment the Owner lets go. */
function Decide({ detail, who, planned, now, timezone, className, route }: { detail: ApplicationDetail; who: string; /** When Recruiter reminds them of their interview. */ planned: number | null; now: number; timezone: string; className?: string; route: React.ReactNode }) {
  const { companyId } = useCompany();
  const applicationId = detail.applicationId as Id<"applications">;
  const terms = useQuery(api.hiringOffers.forApplicant, { companyId, applicationId });
  const offer = useMutation(api.hiringOffers.offerNow);
  const decide = useMutation(api.applications.decide);
  const { busy, error, run } = useRun();
  const [words, setWords] = useState<{ start?: string; expect?: string }>({});
  const ask = useMutation(api.screeningRules.ask);
  const standing = detail.match && !detail.match.current.stale ? detail.match.current.standing : null;
  const unmet = detail.match?.current.results.find((row) => row.use === "required" && row.state === "unmet") ?? null;
  // An offer leads only when nothing stands in its way. Otherwise what is open does, and the offer is one press further.
  const asked = standing === "needs_information" && detail.nextAction?.by === "applicant";
  const [anyway, setAnyway] = useState(false);
  // Deciding to interview them leaves one thing to do: a time. Until there is one, that leads, and asking again is not offered.
  const interview = detail.interviews.find((row) => ["awaiting_slots", "proposed", "reserving", "confirmed"].includes(row.status)) ?? null;
  const toBook = interview !== null && interview.status !== "confirmed";
  const [booking, setBooking] = useState(false);
  const onInterview = interview ? null : () => void run(() => decide({ companyId, applicationId, decision: "interview" }));
  const lead = anyway ? "offer" : toBook ? "book" : standing === "needs_information" ? "ask" : standing === "mismatch" || standing === "conflict" || standing === "person" ? "look" : "offer";
  const [mode, setMode] = useState<"words" | "hold" | "no" | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  if (terms === undefined) return <Skeleton className={`min-h-56 rounded-3xl ${className ?? ""}`} />;
  const start = words.start ?? terms?.startConditions ?? "";
  const expect = words.expect ?? terms?.expectations ?? "";
  const waiting = terms?.status === "awaiting_approval" && !terms.sends;
  const ready = Boolean(terms?.pay && terms.to && start.trim() && expect.trim()) && !waiting;
  return (
    <Box over={asked && !anyway ? `Waiting for ${who}` : "Your turn"} trace={!asked || anyway} className={className} label="Your turn" testId="your-turn">
      <h2 className="mt-2.5 text-[1.35rem] leading-tight font-semibold tracking-[-0.035em] text-balance text-strong">{waiting ? "The Owner has this offer to approve." : lead === "book" ? (interview?.status === "awaiting_slots" ? `Book ${who}’s interview.` : `${who} is choosing a time.`) : lead === "ask" ? (asked ? `${who} has your question.` : `Ask ${who} for what’s missing?`) : lead === "look" ? (standing === "mismatch" ? `${who} doesn’t meet everything.` : standing === "conflict" ? `Two of ${who}’s answers disagree.` : `${who} needs a check first.`) : `Offer ${who} the role?`}</h2>
      {mode === "hold" ? (
        <div className="mt-4">
          <HoldForm applicationId={applicationId} plain={!detail.byRules} onDone={() => setMode(null)} />
        </div>
      ) : mode === "no" ? (
        <NotAFit applicationId={applicationId} who={who} canTell={Boolean(terms?.to)} onCancel={() => setMode(null)} />
      ) : lead !== "offer" ? (
        <div className="mt-3 flex flex-1 flex-col gap-4">
          <p className="text-sm leading-relaxed text-muted-foreground">
            {lead === "book" ? (interview?.status === "awaiting_slots" ? `${who} is told the time once you set it.` : "The time they choose shows here and on your Calendar. You can still set one yourself.") : lead === "ask" ? (asked ? "Their answer comes back here by itself. You can still decide without it." : "One email with their own link, asking only what they left out.") : standing === "mismatch" ? `${unmet ? `Not met: ${unmet.label.charAt(0).toLowerCase()}${unmet.label.slice(1)}. ` : ""}Nobody is turned down until you say so.` : "Settle it under Must have, or call and ask."}
          </p>
          <div className="mt-auto grid gap-3">
            {lead === "book" ? (
              <Button variant={interview?.status === "awaiting_slots" ? "primary" : "outline"} size="lg" className="w-full" onClick={() => setBooking(true)}>
                {interview?.status === "awaiting_slots" ? "Book the interview" : "Set a time yourself"}
              </Button>
            ) : null}
            {lead === "ask" && !asked ? (
              <Button variant="primary" size="lg" className="w-full" loading={busy} onClick={() => void run(async () => setSaid((await ask({ companyId, applicationId })).detail))}>
                Ask {who}
              </Button>
            ) : null}
            <Others busy={busy} onInterview={onInterview} onHold={() => setMode("hold")} onNo={() => setMode("no")} />
            <button type="button" onClick={() => setAnyway(true)} className="min-h-10 justify-self-center text-sm font-medium text-brand-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-500">
              Offer the role anyway
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-1 flex-col gap-4">
          {terms ? (
            <ul className="grid gap-2.5">
              <Fact icon={CircleDollarSign}>{terms.pay ?? <Link className="underline underline-offset-4" href={`/app/agents/recruiter/hiring-setup?role=${terms.needId}#roles`}>Approve this role’s pay first</Link>}</Fact>
              {interview?.status === "confirmed" && interview.startsAt ? <Fact icon={CalendarIcon}>Interview {interview.startsAt > now ? "" : "was "}{whenLabel(interview.startsAt, now, timezone)}</Fact> : null}
              {planned ? <Fact icon={Mail}>Recruiter reminds {who} {whenLabel(planned, now, timezone)}</Fact> : null}
              {mode === "words" ? null : <Fact icon={CalendarIcon}>{expect}</Fact>}
              <Fact icon={BroomIcon}>{terms.openingsLeft === 1 ? "1 opening left" : `${terms.openingsLeft} openings left`}</Fact>
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Match them to a role to offer it.</p>
          )}
          {mode === "words" ? (
            <div className="grid gap-3">
              <Field label="When they start">
                <TextArea rows={2} value={start} onChange={(event) => setWords({ ...words, start: event.target.value })} maxLength={2000} />
              </Field>
              <Field label="What you expect">
                <TextArea rows={2} value={expect} onChange={(event) => setWords({ ...words, expect: event.target.value })} maxLength={2000} />
              </Field>
            </div>
          ) : null}
          <div className="mt-auto grid gap-3">
            <HoldToOffer
              busy={busy}
              disabled={!ready}
              onConfirm={() =>
                void run(async () => {
                  const done = await offer({ companyId, applicationId, startConditions: start, expectations: expect, mark: terms!.mark });
                  setSaid(done.sent ? null : done.detail);
                })
              }
            />
            {terms?.pay ? (
              <YesMeans>
                {terms.sends ? `${who} gets an email with ${terms.pay}, starting “${start.replace(/\.$/, "")}”, and ${terms.answerWithinDays} days to answer.` : `the Owner is asked to approve this offer to ${who}. Nothing goes until they do.`}{" "}
                <button type="button" onClick={() => setMode(mode === "words" ? null : "words")} className="font-medium text-brand-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-500">
                  {mode === "words" ? "Done" : "Change the words"}
                </button>
              </YesMeans>
            ) : null}
            <Others busy={busy} onInterview={onInterview} onHold={() => setMode("hold")} onNo={() => setMode("no")} />
          </div>
        </div>
      )}
      {said ? <p role="status" className="mt-3 text-sm font-medium text-strong">{said}</p> : null}
      <FormError message={error} />
      {route ? <div className="mt-4">{route}</div> : null}
      <Modal open={booking} onClose={() => setBooking(false)} title="Book an interview">
        <InterviewForm day={null} interviewId={interview?._id} onDone={() => setBooking(false)} />
      </Modal>
    </Box>
  );
}

const Others = ({ busy, onInterview, onHold, onNo }: { busy: boolean; /** Null once an interview is on its way or booked: it was already asked for. */ onInterview: (() => void) | null; onHold: () => void; onNo: () => void }) => (
  <div className={onInterview ? "grid grid-cols-[1fr_1fr_auto] gap-2" : "grid grid-cols-[1fr_auto] gap-2"}>
    {onInterview ? (
      <Button variant="outline" size="lg" className="px-2" loading={busy} onClick={onInterview}>
        Interview
      </Button>
    ) : null}
    <Button variant="outline" size="lg" className="px-2" onClick={onHold}>
      Hold
    </Button>
    <Button variant="ghost" size="lg" className="px-3 text-brand-300" onClick={onNo}>
      Not a fit
    </Button>
  </div>
);

const NO: { value: "not_selected" | "requirement_not_met" | "no_response" | "other"; label: string }[] = [
  { value: "not_selected", label: "Someone else fits better" },
  { value: "requirement_not_met", label: "A requirement isn’t met" },
  { value: "no_response", label: "They stopped answering" },
  { value: "other", label: "Something else" },
];

/** A no is a person's, with a reason that stays on the record. Telling them is a choice of its own. */
function NotAFit({ applicationId, who, canTell, onCancel }: { applicationId: Id<"applications">; who: string; canTell: boolean; onCancel: () => void }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.applications.decide);
  const { busy, error, run } = useRun();
  const [kind, setKind] = useState<(typeof NO)[number]["value"]>("not_selected");
  const [reason, setReason] = useState("");
  const [tell, setTell] = useState(false);
  return (
    <form
      className="mt-4 grid gap-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => decide({ companyId, applicationId, decision: "reject", rejectReason: kind, reason, tellApplicant: tell }));
      }}
    >
      <Field label="Why">
        <Select value={kind} onValueChange={(next) => setKind((next ?? "not_selected") as typeof kind)} options={NO} />
      </Field>
      <Field label="In your words" hint="Kept for your records. They don’t see it." required>
        <TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} />
      </Field>
      {canTell ? (
        <label className="flex items-center gap-2.5 text-sm">
          <Checkbox checked={tell} onCheckedChange={setTell} /> Email {who} a short, polite no
        </label>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="destructive-outline" size="lg" disabled={!reason.trim()} loading={busy}>
          Not a fit
        </Button>
        <Button type="button" variant="ghost" size="lg" onClick={onCancel}>
          Back
        </Button>
      </div>
      <FormError message={error} />
    </form>
  );
}

function Offered({ detail, who, now, className }: { detail: ApplicationDetail; who: string; now: number; className?: string }) {
  const { companyId, role } = useCompany();
  const withdraw = useMutation(api.hiringOffers.withdraw);
  const { busy, error, run } = useRun();
  const [sure, setSure] = useState(false);
  const offer = [...detail.offers].sort((a, b) => b.createdAt - a.createdAt)[0];
  const accepted = detail.stage === "accepted";
  const mine = detail.nextAction?.by === "owner";
  return (
    <Box over={mine ? "Your turn" : accepted ? "Accepted" : `Waiting for ${who}`} trace={mine} className={className} testId="your-turn" label={mine ? "Your turn" : "What happens next"}>
      <h2 className="mt-2.5 text-[1.35rem] leading-tight font-semibold tracking-[-0.035em] text-balance text-strong">{mine ? detail.nextAction!.what : accepted ? `${who} said yes.` : `${who} has your offer.`}</h2>
      <ul className="mt-4 grid gap-2.5">
        {offer?.terms.expectations ? <Fact icon={CalendarIcon}>{offer.terms.expectations}</Fact> : null}
        {offer?.expiresAt && !accepted ? <Fact icon={Mail}>To answer {until(offer.expiresAt, now).text}</Fact> : null}
      </ul>
      {role !== "office" && offer && offer.status === "sent" ? (
        <div className="mt-auto grid gap-2 pt-5">
          {sure ? (
            <>
              <p className="text-sm text-muted-foreground">Their link stops working and the opening is free again. They aren’t told by itself.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive-outline" size="lg" loading={busy} onClick={() => void run(() => withdraw({ companyId, offerId: offer._id }))}>
                  Take it back
                </Button>
                <Button variant="ghost" size="lg" onClick={() => setSure(false)}>
                  Keep it
                </Button>
              </div>
            </>
          ) : (
            <Button variant="outline" size="lg" onClick={() => setSure(true)}>
              Take the offer back…
            </Button>
          )}
        </div>
      ) : null}
      <FormError message={error} />
    </Box>
  );
}

/** Before an application is sent in: whose move it is, and one way to nudge it. */
function Applying({ detail, who, now, className }: { detail: ApplicationDetail; who: string; now: number; className?: string }) {
  const { companyId, role } = useCompany();
  const again = useMutation(api.applications.inviteAgain);
  const { busy, error, run } = useRun();
  const mine = detail.nextAction?.by === "owner";
  const started = detail.stage === "application_started";
  const invited = detail.stage === "invited" || started;
  return (
    <Box over={mine ? "Your turn" : invited ? `Waiting for ${who}` : "Recruiter is on it"} trace={mine} className={className} testId="your-turn" label={mine ? "Your turn" : "What happens next"}>
      <h2 className="mt-2.5 text-[1.35rem] leading-tight font-semibold tracking-[-0.035em] text-balance text-strong">{mine ? detail.nextAction!.what : started ? `${who} started the application.` : invited ? `${who} has the application.` : (detail.nextAction?.what ?? "Being looked at.")}</h2>
      {!mine && detail.nextAction ? (
        <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
          {detail.nextAction.what}
          {detail.nextAction.dueAt ? `, ${until(detail.nextAction.dueAt, now).text}` : ""}
        </p>
      ) : null}
      {role !== "office" && invited ? (
        <div className="mt-auto pt-5">
          <Button variant={mine ? "primary" : "outline"} size="lg" loading={busy} onClick={() => void run(() => again({ companyId, applicationId: detail.applicationId as Id<"applications"> }))}>
            Send the link again
          </Button>
        </div>
      ) : null}
      <FormError message={error} />
    </Box>
  );
}

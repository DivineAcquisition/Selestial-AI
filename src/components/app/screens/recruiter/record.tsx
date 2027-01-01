"use client";

/**
 * One applicant: where they are on the way to working, what the role requires of them, how they fit what it prefers, and the
 * one thing to do now (turn.tsx). Their answers, calls, messages, files and history open at the side, so the page itself is
 * only the decision. Nothing here is a score that decides: requirements are said first, and points never turn anyone down.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { BackLink, Notice, Parts, RoundPress, Side, Who, type Part } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { FileCheckNote } from "@/components/app/file-check";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { formatPhone } from "@/components/app/texting/context";
import { Check, ClipboardList, FileText, HistoryIcon, Mail, MessageSquareText, MoreHorizontal, Paperclip, Phone as PhoneIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { percentWords } from "../../../../../convex/lib/recruiter/match/evaluate";
import { FileLink, MoreActions } from "./applicant-actions";
import { BriefCard, BriefHistory, BriefWorkspace } from "./applicant-brief";
import { GuidedCall } from "./guided-call";
import { MatchCard } from "./match";
import { Box, Mark, Points } from "./pieces";
import { CriteriaList, EvidenceTrace, JourneyTimeline, RECOMMENDATION, SOURCE_WORDS, type ApplicationDetail, type TraceStep } from "./shared";
import { isOpen, REVIEWABLE, YourTurn } from "./turn";

/** How Recruiter got from the email to here, each step with its evidence. */
function traceFor(detail: ApplicationDetail): TraceStep[] {
  const steps: TraceStep[] = [];
  const firstIn = detail.conversation.find((row) => row.direction === "in");
  steps.push({
    id: "found",
    title: firstIn ? `Found in the hiring inbox${firstIn.direction === "in" && firstIn.source ? ` (${SOURCE_WORDS[firstIn.source]})` : ""}` : detail.source === "manual" ? "Added by hand" : "Filed",
    status: "done",
    summary: firstIn && firstIn.direction === "in" ? `${MESSAGE_KIND[firstIn.classification] ?? "An email"}${firstIn.subject ? `: “${firstIn.subject}”` : ""}.` : undefined,
    detail: firstIn && firstIn.direction === "in" && firstIn.excerpt ? <p className="whitespace-pre-line text-muted-foreground">{firstIn.excerpt}</p> : undefined,
  });
  steps.push({
    id: "contact",
    title: "Way to reach them",
    status: detail.contact.status === "direct" ? "done" : detail.contact.status === "missing" || detail.contact.status === "conflict" ? "attention" : "pending",
    summary: detail.contact.words,
    detail: detail.contactEvidence.length ? (
      <ul className="grid gap-1">
        {detail.contactEvidence.map((row) => (
          <li key={`${row.address}${row.where}`}>
            <span className="font-medium text-strong">{row.address}</span> <span className="text-muted-foreground">· {EVIDENCE_WORDS[row.kind] ?? row.kind} · found in {row.where.replace(/^header: /, "the email's ").replace(/^body: /, "the email text, ").replace(/^model: /, "")}</span>
          </li>
        ))}
      </ul>
    ) : undefined,
  });
  if (detail.facts.length)
    steps.push({
      id: "facts",
      title: `${detail.facts.length} ${detail.facts.length === 1 ? "fact" : "facts"} noted`,
      status: "done",
      summary: "Each with where it came from.",
      detail: (
        <dl className="grid gap-1">
          {detail.facts.map((fact) => (
            <div key={`${fact.field}${fact.where}`} className="grid grid-cols-[8rem_1fr] gap-2">
              <dt className="text-muted-foreground">{FACT_WORDS[fact.field] ?? fact.field.replace(/_/g, " ")}</dt>
              <dd className="text-strong">
                {fact.value} <span className="text-xs text-muted-foreground">(they reported it in {fact.from === "resume" ? "a resume" : fact.from === "form" ? "the application form" : fact.from === "owner" ? "a note from you" : "the email"})</span>
              </dd>
            </div>
          ))}
        </dl>
      ),
    });
  steps.push({
    id: "form",
    title: detail.form?.submittedAt ? "Application submitted" : detail.completion.startedAt ? "Application started" : detail.completion.invitedAt ? "Invited to apply" : "Not invited yet",
    status: detail.form?.submittedAt ? "done" : detail.completion.invitedAt ? "pending" : "pending",
    summary: detail.form ? `${detail.form.answered} of ${detail.form.required} required answers${detail.remindersSent ? ` · ${detail.remindersSent} reminder${detail.remindersSent === 1 ? "" : "s"} sent` : ""}` : undefined,
    detail: detail.form?.answers.length ? (
      <dl className="grid gap-1.5">
        {detail.form.answers.map((answer) => (
          <div key={answer.key}>
            <dt className="text-xs text-muted-foreground">{answer.label}</dt>
            <dd className="text-strong">{answer.answer}</dd>
          </div>
        ))}
      </dl>
    ) : undefined,
  });
  if (detail.screening)
    steps.push({
      id: "screening",
      title: RECOMMENDATION[detail.screening.recommendation].label,
      status: detail.screening.recommendation === "advance" ? "done" : "attention",
      summary: detail.screening.summary.suggestedNextStep,
      detail: (
        <div className="grid gap-2">
          <CriteriaList results={detail.screening.results} />
          {detail.screening.missing.length ? <p className="text-xs text-warning-foreground">Missing: {detail.screening.missing.join(", ")}</p> : null}
          {detail.screening.contradictions.length ? <p className="text-xs text-warning-foreground">Contradictions: {detail.screening.contradictions.join("; ")}</p> : null}
        </div>
      ),
    });
  for (const decision of detail.decisions) steps.push({ id: `decision-${decision._id}`, title: `Decided: ${decision.decision}${decision.automatic ? " (automatic, by a published requirement)" : ""}`, status: decision.decision === "reject" ? "failed" : "done", summary: decision.reason ?? undefined });
  return steps;
}

export const DETAIL_TABS = ["overview", "documents", "activity"] as const;
export type DetailTab = (typeof DETAIL_TABS)[number];
type Panel = "application" | "messages" | "files" | "history" | "more";

const WAY = ["Applied", "Checked", "Offer", "Getting ready", "Working"] as const;
/** Which stop they are at. Checked is behind them once every requirement has an answer; only a person or the path moves them on. */
export function stopOf(detail: Pick<ApplicationDetail, "stage" | "closure" | "match">): number {
  if (detail.closure?.reason === "hired") return WAY.length;
  if (detail.stage === "onboarding_handoff") return 3;
  if (["decision_pending", "offer_sent", "accepted"].includes(detail.stage)) return 2;
  if (detail.stage === "screening") return detail.match?.current.standing === "ready" && !detail.match.current.stale ? 2 : 1;
  if (["application_submitted", "interview"].includes(detail.stage)) return 1;
  return 0;
}

function Way({ detail }: { detail: ApplicationDetail }) {
  const at = stopOf(detail);
  const words = WAY.map((word, index) => (index === 1 && detail.stage === "interview" ? "Interview" : word));
  return (
    <ol aria-label="Where they are" className="grid grid-cols-5">
      {words.map((word, index) => (
        <li key={word} aria-current={index === at ? "step" : undefined} className="relative grid min-w-0 justify-items-center gap-2 text-center">
          {index > 0 ? <span aria-hidden className={cn("absolute top-[9px] right-[calc(50%+11px)] left-[calc(-50%+11px)] h-[3px]", index <= at ? "bg-brand-500" : "bg-brand-500/15")} /> : null}
          <span aria-hidden className={cn("relative grid size-5.5 place-items-center rounded-full", index < at ? "bg-brand-500 text-white" : index === at ? "border-[6px] border-brand-500 bg-background" : "border-2 border-brand-500/20 bg-background")}>
            {index < at ? <Check className="size-3.5" /> : null}
          </span>
          <span className={cn("max-w-full text-[0.72rem] leading-tight @md/main:text-sm", index === at ? "font-semibold text-strong" : "text-muted-foreground")}>{word}</span>
        </li>
      ))}
    </ol>
  );
}

type Row = NonNullable<ApplicationDetail["match"]>["current"]["results"][number];
const FIGURE = "mt-1.5 text-[2.5rem] leading-none font-semibold tracking-[-0.055em] text-brand-300 @2xl/main:text-[3.1rem]";

/** What the role requires, as a count and a mark each. What isn't met says why under it. */
function MustHave({ rows, onOpen }: { rows: readonly Row[]; onOpen: () => void }) {
  const asked = rows.filter((row) => row.state !== "not_applicable");
  const met = asked.filter((row) => row.state === "met").length;
  const unclear = asked.some((row) => row.state === "conflicting" || row.state === "review");
  return (
    <Box over="Must have" label="Must have" testId="must-have">
      <p className={FIGURE}>
        {met} of {asked.length}
      </p>
      <p className="mt-4 flex flex-wrap gap-1.5 @3xl/main:hidden">
        {asked.map((row) => (
          <Mark key={row.key} state={row.state} label={row.label} />
        ))}
      </p>
      <ul className="mt-5 hidden gap-3 @3xl/main:grid">
        {asked.map((row) => (
          <li key={row.key} className="flex items-start gap-3">
            <Mark state={row.state} />
            <span className="min-w-0">
              <span className="block text-[0.95rem] leading-snug font-medium text-strong">{row.label}</span>
              {row.state !== "met" ? <span className={cn("block text-sm leading-snug", row.state === "unmet" ? "text-destructive-foreground" : "text-muted-foreground")}>{row.state === "unknown" ? "Not answered yet" : (row.answer ?? row.why)}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      <Button variant={unclear ? "primary" : "secondary"} size="lg" className="mt-auto w-full @max-3xl/main:mt-4 @max-3xl/main:px-2" onClick={onOpen}>
        {unclear ? "Settle it" : "See the answers"}
      </Button>
    </Box>
  );
}

const figureOf = (low: number, high: number) => (low === high ? `${percentWords(low)}%` : `${percentWords(low)} to ${percentWords(high)}%`);

function RoleMatch({ current, rows }: { current: NonNullable<ApplicationDetail["match"]>["current"]; rows: readonly Row[] }) {
  if (current.low === null || current.high === null)
    return (
      <Box over="Role match" label="Role match">
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">This role has nothing it prefers, so there are no points.</p>
      </Box>
    );
  return (
    <Box over="Role match" label="Role match" testId="role-match">
      <p className={cn(FIGURE, current.low !== current.high && "text-[1.6rem] @2xl/main:text-[2.1rem]")}>{figureOf(current.low, current.high)}</p>
      <Points low={current.low} high={current.high} className="mt-5" />
      <ul className="mt-5 hidden gap-2.5 @3xl/main:grid">
        {rows.map((row) => (
          <li key={row.key} className="flex items-baseline justify-between gap-3 text-[0.95rem]">
            <span className="min-w-0 leading-snug font-medium text-strong">{row.label}</span>
            <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{row.state === "not_applicable" ? "not counted" : row.state === "unknown" ? `? of ${row.weight}` : `${row.earned} of ${row.weight}`}</span>
          </li>
        ))}
      </ul>
      <p className="mt-auto pt-4 text-sm leading-snug text-muted-foreground @max-3xl/main:hidden">Points for what you prefer. They never say no.</p>
    </Box>
  );
}

/** Before a role has rules of its own: what Recruiter read, and what they told you. */
function Told({ detail, onOpen }: { detail: ApplicationDetail; onOpen: () => void }) {
  const lines = detail.screening
    ? [detail.screening.summary.experience, detail.screening.summary.availability].filter(Boolean)
    : detail.facts.filter((fact) => fact.field !== "name").slice(0, 5).map((fact) => `${FACT_WORDS[fact.field] ?? fact.field.replace(/_/g, " ")}: ${fact.value}`);
  return (
    <Box over={detail.screening ? "Recruiter’s reading" : "What they told you"} className="@3xl/main:col-span-2" label="What they told you" testId="told">
      {detail.screening ? <h2 className="mt-2.5 text-xl leading-tight font-semibold tracking-[-0.035em] text-strong">{/* Once somebody has decided, it is what Recruiter thought then. */}{RECOMMENDATION[detail.screening.recommendation].label.replace("suggests", detail.stage === "screening" ? "suggests" : "suggested")}</h2> : null}
      <ul className="mt-4 grid gap-2 text-[0.95rem] leading-snug text-strong">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {!lines.length ? <p className="text-sm text-muted-foreground">{detail.form ? "Their application isn’t finished." : "Nothing yet. It fills in as they answer."}</p> : null}
      {detail.screening ? <div className="mt-4"><CriteriaList results={detail.screening.results} /></div> : null}
      {detail.form?.answers.length ? (
        <Button variant="secondary" size="lg" className="mt-5 self-start" onClick={onOpen}>
          See the answers
        </Button>
      ) : null}
    </Box>
  );
}

export function ApplicantRecord({ applicationId, now, timezone, tab, onTab, back }: { applicationId: Id<"applications">; now: number; timezone: string; tab: DetailTab; onTab: (tab: DetailTab) => void; /** Where the way back goes: the list, as it was narrowed. */ back: string }) {
  const { companyId, role } = useCompany();
  const detail = useQuery(api.applications.get, { companyId, applicationId });
  const [panel, setPanel] = useState<Panel | null>(tab === "activity" ? "history" : null);
  const [calling, setCalling] = useState(false);
  if (detail === undefined)
    return (
      <div aria-busy className="mx-auto grid w-full max-w-6xl gap-5">
        <Skeleton className="h-14 w-72 rounded-2xl" />
        <Skeleton className="h-96 rounded-3xl" />
      </div>
    );
  if (detail === null)
    return (
      <div className="mx-auto grid w-full max-w-6xl gap-5">
        <div className="flex items-center gap-3"><BackLink href={back} label="Everyone" /><h1 className="text-xl font-semibold text-strong">This applicant isn’t available.</h1></div>
      </div>
    );
  const manager = role !== "office";
  const open = isOpen(detail);
  const name = detail.detailsRemoved ? "Details removed" : (detail.applicant?.name ?? detail.name ?? "Name not known");
  const canCall = manager && open && detail.byRules && Boolean(detail.form?.submittedAt) && REVIEWABLE.includes(detail.stage);
  const phone = detail.applicant?.phone ?? null;
  const needed = detail.match?.current.results.filter((row) => row.use !== "preferred") ?? [];
  const preferred = detail.match?.current.results.filter((row) => row.use === "preferred") ?? [];
  const unread = detail.waitingOnReply ? 1 : 0;
  const parts: Part[] = [
    { icon: ClipboardList, label: "Answers", onPress: () => setPanel("application") },
    ...(canCall ? [{ icon: PhoneIcon, label: "Call", onPress: () => setCalling(true) }] : []),
    { icon: Mail, label: "Messages", onPress: () => setPanel("messages"), count: unread },
    { icon: FileText, label: "Files", onPress: () => (manager && !detail.detailsRemoved ? onTab("documents") : setPanel("files")), current: tab === "documents" },
    { icon: HistoryIcon, label: "History", onPress: () => setPanel("history") },
  ];
  const header = (
    <header className="flex min-w-0 items-center gap-3">
      <BackLink href={back} label="Everyone" />
      <Who name={name} className="size-12 text-base @2xl/main:size-14 @2xl/main:text-lg" />
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-lg leading-tight font-semibold tracking-[-0.03em] text-strong @2xl/main:text-[1.35rem]">{name}</h1>
        <p className="truncate text-sm text-muted-foreground">
          {detail.role ?? detail.roleSeen ?? "No role yet"}
          <span className="@max-2xl/main:hidden">, applied {whenLabel(detail.appliedAt, now, timezone)}</span>
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {canCall ? <RoundPress icon={PhoneIcon} label="Call with a guide" onPress={() => setCalling(true)} /> : phone ? <RoundPress icon={PhoneIcon} label={`Call ${formatPhone(phone)}`} href={`tel:${phone}`} /> : null}
        <RoundPress icon={MessageSquareText} label="Write to them" onPress={() => setPanel("messages")} />
        {manager ? <RoundPress icon={MoreHorizontal} label="More" onPress={() => setPanel("more")} /> : null}
      </div>
    </header>
  );
  if (calling && canCall)
    return (
      <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-5">
        <GuidedCall applicationId={applicationId} timezone={timezone} onClose={() => setCalling(false)} />
      </div>
    );
  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-5" data-testid="applicant-record">
      {header}
      {detail.reopenedFrom ? (
        <Notice tone="info">
          Looked at again.{" "}
          <Link className="font-semibold underline underline-offset-4" href={`/app/agents/recruiter/applicants?open=${detail.reopenedFrom}`}>
            See the earlier application
          </Link>
        </Notice>
      ) : null}
      {tab === "documents" && manager && !detail.detailsRemoved ? (
        <>
          <div>
            <Button variant="outline" size="lg" onClick={() => onTab("overview")}>
              Back to {name}
            </Button>
          </div>
          <BriefWorkspace applicationId={applicationId} now={now} timezone={timezone} />
        </>
      ) : (
        <>
          <Box className="px-2 py-5 @2xl/main:px-6">
            <Way detail={detail} />
          </Box>
          <div className="grid grid-cols-2 items-stretch gap-3 @3xl/main:grid-cols-3 @3xl/main:gap-4">
            {detail.match ? (
              <>
                <MustHave rows={needed} onOpen={() => setPanel("application")} />
                <RoleMatch current={detail.match.current} rows={preferred} />
              </>
            ) : (
              <Told detail={detail} onOpen={() => setPanel("application")} />
            )}
            <YourTurn detail={detail} now={now} timezone={timezone} className="@max-3xl/main:order-first @max-3xl/main:col-span-2" />
          </div>
          <Parts label="Everything about them" parts={parts} />
        </>
      )}

      <Side open={panel === "application"} onClose={() => setPanel(null)} title="Application" lead={detail.form ? `${detail.form.answered} of ${detail.form.required} required answers` : "Nothing sent in yet"} wide>
        <div className="grid gap-6">
          {detail.match ? <MatchCard applicationId={applicationId} match={detail.match} open={open} now={now} timezone={timezone} /> : null}
          <Contact detail={detail} />
          {detail.form?.answers.length ? <Answers rows={detail.form.answers.map((row) => ({ key: row.key, label: row.label, words: row.answer }))} title="What they answered" /> : null}
          {detail.facts.length ? <Answers title="Noted elsewhere" rows={detail.facts.map((fact) => ({ key: `${fact.field}${fact.where}`, label: FACT_WORDS[fact.field] ?? fact.field.replace(/_/g, " "), words: fact.value }))} /> : null}
          {manager && !detail.detailsRemoved ? <BriefCard applicationId={applicationId} onOpen={() => (setPanel(null), onTab("documents"))} /> : null}
        </div>
      </Side>
      <Side open={panel === "messages"} onClose={() => setPanel(null)} title="Messages" lead={detail.applicant?.mayBeTexted ? "By email, and by text since they agreed to it" : "By email. They haven’t agreed to texts"}>
        <div className="grid gap-5">
          <Conversation detail={detail} now={now} timezone={timezone} />
          {manager && open ? <Ask detail={detail} /> : null}
        </div>
      </Side>
      <Side open={panel === "files"} onClose={() => setPanel(null)} title="Files">
        <Files detail={detail} manager={manager} />
      </Side>
      <Side open={panel === "history"} onClose={() => (setPanel(null), tab === "activity" ? onTab("overview") : undefined)} title="History" wide>
        <div className="grid gap-6">
          <JourneyTimeline stage={detail.stage} times={detail.completion} />
          <section>
            <h3 className="mb-2 text-sm font-semibold text-strong">How Recruiter got here</h3>
            <EvidenceTrace steps={traceFor(detail)} />
          </section>
          {manager && !detail.detailsRemoved ? (
            <section>
              <h3 className="mb-2 text-sm font-semibold text-strong">Changes to the brief</h3>
              <BriefHistory applicationId={applicationId} now={now} timezone={timezone} />
            </section>
          ) : null}
        </div>
      </Side>
      {manager ? (
        <Side open={panel === "more"} onClose={() => setPanel(null)} title="More">
          <More detail={detail} open={open} />
        </Side>
      ) : null}
    </div>
  );
}

const Answers = ({ title, rows }: { title: string; rows: { key: string; label: string; words: string }[] }) => (
  <section>
    <h3 className="text-sm font-semibold text-strong">{title}</h3>
    <dl className="mt-1 divide-y divide-border">
      {rows.map((row) => (
        <div key={row.key} className="grid gap-0.5 py-2.5 @md:grid-cols-[11rem_1fr] @md:gap-4">
          <dt className="text-sm text-muted-foreground">{row.label}</dt>
          <dd className="text-[0.95rem] font-medium break-words text-strong">{row.words || "Not answered"}</dd>
        </div>
      ))}
    </dl>
  </section>
);

function Contact({ detail }: { detail: ApplicationDetail }) {
  if (!detail.applicant) return null;
  const { email, phone, location, mayBeTexted, doNotContact } = detail.applicant;
  return (
    <section className="grid gap-1 text-sm">
      <h3 className="font-semibold text-strong">How to reach them</h3>
      <p className="text-[0.95rem] break-words text-strong">{[email ?? "No email", phone ? formatPhone(phone) : null, location].filter(Boolean).join(" · ")}</p>
      <p className="text-muted-foreground">
        {mayBeTexted ? "Agreed to texts." : "Hasn’t agreed to texts, so email only."} Came from {SOURCE_WORDS[detail.source]}.
      </p>
      {doNotContact ? <p className="font-medium text-destructive-foreground">Asked not to be contacted: {doNotContact.reason}</p> : null}
    </section>
  );
}

function Ask({ detail }: { detail: ApplicationDetail }) {
  const { companyId } = useCompany();
  const applicationId = detail.applicationId as Id<"applications">;
  const ask = useMutation(api.applications.askApplicant);
  const answered = useMutation(api.applications.markReplyAnswered);
  const { busy, error, run } = useRun();
  const [question, setQuestion] = useState("");
  return (
    <div className="grid gap-3 border-t border-border pt-4">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await ask({ companyId, applicationId, question });
            setQuestion("");
          });
        }}
      >
        <TextInput aria-label="Ask the applicant" placeholder="Ask them something" value={question} onChange={(event) => setQuestion(event.target.value)} className="h-11 min-w-0 flex-1" />
        <Button type="submit" variant="primary" size="lg" disabled={!question.trim()} loading={busy}>
          Ask
        </Button>
      </form>
      {detail.waitingOnReply ? (
        <Button variant="outline" size="lg" className="justify-self-start" loading={busy} onClick={() => void run(() => answered({ companyId, applicationId }))}>
          I answered them already
        </Button>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

function Files({ detail, manager }: { detail: ApplicationDetail; manager: boolean }) {
  const { companyId } = useCompany();
  if (detail.detailsRemoved) return <p className="text-sm text-muted-foreground">This applicant’s details were removed, with their files.</p>;
  if (!detail.attachments.length) return <p className="text-sm text-muted-foreground">They haven’t sent a file.</p>;
  return (
    <ul className="grid gap-2.5 text-sm">
      {detail.attachments.map((file) => (
        <li key={file.attachmentId} className="flex min-w-0 flex-wrap items-center gap-2">
          {manager && file.check?.usable !== false ? <FileLink attachmentId={file.attachmentId} fileName={file.fileName} /> : <><Paperclip className="size-4 text-muted-foreground" aria-hidden /> {file.fileName}</>}
          <FileCheckNote check={file.check} companyId={companyId} />
        </li>
      ))}
    </ul>
  );
}

/** What is rare: taking them over from Recruiter, closing without a decision, and what they asked of the company. */
function More({ detail, open }: { detail: ApplicationDetail; open: boolean }) {
  const { companyId } = useCompany();
  const applicationId = detail.applicationId as Id<"applications">;
  const takeOver = useMutation(api.applications.takeOver);
  const handBack = useMutation(api.applications.handBack);
  const close = useMutation(api.applications.close);
  const { busy, error, run } = useRun();
  const [closing, setClosing] = useState<"" | "not_selected" | "requirement_not_met" | "no_response" | "duplicate" | "other">("");
  return (
    <div className="grid gap-6">
      {open ? (
        <>
          <section className="grid gap-2">
            <h3 className="text-sm font-semibold text-strong">Who looks after them</h3>
            <p className="text-sm text-muted-foreground">{detail.withPerson ? "A person has them. Recruiter sends nothing until you hand them back." : "Recruiter does. Take them over and it sends them nothing by itself."}</p>
            <Button variant="outline" size="lg" className="justify-self-start" loading={busy} onClick={() => void run(() => (detail.withPerson ? handBack({ companyId, applicationId }) : takeOver({ companyId, applicationId })))}>
              {detail.withPerson ? "Hand back to Recruiter" : "Take over"}
            </Button>
          </section>
          <section className="grid gap-2">
            <h3 className="text-sm font-semibold text-strong">Close it</h3>
            <p className="text-sm text-muted-foreground">Nothing is sent. A person decides every no.</p>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={closing} aria-label="Close with a reason" onValueChange={(next) => setClosing((next ?? "") as typeof closing)} options={[{ value: "not_selected", label: "Not selected" }, { value: "requirement_not_met", label: "A requirement is not met" }, { value: "no_response", label: "They stopped answering" }, { value: "duplicate", label: "The same person twice" }, { value: "other", label: "Something else" }]} emptyLabel="Choose why" placeholder="Choose why" />
              {closing ? (
                <Button variant="destructive-outline" size="lg" loading={busy} onClick={() => void run(async () => (await close({ companyId, applicationId, reason: closing }), setClosing("")))}>
                  Close it
                </Button>
              ) : null}
            </div>
          </section>
        </>
      ) : null}
      <FormError message={error} />
      {!detail.detailsRemoved ? <MoreActions detail={detail} doNotContact={Boolean(detail.applicant?.doNotContact)} /> : null}
    </div>
  );
}

/** Every message sent and received about this application, oldest first. */
export function Conversation({ detail, now, timezone }: { detail: ApplicationDetail; now: number; timezone: string }) {
  return (
    <section aria-label="Conversation">
      {detail.conversation.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing sent or received yet.</p>
      ) : (
        <ol className="grid gap-2">
          {detail.conversation.map((row, index) => (
            <li key={index} className={cn("min-w-0 max-w-[85%] rounded-2xl px-3 py-2 text-sm [overflow-wrap:anywhere]", row.direction === "out" ? "ml-auto bg-brand-500/10" : "bg-muted")}>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {row.direction === "out" ? (row.channel === "sms" ? <MessageSquareText className="size-3.5" aria-hidden /> : <Mail className="size-3.5" aria-hidden />) : <Mail className="size-3.5" aria-hidden />}
                {row.direction === "out" ? `${PURPOSE_WORDS[row.purpose] ?? "Message"} · ${STATUS_WORDS[row.status] ?? row.status}` : `${MESSAGE_KIND[row.classification] ?? "Email"}`} · {whenLabel(row.at, now, timezone)}
              </p>
              {row.subject ? <p className="font-medium text-strong">{row.subject}</p> : null}
              {row.direction === "in" && row.excerpt ? <p className="mt-0.5 line-clamp-4 whitespace-pre-line text-strong">{row.excerpt}</p> : null}
              {row.direction === "in" && row.flag ? <Badge variant="warning" size="sm">{row.flag}</Badge> : null}
              {row.direction === "out" && row.problem ? <p className="text-xs text-destructive-foreground">{row.problem}</p> : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** What an incoming email was, in the owner's words. */
const MESSAGE_KIND: Record<string, string> = {
  new_application: "Application",
  employment_inquiry: "Asked about work",
  applicant_reply: "Their reply",
  duplicate_notification: "Another notice about the same application",
  status_update: "Status update from the job board",
  possibly_hiring: "Possibly about hiring",
};
const EVIDENCE_WORDS: Record<string, string> = { direct: "their own address", relay: "job board forwarding address", notification: "a notice-only address", unknown: "not confirmed as theirs" };
const FACT_WORDS: Record<string, string> = { name: "Name", role: "Role", phone: "Phone", location: "Location", experience: "Experience", availability: "Availability", resume: "Resume", applied_at: "Applied" };
const PURPOSE_WORDS: Record<string, string> = {
  application_invitation: "Application link",
  application_follow_up: "Reminder",
  information_request: "Question to them",
  interview_invitation: "Interview times",
  interview_confirmation: "Interview confirmed",
  interview_reminder: "Interview reminder",
  hiring_offer: "Offer",
  application_decline: "Decline",
  urgent_outreach: "Staffing outreach",
  applicant_reply: "Reply",
  worker_welcome: "Welcome",
};
const STATUS_WORDS: Record<string, string> = { queued: "waiting to send", held: "waiting for sending hours", sending: "sending", sent: "sent, delivery not confirmed", delivered: "delivered", failed: "didn't go through", not_sent: "not sent", unconfirmed: "not known whether it went" };

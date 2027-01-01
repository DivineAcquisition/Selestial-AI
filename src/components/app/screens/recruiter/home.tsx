"use client";

/**
 * Recruiter's front page: where everyone is, from applying to working, then the two people to see to first. Everything else is
 * a door under it, and the full list of prepared messages, follow-ups and past work stays at Operations. Each count comes from
 * the records: over everyone where the searchable list is built, otherwise over the newest 200 of each stage, which is said.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useMemo, type ReactNode } from "react";

import { AgentHome, HomeNotice, waitingOnYou, type Need } from "@/components/app/agent-home/frame";
import type { Stop } from "@/components/app/agent-home/line";
import { RoundPress } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { Loading, LoadProblem } from "@/components/app/load-problem";
import { RecruiterHomeCard } from "@/components/app/recruiter/home-card";
import { BroomIcon, FileText, Mail, PauseCircleIcon, Search, SirenIcon, UserPlusIcon, Users } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { lineOf, needOf, type Counts } from "@/lib/app/recruiter/front";

import { api } from "../../../../../convex/_generated/api";
import { filterHref } from "../../../../../convex/lib/recruiter/match/link";
import type { ApplicantFilter } from "../../../../../convex/lib/recruiter/match/schema";
import { useCount, useFound, type FoundRow } from "./finder";
import { useSearchCopy } from "./search-copy";
import { STEPS, type ApplicationRow } from "./shared";

const ROOT = "/app/agents/recruiter";
const OPERATIONS = `${ROOT}?view=operations`;
const EVERYONE: ApplicantFilter = { open: true };
const YOURS: ApplicantFilter = { open: true, next: ["you"] };
const HELD: ApplicantFilter = { open: true, hold: ["hold", "waitlist"] };
const EARLY_STEPS = STEPS.slice(0, 6).flatMap((step) => step.stages);
const APPLIED: ApplicantFilter = { open: true, next: ["recruiter", "applicant"], stages: EARLY_STEPS };
const CALL: ApplicantFilter = { open: true, next: ["you"], stages: EARLY_STEPS };
const OFFER: ApplicantFilter = { open: true, stages: ["offer_sent", "accepted"] };
const READYING: ApplicantFilter = { open: true, stages: ["onboarding_handoff"] };
/** On hold, longest-waiting first. */
const HOLD_LIST = filterHref(HELD, "due");

type Waiting = Pick<FoundRow, "applicationId" | "name" | "role" | "stage" | "nextAction" | "waitingOnReply" | "bounced"> & Partial<Pick<FoundRow, "standing" | "pending" | "match">>;
type People = { /** Nothing to show without a read that failed. */ failed?: boolean; /** Shown, but somebody may be missing. */ short?: boolean; ready: boolean; exact: boolean; all: Counts; yours: Counts; held: number; waiting: Waiting[]; faces: Record<"applied" | "call" | "offer" | "readying", string[]> };

const namesOf = (rows: readonly { name: string | null }[]) => rows.map((row) => row.name).filter((name): name is string => Boolean(name)).slice(0, 3);

export type HomeProps = { notice?: ReactNode; create: () => void };

export function RecruiterHome(props: HomeProps) {
  const { state: search, notice } = useSearchCopy();
  if (!search) return <Waiting />;
  return search.ready ? <Counted {...props} /> : <Listed {...props} notice={notice ? <>{notice}{props.notice}</> : props.notice} />;
}

const Waiting = () => (
  <Loading title="Recruiter didn’t load.">
    <div aria-busy className="grid gap-5">
      <Skeleton className="h-12 w-60 rounded-xl" />
      <Skeleton className="h-64 rounded-3xl" />
    </div>
  </Loading>
);

/** Over everyone: the searchable list counts. */
function Counted(props: HomeProps) {
  const all = useCount(EVERYONE);
  const yours = useCount(YOURS);
  const held = useCount(HELD);
  const waiting = useFound(YOURS, "due", 3);
  const [applied, call, offer, readying] = [useFound(APPLIED, "newest", 3), useFound(CALL, "due", 3), useFound(OFFER, "newest", 3), useFound(READYING, "newest", 3)];
  return (
    <Front
      {...props}
      people={{
        failed: Boolean((all.failed && !all.ready) || (yours.failed && !yours.ready)),
        short: [all, yours, held, waiting, applied, call, offer, readying].some((part) => part.failed),
        ready: all.ready && yours.ready && !waiting.loading,
        exact: all.exact && yours.exact,
        all: all.stages,
        yours: yours.stages,
        held: held.matched,
        waiting: waiting.rows,
        faces: { applied: namesOf(applied.rows), call: namesOf(call.rows), offer: namesOf(offer.rows), readying: namesOf(readying.rows) },
      }}
    />
  );
}

const waitsForYou = (row: ApplicationRow) => row.withPerson || row.nextAction?.by === "owner";
const tally = (rows: readonly ApplicationRow[]) => rows.reduce<Record<string, number>>((out, row) => ({ ...out, [row.stage]: (out[row.stage] ?? 0) + 1 }), {});

/** Before a company screens by rules there is no searchable list: the newest of each stage, counted here. */
function Listed(props: HomeProps) {
  const { companyId } = useCompany();
  const rows = useQuery(api.applications.list, { companyId });
  const people = useMemo((): People => {
    const open = (rows ?? []).filter((row) => !row.closure && row.stage !== "closed" && row.stage !== "withdrawn");
    const mine = open.filter(waitsForYou).sort((a, b) => (a.nextAction?.dueAt ?? a.appliedAt) - (b.nextAction?.dueAt ?? b.appliedAt));
    const early = (row: ApplicationRow) => EARLY_STEPS.includes(row.stage);
    const all = tally(open);
    return {
      ready: rows !== undefined,
      exact: Object.values(all).every((count) => count < 200),
      all,
      yours: tally(mine),
      held: 0,
      waiting: mine.slice(0, 3).map((row) => ({ ...row, bounced: row.contact.bounced })),
      faces: {
        applied: namesOf(open.filter((row) => early(row) && !waitsForYou(row))),
        call: namesOf(mine.filter(early)),
        offer: namesOf(open.filter((row) => row.stage === "offer_sent" || row.stage === "accepted")),
        readying: namesOf(open.filter((row) => row.stage === "onboarding_handoff")),
      },
    };
  }, [rows]);
  return <Front {...props} people={people} />;
}

function Front({ notice, create, people }: HomeProps & { people: People }) {
  const { companyId, role } = useCompany();
  const manager = role !== "office";
  const hiring = useQuery(api.hiringNeeds.list, { companyId });
  const overview = useQuery(api.recruiter.overview, { companyId });
  const requests = useQuery(api.recruiter.staffingRequests, { companyId });
  const rules = useQuery(api.hiringPath.company, { companyId });
  const findings = useQuery(api.recruiterFindings.list, { companyId });
  if (people.failed) return <LoadProblem card title="Your applicants couldn’t be counted.">Nobody was lost. Try again.</LoadProblem>;
  if (!people.ready || !hiring || !overview || !findings) return <Waiting />;

  const line = lineOf(people.all, people.yours);
  const waiting = line.yours + line.offeredYours + line.startingYours;
  const roles = hiring.filter((need) => need.status === "open");
  const only = roles.length === 1 ? roles[0] : null;
  // A role counts someone as hired from the day they say yes. Whoever is still getting ready is at that stop, not at this one.
  const working = Math.max(0, hiring.reduce((total, need) => total + need.hired, 0) - line.starting);
  const anyone = line.applied + line.yours + line.offered + line.starting + working > 0;
  const urgent = requests?.find((row) => row.kind === "urgent_hire") ?? null;
  // Written and waiting for a person's press: said here, or "nobody is waiting" would hide it.
  const unsent = findings.open.filter((row) => row.status === "ready").length;
  const broken = overview.inbox.some((box) => box.status === "expired" || box.status === "error");

  const stops: Stop[] = [
    { key: "applied", name: "Applied", count: line.applied, atLeast: !people.exact, detail: line.applied ? "Recruiter is on it" : "nobody new", names: people.faces.applied, href: filterHref(APPLIED) },
    { key: "call", name: "Your call", count: line.yours, atLeast: !people.exact, detail: line.yours ? "waiting on you" : "nothing waiting", yours: line.yours > 0, names: people.faces.call, href: filterHref(CALL) },
    { key: "offered", name: "Offered", count: line.offered, atLeast: !people.exact, detail: line.offeredYours ? `${line.offeredYours} need${line.offeredYours === 1 ? "s" : ""} you` : line.offered ? "waiting for a yes" : "nobody now", yours: line.offeredYours > 0, names: people.faces.offer, href: filterHref(OFFER) },
    { key: "ready", name: "Getting ready", count: line.starting, atLeast: !people.exact, detail: line.startingYours ? `${line.startingYours} need${line.startingYours === 1 ? "s" : ""} you` : line.starting ? "doing their steps" : "nobody now", yours: line.startingYours > 0, names: people.faces.readying, href: filterHref(READYING) },
    { key: "working", name: "Working", count: working, detail: working ? "hired so far" : "nobody yet", names: [], href: "/app/cleaners" },
  ];

  const needs = people.waiting.map((row): Need => {
    const need = needOf({ ...row, standing: row.standing ?? null });
    return { key: row.applicationId, name: row.name ?? "?", title: need.title, detail: need.detail, press: need.act, href: `${ROOT}/applicants?open=${row.applicationId}` };
  });
  // A gap on the schedule comes before the line of applicants.
  if (urgent) needs.unshift({ key: "urgent", name: "Dispatch", icon: SirenIcon, title: urgent.title, detail: urgent.what ?? "Asked for by Dispatch", press: "Look", href: `${ROOT}/staffing?task=${urgent.taskId}` });
  // Messages to send take a free place of the two, or else the press under the box that writes.
  const sendFirst = unsent > 0 && needs.length < 2;
  if (sendFirst) needs.push({ key: "unsent", name: "Messages", icon: Mail, title: unsent === 1 ? "A message is ready to send" : `${unsent} messages are ready to send`, detail: "Recruiter wrote them. Nothing goes until you press", press: "Read", href: `${OPERATIONS}#findings-ready` });
  const seen = needs.slice(0, 2).filter((need) => people.waiting.some((row) => row.applicationId === need.key)).length;

  return (
    <AgentHome
      testId="recruiter-home"
      title={!anyone ? "Who are you hiring next?" : waiting === 0 ? (unsent ? (unsent === 1 ? "1 message is ready to send." : `${unsent} messages are ready to send.`) : "Nobody is waiting on you.") : waitingOnYou(waiting, "person", "people", !people.exact)}
      primary={
        <>
          <RoundPress icon={Search} label="Find an applicant" href={`${ROOT}/applicants?find=1`} />
          {manager ? (
            <Button variant="outline" size="lg" render={<Link href={`${ROOT}/applicants?add=1`} aria-label="Add applicants" />}>
              <UserPlusIcon aria-hidden /> <span className="@max-lg/main:sr-only">Add applicants</span>
            </Button>
          ) : null}
        </>
      }
      items={manager ? [{ label: "Create application", hint: "A form of your own for a role.", onSelect: create }] : []}
      notice={
        broken || !overview.inboxConnected ? (
          <HomeNotice href={`${ROOT}/playbook#inbox`} press={broken ? "Fix it" : "Connect one"}>
            {broken ? "A hiring inbox can’t be read, so new mail may be missing." : "No hiring inbox is connected, so applications sent by email aren’t seen."}
          </HomeNotice>
        ) : null
      }
      caption={only ? only.title : roles.length ? `${roles.length} roles` : "Where everyone is"}
      started={anyone}
      start={
        manager
          ? [
              { icon: BroomIcon, title: hiring.length ? "Look at your roles" : "Add the role", detail: "What the work is, where and when", href: `${ROOT}/playbook#roles` },
              { icon: FileText, title: "Create application", detail: "The questions people answer", onPress: create },
              { icon: UserPlusIcon, title: "Bring people in", detail: "One by one, or from a file", href: `${ROOT}/applicants?import=new` },
            ]
          : []
      }
      stops={stops}
      needs={needs}
      more={{ count: waiting - seen, href: filterHref(YOURS, "due") }}
      suggestions={[
        { label: "Who to see first", prompt: "Which applicants need me first, and why? Don’t contact anyone." },
        unsent && !sendFirst ? { label: unsent === 1 ? "1 message is ready to send" : `${unsent} messages are ready to send`, href: `${OPERATIONS}#findings-ready` } : { label: "Everything to do and send", href: OPERATIONS },
      ]}
      ways={[
        people.held || rules?.screening.on ? { icon: PauseCircleIcon, title: `${people.held.toLocaleString("en-US")} on hold`, href: HOLD_LIST } : { icon: Users, title: "Everyone", href: `${ROOT}/applicants` },
        { icon: BroomIcon, title: only ? "The role" : roles.length ? `${roles.length} roles` : "Roles", href: only ? `${ROOT}/playbook?role=${only._id}#roles` : `${ROOT}/playbook#roles` },
      ]}
    >
      {notice}
      {people.short ? <LoadProblem title="Not everyone could be counted.">Somebody may be missing below, and a number may be too low.</LoadProblem> : null}
      {anyone ? null : <RecruiterHomeCard applicants={0} />}
    </AgentHome>
  );
}

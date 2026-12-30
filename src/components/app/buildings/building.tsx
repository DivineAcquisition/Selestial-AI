"use client";

/**
 * One building (docs/commercial/04-pages.md): the shift that matters most now, step by step, then what else is moving here and a
 * door to every part. Each part keeps its own address (`?part=`), and one shift is `?part=shifts&shift=<visit>`.
 */
import { useQuery } from "convex/react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { Box, H2, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { CameraIcon, Check, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { and, buildingSays, clock, firstName, needsPerson, night, plural, type Story } from "@/lib/app/building-words";
import { visitWhen } from "@/lib/app/client-words";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Checks, dueVisits } from "./checks";
import { Contract } from "./contract";
import { closedDays, Details, Happened } from "./details";
import { Doors, fillHref, isPart, partHref } from "./doors";
import { shiftToShow } from "./front";
import { GettingIn } from "./getting-in";
import { Agent, HAIR, Headline, Row, Tell, type Seat } from "./look";
import { OtherShift } from "./other";
import { People } from "./people";
import { ShiftWork, useShift } from "./shift";
import { Fill, Shifts } from "./shifts";
import { BACK, SiteHead, type Site, type SiteShift } from "./site";
import { CrewPage } from "./team";
import { Tasks } from "./tasks";

export const seatsOf = (shift: SiteShift): Seat[] => shift.crew.map((row) => ({ name: row.name, stage: row.stage }));
/** A shift as the lines that aren't its own box read it. */
export const asWeek = (shift: SiteShift) => ({ ...shift, people: shift.crew.map((row) => ({ cleanerId: row.cleanerId, name: row.name, stage: row.stage })) });
/** Shifts still ahead or under way, soonest first. */
export const aheadOf = (shifts: readonly SiteShift[], now: number) => shifts.filter((shift) => shift.status !== "completed" && (shift.endsAt > now || shift.status === "in_progress"));

export function BuildingPage({ site: given }: { site: Omit<Site, "waiting" | "now"> }) {
  const { companyId, supervisor } = useCompany();
  const params = useSearchParams();
  const { view, place } = given;
  const now = useNow();
  const checks = useStableQuery(api.commercialInspections.forProperty, now ? { companyId, propertyId: place.propertyId as Id<"properties">, asOf: now } : "skip");
  const scope = useQuery(api.commercialContracts.forSetup, view.contract ? { companyId, setupId: view.contract.setupId } : "skip");
  const ahead = aheadOf(view.shifts, now);
  const due = dueVisits(checks);
  // Only what this person may decide: a Supervisor reads the contract as the office does.
  const owed = scope && scope.role !== "office" ? scope.owed.filter((row) => row.siteKey === view.contract!.siteKey && row.state === "needs_decision").length + scope.changes.filter((row) => row.siteKey === view.contract!.siteKey && row.state === "proposed" && scope.role === "owner").length : 0;
  const site: Site = { ...given, now, waiting: { shifts: given.mayDecide ? ahead.filter((shift) => needsPerson(shift.state)).length : 0, checks: checks?.allowed && checks.canManage ? due.length : 0, work: given.mayDecide && view.contract ? owed + closedDays(given.client?.detail).length : 0 } };
  const asked = params.get("part");
  const part = isPart(asked) ? asked : null;
  const shiftId = params.get("shift");
  if (part === "shifts") {
    const shift = shiftId ? view.shifts.find((row) => row.jobId === shiftId) : undefined;
    return shift ? <Fill key={shift.jobId} site={site} shift={shift} /> : <Shifts site={site} />;
  }
  if (part === "crew") return <CrewPage site={site} />;
  if (part === "work") return <Tasks site={site} contract={scope} />;
  if (part === "access") return <GettingIn site={site} />;
  if (part === "checks") return <Checks site={site} checks={checks} />;
  if (part === "contract") return <Contract site={site} />;
  if (part === "client") return <People site={site} />;
  if (part === "details") return <Details site={site} />;
  if (part === "history") return <Happened site={site} />;
  return <Home site={site} ahead={ahead} due={due} supervisor={Boolean(supervisor)} />;
}

function Home({ site, ahead, due, supervisor }: { site: Site; ahead: SiteShift[]; due: ReturnType<typeof dueVisits>; supervisor: boolean }) {
  const { view, place, now, mayDecide } = site;
  const best = shiftToShow(ahead);
  // The shift a person was just acting on stays while its answer comes in, unless another one needs them.
  const [held, setHeld] = useState<string | null>(null);
  const kept = held ? ahead.find((shift) => shift.jobId === held) : undefined;
  const shift = best && needsPerson(best.state) ? best : (kept ?? best);
  if (shift && (needsPerson(shift.state) || shift.state === "waiting") && held !== shift.jobId) setHeld(shift.jobId);
  const { story } = useShift(shift?.jobId ?? null);
  const needing = mayDecide ? ahead.filter((row) => needsPerson(row.state)).length : 0;
  const others = [...ahead].filter((row) => row.jobId !== shift?.jobId);
  const next = shiftToShow(others);
  const checked = due[0];
  // With nothing to do here, the two shifts after this one; otherwise the one that is moving, and Quality's.
  const quiet = shift && !needsPerson(shift.state) && shift.state !== "waiting" && !checked;
  const second = quiet ? others.filter((row) => row.jobId !== next?.jobId)[0] : undefined;
  const line = (row: SiteShift) => <OtherShift key={row.jobId} shift={asWeek(row)} place={place} timezone={view.timezone} now={now} mayDecide={mayDecide} />;
  const flags = shift ? flagsOf(shift) : [];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <SiteHead press site={site} back={BACK} />
      {site.note}
      <Headline>{shift && !story ? "One moment." : buildingSays(story ?? null, now, needing)}</Headline>
      {shift ? (
        <ShiftWork key={shift.jobId} big jobId={shift.jobId} people={seatsOf(shift)} mayDecide={mayDecide} fillHref={fillHref(place, shift.jobId)} />
      ) : (
        <Box trace className="flex flex-wrap items-center gap-x-5 gap-y-4">
          <Agent className="size-12" tone="clear" />
          <div className="min-w-0 flex-1 basis-52">
            <H2>Nothing booked in the next two weeks</H2>
            <Small>Dispatch finds a crew once a visit is booked.</Small>
          </div>
          {site.client?.onBook ? (
            <Button variant="primary" size="lg" onClick={site.client.onBook}>
              <Plus aria-hidden />
              Book a visit
            </Button>
          ) : null}
        </Box>
      )}
      {flags.length ? <Small className="px-1">{flags.join(" ")}</Small> : null}
      {story?.state === "under_way" || story?.state === "done" ? <Tonight story={story} jobId={shift!.jobId} photos={!supervisor} /> : null}
      {next || checked || story?.recruiter ? (
        <div className="grid gap-3 @2xl/main:grid-cols-2">
          {story?.recruiter ? <Row picture={<Agent agent="recruiter" tone="wait" className="size-10" />} title="Recruiter is looking for someone" detail="Dispatch passed it on" href={supervisor ? undefined : "/app/agents/recruiter"} /> : null}
          {next ? line(next) : null}
          {second ? line(second) : null}
          {checked ? <Row href={partHref(place, "checks")} picture={<Agent agent="quality" tone="you" className="size-10" />} title={`${visitWhen(checked.startsAt, now, view.timezone).split(",")[0]}’s visit is ready to check`} detail="Due by your standard" /> : null}
        </div>
      ) : null}
      <Doors place={place} waiting={site.waiting} />
      <Tell about={[{ table: "properties", id: place.propertyId }]} chips={chips(story)} />
    </div>
  );
}

function chips(story: Story | null | undefined): string[] {
  const pick = story?.picks[0]?.name;
  if (pick) return [`Why ${firstName(pick)}?`, `What if ${firstName(pick)} says no?`];
  const waiting = story?.asked.filter((row) => row.state === "waiting").map((row) => firstName(row.name)) ?? [];
  if (waiting.length) return [`What if ${and(waiting)} ${waiting.length === 1 ? "says" : "say"} no?`, "Who else knows this building?"];
  if (story?.state === "yours") return ["Who was closest?", "What if we start later?"];
  if (story?.state === "under_way") return ["When will they finish?", "How has this building been?"];
  return ["Who is coming this week?", "How has this building been?"];
}

/** What is wrong with a booked shift beyond who is on it. */
export const flagsOf = (shift: SiteShift): string[] => [shift.closed ? `The building is closed then: ${shift.closed}.` : null, shift.outside, shift.alertedAt ? "Your team was told this shift is still short." : null].filter((words): words is string => Boolean(words));

/** The night itself: each task as it is done, and the photos the crew adds. */
function Tonight({ story, jobId, photos: showPhotos }: { story: Story; jobId: Id<"jobs">; photos: boolean }) {
  const { companyId } = useCompany();
  const now = useNow();
  const photos = useStableQuery(api.dispatchViews.jobPhotos, showPhotos && story.tonight.photos > 0 && now ? { companyId, jobId, asOf: now } : "skip");
  const { tasks } = story.tonight;
  if (!tasks.length && !story.tonight.photos) return null;
  const when = night(story.startsAt, now, story.timezone);
  return (
    <div className="grid items-start gap-5 @3xl/main:grid-cols-2">
      {tasks.length ? (
        <Box label="Tasks" className="grid gap-1">
          <H2>
            {plural(tasks.length, "task")} {when === "tonight" || when === "today" ? when : ""}
          </H2>
          <ul>
            {tasks.map((task, i) => (
              <li key={`${task.label}-${i}`} className={cn("flex items-center gap-3 py-2.5", HAIR)}>
                <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full", task.done ? "bg-brand-500 text-white" : "border-2 border-[#d3c5fb] dark:border-brand-500/50")}>
                  {task.done ? <Check className="size-3.5" strokeWidth={3} /> : null}
                </span>
                <span className={cn("min-w-0 flex-1 text-[0.95rem] font-medium", task.done ? "text-muted-foreground" : "text-strong")}>
                  {task.label}
                  <span className="sr-only">{task.done ? ", done" : ", not done yet"}</span>
                </span>
                {task.done && task.at ? <span className="text-sm text-muted-foreground tabular-nums">{clock(task.at, story.timezone)}</span> : null}
              </li>
            ))}
          </ul>
        </Box>
      ) : null}
      {photos?.length ? (
        <Box label="Photos" className="grid gap-3">
          <H2>{plural(photos.length, "photo")}</H2>
          <PhotoGrid photos={photos} />
        </Box>
      ) : null}
    </div>
  );
}

type Photo = { evidenceId: string; url: string | null; held: string | null; kind: string; item: string | null; by: string };
export function PhotoGrid({ photos }: { photos: readonly Photo[] }) {
  return (
    <ul className="grid grid-cols-2 gap-3">
      {photos.map((photo) => {
        const name = `${photo.item ?? "The visit"}, ${photo.kind}`;
        return (
          <li key={photo.evidenceId} className="grid gap-1.5 text-sm font-medium text-strong">
            {photo.url ? (
              <a href={photo.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                {/* eslint-disable-next-line @next/next/no-img-element -- a signed address that stops working within the hour */}
                <img src={photo.url} alt={`${name}, by ${photo.by}`} className="aspect-4/3 w-full object-cover" />
              </a>
            ) : (
              <span className="grid aspect-4/3 place-items-center rounded-2xl bg-brand-500/[.08] p-3 text-center text-xs font-normal text-muted-foreground dark:bg-brand-500/20">
                <CameraIcon aria-hidden className="size-7 text-brand-300" />
                {photo.held}
              </span>
            )}
            {name}
          </li>
        );
      })}
    </ul>
  );
}

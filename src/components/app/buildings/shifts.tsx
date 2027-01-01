"use client";

/**
 * A building's shifts: what is coming, each with who said yes and whose turn it is, then what is done, the days it is closed and
 * how Dispatch works here. One shift opens to everything that happened on it and everyone who could take what is still open.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { RoundPress, Who } from "@/components/app/agreements/look";
import { Box, Day, H2, Pills, Small } from "@/components/app/clients/look";
import { canManage, useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError, useRun } from "@/components/app/form";
import { ChevronRight, Plus, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { usd } from "@/lib/app/agreement-words";
import { and, clock, few, firstName, hours, needsPerson, night, plural, shiftSays, upper, whyLine, whyNot, type Found } from "@/lib/app/building-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { aheadOf, asWeek, flagsOf, seatsOf } from "./building";
import { fillHref } from "./doors";
import { AgentLine, Agent, Crew, HAIR, Row, Trail } from "./look";
import { CantCome, CloseDays, DispatchMay, MAY } from "./panels";
import { Presses, trailOf, useAsk, useShift } from "./shift";
import { column, Named, PartPage, Section, two, type Site, type SiteShift } from "./site";

const names = (shift: SiteShift, stage: "yes" | "asked") => shift.crew.filter((row) => (row.stage === "offered") === (stage === "asked")).map((row) => firstName(row.name));

/** One shift in words, for its own row. */
function rowWords(shift: SiteShift, site: Site): { title: string; detail: string; working: boolean } {
  const zone = site.view.timezone;
  const time = hours(shift, zone);
  const pick = shift.picks[0]?.name;
  const asked = names(shift, "asked");
  const until = shift.until ? `${asked.length === 1 ? `${asked[0]} has` : "They have"} until ${clock(shift.until, zone)}` : time;
  switch (shift.state) {
    case "needs_yes":
      return { title: pick ? `${firstName(pick)} can take it` : "Dispatch has a question", detail: site.mayDecide ? "Needs your yes" : "With an Owner or Manager", working: true };
    case "yours":
      return { title: "Needs someone", detail: site.mayDecide ? "It’s yours to fill" : "With an Owner or Manager", working: true };
    case "waiting":
      return { title: `Asked ${few(asked)}`, detail: until, working: true };
    case "looking":
      return { title: "Dispatch is filling it", detail: time, working: true };
    case "later":
      return { title: "Not asked for yet", detail: time, working: false };
    case "under_way":
      return { title: "The crew is in", detail: time, working: false };
    case "done":
      return { title: shift.reviewedAt ? "Done and reviewed" : "Done, not reviewed yet", detail: time, working: false };
    case "covered":
      return { title: "Covered", detail: time, working: false };
  }
}

function headline(ahead: readonly SiteShift[], mayDecide: boolean, now: number, zone: string): string {
  const need = ahead.filter((row) => needsPerson(row.state));
  if (need.length) return need.length > 1 ? `${need.length} shifts need ${mayDecide ? "you" : "someone"}.` : need[0]!.state === "needs_yes" ? "Dispatch needs one yes." : `${upper(night(need[0]!.startsAt, now, zone))} needs someone.`;
  if (!ahead.length) return "Nothing booked here.";
  const waiting = ahead.filter((row) => row.state === "waiting");
  if (waiting.length) return waiting.length === 1 ? `Waiting on ${few(names(waiting[0]!, "asked"))}.` : `${waiting.length} shifts are waiting on an answer.`;
  return `${plural(ahead.length, "shift")} ahead.`;
}

const FIRST = 7;
export function Shifts({ site }: { site: Site }) {
  const { view, client, now, mayDecide } = site;
  const open = useDetail();
  const [tab, setTab] = useState<"ahead" | "done">("ahead");
  const [all, setAll] = useState(false);
  const [closing, setClosing] = useState(false);
  const ahead = aheadOf(view.shifts, now);
  const shown = all ? ahead : ahead.slice(0, FIRST);
  // The building's own last day, then every earlier visit on its record. A Supervisor has the first of these.
  const over = view.shifts.filter((shift) => !ahead.includes(shift)).sort((a, b) => b.startsAt - a.startsAt);
  const past = client?.detail.history ?? [];
  const first = ahead.find((row) => needsPerson(row.state)) ?? ahead.find((row) => row.state === "waiting");
  return (
    <PartPage
      site={site}
      at="shifts"
      title={headline(ahead, mayDecide, now, view.timezone)}
      actions={
        client?.onBook ? (
          <Button size="lg" variant="outline" onClick={client.onBook}>
            <Plus aria-hidden />
            Book a visit
          </Button>
        ) : undefined
      }
      tell={{ chips: ["Who is coming this week?", "Keep the same crew all month"] }}
    >
      <div className={two}>
        <div className={column}>
          <Pills label="Shifts" at={tab} onPick={setTab} items={[{ id: "ahead", label: "Coming up", count: ahead.length }, { id: "done", label: "Done" }]} />
          {view.timezone !== view.companyTimezone ? <Small className="px-1">Times are on the building’s clock.</Small> : null}
          {tab === "ahead" ? (
            ahead.length ? (
              <>
                <ul aria-label="Coming up" className="grid gap-3">
                  {shown.map((shift) => {
                    const words = rowWords(shift, site);
                    const flags = flagsOf(shift);
                    const need = needsPerson(shift.state) && mayDecide;
                    return (
                      <li key={shift.jobId}>
                        <Row
                          href={fillHref(site.place, shift.jobId)}
                          trace={shift === first}
                          className="py-3.5"
                          picture={<Day at={shift.startsAt} timezone={view.timezone} lit={shift === first} />}
                          title={words.title}
                          detail={
                            <>
                              <span className="flex items-center gap-1.5">
                                {words.working ? <Agent className="size-4.5" /> : null}
                                {words.detail}
                              </span>
                              {flags.map((flag) => (
                                <span key={flag} className="mt-0.5 block font-medium text-strong">
                                  {flag}
                                </span>
                              ))}
                            </>
                          }
                          right={
                            <span className="flex shrink-0 items-center gap-3">
                              <Crew people={asWeek(shift).people} open={shift.state === "later" ? 0 : shift.open} offersOut={shift.offersOut} />
                              {need ? <span aria-hidden className={cn("max-sm:hidden", buttonClasses({ variant: "primary" }))}>Open it</span> : null}
                              <ChevronRight aria-hidden className={cn("size-4 text-brand-300", need && "sm:hidden")} />
                            </span>
                          }
                        />
                      </li>
                    );
                  })}
                </ul>
                {ahead.length > shown.length ? (
                  <Button variant="ghost" className="justify-self-start pointer-coarse:h-11" onClick={() => setAll(true)}>
                    Show {ahead.length - shown.length} more
                  </Button>
                ) : null}
              </>
            ) : (
              <Box>
                <Small>No shift in the next two weeks.</Small>
              </Box>
            )
          ) : client ? (
            past.length ? (
              <ul aria-label="Done" className="grid gap-3">
                {past.map((visit) => (
                  <li key={visit.id}>
                    <Row onPress={() => open({ kind: "job", id: visit.id })} className="py-3.5" picture={<Day at={visit.startsAt} timezone={view.timezone} />} title={visit.outcome} detail={[hours(visit, view.timezone), visit.crew.length ? and(visit.crew.map(firstName)) : null].filter(Boolean).join(", ")} right={<Crew people={visit.crew.map((name) => ({ name, stage: "completed" }))} open={0} offersOut={0} />} />
                  </li>
                ))}
              </ul>
            ) : (
              <Box>
                <Small>No visits yet.</Small>
              </Box>
            )
          ) : over.length ? (
            <ul aria-label="Done" className="grid gap-3">
              {over.map((shift) => (
                <li key={shift.jobId}>
                  <Row href={fillHref(site.place, shift.jobId)} className="py-3.5" picture={<Day at={shift.startsAt} timezone={view.timezone} />} title={rowWords(shift, site).title} detail={rowWords(shift, site).detail} right={<Crew people={seatsOf(shift)} open={0} offersOut={0} />} />
                </li>
              ))}
            </ul>
          ) : (
            <Box>
              <Small>Nothing finished in the last day.</Small>
            </Box>
          )}
        </div>
        <div className={column}>
          <Closed site={site} onAdd={() => setClosing(true)} />
          <Section failed="How Dispatch works didn’t load.">
            <HowDispatchWorks site={site} />
          </Section>
        </div>
      </div>
      <CloseDays open={closing} site={site} onClose={() => setClosing(false)} />
    </PartPage>
  );
}

const at = (date: string) => Date.parse(`${date}T12:00:00Z`);
const dayWords = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(at(date)));
function Closed({ site, onAdd }: { site: Site; onAdd: () => void }) {
  const { companyId } = useCompany();
  const { view, mayDecide } = site;
  const save = useMutation(api.commercialFacilities.save);
  const { busy, error, run } = useRun();
  return (
    <Named
      title="Closed days"
      action={
        mayDecide ? (
          <Button variant="ghost" size="sm" className="pointer-coarse:h-11" aria-label="Add a closed day" onClick={onAdd}>
            <Plus aria-hidden />
            Add
          </Button>
        ) : undefined
      }
    >
      {view.closures.length ? (
        <ul className="grid gap-3">
          {view.closures.map((row) => {
            const booked = view.shifts.filter((shift) => shift.closed === row.reason && shift.status === "scheduled").length;
            return (
              <li key={`${row.from}-${row.reason}`} className="flex items-center gap-3.5">
                <Day at={at(row.from)} timezone="UTC" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold tracking-[-0.02em] text-strong">{row.reason}</p>
                  <Small>{[row.from === row.to ? null : `Until ${dayWords(row.to)}`, booked ? `${plural(booked, "visit")} still booked` : "No visit is booked"].filter(Boolean).join(". ")}</Small>
                </div>
                {mayDecide ? <RoundPress icon={X} label={`Remove the closed day for ${row.reason}`} disabled={busy} onPress={() => void run(() => save({ companyId, propertyId: site.place.propertyId as Id<"properties">, revision: view.revision, closures: view.closures.filter((item) => item !== row) }))} /> : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <Small>None. No visit is booked on a day you add here.</Small>
      )}
      <FormError message={error} />
    </Named>
  );
}

function HowDispatchWorks({ site }: { site: Site }) {
  const { companyId, role, supervisor } = useCompany();
  const manage = canManage(role) && !supervisor;
  const data = useQuery(api.permissions.list, manage ? { companyId } : "skip");
  const [open, setOpen] = useState(false);
  const { view } = site;
  const actions = data?.actions.filter((row) => row.agent === "dispatch") ?? [];
  const paused = data?.pausedAgents.includes("dispatch");
  const level = (key: string) => actions.find((row) => row.key === key)?.level;
  const lines: [string, string][] = [
    ...MAY.slice(0, 2).flatMap((row): [string, string][] => {
      const now = level(row.key);
      return now ? [[row.title, now === "propose" ? "Asks you first" : now === "off" ? "Off" : now === "execute" ? "By itself" : "By itself, and tells you"]] : [];
    }),
    [view.supervisor ? `Tells ${firstName(view.supervisor.name)} if it’s short` : "Tells the Owner if it’s short", `${plural(view.alertHours, "hour")} before`],
  ];
  return (
    <Named title="How Dispatch works">
      {paused ? <Small>Dispatch is paused, so it asks nobody.</Small> : null}
      <ul>
        {lines.map(([label, words]) => (
          <li key={label} className={cn("flex items-center justify-between gap-3 py-2.5 text-sm", HAIR)}>
            <span className="font-medium text-strong">{label}</span>
            <span className="text-right text-muted-foreground">{words}</span>
          </li>
        ))}
      </ul>
      {role === "owner" && !supervisor && actions.length ? (
        <Button variant="ghost" size="sm" className="-ml-3 justify-self-start pointer-coarse:h-11" onClick={() => setOpen(true)}>
          Change what it may do
        </Button>
      ) : null}
      <DispatchMay open={open} actions={actions} onClose={() => setOpen(false)} />
    </Named>
  );
}

// ── One shift ────────────────────────────────────────────────────────────────────────────────────

function fillTitle(line: string, story: ReturnType<typeof useShift>["story"], now: number): string {
  if (!story) return "One moment.";
  const pick = story.picks[0]?.name;
  if (story.state === "needs_yes" && pick) return `Dispatch picked ${firstName(pick)}.`;
  if (story.state === "waiting") return `Waiting on ${few(story.asked.filter((row) => row.state === "waiting").map((row) => firstName(row.name)))}.`;
  if (story.state === "yours") return story.asked.some((row) => row.state === "no" || row.state === "no_answer") ? `Nobody can take ${night(story.startsAt, now, story.timezone)}.` : `${upper(night(story.startsAt, now, story.timezone))} needs someone.`;
  if (story.state === "looking") return `Dispatch is filling ${night(story.startsAt, now, story.timezone)}.`;
  if (story.state === "later") return story.opensAt ? `Dispatch starts ${night(story.opensAt, now, story.timezone)}.` : "Not asked for yet.";
  if (story.state === "under_way") return "The crew is in.";
  return `${line}.`;
}

export function Fill({ site, shift }: { site: Site; shift: SiteShift }) {
  const { supervisor } = useCompany();
  const { view, now, mayDecide } = site;
  const { story, found } = useShift(shift.jobId);
  const open = useDetail();
  const [out, setOut] = useState(false);
  const line = story ? shiftSays(story, now, mayDecide) : null;
  const pick = story?.state === "needs_yes" ? story.picks[0] : undefined;
  const others = found?.candidates.filter((row) => row.cleanerId !== pick?.cleanerId) ?? [];
  const canLose = mayDecide && shift.status === "scheduled" && shift.startsAt > now && shift.crew.some((row) => row.stage === "accepted");
  const items = story ? trailOf(story, { now, mayDecide, found }) : [];
  const flags = flagsOf(shift);
  const yes = names(shift, "yes");
  const cannot = found?.unavailable ?? [];
  const rest = found ? Math.max(0, found.checked - found.candidates.length - cannot.length - shift.crew.length) : 0;
  const long = shift.crew.filter((row) => row.hours);
  return (
    <PartPage site={site} at="shifts" title={fillTitle(line?.title ?? "", story, now)} tell={{ chips: pick?.name ? [`Why ${firstName(pick.name)}?`, "Who else knows this building?"] : ["Who else knows this building?", "What happened on this shift?"] }}>
      <div className={two}>
        <div className={column}>
          {story && line ? (
            <Box trace label={line.title} className="grid gap-5">
              <AgentLine {...line} title={pick?.name ? `${firstName(pick.name)} can take it` : line.title} as="h2" />
              {items.length ? <Trail items={items} /> : <Small>{story.state === "later" ? "Dispatch asks nobody until then. You can ask someone now." : "Nobody has been asked yet."}</Small>}
              {story.question ? (
                <details className="group text-sm text-muted-foreground">
                  <summary className="cursor-pointer font-medium text-strong underline-offset-4 hover:underline">What Dispatch wrote</summary>
                  <p className="mt-2 leading-relaxed">{story.question}</p>
                </details>
              ) : null}
              <Presses jobId={shift.jobId} story={story} found={found} mayDecide={mayDecide} fillHref={fillHref(site.place, shift.jobId)} only />
            </Box>
          ) : (
            <Skeleton className="h-64 rounded-3xl" />
          )}
          {mayDecide && found && shift.open > 0 ? <AskList jobId={shift.jobId} rows={others} pick={Boolean(pick)} none={found.candidates.length === 0} /> : null}
        </div>
        <div className={column}>
          <Box label="The shift" className="grid gap-4">
            <div className="flex items-center gap-4">
              <Day at={shift.startsAt} timezone={view.timezone} lit />
              <div className="min-w-0 flex-1">
                <H2>{hours(shift, view.timezone)}</H2>
                <Small>{yes.length ? `${few(yes)} said yes` : "Nobody has said yes"}</Small>
              </div>
              <Crew people={seatsOf(shift)} open={shift.open} offersOut={shift.offersOut} size="size-11" />
            </div>
            {[...flags, ...long.map((row) => `${firstName(row.name)}: ${row.hours}`)].map((words) => (
              <p key={words} className="text-sm font-medium text-strong">
                {words}
              </p>
            ))}
            {!supervisor || canLose ? (
              <div className="flex flex-wrap gap-2">
                {supervisor ? null : (
                  <Button variant="outline" className="flex-1 pointer-coarse:h-11" onClick={() => open({ kind: "job", id: shift.jobId })}>
                    Open the visit
                  </Button>
                )}
                {canLose ? (
                  <Button variant="ghost" className="pointer-coarse:h-11" onClick={() => setOut(true)}>
                    {yes.length === 1 ? `${yes[0]} can’t come` : "Someone can’t come"}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </Box>
          {shift.open > 0 && (cannot.length || rest) ? (
            <Named title="Checked, can’t take it">
              <ul>
                {cannot.map((row) => (
                  <li key={row.name} className={cn("flex items-center gap-3 py-2", HAIR)}>
                    <Who name={row.name} className="opacity-60" />
                    <span className="min-w-0">
                      <span className="block text-[0.95rem] font-semibold tracking-[-0.02em] text-strong">{row.name}</span>
                      <span className="block text-sm text-muted-foreground">{whyNot(row.reason)}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {rest ? <Small>{cannot.length ? `And ${rest} more who can’t.` : `${plural(rest, "cleaner")} can’t go then.`}</Small> : null}
            </Named>
          ) : null}
        </div>
      </div>
      <CantCome shift={out ? shift : null} view={view} now={now} onClose={() => setOut(false)} />
    </PartPage>
  );
}

/** Everyone else who could take it, best first. One press asks; the shift stays open until they say yes. */
function AskList({ jobId, rows, pick, none }: { jobId: Id<"jobs">; rows: Found["candidates"]; pick: boolean; none: boolean }) {
  const { ask, busy, asking, said } = useAsk(jobId);
  if (!rows.length && !none) return null;
  return (
    <Named title={pick ? "Or ask someone else" : "Who could take it"}>
      {rows.length ? (
        <ul aria-label="Who could take it">
          {rows.map((row, i) => (
            <li key={row.cleanerId} className={cn("flex items-center gap-3 py-2.5", HAIR)}>
              <Who name={row.name} className="size-10" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold tracking-[-0.02em] text-strong">{row.name}</span>
                <span className="block text-sm leading-snug text-muted-foreground">{[whyLine(row), row.payCents !== null ? usd(row.payCents) : null].filter(Boolean).join(". ")}</span>
                {row.hours ? <span className="block text-sm font-medium text-strong">{upper(row.hours)}</span> : null}
              </span>
              <Button variant={i === 0 && !pick ? "primary" : "outline"} className="pointer-coarse:h-11" loading={asking === row.cleanerId} disabled={busy} aria-label={`Ask ${row.name}`} onClick={() => ask(row.cleanerId)}>
                Ask
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <Small>Nobody who is ready for work can take this shift.</Small>
      )}
      {rows.length ? <Small>The first yes gets it.</Small> : null}
      {said}
    </Named>
  );
}

"use client";

/**
 * One shift's work, from its own records: the steps so far, the one that waits for a person, and what comes after. A yes takes a
 * held press. For an Owner or Manager it approves Dispatch's own suggestion; where there is none, or for a Supervisor, it offers
 * the place, which runs every check again. Either way the shift stays open until the cleaner answers.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { useDetail } from "@/components/app/detail-panel";
import { useNow } from "@/components/app/use-now";
import { Box, Small } from "@/components/app/clients/look";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { usd } from "@/lib/app/agreement-words";
import { clock, few, firstName, needsPerson, night, plural, shiftSays, THEIR_YES, upper, why, whyLine, type Found, type Story } from "@/lib/app/building-words";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { AgentLine, Crew, Flow, pic, type Seat, type Stop, type TrailItem } from "./look";

/** A shift's story, and who could take what is still open on it. */
export function useShift(jobId: Id<"jobs"> | null) {
  const { companyId } = useCompany();
  const now = useNow();
  const story = useStableQuery(api.commercialFacilities.work, jobId && now ? { companyId, jobId, asOf: now } : "skip");
  const open = story ? story.open > 0 && story.state !== "under_way" && story.state !== "done" : false;
  const found = useQuery(api.commercialFacilities.replacements, jobId && now && open ? { companyId, jobId, asOf: now } : "skip");
  return { story, found: open ? found : null, now };
}

const lost = { drop: "is out", no_show: "didn’t come", delay: "is late", released: "is off it", undelivered: "wasn’t reached" } as const;

/** The steps of a shift, left to right. Only what a record says happened, and only what will really happen next. */
export function stopsOf(story: Story, { now, mayDecide, checked }: { now: number; mayDecide: boolean; checked: number | null }): Stop[] {
  const zone = story.timezone;
  const out = story.out[0];
  const gone: Stop[] = out ? [{ key: "out", picture: pic.not(out.name), label: `${firstName(out.name)} ${lost[out.cause]}`, at: "done" }] : [];
  const looked: Stop[] = checked ? [{ key: "checked", picture: pic.count(String(checked)), label: `${checked} checked`, at: "done" }] : [];
  const since = out ? out.at : 0;
  const no = story.asked.filter((row) => row.at >= since && (row.state === "no" || row.state === "no_answer")).map((row): Stop => ({ key: `no-${row.cleanerId}`, picture: pic.not(row.name), label: `${firstName(row.name)} ${row.state === "no" ? "said no" : "never answered"}`, at: "done" }));
  /** What one yes leaves: covered, or places still to fill. */
  const more = story.state === "needs_yes" ? story.open - story.offersOut - 1 : 0;
  const covered: Stop = { key: "covered", picture: pic.ahead, label: more > 0 ? `${more} more to fill` : "Covered", at: "next" };
  const turn = (words: string): Stop => ({ key: "you", picture: pic.yourYes, label: mayDecide ? `Your ${words}` : `Their ${words}`, at: "now" });

  if (story.state === "needs_yes") {
    const pick = story.picks[0]!;
    const picked: Stop[] = pick.name ? [{ key: "pick", picture: pic.person(pick.name), label: `Picked ${firstName(pick.name)}`, at: "done" }] : [];
    return [...[...gone, ...looked, ...no.slice(-1), ...picked].slice(-3), turn("yes"), covered];
  }
  if (story.state === "yours") return [...[...gone, ...looked].slice(-1), ...no.slice(-2), turn("call"), ...(no.length > 1 ? [] : [covered])];
  if (story.state === "waiting") {
    const asked = story.asked.filter((row) => row.state === "waiting");
    const by = asked.find((row) => row.by.kind === "person")?.by.name;
    const yes: Stop[] = by ? [{ key: "by", picture: pic.person(by), label: `${firstName(by)} said yes`, at: "done" }] : [];
    return [...[...gone, ...looked, ...yes].slice(-2), ...asked.slice(0, 2).map((row): Stop => ({ key: `asked-${row.cleanerId}`, picture: pic.asked(row.name), label: `Asked ${firstName(row.name)}`, under: `Until ${clock(row.until, zone)}`, at: "now" })), covered];
  }
  if (story.state === "looking") return [...gone, ...looked, { key: "looking", picture: pic.agent("dispatch"), label: "Looking", at: "now" }, covered];
  if (story.state === "later") return [{ key: "starts", picture: pic.agent("dispatch"), label: story.opensAt ? `Starts ${night(story.opensAt, now, zone)}` : "Starts later", at: "next" }, covered];
  const { arrived, tasks, finishedAt } = story.tonight;
  const did = tasks.filter((row) => row.done).length;
  if (story.state === "under_way" || story.state === "done") {
    const late = story.asked.filter((row) => row.state === "yes" && !arrived.some((one) => one.cleanerId === row.cleanerId));
    const people: Stop[] =
      arrived.length + late.length > 2
        ? [{ key: "in", picture: pic.count(`${arrived.length}/${arrived.length + late.length}`), label: "Are in", at: "done" }]
        : [...arrived.map((row): Stop => ({ key: row.cleanerId, picture: pic.person(row.name), label: `${firstName(row.name)}, ${clock(row.at, zone).replace(/ [AP]M$/, "")}`, at: "done" })), ...late.map((row): Stop => ({ key: row.cleanerId, picture: pic.asked(row.name), label: `${firstName(row.name)} isn’t in yet`, at: story.state === "done" ? "done" : "next" }))];
    const work: Stop[] = tasks.length ? [{ key: "tasks", picture: pic.count(`${did}/${tasks.length}`, story.state === "under_way"), label: "Tasks done", at: story.state === "done" ? "done" : "now" }] : [];
    const end: Stop = finishedAt ? { key: "end", picture: pic.done, label: `Finished, ${clock(finishedAt, zone)}`, at: "done" } : { key: "end", picture: story.state === "done" ? pic.done : pic.ahead, label: "Finished", at: story.state === "done" ? "done" : "next" };
    return story.state === "done" ? [...people, ...work, end] : [...people.filter((row) => row.at === "done"), ...work, ...people.filter((row) => row.at === "next"), end];
  }
  // Covered. While a drop is still news, how it was put right; otherwise what happens by itself from here.
  if (out) {
    const last = [...story.asked].reverse().find((row) => row.state === "yes" && row.at >= since);
    const by = last?.by.kind === "person" && last.by.name !== last.name ? last.by.name : null;
    return [...gone, ...(by ? [{ key: "by", picture: pic.person(by), label: `${firstName(by)} asked`, at: "done" } as Stop] : []), ...(last ? [{ key: "yes", picture: pic.person(last.name), label: `${firstName(last.name)} said yes`, at: "done" } as Stop] : []), { key: "covered", picture: pic.done, label: "Covered", at: "done" }];
  }
  const { remindsAt, quality } = story.next;
  const at = (key: string, when: number, label: string): Stop => ({ key, picture: pic.time(clock(when, zone).replace(/ [AP]M$/, "")), label, at: "next" });
  return [...(remindsAt ? [at("remind", remindsAt, "Reminds the crew")] : []), at("start", story.startsAt, "They check in"), at("finish", story.endsAt, "They finish"), ...(quality ? [{ key: "quality", picture: pic.agent("quality"), label: "Quality looks", at: "next" } as Stop] : [])];
}

/** The same steps as a list, with the time of each. */
export function trailOf(story: Story, { now, mayDecide, found }: { now: number; mayDecide: boolean; found: Found | null | undefined }): TrailItem[] {
  const zone = story.timezone;
  const today = night(now, now, zone) === "today" || night(now, now, zone) === "tonight";
  const time = (at: number) => (today && now - at < 20 * 3_600_000 && ["today", "tonight"].includes(night(at, now, zone)) ? clock(at, zone) : upper(night(at, now, zone)));
  const first = story.out.length ? Math.min(...story.out.map((row) => row.at)) : 0;
  const steps: (TrailItem & { when: number })[] = [
    ...story.out.map((row) => ({ key: `out-${row.cleanerId}`, when: row.at, text: `${firstName(row.name)} ${row.cause === "drop" ? "can’t come" : lost[row.cause]}`, detail: row.said ?? undefined })),
    ...story.asked.filter((row) => row.at >= first).flatMap((row) => [
      { key: `ask-${row.cleanerId}-${row.at}`, when: row.at, text: `Asked ${firstName(row.name)}`, detail: row.by.kind === "person" ? `${firstName(row.by.name)} said yes to it` : undefined },
      ...(row.state === "yes" || row.state === "no" ? [{ key: `said-${row.cleanerId}-${row.at}`, when: row.answeredAt ?? row.until, text: `${firstName(row.name)} said ${row.state}` }] : row.state === "no_answer" ? [{ key: `none-${row.cleanerId}-${row.at}`, when: row.until, text: `${firstName(row.name)} never answered` }] : []),
    ]),
  ].sort((a, b) => a.when - b.when);
  const items: TrailItem[] = steps.map((item) => ({ key: item.key, text: item.text, detail: item.detail, at: time(item.when) }));
  const pick = story.state === "needs_yes" ? story.picks[0] : undefined;
  if (pick?.name) {
    const best = found?.candidates.find((row) => row.cleanerId === pick.cleanerId);
    if (found?.checked) items.push({ key: "checked", text: `Checked ${plural(found.checked, "cleaner")}`, at: time(pick.at) });
    items.push({ key: "pick", text: `Picked ${firstName(pick.name)}`, at: time(pick.at), detail: best ? [whyLine(best), best.payCents !== null ? usd(best.payCents) : null].filter(Boolean).join(", ") : undefined });
    items.push({ key: "yes", text: mayDecide ? "Your yes" : "Their yes", at: "Now", state: "now", detail: `Decide by ${decideBy(pick.decideBy, now, zone)}` });
    items.push({ key: "text", text: `Text ${firstName(pick.name)}`, at: "Next", state: "next", detail: pick.minutes ? `${spell(pick.minutes)} to answer` : undefined });
  } else if (story.state === "waiting") {
    const waiting = story.asked.filter((row) => row.state === "waiting");
    items.push({ key: "wait", text: `${waiting.map((row) => firstName(row.name)).join(" or ")} answers`, at: "Next", state: "next", detail: `Until ${clock(Math.min(...waiting.map((row) => row.until)), zone)}` });
  } else if (story.state === "yours") items.push({ key: "yours", text: mayDecide ? "Your call" : "Their call", at: "Now", state: "now" });
  return items;
}
const spell = (minutes: number) => (minutes % 60 === 0 ? plural(minutes / 60, "hour") : plural(minutes, "minute"));
const decideBy = (at: number, now: number, zone: string) => {
  const day = night(at, now, zone);
  return day === "today" || day === "tonight" ? clock(at, zone) : `${clock(at, zone)} ${day}`;
};

// ── The yes ──────────────────────────────────────────────────────────────────────────────────────

/** Asking someone. A held press, and what came of it in words when it could not be done. */
export function useAsk(jobId: Id<"jobs">) {
  const { companyId, supervisor } = useCompany();
  const decide = useMutation(api.approvals.decide);
  const offer = useMutation(api.commercialFacilities.ask);
  const { busy, error, run } = useRun();
  const [told, setTold] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const ask = (cleanerId: string, approvalId?: Id<"approvals">) => {
    setTold(null);
    setAsking(cleanerId);
    void run(async () => {
      if (approvalId && !supervisor) {
        const { carriedOut } = await decide({ companyId, approvalId, decision: "approved" });
        if (carriedOut && !carriedOut.ok) setTold(carriedOut.detail);
      } else setTold((await offer({ companyId, jobId, cleanerId: cleanerId as Id<"cleaners"> })).needsManager);
    });
  };
  const said = (
    <>
      {told ? (
        <p role="status" className="rounded-2xl bg-brand-500/[.07] px-4 py-3 text-sm text-strong dark:bg-brand-500/20">
          {told}
        </p>
      ) : null}
      <FormError message={error} />
    </>
  );
  return { ask, busy, asking: busy ? asking : null, said: told || error ? said : null };
}

type Place = { /** Where a shift is filled: everyone who could take it, and why others can't. */ fillHref: string };
/** What a person can press about this shift now, for each thing it can be waiting on. */
export function Presses({ jobId, story, found, mayDecide, fillHref, stack, only }: { jobId: Id<"jobs">; story: Story; found: Found | null | undefined; mayDecide: boolean; stack?: boolean; /** Just the yes, on the page that already lists everyone. */ only?: boolean } & Place) {
  const { supervisor } = useCompany();
  const open = useDetail();
  const { ask, busy, said } = useAsk(jobId);
  const other = (label: string) => (
    <Link href={fillHref} className={buttonClasses({ variant: stack ? "ghost" : "outline", className: "pointer-coarse:h-11" })}>
      {label}
    </Link>
  );
  const row = (children: ReactNode) => (
    <div className="grid w-full gap-3">
      <div className={cn(stack ? "grid gap-1.5" : "flex flex-wrap items-center gap-2")}>{children}</div>
      {said}
    </div>
  );
  if (story.state === "needs_yes") {
    const pick = story.picks[0]!;
    if (!mayDecide) return <Small>{THEIR_YES}</Small>;
    if (!pick.name || !pick.cleanerId)
      return row(
        <Link href={`/app/approvals?open=approval:${pick.approvalId}`} className={buttonClasses({ variant: "primary", className: "pointer-coarse:h-11" })}>
          See what Dispatch asks
        </Link>,
      );
    const who = firstName(pick.name);
    return row(
      <>
        <HoldButton label={`Hold to ask ${who}`} holdingLabel="Keep holding" busy={busy} onConfirm={() => ask(pick.cleanerId!, pick.approvalId)} className="min-w-44 flex-1 pointer-coarse:h-11" />
        {only ? null : other("Someone else")}
      </>,
    );
  }
  if (story.state === "yours") {
    if (!mayDecide) return <Small>{THEIR_YES}</Small>;
    const best = found?.candidates[0];
    return row(
      <>
        {best ? <HoldButton label={`Hold to ask ${firstName(best.name)}`} holdingLabel="Keep holding" busy={busy} onConfirm={() => ask(best.cleanerId)} className="min-w-44 flex-1 pointer-coarse:h-11" /> : null}
        {supervisor ? null : (
          <Button variant={best ? "outline" : "primary"} className="flex-1 pointer-coarse:h-11" onClick={() => open({ kind: "job", id: jobId })}>
            {best ? "Open the visit" : "Move the visit"}
          </Button>
        )}
        {only ? null : other(best ? "Someone else" : "See everyone")}
      </>,
    );
  }
  if (story.state === "waiting" && mayDecide && !only) {
    const next = found?.candidates[0];
    const names = story.asked.filter((item) => item.state === "waiting").map((item) => firstName(item.name));
    return (
      <div className="flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <Small>{next ? `${firstName(next.name)} is next if ${names.length === 1 ? `${names[0]} says` : "they say"} no.` : "Nobody else can take it right now."}</Small>
        {next ? other("Ask someone else too") : null}
      </div>
    );
  }
  return null;
}

/** What Dispatch says about its pick, a few words each. */
export function Reasons({ story, found }: { story: Story; found: Found | null | undefined }) {
  const pick = story.state === "needs_yes" ? story.picks[0] : story.state === "yours" ? null : undefined;
  const best = found?.candidates.find((row) => (pick ? row.cleanerId === pick.cleanerId : true));
  if (pick === undefined || !best) return null;
  return (
    <ul aria-label={`Why ${firstName(best.name)}`} className="flex min-w-0 flex-1 basis-64 flex-wrap gap-2">
      {[...why(best).slice(0, 3), ...(best.payCents !== null ? [usd(best.payCents)] : []), ...(best.hours ? [upper(best.hours)] : [])].map((words) => (
        <li key={words} className="rounded-full bg-brand-500/[.08] px-3.5 py-1.5 text-sm font-medium text-strong dark:bg-brand-500/20">
          {words}
        </li>
      ))}
    </ul>
  );
}

/** One shift in its box: whose turn it is, the steps, and the press. `big` is a building's own page; without it, the panel beside the list. */
export function ShiftWork({ jobId, people, mayDecide, fillHref, big }: { jobId: Id<"jobs">; people: readonly Seat[]; mayDecide: boolean; big?: boolean } & Place) {
  const { story, found, now } = useShift(jobId);
  if (!story) return <Skeleton className={cn("w-full", big ? "h-72 rounded-3xl" : "h-56 rounded-2xl")} />;
  const line = shiftSays(story, now, mayDecide);
  const act = needsPerson(story.state);
  const coming = people.filter((row) => row.stage !== "offered").map((row) => firstName(row.name));
  const stops = stopsOf(story, { now, mayDecide, checked: found?.checked ?? null });
  const presses = <Presses jobId={jobId} story={story} found={found} mayDecide={mayDecide} fillHref={fillHref} />;
  if (!big)
    return (
      <>
        <AgentLine {...line} />
        <Flow stops={stops} />
        {presses}
      </>
    );
  const foot = act || (story.state === "waiting" && mayDecide);
  return (
    <Box trace label={line.title} className="grid gap-7 @3xl/main:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <AgentLine {...line} size="size-14" as="h2" />
        <Crew people={people} open={story.open} offersOut={story.offersOut} size="size-11" className="hidden @2xl/main:flex" />
      </div>
      <Flow big stops={stops} />
      {foot ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-4 border-t border-[rgb(33_26_53/.08)] pt-5 dark:border-white/10">
          <Reasons story={story} found={found} />
          {story.state === "yours" && !found?.candidates.length && coming.length ? <Small className="flex-1 basis-52">{few(coming)} {coming.length === 1 ? "is" : "are"} still coming.</Small> : null}
          <div className={cn("w-full", act && mayDecide && "@2xl/main:w-auto")}>{presses}</div>
        </div>
      ) : null}
    </Box>
  );
}

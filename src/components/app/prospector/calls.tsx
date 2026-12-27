"use client";

/**
 * Calls (docs/prospector/06-calls-and-visits.md): who is worth a call today, in order, and one page for each call. A person
 * dials from their own phone. Prospector says who, why and what to open with, and keeps how it went.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { Door, Doors, Headline } from "@/components/app/one-answer";
import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { ChevronLeft, Clock, ExternalLink, ListChecks as List, Mail as MailIcon, MessagesSquare as MessageSquare, Phone, X } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { dayName, whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Building, BuildingScene, BuildingThumb, onWay, Through, WAY, WayPanel, wayPaint, wayPress } from "./look";
import { HowItWent, WithSales } from "./outcome";
import { plural, PROSPECTOR_PATH, safeLink, type Brief, type StartedCalls } from "./shared";

export const CALLS_PATH = `${PROSPECTOR_PATH}/calls`;
const callHref = (id: string) => `${CALLS_PATH}/${id}`;

export function NotSetUp({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} crumbs={[{ label: "Prospector", href: PROSPECTOR_PATH }, { label: title }]} />
      <p className="rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">
        Prospector isn&apos;t set up yet.{" "}
        <Link className="font-medium text-brand-300 hover:underline" href={PROSPECTOR_PATH}>
          Set it up
        </Link>
      </p>
    </>
  );
}

type Row = StartedCalls["today"][number];

/** Whether it is a fair time to ring there, on the picture. */
function When({ when }: { when: Row["when"] }) {
  return <span className={cn("absolute top-3 left-3 rounded-full px-2.5 py-1 text-sm font-semibold", when.now ? "bg-[#147d5e] text-white" : "bg-white text-[#17102b]")}>{when.words}</span>;
}

function CallCard({ row, first }: { row: Row; first: boolean }) {
  return (
    <li className="min-w-0">
      <Link href={callHref(row.id)} aria-label={`Call ${row.name}`} className={cn("group flex h-full min-w-0 items-center gap-4 rounded-[1.5rem] border bg-card p-3.5 shadow-(--elevation-xs) transition-[border-color,transform] hover:-translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none @2xl/main:flex-col @2xl/main:items-stretch @2xl/main:gap-0 @2xl/main:overflow-hidden @2xl/main:p-0", first ? "border-[#147d5e] ring-2 ring-[#147d5e]" : "border-border")}>
        <BuildingThumb target={row.target} size="lg" className="@2xl/main:hidden" />
        <BuildingScene target={row.target} className="hidden h-44 shrink-0 @2xl/main:flex">
          <When when={row.when} />
        </BuildingScene>
        <span className="min-w-0 flex-1 @2xl/main:flex @2xl/main:flex-col @2xl/main:p-4.5">
          <span className="block truncate text-lg leading-tight font-semibold tracking-[-0.025em] text-strong">{row.name}</span>
          <span className="mt-1 hidden truncate text-sm text-foreground @2xl/main:block">{row.person ? `Ask for ${row.person}` : (row.place ?? "No name yet")}</span>
          <span className="mt-1 block text-sm leading-snug text-muted-foreground">{row.why}</span>
          <span className={cn("mt-1 block text-sm font-semibold @2xl/main:hidden", row.when.now ? "text-[#0f7356] dark:text-[#6fdcb8]" : "text-muted-foreground")}>{row.when.words}</span>
          <span className={cn("mt-auto hidden pt-4 @2xl/main:block")}>
            <span className={cn("flex min-h-12 items-center justify-center gap-2 rounded-2xl text-base font-semibold", first ? "text-white" : WAY.call.soft)} style={first ? wayPaint("call") : undefined}>
              <Phone className="size-5" aria-hidden /> Call
            </span>
          </span>
        </span>
        <span aria-hidden className="grid size-13 shrink-0 place-items-center rounded-full text-white @2xl/main:hidden" style={wayPaint("call")}>
          <Phone className="size-6" />
        </span>
      </Link>
    </li>
  );
}

type Part = "more" | "later" | "never" | "past";

export function CallsScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const calls = useStableQuery(api.prospectorTouches.calls, { companyId });
  const [part, setPart] = useState<Part | null>(null);
  if (!calls)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="Loading who to call">
        <Skeleton className="h-20 max-w-md rounded-2xl" />
        <Skeleton className="h-80 rounded-[1.75rem]" />
      </div>
    );
  if (!calls.started) return <NotSetUp title="Calls" />;
  const shown = calls.today.slice(0, 4);
  const more = [...calls.today.slice(4), ...calls.more];
  const count = calls.today.length;
  const door = (id: Part) => ({ onPress: () => setPart((current) => (current === id ? null : id)), expanded: part === id, current: part === id });
  const next = calls.later[0];
  return (
    <div className="grid min-w-0 gap-6">
      <div className="min-w-0">
        <Headline
          over="Calls"
          title={count ? `${plural(count, "person", "people")} to call.` : calls.done ? "That's everyone for today." : "Nobody to call yet."}
          actions={
            count ? (
              <Link href={callHref(calls.today[0]!.id)} className={wayPress} style={wayPaint("call")}>
                <Phone className="size-5" aria-hidden /> {calls.done ? "Keep calling" : "Start calling"}
              </Link>
            ) : null
          }
        />
        {shown.length ? (
          <ul className="grid gap-3 @2xl/main:grid-cols-2 @5xl/main:grid-cols-4 @5xl/main:gap-4">
            {shown.map((row, i) => (
              <CallCard key={row.id} row={row} first={i === 0} />
            ))}
          </ul>
        ) : (
          <NobodyYet way="call" done={calls.done} missing={calls.noNumber ? `${plural(calls.noNumber, "business has", "businesses have")} no phone number on file.` : null} next={next ? `${next.name} asked for a call ${dayName(next.at, timezone)}.` : null} />
        )}
      </div>

      <Doors label="More calls" className="@2xl/main:grid-cols-2 @5xl/main:grid-cols-4">
        <Door icon={List} title={more.length ? `${more.length} more` : "No more today"} detail={more.length ? more.slice(0, 2).map((row) => row.name).join(", ") : "Everyone is above"} {...door("more")} />
        <Door icon={Clock} title="Call back later" detail={calls.later.length ? `${calls.later.length} waiting, next ${next && now ? dayName(next.at, timezone) : ""}` : "Nobody asked for one"} {...door("later")} />
        <Door icon={MessageSquare} title="Calls made" detail={calls.past.length ? `${calls.done} today` : "None yet"} {...door("past")} />
        <Door icon={X} title="Don't call" detail={calls.never.length ? `${plural(calls.never.length, "business", "businesses")}, never listed again` : "Nobody has asked"} {...door("never")} />
      </Doors>

      {part === "more" ? (
        <Panel title="More to call">
          {more.length ? (
            <ul className="grid gap-1">
              {more.map((row) => (
                <li key={row.id}>
                  <Link href={callHref(row.id)} className="flex min-w-0 items-center gap-3 rounded-2xl p-2 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                    <BuildingThumb target={row.target} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold text-strong">{row.name}</span>
                      <span className="block text-sm text-muted-foreground">{row.why}</span>
                    </span>
                    <span className="shrink-0 text-sm font-medium text-muted-foreground">{row.when.words}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Everyone worth a call today is on the page.</p>
          )}
          {calls.noNumber ? <p className="mt-3 text-sm text-muted-foreground">{plural(calls.noNumber, "more business fits", "more businesses fit")} but {calls.noNumber === 1 ? "has" : "have"} no phone number on file.</p> : null}
        </Panel>
      ) : null}
      {part === "later" ? (
        <Panel title="Call back later">
          {calls.later.length ? (
            <ul className="grid gap-1">
              {calls.later.map((row) => (
                <li key={row.id}>
                  <Link href={callHref(row.id)} className="flex min-w-0 items-center gap-3 rounded-2xl p-2 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                    <BuildingThumb target={row.target} />
                    <span className="min-w-0 flex-1 truncate text-base font-semibold text-strong">{row.name}</span>
                    <span className="shrink-0 text-sm font-medium text-foreground">{whenLabel(row.at, now, timezone)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">When someone asks you to call another day, it waits here and comes back to the list that morning.</p>
          )}
        </Panel>
      ) : null}
      {part === "past" ? <PastTouches rows={calls.past} empty="Calls you make are kept here, with how each one went." /> : null}
      {part === "never" ? (
        <Panel title="Don't call">
          {calls.never.length ? (
            <ul className="grid gap-2">
              {calls.never.map((row) => (
                <li key={row.id} className="text-sm">
                  <Link href={`${PROSPECTOR_PATH}/accounts?account=${row.id}`} className="font-semibold text-strong hover:underline">
                    {row.name}
                  </Link>
                  {row.why ? <span className="text-muted-foreground"> {row.why}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Anyone who says they aren&apos;t interested goes here, and is never listed for an email, a call or a visit.</p>
          )}
        </Panel>
      ) : null}
    </div>
  );
}

/** What the page says when there is nobody on the list, and the two things that put someone there. */
export function NobodyYet({ way, done, missing, next }: { way: "call" | "visit"; done: number; missing: string | null; next?: string | null }) {
  return (
    <WayPanel way={way} className="grid min-h-60 content-between gap-5 p-6 sm:p-8">
      <Building target={way === "call" ? "dental" : "fitness"} className="absolute right-4 bottom-0 -z-10 h-40 opacity-95 max-sm:h-28 sm:right-10 sm:h-52" />
      <div className="max-w-sm text-base leading-relaxed">
        <p>{done ? `${plural(done, way === "call" ? "business" : "door", way === "call" ? "businesses" : "doors")} done.${next ? "" : " Tomorrow's list is ready in the morning."}` : way === "call" ? "Prospector lists a business here when it fits and has a phone number." : "Prospector lists a business here when it fits and has a street address."}</p>
        {next ? <p className="mt-2">{next}</p> : null}
        {missing ? <p className="mt-2 text-white/90">{missing}</p> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href={`${PROSPECTOR_PATH}?add=list`} className={onWay(way)}>
          Add your own list
        </Link>
      </div>
    </WayPanel>
  );
}

/** What was done before, newest first, in the words it was saved with. */
export function PastTouches({ rows, empty, title }: { rows: StartedCalls["past"]; empty: string; title?: string }) {
  const { timezone } = useCompany();
  const now = useNow();
  return (
    <Panel title={title ?? "Calls made"}>
      {rows.length ? (
        <ul className="grid gap-1">
          {rows.map((row) => (
            <li key={row.id}>
              <Link href={`${PROSPECTOR_PATH}/accounts?account=${row.organizationId}`} className="flex min-w-0 items-center gap-3 rounded-2xl p-2 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                <BuildingThumb target={row.target} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold text-strong">{row.name}</span>
                  <span className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">{[row.words, row.note].filter(Boolean).join(". ")}</span>
                </span>
                <span className="shrink-0 text-right text-sm text-muted-foreground">
                  {now ? whenLabel(row.at, now, timezone) : null}
                  <span className="block">{row.by}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </Panel>
  );
}

/** Three things worth knowing, each with where it came from. Nothing found is said, not filled in. */
export function GoodToKnow({ brief, way }: { brief: Brief; way: "call" | "visit" }) {
  const { timezone } = useCompany();
  const now = useNow();
  const items: { key: string; icon: ReactNode; words: string; from: string | null }[] = [
    ...(brief.reply ? [{ key: "reply", icon: <MessageSquare className="size-5" aria-hidden />, words: `Wrote back: ${brief.reply.words.toLowerCase()}`, from: now ? whenLabel(brief.reply.at, now, timezone) : null }] : []),
    ...brief.good.map((fact) => ({ key: fact.id, icon: fact.topic === "hours" ? <Clock className="size-5" aria-hidden /> : <List className="size-5" aria-hidden />, words: fact.words.replace(/\.$/, ""), from: fact.source })),
    ...(brief.emailedAt !== null && !brief.reply ? [{ key: "email", icon: <MailIcon className="size-5" aria-hidden />, words: `Your email went out ${dayName(brief.emailedAt, timezone)}`, from: null }] : []),
    ...brief.before.slice(0, 1).map((row) => ({ key: row.id, icon: row.kind === "call" ? <Phone className="size-5" aria-hidden /> : <Clock className="size-5" aria-hidden />, words: `Last ${row.kind}: ${row.words.toLowerCase()}${row.note ? `. ${row.note}` : ""}`, from: now ? whenLabel(row.at, now, timezone) : null })),
  ].slice(0, 4);
  const site = safeLink(brief.website);
  return (
    <div>
      <p className="text-sm font-medium text-muted-foreground">Good to know</p>
      {items.length ? (
        <ul className="mt-3 grid gap-3">
          {items.map((item) => (
            <li key={item.key} className="flex min-w-0 items-center gap-3">
              <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", WAY[way].soft)}>{item.icon}</span>
              <span className="min-w-0 text-base leading-snug text-strong [overflow-wrap:anywhere]">
                {item.words}
                {item.from ? <span className="block text-sm text-muted-foreground">{item.from}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-base text-foreground">Nothing about this business beyond its name and how to reach it.</p>
      )}
      <p className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <Link className="font-medium text-brand-300 hover:underline" href={`${PROSPECTOR_PATH}/accounts?account=${brief.id}`}>
          Everything Prospector knows
        </Link>
        {site ? (
          <a className="inline-flex items-center gap-1 font-medium text-brand-300 hover:underline" href={site} target="_blank" rel="noreferrer noopener">
            Their website <ExternalLink className="size-3.5" aria-hidden />
          </a>
        ) : null}
      </p>
    </div>
  );
}

export function Missing({ kind, back }: { kind: "call" | "visit"; back: string }) {
  return (
    <p className="rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">
      This business isn&apos;t in Prospector.{" "}
      <Link className="font-medium text-brand-300 hover:underline" href={back}>
        {kind === "call" ? "See who to call" : "See today's trip"}
      </Link>
    </p>
  );
}

/** Why it can't be called or visited now, in place of the number or the outcomes. */
export function Blocked({ brief, back, label }: { brief: Brief; back: string; label: string }) {
  return (
    <section className="grid justify-items-start gap-4 rounded-[1.75rem] border border-border bg-card p-6">
      <div className="flex items-center gap-4">
        <BuildingThumb target={brief.target} size="lg" />
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-[-0.035em] text-strong">{brief.name}</h1>
          <p className="mt-1 text-base text-muted-foreground">{brief.blocked}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-3 text-sm font-medium">
        <Link className="text-brand-300 hover:underline" href={back}>
          {label}
        </Link>
        <Link className="text-brand-300 hover:underline" href={`${PROSPECTOR_PATH}/accounts?account=${brief.id}`}>
          Open the account
        </Link>
        {brief.opportunityId ? (
          <Link className="text-brand-300 hover:underline" href={`/app/agents/sales/pipeline?open=${brief.opportunityId}`}>
            Open in Sales
          </Link>
        ) : null}
      </div>
    </section>
  );
}

export function CallScreen({ id }: { id: string }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const now = useNow();
  const brief = useStableQuery(api.prospectorTouches.prepare, { companyId, kind: "call", organizationId: id as Id<"prospectorOrganizations"> });
  const calls = useStableQuery(api.prospectorTouches.calls, { companyId });
  const [sold, setSold] = useState<{ name: string; opportunityId: string | null } | null>(null);
  const today = calls?.started ? calls.today : [];
  const done = calls?.started ? calls.done : 0;
  const next = today.find((row) => row.id !== id) ?? null;
  const onList = today.findIndex((row) => row.id === id);
  const nextPress = next ? { href: callHref(next.id), label: `Call ${next.name}` } : { href: CALLS_PATH, label: "Back to calls" };
  const head = (
    <div className="flex min-w-0 items-center justify-between gap-4">
      <Link href={CALLS_PATH} className="inline-flex min-h-11 items-center gap-2 rounded-xl pr-3 text-lg font-semibold tracking-[-0.02em] text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        <ChevronLeft className="size-5 text-muted-foreground" aria-hidden />
        {onList >= 0 ? `Call ${done + 1} of ${done + today.length}` : "Calls"}
      </Link>
      {onList >= 0 ? <Through at={done + 1} of={done + today.length} way="call" /> : null}
    </div>
  );
  if (sold)
    return (
      <div className="grid min-w-0 gap-5">
        {head}
        <WithSales name={sold.name} opportunityId={sold.opportunityId} next={nextPress} way="call" />
      </div>
    );
  if (brief === undefined)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="Loading the call">
        <Skeleton className="h-11 w-48 rounded-xl" />
        <Skeleton className="h-96 rounded-[1.75rem]" />
      </div>
    );
  if (brief === null) return <Missing kind="call" back={CALLS_PATH} />;
  if (brief.blocked || !brief.phone)
    return (
      <div className="grid min-w-0 gap-5">
        {head}
        <Blocked brief={brief} back={CALLS_PATH} label="See who to call" />
      </div>
    );
  return (
    <div className="grid min-w-0 gap-6">
      {head}
      <div className="grid min-w-0 gap-4 @3xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] @3xl/main:gap-5">
        <WayPanel way="call" label={`Call ${brief.name}`} className="flex min-h-88 flex-col p-6 @3xl/main:min-h-[27rem] @3xl/main:p-8">
          <Building target={brief.target} className="absolute right-3 bottom-0 -z-10 h-44 @3xl/main:right-7 @3xl/main:h-64" />
          <p className="text-base font-medium text-white/90">Ask for</p>
          <h1 className="mt-1 font-heading text-[2.4rem] leading-[1.02] font-semibold tracking-[-0.045em] text-balance @3xl/main:text-[3.2rem]">{brief.askFor.name}</h1>
          <p className="mt-2 text-base text-white/95">{[brief.askFor.title, brief.name].filter(Boolean).join(", ")}</p>
          <a href={`tel:${brief.phone.dial}`} className={cn(onWay("call"), "mt-6 self-start text-lg tabular-nums")}>
            <Phone className="size-5" aria-hidden /> <span className="sr-only">Call </span>
            {brief.phone.shown}
          </a>
          <p className="mt-auto flex max-w-[11rem] items-center gap-2 pt-8 text-base font-medium">
            <Clock className="size-5 shrink-0" aria-hidden /> {brief.when.now ? "A good time to call" : `Better ${brief.when.words.charAt(0).toLowerCase()}${brief.when.words.slice(1)}`}
          </p>
        </WayPanel>
        <section className="flex min-w-0 flex-col gap-7 rounded-[1.75rem] border border-border bg-card p-6 shadow-(--elevation-xs) @3xl/main:p-8">
          <div>
            <p className="text-sm font-medium text-muted-foreground">Say this</p>
            <p className="mt-2 font-heading text-[1.45rem] leading-[1.28] font-semibold tracking-[-0.03em] text-strong @3xl/main:text-[1.7rem]">“{brief.say}”</p>
          </div>
          <GoodToKnow brief={brief} way="call" />
        </section>
      </div>
      <HowItWent
        key={brief.id}
        kind="call"
        brief={brief}
        noticed={[]}
        now={now}
        onDone={(outcome, opportunityId) => {
          if (outcome === "walkthrough") setSold({ name: brief.name, opportunityId });
          else router.push(next ? callHref(next.id) : CALLS_PATH);
        }}
      />
    </div>
  );
}

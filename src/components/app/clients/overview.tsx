"use client";

/**
 * The front of a client's page: how the year has gone, then what is next, what they pay and what they last said. What needs a
 * person is under that, each with its own press. Every line is read from a record; nothing here is a score.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { FOCUS, IconTile, Line, PRESS, TRACE, Who } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { FormError } from "@/components/app/form";
import { OpenButton } from "@/components/app/open-button";
import { useNow } from "@/components/app/use-now";
import { CalendarIcon, ChatIcon, ChevronRight, Hand, HomeLineIcon, Plus, RepeatIcon, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { CADENCE_LABELS, clientPath, propertyPath } from "@/lib/app/clients";
import { usd } from "@/lib/app/agreement-words";
import { callClient, crewSays, midway, plural, timeOf, visitWhen, yearSays } from "@/lib/app/client-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { useDetail } from "@/components/app/detail-panel";
import { ClientHead, CrewFaces, Day, Doors, FIGURE, Heading, AgentFace, linkText } from "./look";
import { ClientNotes } from "./imported-notes";
import { NotYet } from "./not-yet";
import type { Summary, Visit } from "./parts";
import { useClientActions, useListHref, type ClientActions, type Profile } from "./profile";
import { useClientSales } from "./sales";
import { useClientYear, YearBox } from "./year-line";

export function OverviewTab({ profile }: { profile: Profile }) {
  const { companyId, timezone } = useCompany();
  const actions = useClientActions(profile);
  const back = useListHref();
  const summary = useQuery(api.clients.summary, { companyId, customerId: profile.id });
  const latest = useQuery(api.clientConversations.latest, { companyId, customerId: profile.id });
  const { year, now } = useClientYear(profile.id);
  const needs = useNeeds(summary);
  const archived = profile.status === "archived";
  const head = <ClientHead profile={profile} back={back} backLabel="Back to clients" actions={actions.menu} press={archived || profile.relationship === "prospect" ? undefined : <MainPress actions={actions} />} />;
  if (profile.relationship === "prospect" && !archived)
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
        {head}
        <NotYet profile={profile} summary={summary} latest={latest} />
        {actions.dialogs}
      </div>
    );
  const who = callClient(profile);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      {head}
      {year === undefined ? <Skeleton className="h-9 w-full max-w-lg rounded-xl" /> : <Heading>{archived ? `${who} is put away.` : yearSays({ visits: year.visits.length, capped: year.capped, nextAt: year.nextAt, now, timezone })}</Heading>}
      {actions.standing ? (
        <Line picture={<Who name={profile.name} className="size-10" />} trace={archived} title={archived ? "Put away" : actions.standing} detail={archived ? actions.standing.replace(/^Put away/, "Since").replace(/^Since\. /, "").replace(/^Since$/, "Every record is kept.") : (profile.relationshipNote ?? "Their plan and visits aren’t changed by this.")}>
          {archived ? (
            actions.main ? (
              <Button variant="primary" loading={actions.busy} onClick={actions.main.run}>
                {actions.main.label}
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">An Owner or Manager can bring them back.</p>
            )
          ) : (
            <Button variant="ghost" onClick={() => actions.open("relationship")}>
              Change
            </Button>
          )}
        </Line>
      ) : null}
      <FormError message={actions.error} />
      {year === undefined ? <Skeleton className="h-52 rounded-3xl" /> : <YearBox year={year} who={who} timezone={timezone} />}
      {summary === undefined || latest === undefined ? (
        <Skeleton className="h-24 rounded-3xl" />
      ) : (
        <div className="grid gap-3 @3xl/main:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <NextVisit profile={profile} visit={summary.nextVisit} actions={actions} />
          <PlanCard profile={profile} summary={summary} />
          <SaidCard profile={profile} latest={latest} />
        </div>
      )}
      {needs.length ? <Needs items={needs} customerId={profile.id} most={3} /> : null}
      <ClientNotes customerId={profile.id} />
      <Doors profile={profile} waiting={latest?.waiting} />
      {actions.dialogs}
    </div>
  );
}

function MainPress({ actions }: { actions: ClientActions }) {
  const main = actions.main;
  if (!main) return null;
  const label = (
    <>
      <Plus aria-hidden /> {main.label}
    </>
  );
  return main.href ? (
    <Link href={main.href} className={buttonClasses({ variant: "secondary" })}>
      {label}
    </Link>
  ) : (
    <Button variant="secondary" loading={actions.busy} onClick={main.run}>
      {label}
    </Button>
  );
}

const card = "flex min-w-0 items-center gap-3.5 rounded-3xl p-4 text-left";

/** The next visit: when, what it still needs and who has said yes. It opens the visit. */
export function NextVisit({ profile, visit, actions, panel }: { profile: Profile; visit: Visit | null; actions: ClientActions; panel?: boolean }) {
  const { timezone } = useCompany();
  const now = useNow();
  const open = useDetail();
  if (!visit) {
    const main = profile.status === "archived" || profile.relationship === "prospect" ? null : actions.main;
    const body = (
      <>
        <IconTile icon={main?.href ? HomeLineIcon : CalendarIcon} />
        <span className="min-w-0 flex-1">
          <span className="block text-base leading-tight font-semibold tracking-[-0.02em] text-strong">{main?.label ?? "Nothing booked"}</span>
          {main ? <span className="mt-0.5 block text-sm text-muted-foreground">{main.href ? "Visits need an address" : "Nothing booked yet"}</span> : null}
        </span>
        {main ? <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" /> : null}
      </>
    );
    if (!main) return <div className={cn(card, PRESS, "hover:translate-y-0")}>{body}</div>;
    return main.href ? (
      <Link href={main.href} className={cn(card, PRESS, TRACE)}>
        {body}
      </Link>
    ) : (
      <OpenButton onClick={main.run} className={cn(card, "w-full cursor-pointer", PRESS, TRACE)}>
        {body}
      </OpenButton>
    );
  }
  const { say, short } = crewSays(visit);
  const crew = visit.staffing;
  const dispatch = short && crew?.handling ? crew.handling : null;
  const several = profile.properties.filter((row) => row.status === "active").length > 1;
  const detail = [panel ? visit.service : null, panel && now ? visitWhen(visit.startsAt, now, timezone) : timeOf(visit.startsAt, timezone), several ? visit.property : null].filter(Boolean).join(", ");
  return (
    <OpenButton onClick={() => open({ kind: "job", id: visit.id })} aria-label={`${say}. ${visit.service}, ${now ? visitWhen(visit.startsAt, now, timezone) : ""}. Open the visit`} className={cn(card, "w-full cursor-pointer flex-wrap @xl/main:flex-nowrap", PRESS, TRACE)}>
      <Day at={visit.startsAt} timezone={timezone} lit />
      <span className="min-w-0 flex-1 basis-32">
        <span className="block text-lg leading-tight font-semibold tracking-[-0.03em] text-strong">{say}</span>
        <span className="mt-0.5 block text-sm text-muted-foreground">
          {detail}
          {dispatch ? `. ${dispatch}` : ""}
        </span>
      </span>
      <CrewFaces names={visit.crew} open={crew?.open ?? 0} />
    </OpenButton>
  );
}

/** What they pay and how often, from their plan here or the one Sales made. */
export function usePlanFigure(profile: Profile, summary: Summary | undefined): { figure: string; unit: string; bad: boolean; count: number } | null {
  const none = summary !== undefined && summary.plans.length === 0;
  const sales = useClientSales(profile, !none);
  if (!summary) return null;
  const plan = summary.plans.find((row) => row.state === "active") ?? summary.plans[0];
  if (plan) return { figure: plan.priceCents === null ? "No price" : usd(plan.priceCents), unit: plan.state === "paused" ? "paused" : plan.state === "setup" ? "not started" : plan.kind === "standing" ? "a turnover" : plan.cadence ? CADENCE_LABELS[plan.cadence].toLowerCase() : "each visit", bad: false, count: summary.plans.length };
  const sold = sales?.plans.filter((row) => row.status !== "ended") ?? [];
  if (sold.length) return { figure: sold[0].visitCents === null ? "No price" : usd(sold[0].visitCents), unit: sold[0].status === "active" ? (sold[0].cadence ? midway(sold[0].cadence) : "each visit") : midway(sold[0].statusWords), bad: false, count: sold.length };
  return null;
}

function Card({ href, icon, picture, title, detail, figure }: { href: string; icon?: LucideIcon; picture?: React.ReactNode; title: string; detail: string; figure?: boolean }) {
  return (
    <Link href={href} className={cn(card, PRESS)}>
      {picture ?? (icon ? <IconTile icon={icon} /> : null)}
      <span className="min-w-0 flex-1">
        <span className={cn("line-clamp-2 leading-snug font-semibold", figure ? cn("text-xl tracking-[-0.04em]", FIGURE) : "text-[0.95rem] tracking-[-0.015em] text-strong")}>{title}</span>
        <span className="mt-0.5 block text-sm text-muted-foreground">{detail}</span>
      </span>
    </Link>
  );
}

function PlanCard({ profile, summary }: { profile: Profile; summary: Summary }) {
  const plan = usePlanFigure(profile, summary);
  const href = `${clientPath(profile.id, "services")}?view=plans`;
  if (!plan) return <Card href={href} icon={RepeatIcon} title="No plan" detail="Visits are booked one at a time" />;
  return <Card href={href} icon={RepeatIcon} figure title={plan.figure} detail={plan.count > 1 ? `${plan.unit}, and ${plural(plan.count - 1, "other plan")}` : plan.unit} />;
}

/** "Today, 8:12 AM" inside a sentence. */
const said = (when: string) => when.replace(/^(Today|Tomorrow)/, (day) => day.toLowerCase());
export type Latest = { waiting: number; last: { from: "client" | "us"; name: string; body: string; at: number } | null };
export function SaidCard({ profile, latest }: { profile: Profile; latest: Latest }) {
  const { timezone } = useCompany();
  const now = useNow();
  const href = clientPath(profile.id, "conversations");
  const last = latest.last;
  if (!last) return <Card href={href} icon={ChatIcon} title="No messages yet" detail={`Write to ${callClient(profile)}`} />;
  return <Card href={href} picture={last.from === "client" ? <Who name={last.name} className="size-10" /> : <IconTile icon={ChatIcon} />} title={last.body} detail={`${last.from === "client" ? callClient({ name: last.name, type: "person" }) : last.name} wrote${now ? ` ${said(visitWhen(last.at, now, timezone))}` : ""}`} />;
}

type Need = { key: string; title: string; detail: string; action: string; icon: LucideIcon; agent?: string; open?: { kind: "job" | "task" | "approval"; id: string }; href?: (customerId: string) => string };
/** What needs a person on this client: what the records say, and what an agent asked to do. The next visit says its own. */
export function useNeeds(summary: Summary | undefined): Need[] {
  if (!summary) return [];
  const asked = summary.handling
    .filter((row) => row.approvalId)
    .map((row): Need => ({ key: row.id, title: `${row.agentName} is asking for your yes`, detail: row.next ?? row.title, action: "Look at it", icon: Hand, agent: row.agent, open: { kind: "approval", id: row.approvalId! } }));
  const rest = summary.attention
    .filter((item) => !(item.ref.kind === "job" && item.ref.id === summary.nextVisit?.id) && !(item.ref.kind === "property" && item.ref.id === "new"))
    .map((item): Need => ({
      key: `${item.kind}-${item.ref.id}`,
      title: item.title,
      detail: item.detail,
      action: item.action,
      icon: item.kind === "schedule" ? CalendarIcon : item.kind === "setup" ? RepeatIcon : Hand,
      ...(item.ref.kind === "job" || item.ref.kind === "task" ? { open: { kind: item.ref.kind, id: item.ref.id } } : { href: (customerId: string) => (item.ref.kind === "plan" ? `${clientPath(customerId, "services")}?view=plans&plan=${item.ref.id}` : propertyPath(customerId, item.ref.id)) }),
    }));
  return [...asked, ...rest];
}

export function Needs({ items, customerId, most }: { items: Need[]; customerId: string; most: number }) {
  const open = useDetail();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, most);
  return (
    <section aria-label="Needs you" className="grid gap-2">
      {shown.map((item) => {
        const body = (
          <>
            {item.agent ? <AgentFace agent={item.agent} /> : <IconTile icon={item.icon} />}
            <span className="min-w-0 flex-1">
              <span className="block text-[0.95rem] leading-snug font-semibold tracking-[-0.015em] text-strong">{item.title}</span>
              <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{item.detail}</span>
            </span>
            <span className="hidden shrink-0 text-sm font-medium text-brand-700 @xl/main:block dark:text-brand-300">{item.action}</span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />
          </>
        );
        const look = cn("flex w-full min-w-0 cursor-pointer items-center gap-3.5 rounded-2xl px-4 py-3 text-left", PRESS);
        return item.open ? (
          <OpenButton key={item.key} onClick={() => open(item.open as never)} className={look}>
            {body}
          </OpenButton>
        ) : (
          <Link key={item.key} href={item.href!(customerId)} className={look}>
            {body}
          </Link>
        );
      })}
      {items.length > most ? (
        <OpenButton onClick={() => setAll(!all)} aria-expanded={all} className={cn(linkText, "cursor-pointer justify-self-start px-1", FOCUS)}>
          {all ? "Show fewer" : `${items.length - most} more`}
        </OpenButton>
      ) : null}
    </section>
  );
}

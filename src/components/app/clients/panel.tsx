"use client";

/**
 * One client beside the list, without leaving it: how to reach them, whose move it is and the press for it, three figures, and
 * the doors to everything else. The whole page is one press away and says the rest. It is drawn inside ../records/inspector.tsx.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { Who } from "@/components/app/agreements/look";
import { ConversationsOnRecord } from "@/components/app/agent-collab/on-record";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError } from "@/components/app/form";
import { NextStep } from "@/components/app/records/inspector";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { clientPath } from "@/lib/app/clients";
import { crewSays, moneyFigure, visitWhen } from "@/lib/app/client-words";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Agent } from "../../../../convex/lib/statuses";
import { CrewFaces, Doors, FIGURE, MoreMenu, placeLine, Reach, Small } from "./look";
import { Needs, useNeeds, usePlanFigure } from "./overview";
import type { Summary } from "./parts";
import { useClientActions, type ClientActions } from "./profile";
import { rememberScroll } from "./state";
import { useClientYear } from "./year-line";
import type { Profile } from "./profile";

export function ClientPanel({ customerId }: { customerId: string }) {
  const { companyId } = useCompany();
  const profile = useQuery(api.clients.profile, { companyId, customerId: customerId as Id<"customers"> });
  if (profile === undefined)
    return (
      <div className="grid gap-4" role="status" aria-busy="true" aria-label="Loading the client">
        <Skeleton className="h-14 rounded-2xl" />
        <Skeleton className="h-36 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </div>
    );
  return <Open key={profile.id} profile={profile} />;
}

/** Whose move it is for this client, and the one press for it. What an agent asks a person for comes first. */
function Step({ profile, summary, actions, needs }: { profile: Profile; summary: Summary; actions: ClientActions; needs: ReturnType<typeof useNeeds> }) {
  const { timezone } = useCompany();
  const now = useNow();
  const open = useDetail();
  const visit = summary.nextVisit;
  const main = actions.main;
  const press = (label: string, ref: { kind: string; id: string }, variant: "primary" | "outline" = "outline") => (
    <Button variant={variant} size="lg" className="w-full" onClick={() => open(ref as never)}>
      {label}
    </Button>
  );
  const book = (variant: "primary" | "outline") =>
    main ? (
      main.href ? (
        <Link href={main.href} className={buttonClasses({ variant, size: "lg", className: "w-full" })}>
          {main.label}
        </Link>
      ) : (
        <Button variant={variant} size="lg" className="w-full" loading={actions.busy} onClick={main.run}>
          {main.label}
        </Button>
      )
    ) : null;
  const asking = needs.find((need) => need.agent && need.open);
  if (asking)
    return (
      <NextStep agent={asking.agent as Agent} name={asking.title.split(" is asking")[0]} state="suggestion" title={asking.title} action={press(asking.action, asking.open!, "primary")}>
        {asking.detail}
      </NextStep>
    );
  if (visit) {
    const { say, short } = crewSays(visit);
    const about = [visit.service, now ? visitWhen(visit.startsAt, now, timezone) : null].filter(Boolean).join(", ");
    const handling = short ? visit.staffing?.handling : null;
    return (
      <>
        <NextStep agent={short ? "dispatch" : null} name={short ? "Dispatch" : "Next visit"} state={handling ? "working" : "clear"} title={say} action={press("Open the visit", { kind: "job", id: visit.id }, short ? "primary" : "outline")}>
          <p>
            {about}
            {handling ? `. ${handling}` : ""}
          </p>
          <CrewFaces names={visit.crew} open={visit.staffing?.open ?? 0} className="mt-3" />
        </NextStep>
        {book(short ? "outline" : "primary")}
      </>
    );
  }
  return (
    <NextStep name={profile.status === "archived" ? "Put away" : "Next visit"} state="clear" title={profile.status === "archived" ? "Every record is kept." : "Nothing booked"} action={book("primary")}>
      {profile.status === "archived" ? null : main?.href ? "A visit needs an address first." : "Dispatch starts finding a cleaner once a visit is booked."}
    </NextStep>
  );
}

function Open({ profile }: { profile: Profile }) {
  const { companyId } = useCompany();
  const actions = useClientActions(profile);
  const summary = useQuery(api.clients.summary, { companyId, customerId: profile.id });
  const latest = useQuery(api.clientConversations.latest, { companyId, customerId: profile.id });
  const billing = useQuery(api.clientBilling.summary, profile.canSeeBilling ? { companyId, customerId: profile.id } : "skip");
  const { year } = useClientYear(profile.id);
  const plan = usePlanFigure(profile, summary);
  const needs = useNeeds(summary);
  const figures = [
    plan,
    year ? { figure: year.capped ? `${year.visits.length}+` : String(year.visits.length), unit: `visit${year.visits.length === 1 ? "" : "s"} this past year`, bad: false } : null,
    billing ? moneyFigure(billing.amounts) : null,
  ].filter((row) => row !== null);
  const asked = needs.find((need) => need.agent && need.open);
  const rest = needs.filter((need) => need !== asked);
  return (
    <div className="grid gap-5">
      <div className="flex items-center gap-3.5">
        <Who name={profile.name} className="size-13 text-lg" />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl leading-tight font-semibold tracking-[-0.04em] text-strong">{profile.name}</h2>
          <Small>{actions.standing ?? placeLine(profile)}</Small>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Reach profile={profile} all />
        <MoreMenu label="More actions" actions={actions.menu} />
      </div>
      {summary === undefined ? <Skeleton className="h-36 rounded-2xl" /> : <Step profile={profile} summary={summary} actions={actions} needs={needs} />}
      <FormError message={actions.error} />
      {rest.length ? <Needs items={rest} customerId={profile.id} most={2} /> : null}
      {figures.length ? (
        <div className="grid grid-cols-3 gap-3">
          {figures.map((row) => (
            <div key={row.unit} className="min-w-0">
              <p className={`text-xl leading-tight font-semibold tracking-[-0.05em] ${row.bad ? "text-destructive-foreground" : FIGURE}`}>{row.figure}</p>
              <Small className="leading-snug">{row.unit}</Small>
            </div>
          ))}
        </div>
      ) : null}
      <Doors profile={profile} waiting={latest?.waiting} narrow />
      <ConversationsOnRecord table="customers" id={profile.id} />
      <Link href={clientPath(profile.id)} onClick={rememberScroll} className={buttonClasses({ variant: "outline", size: "lg" })}>
        Open the whole page
      </Link>
      {actions.dialogs}
    </div>
  );
}

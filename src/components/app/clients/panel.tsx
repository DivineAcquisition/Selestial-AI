"use client";

/**
 * One client beside the list, without leaving it: how to reach them, the next visit and what it still needs, three figures, and
 * the doors to everything else. The whole page is one press away and says the rest.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { Who } from "@/components/app/agreements/look";
import { ConversationsOnRecord } from "@/components/app/agent-collab/on-record";
import { useCompany } from "@/components/app/company";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { clientPath } from "@/lib/app/clients";
import { moneyFigure } from "@/lib/app/client-words";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Box, Doors, FIGURE, MoreMenu, placeLine, Reach, Small } from "./look";
import { Needs, NextVisit, useNeeds, usePlanFigure } from "./overview";
import { useClientActions } from "./profile";
import { rememberScroll } from "./state";
import { useClientYear } from "./year-line";
import type { Profile } from "./profile";

export function ClientPanel({ customerId }: { customerId: string }) {
  const { companyId } = useCompany();
  const profile = useQuery(api.clients.profile, { companyId, customerId: customerId as Id<"customers"> });
  if (profile === undefined)
    return (
      <Box className="grid gap-4" label="Loading the client">
        <Skeleton className="h-16 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </Box>
    );
  return <Open key={profile.id} profile={profile} />;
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
  return (
    <Box label={profile.name} className="grid gap-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Who name={profile.name} className="size-14 text-lg @2xl/main:size-16 @2xl/main:text-xl" />
        <div className="min-w-0 flex-1 basis-40">
          <h2 className="text-2xl leading-tight font-semibold tracking-[-0.04em] text-strong">{profile.name}</h2>
          <Small>{actions.standing ?? placeLine(profile)}</Small>
        </div>
        <div className="flex gap-2">
          <Reach profile={profile} />
          <MoreMenu label="More actions" actions={actions.menu} />
        </div>
      </div>
      {summary === undefined ? <Skeleton className="h-28 rounded-2xl" /> : <NextVisit profile={profile} visit={summary.nextVisit} actions={actions} panel />}
      {needs.length ? <Needs items={needs} customerId={profile.id} most={2} /> : null}
      {figures.length ? (
        <div className="grid grid-cols-3 gap-3">
          {figures.map((row) => (
            <div key={row.unit} className="min-w-0">
              <p className={`text-2xl leading-tight font-semibold tracking-[-0.05em] ${row.bad ? "text-destructive-foreground" : FIGURE}`}>{row.figure}</p>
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
    </Box>
  );
}

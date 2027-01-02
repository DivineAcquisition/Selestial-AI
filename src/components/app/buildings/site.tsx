"use client";

/** What every page of one building shares: its answer from the server, whose page it is with the way back, and the frame of a part. */
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { Component, type ReactNode } from "react";

import { FOCUS, PRESS } from "@/components/app/agreements/look";
import { BranchLine } from "@/components/app/branch-switch";
import { Box, H2, MoreMenu, Small } from "@/components/app/clients/look";
import type { MenuAction } from "@/components/app/clients/menu";
import type { Profile } from "@/components/app/clients/profile";
import type { Detail } from "@/components/app/clients/properties";
import { useCompany } from "@/components/app/company";
import { LoadProblem } from "@/components/app/load-problem";
import { isUnavailable } from "@/components/app/recovery";
import { useNow } from "@/components/app/use-now";
import { ChevronLeft, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { useAskAgain } from "@/lib/app/ask-again";
import { BUILDINGS_PATH } from "@/lib/app/clients";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Doors, partHref, type Part, type Place } from "./doors";
import { CallPress } from "./front";
import { Headline, Mark, Tell, type AgentId } from "./look";

export type View = Extract<NonNullable<FunctionReturnType<typeof api.commercialFacilities.view>>, { allowed: true }>;
export type SiteShift = View["shifts"][number];

/** The building's answer. Null for a property that isn't a building. */
export function useFacility(propertyId: Id<"properties">, site: boolean) {
  const { companyId } = useCompany();
  const now = useNow();
  return useStableQuery(api.commercialFacilities.view, site && now ? { companyId, propertyId, asOf: now } : "skip");
}

/** One building and what this person may do with it. `client` is absent in a Supervisor's workspace, which reads no client record. */
export type Site = {
  view: View;
  place: Place;
  now: number;
  /** Owner, Manager or Supervisor: they can ask someone, close a day, change the crew. */
  mayDecide: boolean;
  client: null | { profile: Profile; detail: Detail; /** Everything about the place but its address. */ onEdit: () => void; onBook?: () => void };
  menu: MenuAction[];
  note?: ReactNode;
  /** What needs a person behind each door. */
  waiting: Partial<Record<Part, number>>;
};

const rounded = cn("grid size-10 shrink-0 place-items-center rounded-full text-strong pointer-coarse:size-11", PRESS);
export function SiteHead({ site, back, press }: { site: Site; back: { href: string; label: string }; /** Show the booking press itself, and not only behind the three dots. */ press?: boolean }) {
  const { view, client } = site;
  const contact = [view.managerContact, ...(client?.detail.siteContacts ?? []), view.billingContact].find((row) => row?.phone) ?? null;
  return <PlaceHead back={back} name={view.name} address={view.address} contact={contact} archived={client?.detail.property.status === "archived"} branchOf={client ? site.place.propertyId : null} book={client?.onBook} press={press} menu={site.menu} />;
}
/** Whose page this is, the way back, and the ways to reach them. */
export function PlaceHead({ back, name, address, contact, archived, branchOf, book, press, menu }: { back: { href: string; label: string }; name: string; address: string; contact: { name: string; phone: string | null } | null; archived: boolean; branchOf: string | null; book?: () => void; press?: boolean; menu: MenuAction[] }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex min-w-0 flex-1 basis-44 items-center gap-3">
        <Link href={back.href} aria-label={back.label} title={back.label} className={rounded}>
          <ChevronLeft className="size-4.5" aria-hidden />
        </Link>
        <Mark name={name} className="hidden size-11 @xl/main:grid" />
        <div className="min-w-0">
          <p className="truncate text-[1.05rem] leading-tight font-semibold tracking-[-0.025em] text-strong">{name}</p>
          <p className="truncate text-sm text-muted-foreground">
            {address}
            {archived ? ", put away" : ""}
          </p>
          {branchOf ? <BranchLine record={{ kind: "site", id: branchOf }} /> : null}
        </div>
      </div>
      <div className="flex shrink-0 gap-2">
        {contact?.phone ? <CallPress name={contact.name} phone={contact.phone} /> : null}
        <MoreMenu label="More for this building" actions={book ? [{ label: "Book a visit", onSelect: book }, ...menu] : menu} />
        {book && press ? (
          <span className="hidden @xl/main:block">
            <Button variant="secondary" onClick={book}>
              <Plus aria-hidden />
              Book a visit
            </Button>
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** One part of a building: its answer, its presses, and the agent to ask about it. */
export function PartPage({ site, at, title, actions, children, tell }: { site: Site; at: Part; title: ReactNode; actions?: ReactNode; children: ReactNode; tell?: { agent?: AgentId; chips: readonly string[] } }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <SiteHead site={site} back={at === "history" ? { href: partHref(site.place, "details"), label: "Back to details" } : { href: partHref(site.place), label: `Back to ${site.view.name}` }} />
      <Doors place={site.place} at={at === "history" ? "details" : at} waiting={site.waiting} className="hidden @2xl/main:grid" />
      {site.note}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Headline>{title}</Headline>
        {actions ? <div className="flex max-w-full flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
      {tell ? <Tell agent={tell.agent} chips={tell.chips} about={[{ table: "properties", id: site.place.propertyId }]} /> : null}
    </div>
  );
}

export const BACK = { href: BUILDINGS_PATH, label: "Back to buildings" };
export const two = "grid items-start gap-5 @4xl/main:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]";
export const column = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3";

/** A white box with its own name, and a press beside it. */
export const Named = ({ title, action, children, trace, className }: { title: string; action?: ReactNode; children: ReactNode; trace?: boolean; className?: string }) => (
  <Box trace={trace} label={title} className={cn("grid content-start gap-3", className)}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <H2>{title}</H2>
      {action}
    </div>
    {children}
  </Box>
);

/** A press that goes somewhere, looking like the presses beside it. */
export const Go = ({ href, children, variant = "outline", size, className }: { href: string; children: ReactNode; variant?: "primary" | "outline" | "ghost" | "secondary"; size?: "sm" | "default" | "lg"; className?: string }) => (
  <Link href={href} className={cn(buttonClasses({ variant, size }), "pointer-coarse:h-11", FOCUS, className)}>
    {children}
  </Link>
);

/** A busy moment is asked again without the person having to, as on a whole page (../recovery.tsx). */
function NotLoaded({ title, error, retry }: { title: string; error: unknown; retry: () => void }) {
  if (useAskAgain(error, retry)) return <Small>This is taking longer than usual. Trying again…</Small>;
  return (
    <LoadProblem title={title} onRetry={retry}>
      The rest of this page loaded. Try again.
    </LoadProblem>
  );
}

/**
 * One section beside the others. A read this person's access refuses leaves its own space empty: trying again won't change it.
 * Any other failure says so there, with Retry. Neither takes anything else on the page with it.
 */
export class Section extends Component<{ /** What is said when it fails: "… didn’t load." */ failed: string; children: ReactNode }, { error: unknown; broken: boolean }> {
  state = { error: null as unknown, broken: false };
  static getDerivedStateFromError(error: unknown) {
    return { error, broken: true };
  }
  retry = () => this.setState({ error: null, broken: false });
  render() {
    if (!this.state.broken) return this.props.children;
    return isUnavailable(this.state.error) ? null : <NotLoaded title={this.props.failed} error={this.state.error} retry={this.retry} />;
  }
}

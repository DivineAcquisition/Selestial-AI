"use client";

/**
 * One building (docs/commercial/04-pages.md): the next shift with a place open and who could take it, then a door to each
 * part of running it. Every part is the same card the property page always had, at its own address (`?part=`), so a link to it
 * can be shared and Back returns here.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import { BranchLine } from "@/components/app/branch-switch";
import { Avatar } from "@/components/app/cleaners/bits";
import { useCompany } from "@/components/app/company";
import { Door, Doors, onVioletQuiet, VioletPanel } from "@/components/app/one-answer";
import { ContractPanel } from "@/components/app/sales/contract-panel";
import { useNow } from "@/components/app/use-now";
import { ArrowLeft, CalendarIcon, Check, FileText, KeyIcon, ListChecks, MapPin, Plus, Settings2, User, Users } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { BUILDINGS_PATH, clientPath, PROPERTY_KIND_LABELS, propertyPath } from "@/lib/app/clients";
import { shiftTime } from "@/lib/app/shifts";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Card } from "./bits";
import { BuildingMark, firstName, initialsOf, Offers, useFound } from "./cover";
import { Closures, CrewCard, FacilityShifts, FloorPlans, RunningCard, type View } from "./facility";
import { SiteInspections } from "./inspections";
import type { PropertyRow } from "./parts";
import type { Profile } from "./profile";
import { SiteSupplies } from "./supplies";

const PARTS = { shifts: "Shifts", crew: "Crew", work: "What gets done", access: "Getting in", contract: "Contract", client: "Client", details: "All details" } as const;
type Part = keyof typeof PARTS;
type Cards = Record<"site" | "recent" | "work" | "quality" | "agreements" | "access" | "notes" | "service", ReactNode>;
type Shift = View["shifts"][number];

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const toFill = (shift: Shift) => Math.max(0, shift.open - shift.offersOut);

/** What the next shift comes down to, in a few words. */
export function shiftAnswer(shift: Shift | undefined): string {
  if (!shift) return "Nothing booked.";
  const open = toFill(shift);
  if (open > 0) return open === 1 ? "One spot open." : `${open} spots open.`;
  if (shift.open > 0) return "Waiting on an answer.";
  return shift.status === "in_progress" ? "The crew is on it." : "Covered.";
}

/** The shift the page opens on: the first with a place to fill, or else the next one. */
export function shiftToShow(shifts: Shift[], now: number): Shift | undefined {
  const ahead = shifts.filter((shift) => shift.status === "in_progress" || (shift.status === "scheduled" && shift.endsAt > now));
  return ahead.find((shift) => toFill(shift) > 0 && shift.startsAt > now) ?? ahead[0];
}

function Seat({ name, stage }: { name: string; stage: "in" | "asked" | "open" }) {
  const size = "size-20 @3xl/main:size-24";
  return (
    <li className="grid w-24 justify-items-center gap-2 text-center">
      <span className="relative">
        {stage === "open" ? (
          <span aria-hidden className={cn("grid place-items-center rounded-full border-[3px] border-dashed border-white/90", size)}>
            <Plus className="size-9" />
          </span>
        ) : (
          <Avatar name={name} initials={initialsOf(name)} size="xl" className={cn("text-2xl ring-4 ring-white", size, stage === "asked" && "opacity-80")} />
        )}
        {stage === "in" ? (
          <span aria-hidden className="absolute -right-0.5 -bottom-0.5 grid size-8 place-items-center rounded-full border-[3px] border-white bg-[#0f8f63] text-white">
            <Check className="size-4" strokeWidth={3} />
          </span>
        ) : null}
      </span>
      <span className="text-sm leading-tight font-semibold">
        {stage === "open" ? "Open" : firstName(name)}
        <span className="block text-xs font-medium text-white/90">{stage === "in" ? "Accepted" : stage === "asked" ? "Asked" : ""}</span>
      </span>
    </li>
  );
}

function Hero({ view, shift, more, href }: { view: View; shift: Shift | undefined; /** Other shifts with a place to fill. */ more: number; href: (part: Part) => string }) {
  const now = useNow();
  const fill = Boolean(shift && view.canManage && shift.status === "scheduled" && shift.startsAt > now && toFill(shift) > 0);
  const found = useFound(fill ? shift!.jobId : null);
  const seats = shift ? [...shift.crew.map((row) => ({ key: row.assignmentId as string, name: row.name, stage: row.stage === "offered" ? ("asked" as const) : ("in" as const) })), ...Array.from({ length: toFill(shift) }, (_, index) => ({ key: `open-${index}`, name: "", stage: "open" as const }))] : [];
  return (
    <VioletPanel label="The next shift">
      <div className={cn("grid items-center gap-6 p-5 @3xl/main:gap-10 @3xl/main:p-9", fill && "@3xl/main:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]")}>
        <div className="min-w-0">
          <p className="text-base font-medium">{shift ? shiftTime(shift, view.timezone, view.companyTimezone) : "The next two weeks"}</p>
          <h1 className="mt-1.5 font-heading text-[2.6rem] leading-none font-semibold tracking-[-0.05em] text-balance @3xl/main:text-[3.75rem]">{shiftAnswer(shift)}</h1>
          {seats.length ? (
            <ul className="mt-6 flex flex-wrap gap-x-3 gap-y-4" aria-label="On this shift">
              {seats.slice(0, 8).map((seat) => (
                <Seat key={seat.key} name={seat.name} stage={seat.stage} />
              ))}
              {seats.length > 8 ? <li className="self-center text-base font-semibold">+{seats.length - 8}</li> : null}
            </ul>
          ) : null}
          {shift && (shift.closed || shift.outside) ? <p className="mt-4 text-sm font-medium">{shift.closed ? `The building is closed then: ${shift.closed}.` : shift.outside}</p> : null}
          {more > 0 ? (
            <Link href={href("shifts")} className={cn(onVioletQuiet, "mt-6")}>
              {more === 1 ? "1 more shift needs someone" : `${more} more shifts need someone`}
            </Link>
          ) : null}
        </div>
        {fill ? (
          <div className="rounded-[1.35rem] bg-card px-4 py-2 text-foreground shadow-[0_24px_40px_-24px_rgb(15_5_60/.9)]">
            <Offers jobId={shift!.jobId} found={found} first={3} />
          </div>
        ) : null}
      </div>
    </VioletPanel>
  );
}

const names = (rows: { name: string }[]) => rows.map((row) => firstName(row.name));
const list = (items: string[]) => (items.length > 2 ? `${items.slice(0, 2).join(", ")} and ${items.length - 2} more` : items.join(" and "));

export function BuildingPage({ profile, property, siteContacts, view, cards, menu, note, onBook }: { profile: Profile; property: PropertyRow; siteContacts: { name: string; phone?: string | null }[]; view: View; cards: Cards; menu: ReactNode; note: ReactNode; onBook?: () => void }) {
  const { companyId } = useCompany();
  const now = useNow();
  const params = useSearchParams();
  const asked = params.get("part");
  const part = asked && asked in PARTS ? (asked as Part) : null;
  const here = propertyPath(profile.id, property.id);
  const href = (next: Part) => `${here}?part=${next}`;
  const id = property.id as Id<"properties">;
  const contract = useQuery(api.commercialContracts.forSetup, view.contract ? { companyId, setupId: view.contract.setupId } : "skip");
  const scope = contract?.sites.find((site) => site.key === view.contract?.siteKey) ?? null;
  const schedule = ((property.details as { taskSchedule?: { task: string }[] }).taskSchedule ?? []).length;
  const ahead = view.shifts.filter((shift) => shift.endsAt > now && shift.status !== "completed");
  const shift = shiftToShow(view.shifts, now);
  const short = ahead.filter((row) => toFill(row) > 0 && row.startsAt > now);
  const team = view.teams.find((row) => row.planId === null) ?? view.teams[0];
  const tasks = scope?.tasks.length ?? schedule;
  const back = "inline-flex min-h-9 w-fit items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500";

  if (part) {
    return (
      <div className="grid gap-5">
        <div>
          <Link href={here} className={back}>
            <ArrowLeft aria-hidden className="size-4" />
            <BuildingMark name={property.name} className="size-7 text-2xs" />
            {property.name}
          </Link>
          <h1 className="mt-1.5 font-heading text-[2rem] leading-tight font-semibold tracking-[-0.045em] text-strong @2xl/main:text-[2.5rem]">{part === "work" && tasks ? "What gets done, and when." : PARTS[part]}</h1>
        </div>
        {part === "shifts" ? (
          <div className="grid items-start gap-5 @4xl/main:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <FacilityShifts view={view} />
            <div className="grid gap-5">
              <SiteInspections propertyId={id} />
              <Closures view={view} propertyId={id} />
              {cards.recent}
            </div>
          </div>
        ) : part === "crew" ? (
          <CrewCard view={view} propertyId={id} />
        ) : part === "work" ? (
          view.contract ? <ContractPanel setupId={view.contract.setupId} siteKey={view.contract.siteKey} /> : cards.site
        ) : part === "access" ? (
          <div className="grid items-start gap-5 @4xl/main:grid-cols-2">
            <div className="grid gap-5">
              {cards.access}
              <SiteSupplies propertyId={id} />
            </div>
            <RunningCard view={view} propertyId={id} />
          </div>
        ) : part === "contract" ? (
          <div className="grid items-start gap-5 @4xl/main:grid-cols-2">
            <div className="grid gap-5">
              {view.contract ? (
                <Card title={view.contract.title}>
                  <p className="text-sm text-muted-foreground">{view.contract.status === "active" ? "Service is running under this contract." : "Agreed. Service hasn’t started at every site."}</p>
                  <Button size="sm" variant="outline" className="mt-3 max-sm:h-11" render={<Link href={`/app/agents/sales/setups/${view.contract.setupId}`} />}>
                    Open the contract
                  </Button>
                </Card>
              ) : null}
              {cards.agreements}
            </div>
            {cards.service}
          </div>
        ) : part === "client" ? (
          <Card title={profile.name}>
            <ul className="grid gap-2 text-sm">
              {[...(view.managerContact ? [{ who: "Facility manager", ...view.managerContact }] : []), ...(view.billingContact ? [{ who: "Billing", ...view.billingContact }] : []), ...siteContacts.map((row) => ({ who: "On site", name: row.name, phone: row.phone ?? null }))].map((row, index) => (
                <li key={`${row.who}-${index}`} className="flex flex-wrap justify-between gap-x-4">
                  <span className="text-muted-foreground">{row.who}</span>
                  <span className="text-strong">
                    {row.name}
                    {row.phone ? (
                      <>
                        {" · "}
                        <a href={`tel:${row.phone}`} className="underline-offset-4 hover:underline">
                          {row.phone}
                        </a>
                      </>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
            {!view.managerContact && !view.billingContact && !siteContacts.length ? <p className="text-sm text-muted-foreground">No contact for this building yet. The client’s primary contact is used.</p> : null}
            <Button size="sm" variant="outline" className="mt-4 max-sm:h-11" render={<Link href={clientPath(profile.id)} />}>
              Open {profile.name}
            </Button>
          </Card>
        ) : (
          <div className="grid items-start gap-5 @4xl/main:grid-cols-2">
            <div className="grid gap-5">
              {cards.site}
              {cards.work}
              {cards.quality}
            </div>
            <div className="grid gap-5">
              {cards.notes}
              <FloorPlans view={view} propertyId={id} />
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <Link href={BUILDINGS_PATH} className={back}>
        <ArrowLeft aria-hidden className="size-4" /> Buildings
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <BuildingMark name={property.name} className="size-13 text-base" />
          <div className="min-w-0">
            <p className="font-heading text-xl leading-tight font-semibold tracking-[-0.03em] text-strong">{property.name}</p>
            <p className="flex items-start gap-1 text-sm text-muted-foreground">
              <MapPin aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span>
                {property.address.line1}
                {property.address.line2 ? `, ${property.address.line2}` : ""}, {property.address.city} · {PROPERTY_KIND_LABELS[property.kind]}
                {property.status === "archived" ? " · archived" : ""}
              </span>
            </p>
            <BranchLine record={{ kind: "site", id: property.id }} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onBook ? (
            <Button size="sm" variant="outline" className="max-sm:h-11" onClick={onBook}>
              Book a visit
            </Button>
          ) : null}
          {menu}
        </div>
      </div>
      {note}
      <Hero view={view} shift={shift} more={short.filter((row) => row !== shift).length} href={href} />
      <Doors label={`Running ${property.name}`} className="@2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
        <Door icon={CalendarIcon} title="Shifts" detail={ahead.length ? `${ahead.length} in the next two weeks` : "None in the next two weeks"} flag={short.length ? `${short.length} short` : null} href={href("shifts")} />
        <Door icon={Users} title="Crew" detail={team?.regular.length ? `${list(names(team.regular))} first${team.backup.length ? `, ${list(names(team.backup))} as backup` : ""}` : "No regular crew"} href={href("crew")} />
        <Door icon={ListChecks} title="What gets done" detail={tasks ? `${plural(tasks, "task")}, by day` : "No task list yet"} href={href("work")} />
        <Door icon={KeyIcon} title="Getting in" detail={view.entryRules ?? (property.hasAccessInstructions ? "Access instructions on file" : "How the crew gets in")} flag={property.hasAccessInstructions ? null : "No access notes"} href={href("access")} />
        <Door icon={FileText} title="Contract" detail={view.contract ? (view.contract.status === "active" ? "Service is running" : "Agreed, not started") : "Agreements and prices"} href={href("contract")} />
        <Door icon={User} title="Client" detail={view.managerContact ? `${view.managerContact.name}, ${profile.name}` : profile.name} href={href("client")} />
      </Doors>
      <Door icon={Settings2} title="All details" detail="The site, notes, quality and floor plans" href={href("details")} />
    </div>
  );
}

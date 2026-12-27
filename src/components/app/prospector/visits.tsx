"use client";

/**
 * Visits (docs/prospector/06-calls-and-visits.md): a few doors close together as one trip, and a page for each door. A
 * person goes. Prospector picks doors that are near each other, says who to ask for and what to open with, and keeps what
 * happened. Directions open in the person's own maps app; the picture here is a sketch of how the stops lie.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Door, Doors, Headline } from "@/components/app/one-answer";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { CalendarIcon, Check, ChevronLeft, FileText, MapPin, Phone, Plus, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Blocked, GoodToKnow, Missing, NobodyYet, NotSetUp, PastTouches } from "./calls";
import { BuildingThumb, Street, Through, TripSketch, wayPaint, wayPress } from "./look";
import { HowItWent, WithSales } from "./outcome";
import { plural, PROSPECTOR_PATH, type StartedVisits } from "./shared";

export const VISITS_PATH = `${PROSPECTOR_PATH}/visits`;
const doorHref = (id: string) => `${VISITS_PATH}/${id}`;
type Stop = StartedVisits["stops"][number];

const full = (stop: { street: string; town: string }) => `${stop.street}, ${stop.town}`;
/** One door in the person's own maps app. */
const directions = (stop: { street: string; town: string }) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(full(stop))}`;
/** The whole trip, in order. */
export function tripDirections(stops: readonly { street: string; town: string }[]): string {
  const last = stops.at(-1)!;
  const between = stops.slice(0, -1).map(full);
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(full(last))}${between.length ? `&waypoints=${encodeURIComponent(between.join("|"))}` : ""}`;
}

const milesWords = (miles: number) => (miles < 0.1 ? "Next door" : `${miles} mi on`);

type Part = "nearby" | "bring" | "past";

export function VisitsScreen() {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const router = useRouter();
  const trip = useStableQuery(api.prospectorTouches.visits, { companyId });
  const plan = useMutation(api.prospectorTouches.planTrip);
  const { busy, error, run } = useRun();
  const [part, setPart] = useState<Part | null>(null);
  const [changing, setChanging] = useState(false);
  if (!trip)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="Loading today's trip">
        <Skeleton className="h-20 max-w-md rounded-2xl" />
        <Skeleton className="h-96 rounded-[1.75rem]" />
      </div>
    );
  if (!trip.started) return <NotSetUp title="Visits" />;
  const { stops, nearby } = trip;
  const may = role === "owner" || role === "manager";
  const ids = stops.map((stop) => stop.id);
  const keep = (next: string[]) => run(() => plan({ companyId, organizationIds: next as Id<"prospectorOrganizations">[] }));
  const door = (id: Part) => ({ onPress: () => setPart((current) => (current === id ? null : id)), expanded: part === id, current: part === id });
  const first = stops[0];
  const start = () =>
    run(async () => {
      if (!first) return;
      // Starting keeps the stops as they are, so the trip doesn't change behind the person.
      if (!trip.planned && may) await plan({ companyId, organizationIds: ids });
      router.push(doorHref(first.id));
    });
  const mapped = stops.filter((stop) => stop.point).length;
  const today = now ? new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long" }).format(new Date(now)) : "today";
  const walkthroughs = trip.past.filter((row) => row.outcome === "walkthrough").length;
  return (
    <div className="grid min-w-0 gap-6">
      <div className="min-w-0">
        <Headline
          over={`Visits, ${today}`}
          title={stops.length > 1 ? `${stops.length} doors, one trip.` : stops.length === 1 ? "One door to knock on." : trip.done ? "That's the trip done." : "No doors yet."}
          actions={
            stops.length && may ? (
              <Button size="lg" variant="outline" aria-expanded={changing} onClick={() => setChanging((on) => !on)}>
                {changing ? "Done changing" : "Change stops"}
              </Button>
            ) : null
          }
        />
        <FormError message={error} />
        {first ? (
          <div className={cn("grid min-w-0 gap-4 @3xl/main:gap-5", mapped > 0 && "@3xl/main:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]")}>
            {mapped > 0 ? <TripSketch stops={stops} className="aspect-[6/5] w-full @3xl/main:aspect-auto @3xl/main:min-h-[30rem]" /> : null}
            <section aria-label="Stops in order" className="flex min-w-0 flex-col rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5">
              <ol className="grid divide-y divide-border">
                {stops.map((stop, i) => (
                  <li key={stop.id} className="flex min-w-0 items-center gap-3 py-3 first:pt-1">
                    <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full text-base font-semibold", i === 0 ? "bg-[#5426cf] text-white" : "bg-brand-soft text-brand-300")}>
                      {i + 1}
                    </span>
                    <BuildingThumb target={stop.target} className="max-[24rem]:hidden" />
                    <Link href={doorHref(stop.id)} className="min-w-0 flex-1 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500">
                      <span className="block truncate text-base font-semibold tracking-[-0.015em] text-strong">{stop.name}</span>
                      <span className="block truncate text-sm text-muted-foreground">{stop.street}</span>
                    </Link>
                    {changing ? (
                      <Button size="icon" variant="ghost" aria-label={`Take ${stop.name} off the trip`} disabled={busy} onClick={() => void keep(ids.filter((id) => id !== stop.id))}>
                        <X className="size-5" aria-hidden />
                      </Button>
                    ) : (
                      <span className="shrink-0 text-sm font-medium text-muted-foreground">{i > 0 && stop.miles !== null ? milesWords(stop.miles) : ""}</span>
                    )}
                  </li>
                ))}
              </ol>
              {changing ? <p className="pt-3 text-sm text-muted-foreground">Take one off here, or add one from the doors nearby.</p> : null}
              <div className="mt-auto grid gap-2 pt-5">
                <button type="button" disabled={busy} onClick={() => void start()} className={cn(wayPress, "w-full")} style={wayPaint("visit")}>
                  <MapPin className="size-5 shrink-0" aria-hidden /> <span className="truncate">Start with {first.name}</span>
                </button>
                <a href={tripDirections(stops)} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center justify-center rounded-2xl text-sm font-semibold text-brand-300 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                  Open the whole trip in Google Maps
                </a>
                {mapped < stops.length && !trip.planned && may ? (
                  <button type="button" disabled={busy} onClick={() => void keep(ids)} className="min-h-11 rounded-2xl text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
                    Keep these and find them on the map
                  </button>
                ) : null}
              </div>
            </section>
          </div>
        ) : (
          <NobodyYet way="visit" done={trip.done} missing={trip.noStreet ? `${plural(trip.noStreet, "business has", "businesses have")} no street address on file.` : null} />
        )}
      </div>

      <Doors label="More visits" className="@2xl/main:grid-cols-3">
        <Door icon={MapPin} title={nearby.length ? `${nearby.length} more nearby` : "No more nearby"} detail={nearby.length ? nearby.slice(0, 2).map((stop) => stop.name).join(", ") : "Every door you can knock on is here"} {...door("nearby")} />
        <Door icon={FileText} title="What to bring" detail="Four things, and what each is for" {...door("bring")} />
        <Door icon={CalendarIcon} title="Past visits" detail={trip.past.length ? [plural(trip.past.length, "visit"), walkthroughs ? plural(walkthroughs, "walkthrough") : null].filter(Boolean).join(", ") : "None yet"} {...door("past")} />
      </Doors>

      {part === "nearby" || changing ? (
        <Panel title="More doors nearby">
          {nearby.length ? (
            <ul className="grid gap-1 @4xl/main:grid-cols-2 @4xl/main:gap-x-6">
              {nearby.map((stop: Stop) => (
                <li key={stop.id} className="flex min-w-0 items-center gap-3 rounded-2xl p-2">
                  <BuildingThumb target={stop.target} />
                  <Link href={doorHref(stop.id)} className="min-w-0 flex-1 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500">
                    <span className="block truncate text-base font-semibold text-strong">{stop.name}</span>
                    <span className="block truncate text-sm text-muted-foreground">{[stop.street, stop.miles !== null ? `${stop.miles} mi away` : null].filter(Boolean).join(", ")}</span>
                  </Link>
                  {may ? (
                    <Button size="sm" variant="outline" className="max-sm:h-11" aria-label={`Add ${stop.name} to the trip`} disabled={busy || ids.length >= 10} onClick={() => void keep([...ids, stop.id])}>
                      <Plus className="size-4" aria-hidden /> Add
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Every business that fits and has a street address is already on the trip.</p>
          )}
          {trip.noStreet ? <p className="mt-3 text-sm text-muted-foreground">{plural(trip.noStreet, "more business fits", "more businesses fit")} but {trip.noStreet === 1 ? "has" : "have"} no street address on file.</p> : null}
        </Panel>
      ) : null}
      {part === "bring" && !changing ? (
        <Panel title="What to bring">
          <ul className="grid gap-3 text-base text-foreground @2xl/main:grid-cols-2">
            {[
              ["A one-page flyer for each stop", "For when there is nobody to speak with."],
              ["Your card", "With the number you answer."],
              ["Proof of insurance", "Buildings often ask before they let a cleaner in."],
              ["Somewhere to write", "Or the note box on each door's page."],
            ].map(([what, why]) => (
              <li key={what} className="flex items-start gap-3">
                <span aria-hidden className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-300">
                  <Check className="size-4" />
                </span>
                <span>
                  <span className="block font-semibold text-strong">{what}</span>
                  <span className="block text-sm text-muted-foreground">{why}</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {part === "past" && !changing ? <PastTouches title="Past visits" rows={trip.past} empty="Doors you knock on are kept here, with what happened at each." /> : null}
    </div>
  );
}

export function DoorScreen({ id }: { id: string }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const now = useNow();
  const brief = useStableQuery(api.prospectorTouches.prepare, { companyId, kind: "visit", organizationId: id as Id<"prospectorOrganizations"> });
  const trip = useStableQuery(api.prospectorTouches.visits, { companyId });
  const [seen, setSeen] = useState<string[]>([]);
  const [sold, setSold] = useState<{ name: string; opportunityId: string | null } | null>(null);
  const stops = trip?.started ? trip.stops : [];
  const done = trip?.started ? trip.done : 0;
  const at = stops.findIndex((stop) => stop.id === id);
  const next = stops.find((stop) => stop.id !== id) ?? null;
  const nextPress = next ? { href: doorHref(next.id), label: `On to ${next.name}` } : { href: VISITS_PATH, label: "Back to the trip" };
  const address = brief?.address ?? null;
  const head = (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <Link href={VISITS_PATH} className="inline-flex min-h-11 items-center gap-2 rounded-xl pr-3 text-lg font-semibold tracking-[-0.02em] text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        <ChevronLeft className="size-5 text-muted-foreground" aria-hidden />
        {at >= 0 ? `Stop ${done + at + 1} of ${done + stops.length}` : "Visits"}
      </Link>
      <span className="flex items-center gap-4">
        {at >= 0 ? <span className="max-sm:hidden"><Through at={done + at + 1} of={done + stops.length} way="visit" /></span> : null}
        {address && !sold ? (
          <a href={directions(address)} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-brand-soft px-4 text-base font-semibold text-brand-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
            <MapPin className="size-5" aria-hidden /> Directions
          </a>
        ) : null}
      </span>
    </div>
  );
  if (sold)
    return (
      <div className="grid min-w-0 gap-5">
        {head}
        <WithSales name={sold.name} opportunityId={sold.opportunityId} next={nextPress} way="visit" />
      </div>
    );
  if (brief === undefined)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="Loading the stop">
        <Skeleton className="h-11 w-48 rounded-xl" />
        <Skeleton className="h-96 rounded-[1.75rem]" />
      </div>
    );
  if (brief === null) return <Missing kind="visit" back={VISITS_PATH} />;
  if (brief.blocked || !address)
    return (
      <div className="grid min-w-0 gap-5">
        {head}
        <Blocked brief={brief} back={VISITS_PATH} label="See today's trip" />
      </div>
    );
  return (
    <div className="grid min-w-0 gap-6">
      {head}
      <div className="grid min-w-0 gap-4 @3xl/main:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] @3xl/main:gap-5">
        <Street target={brief.target} className="min-h-80 @3xl/main:min-h-[30rem]">
          <h1 className="font-heading text-[1.9rem] leading-[1.05] font-semibold tracking-[-0.045em] text-balance @3xl/main:text-[2.3rem]">{brief.name}</h1>
          <p className="mt-1 text-base font-medium">{address.street}</p>
          <p className="text-sm">{address.town}</p>
        </Street>
        <div className="grid min-w-0 content-start gap-4">
          <section className="min-w-0 rounded-[1.75rem] border border-border bg-card p-6 shadow-(--elevation-xs)">
            <p className="text-sm font-medium text-muted-foreground">Ask for</p>
            <h2 className="mt-1 font-heading text-[2rem] leading-[1.05] font-semibold tracking-[-0.045em] text-strong @3xl/main:text-[2.5rem]">{brief.askFor.name}</h2>
            {brief.askFor.title ? <p className="mt-1 text-base text-muted-foreground">{brief.askFor.title}</p> : null}
            <div className="mt-5 border-t border-border pt-5">
              <p className="text-sm font-medium text-muted-foreground">Open with</p>
              <p className="mt-1.5 font-heading text-[1.3rem] leading-[1.3] font-semibold tracking-[-0.025em] text-strong">“{brief.say}”</p>
            </div>
            {brief.phone ? (
              <a href={`tel:${brief.phone.dial}`} className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-brand-300 hover:underline">
                <Phone className="size-4.5" aria-hidden /> Nobody there? {brief.phone.shown}
              </a>
            ) : null}
          </section>
          <section aria-labelledby="look-for" className="min-w-0 rounded-[1.75rem] border border-border bg-card p-5 shadow-(--elevation-xs) sm:p-6">
            <h2 id="look-for" className="text-sm font-medium text-muted-foreground">
              Look for
            </h2>
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              {brief.look.map((item) => {
                const on = seen.includes(item);
                return (
                  <button key={item} type="button" aria-pressed={on} onClick={() => setSeen(on ? seen.filter((row) => row !== item) : [...seen, item])} className={cn("flex min-h-13 min-w-0 items-center gap-2.5 rounded-2xl px-3 text-left text-base leading-tight focus-visible:outline-2 focus-visible:outline-brand-500", on ? "bg-[#d3f3e6] text-[#0a4c39] dark:bg-[#12392f] dark:text-[#a5ecd3]" : "bg-muted/60 text-strong hover:bg-muted")}>
                    <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full", on ? "bg-[#147d5e] text-white" : "ring-2 ring-line-strong ring-inset")}>
                      {on ? <Check className="size-4" /> : null}
                    </span>
                    {item}
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-sm text-muted-foreground">Tick what you see. It goes to Sales with the walkthrough.</p>
          </section>
        </div>
      </div>
      <HowItWent
        key={brief.id}
        kind="visit"
        brief={brief}
        noticed={seen}
        now={now}
        onDone={(outcome, opportunityId) => {
          if (outcome === "walkthrough") setSold({ name: brief.name, opportunityId });
          else router.push(next ? doorHref(next.id) : VISITS_PATH);
        }}
      />
      <section className="min-w-0 rounded-[1.75rem] border border-border bg-card p-6">
        <GoodToKnow brief={brief} way="visit" />
      </section>
    </div>
  );
}

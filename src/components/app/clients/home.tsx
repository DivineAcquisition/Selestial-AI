"use client";

/**
 * A client's home or rental: what it is like, how to get in, and what the crew, the client and the office each wrote about it.
 * How to get in shows only to Owners and Managers, and only when they press for it; the server never sends it to anyone else.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Choice, IconTile, Line, WHITE } from "@/components/app/agreements/look";
import { AgreementsForRecord } from "@/components/app/agreements/record";
import { BranchLine } from "@/components/app/branch-switch";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { NewVisitForm } from "@/components/app/screens/forms";
import { QualityOnProperty } from "@/components/app/screens/quality/context";
import { BathtubIcon, Bed, BriefcaseBusiness, Building2, CalendarIcon, CircleDollarSign, Clock, HeartIcon, HomeLineIcon, KeyIcon, Lock, MapPin, NotebookPenIcon, PawIcon, PenLine, Plus, RepeatIcon, TeamIcon, User, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields/confirm";
import { Skeleton } from "@/components/ui/skeleton";
import { usd } from "@/lib/app/agreement-words";
import { CADENCE_LABELS, clientPath, PROPERTY_KIND_LABELS, propertyPath } from "@/lib/app/clients";
import { callClient, countWord, phoneWords, plural } from "@/lib/app/client-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Box, DIVIDE, Figure, H2, linkText, Named, Small } from "./look";
import type { PropertyRow } from "./parts";
import { PartPage, type Profile } from "./profile";
import { AddressChange, PropertyForm, type Detail } from "./properties";
import { VisitRow } from "./services";
import { Work } from "./work";

const KIND_ICON: Record<string, LucideIcon> = { home: HomeLineIcon, short_term_rental: KeyIcon, property_manager: BriefcaseBusiness, office: Building2, commercial: Building2 };
const addressOf = (row: PropertyRow) => [row.address.line1, row.address.line2, row.address.city].filter(Boolean).join(", ");
type Fact = { figure: string; label: string; icon: LucideIcon };

/** What a place is like, as figures. Only what was written down. */
function factsOf(row: PropertyRow): Fact[] {
  const d = row.details as Record<string, unknown>;
  const count = (value: unknown, one: string, many: string, icon: LucideIcon): Fact | null => (value === undefined || value === null || value === "" ? null : { figure: Number(value).toLocaleString("en-US"), label: Number(value) === 1 ? one : many, icon });
  const rows =
    row.kind === "short_term_rental"
      ? [count(d.beds, "bed to make", "beds to make", Bed), count(d.maxGuests, "guest", "guests", TeamIcon)]
      : [count(d.bedrooms, "bed", "beds", Bed), d.bathrooms === undefined ? null : { figure: `${d.bathrooms}${d.halfBaths ? ".5" : ""}`, label: Number(d.bathrooms) === 1 && !d.halfBaths ? "bath" : "baths", icon: BathtubIcon }, count(d.squareFeet, "sq ft", "sq ft", HomeLineIcon), count(d.floors, "floor", "floors", Building2)];
  return rows.filter((fact): fact is Fact => fact !== null);
}

/** Every place, when there is more than one, or none yet. */
export function Places({ profile, onAdd }: { profile: Profile; onAdd: () => void }) {
  const open = profile.properties.filter((p) => p.status === "active");
  const away = profile.properties.filter((p) => p.status !== "active");
  return (
    <PartPage
      profile={profile}
      at="home"
      title={open.length ? `${countWord(open.length)} place${open.length === 1 ? "" : "s"}.` : "No address yet."}
      press={
        <Button variant={open.length ? "outline" : "primary"} size="lg" onClick={onAdd}>
          <Plus aria-hidden /> {open.length ? "Another place" : "Add where you clean"}
        </Button>
      }
    >
      {open.length ? (
        <ul className="grid gap-2.5 @3xl/main:grid-cols-2">
          {open.map((row) => (
            <li key={row.id}>
              <PlaceRow row={row} profile={profile} />
            </li>
          ))}
        </ul>
      ) : (
        <Box>
          <Small>Visits need an address. Add where {callClient(profile)} wants cleaned.</Small>
        </Box>
      )}
      {away.length ? (
        <details className="text-sm">
          <summary className={cn(linkText, "cursor-pointer")}>{away.length} put away</summary>
          <ul className="mt-2 grid gap-2.5 @3xl/main:grid-cols-2">
            {away.map((row) => (
              <li key={row.id}>
                <PlaceRow row={row} profile={profile} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </PartPage>
  );
}

function PlaceRow({ row, profile }: { row: PropertyRow; profile: Profile }) {
  const facts = factsOf(row).map((fact) => `${fact.figure} ${fact.label}`);
  return <Choice icon={KIND_ICON[row.kind] ?? HomeLineIcon} href={propertyPath(profile.id, row.id)} title={row.name} detail={[PROPERTY_KIND_LABELS[row.kind], row.name === row.address.line1 ? row.address.city : addressOf(row), ...facts, row.hasAccessInstructions ? "how to get in is written down" : null].filter(Boolean).join(", ")} className="h-full" />;
}

export function PlacePage({ profile, propertyId, onAdd }: { profile: Profile; propertyId: string; onAdd: () => void }) {
  const { companyId, timezone } = useCompany();
  const detail = useQuery(api.clientProperties.detail, { companyId, propertyId: propertyId as Id<"properties"> });
  const [dialog, setDialog] = useState<"edit" | "address" | "book" | null>(null);
  const archive = useMutation(api.clientProperties.archive);
  const { busy, error, run } = useRun();
  const { ask, element: confirmDialog } = useConfirm();
  const router = useRouter();
  const close = () => setDialog(null);
  const known = profile.properties.find((row) => row.id === propertyId);
  if (detail === undefined)
    return (
      <PartPage profile={profile} at="home" title={known ? `${known.name}.` : "Their place"}>
        <Skeleton className="h-32 rounded-3xl" />
        <Skeleton className="h-56 rounded-3xl" />
      </PartPage>
    );
  const p = detail.property;
  const rental = p.kind === "short_term_rental";
  const away = p.status !== "active";
  const facts = factsOf(p);
  const others = profile.properties.filter((row) => row.status === "active").length > 1;
  return (
    <PartPage
      profile={profile}
      at="home"
      title={`${p.name}.`}
      press={
        <>
          <Button variant="outline" size="lg" onClick={() => setDialog("edit")}>
            <PenLine aria-hidden /> Edit
          </Button>
          <Button variant="outline" size="lg" onClick={onAdd}>
            <Plus aria-hidden /> Another place
          </Button>
          {away ? null : (
            <Button variant="secondary" size="lg" onClick={() => setDialog("book")}>
              Book {rental ? "a turnover" : "a visit"}
            </Button>
          )}
        </>
      }
    >
      {confirmDialog}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Small className="flex items-center gap-2">
          <MapPin aria-hidden className="size-4 shrink-0 text-brand-300" />
          {addressOf(p)}, {p.address.region} {p.address.postalCode}
          {p.kind === "home" ? "" : `. ${PROPERTY_KIND_LABELS[p.kind]}`}
          {away ? ". Put away" : ""}
        </Small>
        {others ? (
          <Link href={clientPath(profile.id, "properties")} className={cn(linkText, "inline-flex items-center")}>
            All their places
          </Link>
        ) : null}
      </div>
      <FormError message={error} />
      {facts.length ? (
        <div role="group" aria-label={rental ? "The rental" : "The home"} className="grid gap-2 @2xl/main:gap-3" style={{ gridTemplateColumns: `repeat(${facts.length}, minmax(0, 1fr))` }}>
          {facts.map((fact) => (
            <div key={fact.label} className={cn("grid min-w-0 content-between gap-3 rounded-2xl p-3.5 @2xl/main:min-h-28 @2xl/main:rounded-3xl @2xl/main:p-5", WHITE)}>
              <fact.icon aria-hidden className="size-5 text-brand-300 @2xl/main:size-6" />
              <span className="min-w-0">
                <Figure className="text-2xl @2xl/main:text-[2rem]">{fact.figure}</Figure>
                <span className="mt-1 block text-sm text-muted-foreground">{fact.label}</span>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <Choice icon={HomeLineIcon} title="Its size isn’t written down" detail="The price and how long a visit takes come from it" onPress={() => setDialog("edit")} />
      )}
      <div className="grid items-start gap-5 @4xl/main:grid-cols-2">
        <div className="grid min-w-0 gap-5">
          <GettingIn detail={detail} onChange={() => setDialog("edit")} />
          <Here title="Coming up here" none="Nothing booked here." visits={detail.upcoming} timezone={timezone} />
        </div>
        <Notes detail={detail} profile={profile} rental={rental} />
      </div>
      <Here title="Last visits here" none="No visits here yet." visits={detail.history} timezone={timezone} />
      {detail.work.length ? (
        <Named title="Being worked on here">
          <ul className={DIVIDE}>
            {detail.work.map((row) => (
              <Work key={row.id} row={row} />
            ))}
          </ul>
        </Named>
      ) : null}
      <div className="grid items-start gap-5 @4xl/main:grid-cols-2">
        <Named title="Quality">
          <QualityOnProperty propertyId={p.id as Id<"properties">} />
        </Named>
        <Box label="Agreements for this place" className="empty:hidden">
          <AgreementsForRecord table="properties" id={p.id} title="Agreements for this place" />
        </Box>
      </div>
      <BranchLine record={{ kind: "site", id: p.id }} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" onClick={() => setDialog("address")}>
          Move it to a new address
        </Button>
        {detail.canManage && !away ? (
          <Button
            variant="ghost"
            loading={busy}
            onClick={() =>
              void ask({
                title: `Put ${p.name} away?`,
                body: "It’s no longer offered for new visits. Its history is kept.",
                confirmLabel: "Put it away",
                cancelLabel: "Keep it",
                action: async () => {
                  await run(() => archive({ companyId, propertyId: p.id, expectedRevision: p.revision }));
                  router.push(clientPath(profile.id, "properties"));
                },
              })
            }
          >
            Put this place away
          </Button>
        ) : null}
      </div>
      <Modal open={dialog === "edit"} onClose={close} title={`Edit ${p.name}`} description="What the client sees, what the crew is told and what stays in the office are kept apart.">
        <PropertyForm profile={profile} property={p} onDone={close} />
      </Modal>
      <Modal open={dialog === "address"} onClose={close} title="Move it to a new address" description="Booked visits go to the new address. You see what it affects before you save.">
        <AddressChange detail={detail} onDone={close} />
      </Modal>
      <Modal open={dialog === "book"} onClose={close} title={rental ? "Book a turnover" : "Book a visit"} description="The price comes from your services, or this place’s own price if it has one.">
        <NewVisitForm initial={{ customerId: profile.id, propertyId: p.id }} onDone={close} />
      </Modal>
    </PartPage>
  );
}

/** How the crew gets in. The words stay covered until someone who may see them presses for them. */
function GettingIn({ detail, onChange }: { detail: Detail; onChange: () => void }) {
  const [shown, setShown] = useState(false);
  const p = detail.property;
  return (
    <Box trace className="grid gap-3" label="Getting in">
      <div className="flex flex-wrap items-center gap-3">
        <IconTile icon={KeyIcon} />
        <H2 className="flex-1">Getting in</H2>
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Lock aria-hidden className="size-3.5" /> Owners and Managers
        </span>
      </div>
      {p.accessInstructions && shown ? <p className="rounded-2xl bg-brand-500/[.06] px-4 py-3 text-base leading-relaxed whitespace-pre-line text-strong dark:bg-brand-500/15">{p.accessInstructions}</p> : <p className="text-base leading-relaxed text-strong">{p.hasAccessInstructions ? "It’s written down here. A cleaner sees it on a visit they said yes to." : "How to get in isn’t written down yet."}</p>}
      {detail.canManage ? (
        <div className="flex flex-wrap gap-2">
          {p.accessInstructions ? (
            <Button variant="secondary" aria-expanded={shown} onClick={() => setShown(!shown)}>
              {shown ? "Cover it" : "Show it"}
            </Button>
          ) : null}
          <Button variant={p.accessInstructions ? "ghost" : "secondary"} onClick={onChange}>
            {p.accessInstructions ? "Change it" : "Write it down"}
          </Button>
        </div>
      ) : null}
      <Small>{detail.siteContacts.length ? `${detail.siteContacts.map((c) => `${c.name}${c.phone ? `, ${phoneWords(c.phone)}` : ""}`).join("; ")} meets the crew.` : "The main contact meets the crew."}</Small>
    </Box>
  );
}

function Notes({ detail, profile, rental }: { detail: Detail; profile: Profile; rental: boolean }) {
  const p = detail.property;
  const d = p.details as Record<string, unknown>;
  const laundry = d.laundry === "on_site" ? "Laundry on site" : d.laundry === "off_site" ? "Laundry off site" : d.laundry === "none" ? "No laundry" : null;
  const lines: { icon: LucideIcon; title: string; detail: string }[] = [
    ...(rental && (d.checkoutTime || d.checkinTime) ? [{ icon: Clock, title: `Out by ${d.checkoutTime ?? "?"}, in from ${d.checkinTime ?? "?"}`, detail: "The time there is to turn it over" }] : []),
    ...(rental && (laundry || d.supplies) ? [{ icon: Bed, title: [laundry, d.supplies ? String(d.supplies) : null].filter(Boolean).join(". "), detail: "Laundry and restocking" }] : []),
    ...(p.clientNotes ? [{ icon: HeartIcon, title: p.clientNotes, detail: `What ${callClient(profile)} asked for` }] : []),
    ...(p.crewNotes ? [{ icon: TeamIcon, title: p.crewNotes, detail: "For the crew" }] : []),
    ...(d.pets ? [{ icon: PawIcon, title: String(d.pets), detail: "Pets" }] : []),
    ...(p.parking ? [{ icon: MapPin, title: p.parking, detail: "Parking and where to go" }] : []),
    ...(detail.canManage && p.officeNotes ? [{ icon: NotebookPenIcon, title: p.officeNotes, detail: "Office only. Owners and Managers." }] : []),
  ];
  return (
    <div className="grid min-w-0 gap-2.5">
      {lines.map((line) => (
        <Line key={line.detail} icon={line.icon} title={<span className="whitespace-pre-line">{line.title}</span>} detail={line.detail} />
      ))}
      {detail.plans.map((plan) => (
        <Choice key={plan.id} icon={RepeatIcon} href={`${clientPath(profile.id, "services")}?view=plans&plan=${plan.id}`} title={[plan.service, plan.kind === "standing" ? "as needed" : plan.cadence ? CADENCE_LABELS[plan.cadence].toLowerCase() : null].filter(Boolean).join(", ")} detail={`${plan.state === "active" ? "Running" : plan.state === "setup" ? "Not started" : "Paused"}${plan.priceCents !== null ? `, ${usd(plan.priceCents)}` : ""}`} />
      ))}
      {detail.prices.map((row) => (
        <Choice key={row.id} icon={CircleDollarSign} href={`/app/services/${row.serviceId}`} title={`${usd(row.baseCents)} for ${row.service.toLowerCase()}`} detail={`This place’s own price${row.untilWords ? `, ${row.untilWords}` : ""}`} />
      ))}
      {lines.length + detail.plans.length + detail.prices.length === 0 ? <Line icon={User} title="Nothing written about it yet" detail="Notes for the crew, parking and what they asked for go here" /> : null}
    </div>
  );
}

function Here({ title, none, visits, timezone }: { title: string; none: string; visits: Detail["upcoming"]; timezone: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? visits : visits.slice(0, 2);
  return (
    <section aria-label={title} className="grid min-w-0 content-start gap-2.5">
      <H2 className="px-1">{title}</H2>
      {visits.length ? (
        <ul className="grid gap-2.5">
          {shown.map((visit) => (
            <li key={visit.id}>
              <VisitRow visit={visit} timezone={timezone} />
            </li>
          ))}
        </ul>
      ) : (
        <Line icon={CalendarIcon} title={none} />
      )}
      {visits.length > 2 ? (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={cn(linkText, "cursor-pointer justify-self-start px-1")}>
          {all ? "Show fewer" : `${plural(visits.length - 2, "more", "more")}`}
        </button>
      ) : null}
    </section>
  );
}

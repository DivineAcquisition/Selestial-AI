"use client";

/** A building on a plan without building crews: its visits, notes, way in and papers stay, and the page says what the plan leaves out. */
import type { Detail } from "@/components/app/clients/properties";
import type { MenuAction } from "@/components/app/clients/menu";
import type { Profile } from "@/components/app/clients/profile";
import { Day, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { QualityOnProperty } from "@/components/app/screens/quality/context";
import { and, firstName, hours } from "@/lib/app/building-words";

import type { Id } from "../../../../convex/_generated/dataModel";
import { Agreements, Services } from "./contract";
import { Notes, SiteFacts } from "./details";
import { Codes, EditCodes } from "./getting-in";
import { Agent, Crew, Headline, Row } from "./look";
import { BACK, column, Go, Named, PlaceHead } from "./site";
import { useState } from "react";

export function LockedBuilding({ profile, detail, why, menu, note, onEdit, onBook }: { profile: Profile; detail: Detail; why: string | null; menu: MenuAction[]; note: React.ReactNode; onEdit: () => void; onBook?: () => void }) {
  const { role } = useCompany();
  const [codes, setCodes] = useState(false);
  const p = detail.property;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <PlaceHead back={BACK} name={p.name} address={`${p.address.line1}, ${p.address.city}`} contact={detail.siteContacts.find((row) => row.phone) ?? null} archived={p.status === "archived"} branchOf={p.id} book={onBook} press menu={menu} />
      {note}
      <Headline>{detail.upcoming.length ? "Visits are booked here." : "Nothing booked here."}</Headline>
      {why ? <Row trace stack picture={<Agent className="size-11" />} title="Building crews and shift coverage" detail={`${why} The visits below and their crews stay as they are.`} right={role === "owner" ? <Go href="/app/settings/billing?tab=plan">See plans</Go> : undefined} /> : null}
      <div className="grid items-start gap-5 @3xl/main:grid-cols-2">
        <div className={column}>
          <Visits title="Coming up" visits={detail.upcoming} timezone={detail.companyTimezone} />
          <Visits title="Done" visits={detail.history} timezone={detail.companyTimezone} />
          <Agreements id={p.id} />
        </div>
        <div className={column}>
          <Codes detail={detail} onEdit={() => setCodes(true)} />
          {p.parking ? <Row title={p.parking} detail="Parking and where to go" /> : null}
          <SiteFacts detail={detail} onEdit={onEdit} />
          <Notes detail={detail} />
          <Services detail={detail} />
          <Named title="Quality here">
            <QualityOnProperty propertyId={p.id as Id<"properties">} />
          </Named>
          <Small className="px-1">{profile.name} is the client.</Small>
        </div>
      </div>
      <EditCodes open={codes} detail={detail} onClose={() => setCodes(false)} />
    </div>
  );
}

function Visits({ title, visits, timezone }: { title: string; visits: Detail["upcoming"]; timezone: string }) {
  const open = useDetail();
  if (!visits.length) return null;
  return (
    <Named title={title}>
      <ul className="grid gap-2">
        {visits.map((visit) => (
          <li key={visit.id}>
            <Row onPress={() => open({ kind: "job", id: visit.id })} picture={<Day at={visit.startsAt} timezone={timezone} />} title={visit.outcome} detail={[hours(visit, timezone), visit.crew.length ? and(visit.crew.map(firstName)) : null].filter(Boolean).join(", ")} right={<Crew people={visit.crew.map((name) => ({ name, stage: "accepted" }))} open={visit.staffing?.open ?? 0} offersOut={visit.staffing?.offersOut ?? 0} />} />
          </li>
        ))}
      </ul>
    </Named>
  );
}

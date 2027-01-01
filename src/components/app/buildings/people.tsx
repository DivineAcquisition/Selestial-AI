"use client";

/** Who to call about a building, at the client and on the team. */
import { useQuery } from "convex/react";
import { useState } from "react";

import { Who } from "@/components/app/agreements/look";
import { Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { Button } from "@/components/ui/button";
import { firstName, plural } from "@/lib/app/building-words";
import { clientPath } from "@/lib/app/clients";
import { phoneWords } from "@/lib/app/client-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { CallPress } from "./front";
import { Agent, HAIR, Row } from "./look";
import { EditPeople } from "./panels";
import { column, Go, Named, PartPage, Section, type Site } from "./site";

type Person = { key: string; name: string; role: string; phone: string | null; email: string | null };
export function peopleOf(site: Site): Person[] {
  const { view, client } = site;
  const rows: Person[] = [
    ...(view.managerContact ? [{ key: view.managerContact.id as string, name: view.managerContact.name, role: view.managerContact.title ?? "Facility manager", phone: view.managerContact.phone, email: view.managerContact.email }] : []),
    ...(client?.detail.siteContacts.map((row) => ({ key: row.id as string, name: row.name, role: row.title ?? "On site", phone: row.phone, email: row.email })) ?? []),
    ...(view.billingContact ? [{ key: view.billingContact.id as string, name: view.billingContact.name, role: "Gets the bills", phone: view.billingContact.phone, email: view.billingContact.email }] : []),
  ];
  // One person can be two of these: they are listed once, with everything they are.
  return rows.filter((row, at) => rows.findIndex((item) => item.key === row.key) === at).map((row) => ({ ...row, role: [...new Set(rows.filter((item) => item.key === row.key).map((item) => item.role))].join(", ") }));
}

export function People({ site }: { site: Site }) {
  const { view, client } = site;
  const [open, setOpen] = useState(false);
  const people = peopleOf(site);
  const call = people.find((row) => row.phone);
  const canEdit = view.canEditDetails && Boolean(view.options);
  const name = client?.profile.name;
  return (
    <PartPage site={site} at="client" title={call ? `Call ${firstName(call.name)} first.` : people.length ? "No phone number yet." : "Nobody to call yet."} actions={canEdit ? <Button size="lg" variant="outline" onClick={() => setOpen(true)}>Change</Button> : undefined} tell={{ agent: "customer-care", chips: [call ? `Has ${firstName(call.name)} written lately?` : "Who do we talk to here?", call ? `Help me write to ${firstName(call.name)}` : "What did they last ask for?"] }}>
      <div className="grid items-start gap-5 @3xl/main:grid-cols-2">
        <Named title={name ? `At ${name}` : "At the client"} action={client ? <Go href={clientPath(client.profile.id)} variant="ghost" size="sm">Open the client</Go> : undefined}>
          {people.length ? (
            <ul>
              {people.map((row) => (
                <li key={row.key} className={cn("flex items-center gap-3 py-3", HAIR)}>
                  <Who name={row.name} className="size-11" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold tracking-[-0.02em] text-strong">{row.name}</span>
                    <span className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">{[row.role, row.phone ? phoneWords(row.phone) : row.email].filter(Boolean).join(", ")}</span>
                  </span>
                  {row.phone ? <CallPress name={row.name} phone={row.phone} /> : null}
                </li>
              ))}
            </ul>
          ) : (
            <Small>No contact for this building. The client’s main contact is used.</Small>
          )}
        </Named>
        <div className={column}>
          <Named title="On your team">
            {view.supervisor ? (
              <div className="flex items-center gap-3">
                <Who name={view.supervisor.name} className="size-11" />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold tracking-[-0.02em] text-strong">{firstName(view.supervisor.name)} answers for it</span>
                  <span className="block text-sm text-muted-foreground">Told {plural(view.alertHours, "hour")} before if a shift is short</span>
                </span>
              </div>
            ) : (
              <Small>Nobody answers for it yet. The Owner is told {plural(view.alertHours, "hour")} before if a shift is short.</Small>
            )}
          </Named>
          {client ? (
            <Section failed="Care’s requests didn’t load.">
              <CareRow site={site} />
            </Section>
          ) : null}
        </div>
      </div>
      <EditPeople open={open} site={site} onClose={() => setOpen(false)} />
    </PartPage>
  );
}

function CareRow({ site }: { site: Site }) {
  const { companyId } = useCompany();
  const profile = site.client!.profile;
  const care = useQuery(api.clientCare.forRecord, { companyId, customerId: profile.id });
  if (!care) return null;
  const open = care.rows.filter((row) => row.open).length;
  return <Row href={clientPath(profile.id, "conversations")} picture={<Agent agent="customer-care" tone={open ? "wait" : "clear"} className="size-10" />} title={open ? `Care has ${plural(open, "request")} open here` : "Care has nothing open here"} detail={`Messages from ${profile.name}`} />;
}

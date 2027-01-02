"use client";

/**
 * Everything about who a client is: the people, what they like, who looks after them, where they are with you, what an agent
 * has in hand, and what happened. Private notes are for Owners and Managers, and the server never sends them to anyone else.
 */
import { useQuery } from "convex/react";
import { useState } from "react";

import { Line, Who } from "@/components/app/agreements/look";
import { ConversationsOnRecord } from "@/components/app/agent-collab/on-record";
import { BranchLine } from "@/components/app/branch-switch";
import { useCompany } from "@/components/app/company";
import { BrandMark } from "@/components/app/integration-mark";
import { Modal } from "@/components/app/modal";
import { QualityOnCustomer } from "@/components/app/screens/quality/context";
import { useNow } from "@/components/app/use-now";
import { ChatIcon, HeartIcon, Lock, PenLine, Phone, Plus, TeamIcon, User } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { shortDay } from "@/lib/app/agreement-words";
import { callClient, dayKey, phoneWords } from "@/lib/app/client-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ContactForm } from "./edit";
import { Happened, Work } from "./work";
import { DIVIDE, linkText, Named, Small } from "./look";
import type { ContactRow } from "./parts";
import { PortalAccess } from "./portal-access";
import { PartPage, useClientActions, type Profile } from "./profile";

const CHANNEL: Record<string, string> = { sms: "Text them", email: "Email them", phone: "Call them" };
const SOURCE: Record<string, string> = { manual: "Added by your team", google_lead: "Came from a Google ad", import: "Brought in from a list", booking: "First came from a booking" };
const ROLE: Record<string, string> = { primary: "Main contact", billing: "Gets the bills", signer: "Signs", site: "Meets the crew" };

export function DetailsTab({ profile }: { profile: Profile }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const summary = useQuery(api.clients.summary, { companyId, customerId: profile.id });
  const actions = useClientActions(profile);
  const [contact, setContact] = useState<ContactRow | "new" | null>(null);
  const close = () => setContact(null);
  const today = now ? dayKey(now, timezone) : dayKey(profile.updatedAt, timezone);
  const on = (at: number) => shortDay(dayKey(at, timezone), today);
  const who = callClient(profile);
  const edit = () => actions.open("edit");
  const likes = profile.communication;
  const reach = [likes.preferredChannel ? CHANNEL[likes.preferredChannel] : null, likes.bestTime || null, likes.language || null].filter(Boolean).join(", ");
  const change = (label: string, run: () => void) => (
    <Button size="sm" variant="ghost" aria-label={label} onClick={run}>
      Change
    </Button>
  );
  return (
    <PartPage
      profile={profile}
      at="details"
      title={`All about ${who}.`}
      press={
        <Button variant="outline" size="lg" onClick={edit}>
          <PenLine aria-hidden /> Edit
        </Button>
      }
    >
      <div className="grid items-start gap-5 @4xl/main:grid-cols-2">
        <div className="grid min-w-0 gap-5">
          <Named
            title="People"
            action={
              <Button size="sm" variant="secondary" onClick={() => setContact("new")}>
                <Plus aria-hidden /> Add
              </Button>
            }
          >
            {profile.contacts.length ? (
              <ul className={DIVIDE}>
                {profile.contacts.map((row) => (
                  <Person key={row.id} row={row} profile={profile} onEdit={() => setContact(row)} />
                ))}
              </ul>
            ) : (
              <Small>Nobody yet. Add who to reach.</Small>
            )}
          </Named>
          {profile.properties.some((row) => row.kind === "commercial" || row.kind === "office") ? <PortalAccess customerId={profile.id} /> : null}
        </div>
        <div className="grid min-w-0 gap-2.5">
          <Line icon={HeartIcon} title={<span className="whitespace-pre-line">{profile.preferences ?? "What they like isn’t written down"}</span>} detail="Every crew sees this">
            {profile.preferences ? null : change("Write down what they like", edit)}
          </Line>
          <Line icon={ChatIcon} title={reach ? reach.charAt(0).toUpperCase() + reach.slice(1) : "How to reach them isn’t written down"} detail={`How ${who} likes to hear from you`}>
            {reach ? null : change("Write down how to reach them", edit)}
          </Line>
          <Line picture={profile.owner ? <Who name={profile.owner.name} className="size-10" /> : undefined} icon={TeamIcon} title={profile.owner ? `${profile.owner.name} looks after them` : "Nobody looks after them yet"} detail="On your team">
            {change("Change who looks after them", edit)}
          </Line>
          <Line icon={User} title={`${profile.relationshipWords}${profile.relationshipAt ? ` since ${on(profile.relationshipAt)}` : ""}`} detail={[profile.relationshipNote, profile.relationshipAt && on(profile.relationshipAt) === on(profile.createdAt) ? null : `Here since ${on(profile.createdAt)}`, profile.categories.map((c) => c.label).join(", ")].filter(Boolean).join(". ")}>
            {profile.status === "archived" ? null : change("Change where they are with you", () => actions.open("relationship"))}
          </Line>
          {profile.source ? <Line picture={profile.source === "google_lead" ? <BrandMark words="Google Ads" size="sm" /> : undefined} icon={User} title={SOURCE[profile.source] ?? profile.source} detail="Where they came from" /> : null}
          {profile.privateNotes ? <Line icon={Lock} title={<span className="whitespace-pre-line">{profile.privateNotes}</span>} detail="Private. Owners and Managers only." /> : null}
          <BranchLine record={{ kind: "client", id: profile.id }} />
        </div>
      </div>
      {summary === undefined ? (
        <Skeleton className="h-48 rounded-3xl" />
      ) : (
        <>
          {summary.handling.length ? (
            <Named title="Being worked on">
              <ul className={DIVIDE}>
                {summary.handling.map((row) => (
                  <Work key={row.id} row={row} />
                ))}
              </ul>
            </Named>
          ) : null}
          <ConversationsOnRecord table="customers" id={profile.id} className="rounded-3xl" />
          <Named title="Quality">
            <QualityOnCustomer customerId={profile.id} />
          </Named>
          <Named title="What happened">
            <Happened items={summary.activity} />
          </Named>
        </>
      )}
      <Modal open={contact !== null} onClose={close} title={contact === "new" ? "Add someone" : "Edit this person"} description="Say who to reach for what: the bills, signing, or meeting the crew.">
        <ContactForm customerId={profile.id as Id<"customers">} contact={contact === "new" ? null : contact} properties={profile.properties} onDone={close} />
      </Modal>
      {actions.dialogs}
    </PartPage>
  );
}

function Person({ row, profile, onEdit }: { row: ContactRow; profile: Profile; onEdit: () => void }) {
  const roles = row.roles.map((role, i) => (i ? ROLE[role].toLowerCase() : ROLE[role])).join(", ");
  const where = row.roles.includes("site") && row.propertyIds.length ? ` at ${row.propertyIds.map((id) => profile.properties.find((p) => p.id === id)?.name ?? "a place").join(", ")}` : "";
  return (
    <li className="flex flex-wrap items-center gap-3.5 py-3 first:pt-0 last:pb-0">
      <Who name={row.name} className="size-11 text-[0.95rem]" />
      <div className="min-w-0 flex-1 basis-40">
        <p className="font-semibold tracking-[-0.02em] text-strong">
          {row.name}
          {row.title ? <span className="font-normal text-muted-foreground">, {row.title}</span> : null}
        </p>
        {roles ? (
          <Small className="leading-snug">
            {roles}
            {where}
          </Small>
        ) : null}
        <p className="flex flex-wrap gap-x-3 text-sm">
          {row.phone ? (
            <a href={`tel:${row.phone}`} className={cn(linkText, "inline-flex items-center gap-1.5")}>
              <Phone aria-hidden className="size-3.5" /> {phoneWords(row.phone)}
            </a>
          ) : null}
          {row.email ? (
            <a href={`mailto:${row.email}`} className={cn(linkText, "inline-flex items-center break-all")}>
              {row.email}
            </a>
          ) : null}
        </p>
      </div>
      <Button size="sm" variant="ghost" aria-label={`Edit ${row.name}`} onClick={onEdit}>
        Edit
      </Button>
    </li>
  );
}

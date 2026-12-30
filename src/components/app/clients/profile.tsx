"use client";

/**
 * A client's own page: /app/clients/<id>/<part>. The front says how the year has gone and what is next; each part has its own
 * address and its own page. The page offers the client to Chat as context, so a question asked from here is about this client,
 * with the asker's own permissions.
 */
import { useMutation, useQuery } from "convex/react";
import { useState, useSyncExternalStore, type ReactNode } from "react";

import { useOfferChatContext } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { NewVisitForm } from "@/components/app/screens/forms";
import { Skeleton } from "@/components/ui/skeleton";
import { useCopy } from "@/lib/app/clipboard";
import { clientPath, CLIENTS_PATH, type TabId } from "@/lib/app/clients";
import { dayKey } from "@/lib/app/client-words";
import { shortDay } from "@/lib/app/agreement-words";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BillingTab } from "./billing";
import { ConversationsTab } from "./conversations";
import { DetailsTab } from "./details";
import { PapersTab } from "./documents";
import { ArchiveForm, EditClientForm, RelationshipForm } from "./edit";
import { ClientHead, Doors, Heading, type DoorId } from "./look";
import type { MenuAction } from "./menu";
import { OverviewTab } from "./overview";
import { PropertiesTab } from "./properties";
import { VisitsTab } from "./services";
import { directoryHref } from "./state";

export type Profile = NonNullable<ReturnType<typeof useQuery<typeof api.clients.profile>>>;
type Dialog = "edit" | "relationship" | "archive" | "book" | null;

const noSubscription = () => () => undefined;

export function ClientProfileScreen({ customerId, tab, propertyId }: { customerId: string; tab: TabId; propertyId: string | null }) {
  const { companyId } = useCompany();
  const profile = useQuery(api.clients.profile, { companyId, customerId: customerId as Id<"customers"> });
  useOfferChatContext(profile ? [{ table: "customers", id: profile.id }, ...(propertyId ? [{ table: "properties" as const, id: propertyId }] : [])] : null);
  if (profile === undefined)
    return (
      <div className="grid gap-5" aria-busy="true" aria-label="Loading the client">
        <Skeleton className="h-11 w-64 rounded-2xl" />
        <Skeleton className="h-10 w-full max-w-md rounded-2xl" />
        <Skeleton className="h-64 rounded-3xl" />
      </div>
    );
  switch (tab) {
    case "overview":
      return <OverviewTab profile={profile} />;
    case "services":
      return <VisitsTab profile={profile} />;
    case "conversations":
      return <ConversationsTab profile={profile} />;
    case "documents":
      return <PapersTab profile={profile} />;
    case "billing":
      return <BillingTab profile={profile} />;
    case "properties":
      return <PropertiesTab profile={profile} propertyId={propertyId} />;
    case "details":
      return <DetailsTab profile={profile} />;
  }
}

export type ClientActions = {
  /** The one most useful next step, where there is one. */
  main: { label: string; run?: () => void; href?: string } | null;
  menu: MenuAction[];
  dialogs: ReactNode;
  open: (dialog: Dialog) => void;
  busy: boolean;
  error: string | null;
  /** Said under the name when they aren't a current client. */
  standing: string | null;
};

const STANDING: Record<string, string> = { prospect: "Not a client yet", paused: "On a break", former: "No longer a client" };

/** What can be done with a client, the same from their page and from the panel beside the list. */
export function useClientActions(profile: Profile): ClientActions {
  const { companyId, timezone } = useCompany();
  const restore = useMutation(api.clients.restore);
  const { busy, error, run } = useRun();
  const { copy } = useCopy();
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);
  const archived = profile.status === "archived";
  const places = profile.properties.filter((row) => row.status === "active");
  const sales = `/app/agents/sales/new?mode=booking&customer=${profile.id}&from=customer`;
  const main: ClientActions["main"] = archived
    ? profile.canManage
      ? { label: "Bring them back", run: () => void run(() => restore({ companyId, customerId: profile.id })) }
      : null
    : profile.relationship === "prospect"
      ? // Someone who isn't a client is quoted and booked in Sales; booking there makes them one, on this same record.
        { label: "Quote or book in Sales", href: sales }
      : places.length
        ? { label: "Book a visit", run: () => setDialog("book") }
        : { label: "Add where you clean", href: `${clientPath(profile.id, "properties")}?add=1` };
  const menu: MenuAction[] = [
    ...(main && main.label !== "Book a visit" ? [{ label: main.label, ...(main.href ? { href: main.href } : { onSelect: main.run }) }] : []),
    ...(places.length && !archived ? [{ label: "Book a visit", onSelect: () => setDialog("book") }] : []),
    { label: "Edit their details", onSelect: () => setDialog("edit") },
    { label: "Change where they are with you", onSelect: () => setDialog("relationship"), disabled: archived },
    ...(main?.href === sales ? [] : [{ label: "A booking in Sales", href: sales }]),
    { label: "A proposal in Sales", href: `/app/agents/sales/new?mode=proposal&customer=${profile.id}&from=customer` },
    { label: "An agreement", href: `/app/agreements/new?mode=selestial&customer=${profile.id}` },
    { label: "Copy a link to them", onSelect: () => void copy(`${window.location.origin}${clientPath(profile.id)}`) },
    ...(profile.canManage && !archived ? [{ label: "Put them away", onSelect: () => setDialog("archive"), danger: true }] : []),
  ];
  const today = dayKey(profile.updatedAt, timezone);
  return {
    main,
    menu,
    open: setDialog,
    busy,
    error,
    standing: archived ? `Put away${profile.archivedAt ? ` ${shortDay(dayKey(profile.archivedAt, timezone), today)}` : ""}${profile.archivedReason ? `. ${profile.archivedReason}` : ""}` : (STANDING[profile.relationship] ?? null),
    dialogs: (
      <>
        <Modal open={dialog === "edit"} onClose={close} title={`Edit ${profile.name}`}>
          <EditClientForm profile={profile} onDone={close} />
        </Modal>
        <Modal open={dialog === "relationship"} onClose={close} title="Where they are with you" description="This changes nothing else: not their plan, their visits or their bills.">
          <RelationshipForm profile={profile} onDone={close} />
        </Modal>
        <Modal open={dialog === "archive"} onClose={close} title={`Put ${profile.name} away`} description="They leave your lists and keep every record. You can bring them back.">
          <ArchiveForm profile={profile} onDone={close} />
        </Modal>
        <Modal open={dialog === "book"} onClose={close} title="Book a visit" description="The price comes from your services. Dispatch starts finding a cleaner once it’s booked.">
          <NewVisitForm initial={{ customerId: profile.id, propertyId: places[0]?.id }} onDone={close} />
        </Modal>
      </>
    ),
  };
}

/** The way back to the list as it was left: the same search, filters and place. */
export const useListHref = () => useSyncExternalStore(noSubscription, directoryHref, () => CLIENTS_PATH);

/** A page about one part of a client: whose it is, the doors to the other parts, then its answer. */
export function PartPage({ profile, at, title, press, children }: { profile: Profile; at: DoorId; title: ReactNode; press?: ReactNode; children: ReactNode }) {
  const { companyId } = useCompany();
  const actions = useClientActions(profile);
  const latest = useQuery(api.clientConversations.latest, { companyId, customerId: profile.id });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <ClientHead profile={profile} back={clientPath(profile.id)} backLabel={`Back to ${profile.name}`} actions={actions.menu} />
      <Doors profile={profile} at={at} waiting={at === "messages" ? 0 : latest?.waiting} className="hidden @2xl/main:grid" />
      <Heading actions={press}>{title}</Heading>
      {children}
      {actions.dialogs}
    </div>
  );
}

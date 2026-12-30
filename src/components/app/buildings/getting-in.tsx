"use client";

/**
 * How the crew gets in, and what they read first. Codes stay covered until an Owner or Manager shows them; a cleaner sees them on
 * a visit they said yes to. They are never in search or summaries.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { Side, Who } from "@/components/app/agreements/look";
import { Box, FIGURE, H2, Small } from "@/components/app/clients/look";
import type { Detail } from "@/components/app/clients/properties";
import { SiteSupplies } from "@/components/app/clients/supplies";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { EyeOffIcon, FilesIcon, KeyIcon, MapPin, ShieldIcon, WrenchIcon, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { few, firstName, night } from "@/lib/app/building-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { aheadOf } from "./building";
import { Row } from "./look";
import { EditGettingIn } from "./panels";
import { column, PartPage, type Site } from "./site";

const sentence = (text: string) => text.trim().split(/(?<=[.!?])\s|\n/)[0]!.replace(/[.!?]+$/, "");

export function GettingIn({ site }: { site: Site }) {
  const { view, client, now } = site;
  const [open, setOpen] = useState<"in" | "codes" | null>(null);
  const next = aheadOf(view.shifts, now).find((shift) => shift.crew.some((row) => row.stage !== "offered"));
  const crew = next?.crew.filter((row) => row.stage !== "offered").map((row) => row.name) ?? [];
  const parking = client?.detail.property.parking;
  const lines: { icon: LucideIcon; words: string | null | undefined; label: string }[] = [
    { icon: KeyIcon, words: view.entryRules, label: "Entry" },
    { icon: ShieldIcon, words: view.safety, label: "Safety" },
    ...(client ? [{ icon: MapPin, words: parking, label: "Parking and where to go" }] : []),
    { icon: FilesIcon, words: view.storage, label: "Where supplies are kept" },
    { icon: WrenchIcon, words: view.equipment, label: "Equipment" },
  ];
  const title = view.entryRules ? sentence(view.entryRules) : null;
  return (
    <PartPage site={site} at="access" title={title && title.length <= 60 ? `${title}.` : client?.detail.property.hasAccessInstructions ? "How the crew gets in." : "Say how the crew gets in."} actions={view.canEditDetails ? <Button size="lg" variant="outline" onClick={() => setOpen("in")}>Edit</Button> : undefined} tell={{ chips: ["Who can see the codes?", "What does the crew read before they go in?"] }}>
      <div className="grid items-start gap-5 @3xl/main:grid-cols-2">
        <div className={column}>
          {client ? <Codes detail={client.detail} onEdit={() => setOpen("codes")} /> : null}
          <SiteSupplies propertyId={site.place.propertyId as Id<"properties">} />
        </div>
        <div className={column}>
          {next && crew.length ? (
            <Row
              picture={
                <span aria-hidden className="flex shrink-0">
                  {crew.slice(0, 2).map((name, i) => (
                    <Who key={name} name={name} className={cn("ring-2 ring-white dark:ring-[#1d1a2a]", i > 0 && "-ml-2")} />
                  ))}
                </span>
              }
              title={`${few(crew.map(firstName))} ${crew.length === 1 ? "has" : "have"} it for ${night(next.startsAt, now, view.timezone)}`}
              detail="Anyone who says yes sees how to get in"
            />
          ) : null}
          {lines.map((row) => (
            <Row key={row.label} icon={row.icon} title={row.words ? <span className="whitespace-pre-line">{row.words}</span> : <span className="font-medium text-muted-foreground">Not set</span>} detail={row.label} />
          ))}
        </div>
      </div>
      <EditGettingIn open={open === "in"} site={site} onClose={() => setOpen(null)} />
      {client ? <EditCodes open={open === "codes"} detail={client.detail} onClose={() => setOpen(null)} /> : null}
    </PartPage>
  );
}

export function Codes({ detail, onEdit }: { detail: Detail; onEdit: () => void }) {
  const [shown, setShown] = useState(false);
  const p = detail.property;
  const words = p.accessInstructions;
  return (
    <Box trace label="Codes and keys" className="grid gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <KeyIcon aria-hidden className="size-6 text-brand-300" />
          <H2>Codes and keys</H2>
        </div>
        {p.hasAccessInstructions && !shown ? (
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <EyeOffIcon aria-hidden className="size-4" />
            Hidden
          </span>
        ) : null}
      </div>
      {!p.hasAccessInstructions ? (
        <p className="text-strong">None on record.</p>
      ) : shown && words ? (
        <p className="text-lg leading-snug font-semibold tracking-[-0.02em] whitespace-pre-line text-strong">{words}</p>
      ) : (
        <p aria-hidden className={cn("text-3xl tracking-[0.18em]", FIGURE)}>
          • • • •
        </p>
      )}
      <Small>Owners and Managers can show it, and a cleaner sees it on a visit they said yes to. It never shows in search or summaries.</Small>
      {detail.canManage ? (
        <div className="flex flex-wrap gap-2">
          {p.hasAccessInstructions ? (
            <Button variant="secondary" className="pointer-coarse:h-11" aria-expanded={shown} onClick={() => setShown(!shown)}>
              {shown ? "Hide it" : "Show it"}
            </Button>
          ) : null}
          <Button variant="ghost" className="pointer-coarse:h-11" onClick={onEdit}>
            {p.hasAccessInstructions ? "Change it" : "Add codes or keys"}
          </Button>
        </div>
      ) : null}
    </Box>
  );
}

export function EditCodes({ open, detail, onClose }: { open: boolean; detail: Detail; onClose: () => void }) {
  return (
    <Side open={open} onClose={onClose} title="Codes, keys and parking" lead="Never in search or summaries.">
      {open ? <CodesForm detail={detail} onDone={onClose} /> : null}
    </Side>
  );
}
function CodesForm({ detail, onDone }: { detail: Detail; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.clientProperties.save);
  const { busy, error, run } = useRun();
  const p = detail.property;
  const [value, setValue] = useState({ access: p.accessInstructions ?? "", parking: p.parking ?? "" });
  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)] gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({ companyId, customerId: p.customerId, propertyId: p.id, expectedRevision: p.revision, kind: p.kind, label: p.label ?? "", details: p.details, parking: value.parking, crewNotes: p.crewNotes ?? "", clientNotes: p.clientNotes ?? "", officeNotes: p.officeNotes ?? "", accessInstructions: value.access });
          onDone();
        });
      }}
    >
      <Field label="Codes and keys" hint="Door codes, lockboxes, alarms, badges.">
        <TextArea rows={4} value={value.access} onChange={(event) => setValue({ ...value, access: event.target.value })} maxLength={2000} />
      </Field>
      <Field label="Parking and where to go" hint="The crew sees this.">
        <TextArea rows={2} value={value.parking} onChange={(event) => setValue({ ...value, parking: event.target.value })} maxLength={500} />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
        Save
      </Button>
    </form>
  );
}

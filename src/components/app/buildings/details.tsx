"use client";

/** The building itself: its size and hours, the notes and who each is for, floor plans, Quality's standard, and what happened here. */
import { useMutation } from "convex/react";
import { useRef, useState } from "react";

import { Who } from "@/components/app/agreements/look";
import { Box, Pills, Small } from "@/components/app/clients/look";
import type { Detail } from "@/components/app/clients/properties";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError, useRun } from "@/components/app/form";
import { RoundPress } from "@/components/app/agreements/look";
import { QualityOnProperty } from "@/components/app/screens/quality/context";
import { FileText, Lock, NotebookPenIcon, Plus, UserCheckIcon, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/components/ui/fields/confirm";
import { and, clock, firstName, plural } from "@/lib/app/building-words";
import { PROPERTY_KIND_LABELS } from "@/lib/app/clients";
import { dayKey } from "@/lib/app/client-words";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { fillHref, partHref } from "./doors";
import { Agent, HAIR, Row } from "./look";
import { column, Go, Named, PartPage, type Site } from "./site";

type Facts = { squareFeet?: number; floors?: number; occupants?: number; serviceDays?: number[]; serviceWindow?: { from: string; to: string } };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const at = (time: string) => {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
};
/** Dispatch's own work of finding a crew for a shift. */
export const isCover = (card: Detail["work"][number]) => card.agent === "dispatch" && /^Cover the /.test(card.title);
/** Visits of the plan that fall on a day they are closed, as Dispatch wrote them down: the day, and the work it opened. */
export const closedDays = (detail: Detail | undefined) =>
  (detail?.work ?? [])
    .filter((card) => card.agent === "dispatch" && /building is closed/i.test(`${card.title} ${card.next ?? ""}`))
    .flatMap((card) => {
      const date = /\d{4}-\d{2}-\d{2}/.exec(card.next ?? "")?.[0];
      return date ? [{ id: card.id, date }] : [];
    });
export const factsOf = (detail: Detail) => {
  const d = detail.property.details as Facts;
  return [
    { label: "Kind", words: PROPERTY_KIND_LABELS[detail.property.kind] ?? null },
    { label: "Size", words: d.squareFeet ? `${d.squareFeet.toLocaleString("en-US")} sq ft` : null },
    { label: "Floors", words: d.floors ? String(d.floors) : null },
    { label: "People there", words: d.occupants ? String(d.occupants) : null },
    { label: "Cleaned on", words: d.serviceDays?.length ? and(d.serviceDays.map((day) => DAYS[day]!)) : null },
    { label: "Between", words: d.serviceWindow ? `${at(d.serviceWindow.from)} and ${at(d.serviceWindow.to)}` : null },
  ];
};

export function SiteFacts({ detail, onEdit }: { detail: Detail; onEdit?: () => void }) {
  return (
    <Named
      title="The place"
      action={
        onEdit ? (
          <Button variant="ghost" size="sm" className="pointer-coarse:h-11" onClick={onEdit}>
            Edit
          </Button>
        ) : undefined
      }
    >
      <dl>
        {factsOf(detail).map((row) => (
          <div key={row.label} className={cn("flex items-baseline justify-between gap-4 py-2.5 text-sm", HAIR)}>
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className={cn("text-right", row.words ? "font-medium text-strong" : "text-muted-foreground")}>{row.words ?? "Not recorded"}</dd>
          </div>
        ))}
      </dl>
    </Named>
  );
}

export function Notes({ detail }: { detail: Detail }) {
  const p = detail.property;
  const note = (words: string | null | undefined) => (words ? <span className="whitespace-pre-line">{words}</span> : <span className="font-medium text-muted-foreground">No note</span>);
  return (
    <>
      <Row icon={NotebookPenIcon} title={note(p.crewNotes)} detail="For the crew" />
      <Row icon={UserCheckIcon} title={note(p.clientNotes)} detail="What the client asked for" />
      {detail.canManage ? <Row icon={Lock} title={note(p.officeNotes)} detail="Only Owners and Managers see this" /> : null}
    </>
  );
}

export function Details({ site }: { site: Site }) {
  const { view, client } = site;
  const { supervisor } = useCompany();
  const size = client ? (client.detail.property.details as Facts).squareFeet : undefined;
  const open = useDetail();
  // Finding a crew for each shift is what Shifts shows, one by one. A closed day is asked about in Tasks. This is
  // everything else that is open here.
  const shown = new Set(view.contract ? closedDays(client?.detail).map((row) => row.id as string) : []);
  const work = (client?.detail.work ?? []).filter((card) => !isCover(card) && !shown.has(card.id));
  return (
    <PartPage site={site} at="details" title={size ? `${size.toLocaleString("en-US")} square feet.` : `About ${view.name}.`} actions={<Go href={partHref(site.place, "history")} size="lg">What happened here</Go>} tell={{ chips: ["What should a new cleaner know here?", "What has changed here lately?"] }}>
      <div className="grid items-start gap-5 @3xl/main:grid-cols-2">
        <div className={column}>
          {client ? <SiteFacts detail={client.detail} onEdit={client.onEdit} /> : null}
          <FloorPlans site={site} />
          {client ? (
            <Named title="Quality here">
              <QualityOnProperty propertyId={site.place.propertyId as Id<"properties">} />
            </Named>
          ) : null}
        </div>
        <div className={column}>
          {client ? <Notes detail={client.detail} /> : null}
          <Agents site={site} />
          {work.map((card) => (
            <Row
              key={card.id}
              onPress={supervisor ? undefined : () => open(card.approvalId ? { kind: "approval", id: card.approvalId } : { kind: "task", id: card.id })}
              picture={<Agent agent={card.agent} tone={card.approvalId ? "you" : "wait"} className="size-10" />}
              title={card.title}
              detail={card.next ?? card.blocker ?? card.state}
            />
          ))}
        </div>
      </div>
    </PartPage>
  );
}

/** Who does what at this building, and the way to what they did. */
function Agents({ site }: { site: Site }) {
  const does = { dispatch: "Fills the shifts", quality: "Looks at each visit", retention: "Minds the contract" } as const;
  const on = site.view.agents.filter((agent) => agent !== "retention" || site.view.contract).map((agent) => ({ agent, does: does[agent] }));
  if (!on.length) return null;
  return (
    <Named title="Agents on it" action={<Go href={partHref(site.place, "history")} variant="ghost" size="sm">What they did</Go>}>
      <ul className="grid gap-3">
        {on.map((row) => (
          <li key={row.agent} className="flex items-center gap-3">
            <Agent agent={row.agent} className="size-10" />
            <span className="min-w-0">
              <span className="block font-semibold tracking-[-0.02em] text-strong capitalize">{row.agent}</span>
              <span className="block text-sm text-muted-foreground">{row.does}</span>
            </span>
          </li>
        ))}
      </ul>
    </Named>
  );
}

export function FloorPlans({ site }: { site: Site }) {
  const { companyId } = useCompany();
  const { view } = site;
  const propertyId = site.place.propertyId as Id<"properties">;
  const uploadUrl = useMutation(api.commercialFacilities.uploadUrl);
  const add = useMutation(api.commercialFacilities.addFile);
  const remove = useMutation(api.commercialFacilities.removeFile);
  const { busy, error, run } = useRun();
  const { ask, element } = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const upload = (file: File) =>
    run(async () => {
      const url = await uploadUrl({ companyId });
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
      if (!response.ok) throw Object.assign(new Error(), { data: { message: "The upload did not go through. Try again." } });
      const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
      await add({ companyId, propertyId, revision: view.revision, storageId, name: file.name });
    });
  return (
    <Named
      title="Floor plans"
      action={
        view.canEditDetails ? (
          <Button variant="ghost" size="sm" className="pointer-coarse:h-11" loading={busy} aria-label="Add a floor plan" onClick={() => input.current?.click()}>
            <Plus aria-hidden />
            Add
          </Button>
        ) : undefined
      }
    >
      {element}
      {view.files.length ? (
        <ul className="grid gap-2">
          {view.files.map((file) => (
            <li key={file.storageId} className="flex items-center gap-3">
              <FileText aria-hidden className="size-5 shrink-0 text-brand-300" />
              {file.url ? (
                <a href={file.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-medium text-strong underline-offset-4 hover:underline">
                  {file.name}
                </a>
              ) : (
                <span className="min-w-0 flex-1 text-sm text-muted-foreground">
                  {file.name}. {file.words}
                </span>
              )}
              {view.canEditDetails ? <RoundPress icon={X} label={`Remove ${file.name}`} onPress={() => void ask({ title: `Remove ${file.name}?`, body: "The file is deleted and can’t be brought back.", confirmLabel: "Remove the file", cancelLabel: "Keep it", action: async () => void (await remove({ companyId, propertyId, revision: view.revision, storageId: file.storageId })) })} /> : null}
            </li>
          ))}
        </ul>
      ) : (
        <Small>None on file. Only your office sees these.</Small>
      )}
      <input ref={input} type="file" accept="application/pdf,image/*" className="sr-only" tabIndex={-1} aria-label="Choose a floor plan" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} />
      <FormError message={error} />
    </Named>
  );
}

// ── What happened ─────────────────────────────────────────────────────────────────────────────────

type Which = "all" | "agents" | "people";
export function Happened({ site }: { site: Site }) {
  const { companyId } = useCompany();
  const { view, now } = site;
  const [which, setWhich] = useState<Which>("all");
  const [more, setMore] = useState(false);
  const data = useStableQuery(api.commercialFacilities.happened, now ? { companyId, propertyId: site.place.propertyId as Id<"properties">, asOf: now } : "skip");
  const rows = (data?.rows ?? []).filter((row) => which === "all" || (which === "agents") === (row.who.kind === "agent"));
  const shown = more ? rows : rows.slice(0, 20);
  const zone = data?.timezone ?? view.timezone;
  const today = dayKey(now, zone);
  const days = [...new Set(shown.map((row) => dayKey(row.at, zone)))];
  const dayName = (key: string) => (key === today ? "Today" : new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" }).format(new Date(`${key}T12:00:00Z`)));
  const waiting = new Set(view.shifts.filter((shift) => shift.state === "needs_yes").map((shift) => shift.jobId as string));
  return (
    <PartPage site={site} at="history" title="What happened here." tell={{ chips: ["What did you do here this week?", "Who has worked here most?"] }}>
      <Pills label="Whose work" at={which} onPick={setWhich} items={[{ id: "all", label: "Everything" }, { id: "agents", label: "Agents" }, { id: "people", label: "People" }]} />
      {data === undefined ? (
        <Skeleton className="h-64 rounded-3xl" />
      ) : !rows.length ? (
        <Box>
          <Small>Nothing in the last two weeks.</Small>
        </Box>
      ) : (
        <div className="grid gap-5">
          {days.map((day) => {
            let asked = false;
            return (
              <section key={day} aria-label={dayName(day)} className="grid gap-2 @2xl/main:grid-cols-[7.5rem_minmax(0,1fr)] @2xl/main:gap-4">
                <h2 className="text-sm font-semibold text-muted-foreground @2xl/main:pt-4">{dayName(day)}</h2>
                <Box label={dayName(day)} className="px-4 py-0 @2xl/main:px-5 @2xl/main:py-0">
                  <ul>
                    {shown
                      .filter((row) => dayKey(row.at, zone) === day)
                      .map((row) => {
                        // The newest pick on a shift that still waits for a yes can be opened from here.
                        const open = !asked && row.who.kind === "agent" && row.text.startsWith("picked") && row.jobId !== null && waiting.has(row.jobId);
                        if (open) asked = true;
                        return (
                          <li key={row.id} className={cn("flex items-center gap-3.5 py-3", HAIR)}>
                            {row.who.agent ? <Agent agent={row.who.agent} tone={open && site.mayDecide ? "you" : undefined} className="size-10" /> : <Who name={row.who.name} className="size-10" />}
                            <span className="min-w-0 flex-1">
                              <span className="block text-[0.95rem] leading-snug font-semibold tracking-[-0.02em] text-strong">
                                {row.who.kind === "agent" ? row.who.name : firstName(row.who.name)} {row.text}
                              </span>
                              <span className="block text-sm text-muted-foreground">{[row.detail, open ? "Waiting for a yes" : null, clock(row.at, zone)].filter(Boolean).join(". ")}</span>
                            </span>
                            {open ? <Go href={fillHref(site.place, row.jobId!)} variant={site.mayDecide ? "primary" : "outline"}>Open it</Go> : null}
                          </li>
                        );
                      })}
                  </ul>
                </Box>
              </section>
            );
          })}
          {rows.length > shown.length ? (
            <Button variant="outline" className="justify-self-center pointer-coarse:h-11" onClick={() => setMore(true)}>
              Show {plural(rows.length - shown.length, "earlier thing")}
            </Button>
          ) : null}
        </div>
      )}
    </PartPage>
  );
}

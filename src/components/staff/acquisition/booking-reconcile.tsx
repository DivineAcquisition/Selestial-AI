"use client";

/**
 * Staff › Growth › Settings › Bookings: whether Selestial's booked calls agree across Cal.com, Setup, the pipeline,
 * GoHighLevel and Meta (convex/growthReconcile.ts). Reading changes nothing. Filing is a separate step for the bookings
 * someone ticks, and sends nothing.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { ListSkeleton, formatWhen } from "@/components/staff/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type View = FunctionReturnType<typeof api.growthReconcile.overview>;
const DAY = 86_400_000;
const PIPELINE: Record<string, string> = { filed: "in the pipeline", ready: "missing from the pipeline", no_email: "with no email", other_person: "naming a different person", waiting_for_host: "waiting for the host", not_a_sales_call: "not sales calls", own_test: "the host's own tests", erased: "from people who asked to be forgotten", never_confirmed: "never confirmed", unverified: "not confirmed by Cal.com", other_calendar: "from another calendar" };
const CRM: Record<string, string> = { in_ghl: "have an opportunity", queued: "waiting to sync", working: "syncing", completed: "synced, no opportunity id", needs_attention: "need attention", failed: "failed to sync", not_sent: "not sent" };
const META: Record<string, string> = { accepted: "accepted by Meta", pending: "waiting to send", sending: "sending", retry: "being retried", held: "held", failed: "failed", withdrawn: "withdrawn", suppressed_consent: "held back: no consent", suppressed_duplicate: "held back: already counted", consent_denied: "visitor said no to advertising", no_choice_recorded: "no advertising choice recorded", cancelled_first: "cancelled before it could count", missing: "should have an event and don't" };
const OUTCOME: Record<string, string> = { attended: "attended", no_show: "missed by the prospect", host_absent: "not held, not the prospect's absence", not_recorded: "past, nobody recorded what happened", cancelled: "cancelled", upcoming: "still to come" };
const list = (counts: Record<string, number>, words: Record<string, string>) => Object.entries(counts).filter(([, n]) => n > 0).map(([key, n]) => `${n} ${words[key] ?? key.replace(/_/g, " ")}`).join(" · ") || "none";

export function BookingReconcile({ canEdit }: { canEdit: boolean }) {
  const [days, setDays] = useState(30);
  // Fixed when the window is chosen, so the query isn't asked again on every render.
  const [now, setNow] = useState(() => Date.now());
  const data = useQuery(api.growthReconcile.overview, { from: now - days * DAY, to: now });
  return (
    <>
      <Panel
        title="Do the booking counts agree?"
        action={
          <div role="group" aria-label="Window" className="flex gap-1">
            {[7, 30, 60, 90].map((n) => (
              <Button key={n} size="sm" variant={n === days ? "secondary" : "ghost"} aria-pressed={n === days} onClick={() => { setDays(n); setNow(Date.now()); }}>
                {n} days
              </Button>
            ))}
          </div>
        }
      >
        {data === undefined ? <ListSkeleton /> : <Counts data={data} canEdit={canEdit} />}
      </Panel>
      {data ? <Ownership rows={data.ownership} /> : null}
    </>
  );
}

function Counts({ data, canEdit }: { data: View; canEdit: boolean }) {
  const rows = [
    { label: "Confirmed bookings", words: `${data.confirmed}: ${data.byCalendar.cal} Cal.com, ${data.byCalendar.iclosed} iClosed, ${data.byCalendar.ghl} GoHighLevel. A moved call counts once, on the day it was first confirmed.` },
    { label: "Setup funnel", words: `${data.setup}. It leaves out the ${data.outcomes.cancelled} cancelled.` },
    { label: "Growth pipeline", words: list(data.pipeline, PIPELINE) },
    { label: "GoHighLevel", words: data.ghl === "retired" ? "Retired: nothing is sent there." : list(data.crm, CRM) },
    { label: "Meta Schedule events", words: list(data.meta, META) },
    { label: "What happened", words: list(data.outcomes, OUTCOME) },
  ];
  return (
    <div className="grid gap-4">
      <dl className="grid gap-2 text-sm">
        {rows.map((row) => (
          <div key={row.label} className="grid gap-0.5 sm:grid-cols-[11rem_1fr] sm:gap-3">
            <dt className="font-medium text-strong">{row.label}</dt>
            <dd className="text-muted-foreground">{row.words}</dd>
          </div>
        ))}
      </dl>
      {data.capped ? <p className="text-xs text-muted-foreground">Too many bookings to read at once: choose a shorter window for a full count.</p> : null}
      <Gaps gaps={data.gaps} canEdit={canEdit} />
    </div>
  );
}

function Gaps({ gaps, canEdit }: { gaps: View["gaps"]; canEdit: boolean }) {
  const apply = useMutation(api.growthReconcile.apply);
  const { busy, error, run } = useRun();
  const [chosen, setChosen] = useState<Id<"demoBookings">[]>([]);
  const [done, setDone] = useState<string | null>(null);
  if (!gaps.length) return <p className="text-sm text-muted-foreground">{done ?? "Every Cal.com booking in this window is in the pipeline."}</p>;
  const toggle = (id: Id<"demoBookings">) => setChosen((now) => (now.includes(id) ? now.filter((row) => row !== id) : [...now, id]));
  return (
    <div className="grid gap-3 border-t border-border pt-4">
      <p className="text-sm font-medium text-strong">Bookings the pipeline doesn&apos;t hold as they stand now</p>
      <ul className="divide-y divide-border">
        {gaps.map((gap) => (
          <li key={gap.bookingId} className="flex items-start gap-3 py-2.5 text-sm">
            {canEdit && gap.canFile ? <input type="checkbox" className="mt-1 size-4" checked={chosen.includes(gap.bookingId)} onChange={() => toggle(gap.bookingId)} aria-label={`File ${gap.name ?? "this booking"}`} /> : null}
            <div className="min-w-0">
              <p className="text-strong">
                {gap.name ?? "No name"} <span className="text-muted-foreground">· {gap.email ?? "no email"} · {gap.startTime ? `call ${formatWhen(gap.startTime)}` : "no time"}{gap.moved ? " · moved" : ""}{gap.status === "cancelled" ? " · cancelled" : ""}</span>
              </p>
              <p className="text-muted-foreground">{gap.why}</p>
            </div>
          </li>
        ))}
      </ul>
      <FormError message={error} />
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            disabled={!chosen.length || chosen.length > 25}
            loading={busy}
            onClick={() =>
              void run(async () => {
                const result = await apply({ bookingIds: chosen, confirm: "FILE" });
                setChosen([]);
                setDone(`${result.filed} filed${result.left ? `, ${result.left} left alone because they changed` : ""}. Nothing was sent.`);
              })
            }
          >
            File {chosen.length || ""} into the pipeline
          </Button>
          <p className="text-xs text-muted-foreground">Up to 25 at a time. Starts no journey and sends nothing to GoHighLevel: send a person&apos;s record there from their own page.</p>
        </div>
      ) : null}
      {done ? <p role="status" className="text-sm text-muted-foreground">{done}</p> : null}
    </div>
  );
}

function Ownership({ rows }: { rows: View["ownership"] }) {
  return (
    <Panel title="Who sends what around a call" flush>
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row.moment} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[14rem_1fr] sm:gap-4 sm:px-5">
            <p className="font-medium text-strong">{row.label}</p>
            <div>
              <Badge size="sm" variant={row.state === "possible_duplicate" ? "warning" : row.state === "nobody" ? "error" : "outline"}>
                {row.state === "possible_duplicate" ? `${row.owner}, and ${row.alsoLive.join(", ")}` : row.owner}
              </Badge>
              <p className="mt-1 text-muted-foreground">{row.words}</p>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

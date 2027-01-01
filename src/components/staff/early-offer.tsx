"use client";

/**
 * Staff › Operations › Billing: the early-user offer (convex/earlyOffer.ts). How many of the 25 places are
 * used, which companies hold them, when each moves to the full price and whether that move is on Autumn's record, and a
 * way to give back a place that was reserved and never paid. Releasing needs the billing.adjust capability; a
 * paid place can never be released.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type Row = FunctionReturnType<typeof api.earlyOffer.overview>["rows"][number];

const day = (at: number | null) => (at ? new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");

const STATE: Record<Row["state"], { label: string; variant: "success" | "info" | "outline" | "warning" }> = {
  claimed: { label: "Paying", variant: "success" },
  ended: { label: "Offer ended", variant: "outline" },
  reserved: { label: "Reserved, not paid", variant: "info" },
  expired: { label: "Reservation expired", variant: "warning" },
  released: { label: "Released", variant: "outline" },
};

const dollars = (cents: number) => `$${Math.round(cents / 100)}`;
const stateWords = (row: Row) => (row.state === "claimed" && row.monthlyCents !== null ? `Paying ${dollars(row.monthlyCents)}` : STATE[row.state].label);

function moveWords(row: Row, full: string): string {
  if (row.state === "ended") return row.endReason === "cancelled" ? `Cancelled ${day(row.endedAt)}` : `Moved to ${full} ${day(row.endedAt)}`;
  if (row.state !== "claimed") return "—";
  const when = `${full} from ${day(row.offerEndsAt)}`;
  if (row.switch === "scheduled") return `${when} · scheduled in Autumn`;
  if (row.switch === "failing") return `${when} · failing: ${row.switchProblem ?? "see incident"}`;
  if (row.switch === "requested") return `${when} · asked, not yet confirmed`;
  return `${when} · asked in the 12th period`;
}

export function EarlyOfferPanel() {
  const data = useQuery(api.earlyOffer.overview, {});
  const me = useQuery(api.staff.me, {});
  const [releasing, setReleasing] = useState<Row | null>(null);
  if (data === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  const canRelease = me?.capabilities.includes("billing.adjust") ?? false;
  const shown = data.rows.filter((row) => row.state !== "released");
  return (
    <Panel flush title="Early-user offer">
      <div className="grid gap-4 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <p className="text-2xl font-semibold tabular-nums text-strong">
            {data.used} <span className="text-base font-normal text-muted-foreground">of {data.places} places used</span>
          </p>
          <p className="text-sm text-muted-foreground">
            {data.claimed} paid · {data.used - data.claimed} reserved awaiting payment · {data.env === "sandbox" ? "Sandbox" : "Production"}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">{dollars(data.monthlyCents)} a month for {data.months} months, then {dollars(data.fullCents)}, for the first {data.places} companies whose first payment succeeds. A company keeps the price it started at. A paid place stays used after cancellation.</p>
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">No company holds or has reserved a place yet.</p>
        ) : (
          <div className="-mx-4 overflow-x-auto sm:mx-0">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">Companies holding or reserving an early-user place</caption>
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-4 py-1.5 font-medium sm:px-0">Company</th>
                  <th scope="col" className="py-1.5 font-medium">State</th>
                  <th scope="col" className="py-1.5 font-medium">Paid</th>
                  <th scope="col" className="py-1.5 font-medium">Moves to {dollars(data.fullCents)}</th>
                  <th scope="col" className="py-1.5 font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.id} className="border-t border-border align-top">
                    <td className="px-4 py-2 font-medium text-strong sm:px-0">{row.company}</td>
                    <td className="py-2">
                      <Badge variant={STATE[row.state].variant}>{stateWords(row)}</Badge>
                    </td>
                    <td className="py-2 text-muted-foreground">{row.state === "reserved" || row.state === "expired" ? `Reserved ${day(row.reservedAt)}` : day(row.claimedAt)}</td>
                    <td className={row.switch === "failing" ? "py-2 text-destructive-foreground" : "py-2 text-muted-foreground"}>{moveWords(row, dollars(data.fullCents))}</td>
                    <td className="py-2 text-right">
                      {(row.state === "reserved" || row.state === "expired") && canRelease ? (
                        <Button size="sm" variant="outline" onClick={() => setReleasing(row)}>
                          Release place
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!canRelease && shown.some((row) => row.state === "reserved" || row.state === "expired") ? <p className="text-xs text-muted-foreground">Releasing an unpaid reservation needs the Billing adjustments capability, granted by a staff admin.</p> : null}
        {releasing ? <ReleaseForm row={releasing} onDone={() => setReleasing(null)} /> : null}
      </div>
    </Panel>
  );
}

function ReleaseForm({ row, onDone }: { row: Row; onDone: () => void }) {
  const release = useMutation(api.earlyOffer.release);
  const [reason, setReason] = useState("");
  const { busy, error, run } = useRun();
  return (
    <form aria-label={`Release the place reserved by ${row.company}`} className="grid gap-3 rounded-xl border border-border p-4" onSubmit={(event) => (event.preventDefault(), void run(async () => (await release({ offerId: row.id as Id<"earlyOffers">, reason }), onDone())))}>
      <p className="text-sm text-strong">
        Give back the place reserved by <span className="font-medium">{row.company}</span>. Only do this when they will not pay: if Autumn later reports the payment anyway, it is honored and the place is used again.
      </p>
      <Field label="Why" hint="Recorded with the release.">
        <TextArea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} autoFocus />
      </Field>
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={reason.trim().length < 5}>
          Release place
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

type SetupRow = FunctionReturnType<typeof api.teamSetup.list>["rows"][number];

/**
 * Team setups (convex/teamSetup.ts): companies whose holiday trial includes setup by Selestial's team. Staff reach out
 * to the Owner, set the company up with them, and mark it done here; "Not needed" takes a reason.
 */
export function TeamSetupPanel() {
  const data = useQuery(api.teamSetup.list, {});
  const finish = useMutation(api.teamSetup.finish);
  const [closing, setClosing] = useState<SetupRow | null>(null);
  const [note, setNote] = useState("");
  const { busy, error, run } = useRun();
  if (data === undefined) return <Skeleton className="h-24 rounded-2xl" />;
  const waiting = data.rows.filter((row) => row.state === "waiting");
  const finished = data.rows.filter((row) => row.state !== "waiting").slice(0, 10);
  return (
    <Panel flush title="Team setup">
      <div className="grid gap-3 px-4 py-4 sm:px-5">
        <p className="text-xs text-muted-foreground">Holiday trial companies get their setup done by Selestial&apos;s team. Reach out to the Owner, set the company up with them, then mark it done.</p>
        {waiting.length === 0 ? <p className="text-sm text-muted-foreground">No company is waiting for a setup.</p> : null}
        {waiting.map((row) => (
          <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-sm">
            <div>
              <p className="font-medium text-strong">{row.company}</p>
              <p className="text-xs text-muted-foreground">
                Trial started {day(row.requestedAt)} · {row.staffTold ? "staff emailed" : "staff email not sent yet"}
              </p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="primary" loading={busy} onClick={() => void run(async () => finish({ setupId: row.id as Id<"teamSetups">, outcome: "done" }))}>
                Mark set up
              </Button>
              <Button size="sm" variant="outline" onClick={() => (setClosing(row), setNote(""))}>
                Not needed
              </Button>
            </div>
          </div>
        ))}
        {closing ? (
          <form aria-label={`Close the setup for ${closing.company}`} className="grid gap-3 rounded-xl border border-border p-4" onSubmit={(event) => (event.preventDefault(), void run(async () => (await finish({ setupId: closing.id as Id<"teamSetups">, outcome: "not_needed", note }), setClosing(null))))}>
            <Field label="Why isn't a setup needed?" hint="Recorded with the setup.">
              <TextArea value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} autoFocus />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" size="sm" variant="primary" loading={busy} disabled={note.trim().length < 5}>
                Close setup
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setClosing(null)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
        <FormError message={error} />
        {finished.length ? <p className="text-xs text-muted-foreground">Recently closed: {finished.map((row) => `${row.company} (${row.state === "done" ? `set up ${day(row.doneAt)}` : "not needed"})`).join(", ")}</p> : null}
      </div>
    </Panel>
  );
}

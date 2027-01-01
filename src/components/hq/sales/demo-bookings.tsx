"use client";

/**
 * HQ › Sales › Booked calls: Selestial demo bookings (convex/demoBookings.ts staffList). For whoever runs the call:
 * when it is, what the person most wants help with, whether they started Recruiter, and a place to record
 * whether the call happened (the only source of "attended"), and whose absence it was when it didn't. Opening a row shows
 * the emails and texts around that call (demo-call.tsx).
 */
import { useMutation, useQuery } from "convex/react";
import { Fragment, useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import { DemoCall } from "./demo-call";
import { DemoFollowUpPanel } from "./demo-follow-up";

const STATUS: Record<string, string> = { accepted: "Booked", requested: "Waiting for host", cancelled: "Cancelled" };
const INTRO: Record<string, string> = { reserved: "Checkout open", claimed: "Paid $39 month", ended: "Intro ended", released: "Checkout abandoned" };
const ABSENCE: Record<string, string> = { attendee: "Didn’t come", host: "We missed it", unknown: "Didn’t happen" };
const PROVIDER: Record<string, string> = { iclosed: "iClosed", ghl: "GoHighLevel", cal: "Cal.com" };

/** The call's time where the person is, with the zone named: "Sat, Dec 5, 11:00 AM CST". */
export function when(at: number | null, timeZone: string | null): string {
  if (at === null) return "—";
  const options: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" };
  try {
    return new Intl.DateTimeFormat("en-US", { ...options, ...(timeZone ? { timeZone } : {}) }).format(new Date(at));
  } catch {
    // A zone this browser doesn't know: the viewer's own time, said as such.
    return new Intl.DateTimeFormat("en-US", options).format(new Date(at));
  }
}

export function DemoBookingsPanel() {
  const data = useQuery(api.demoBookings.staffList, {});
  const mark = useMutation(api.demoBookings.markAttended);
  const { busy, error, run, again } = useRun({ repeatable: true });
  const [open, setOpen] = useState<string | null>(null);
  if (data === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  return (
    <>
      <Panel title="Calls">
        <FormError message={error} onRetry={again} busy={busy} />
        {data.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No calls booked in the last 60 days. A booking appears once Cal.com’s message about it is accepted.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1.5 font-medium">When</th>
                  <th className="py-1.5 font-medium">Who</th>
                  <th className="py-1.5 font-medium">Wants help with</th>
                  <th className="py-1.5 font-medium">Fit (internal)</th>
                  <th className="py-1.5 font-medium">Recruiter</th>
                  <th className="py-1.5 font-medium">Attended</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <Fragment key={row.id}>
                    <tr className="border-t border-border align-top">
                      <td className="py-2">
                        {when(row.startTime, row.timeZone)}
                        <span className="block text-xs text-muted-foreground">
                          {STATUS[row.status] ?? row.status}
                          {row.rescheduled ? " · rescheduled" : ""}
                          {row.source ? ` · ${row.source}` : ""}
                        </span>
                      </td>
                      <td className="py-2">
                        {row.attendee ?? "—"}
                        <span className="block text-xs text-muted-foreground">{row.email ?? ""}{row.company ? ` · ${row.company}` : ""}</span>
                        {data.followUp ? (
                          <Button size="xs" variant="ghost" className="mt-1 -ml-2" aria-expanded={open === row.id} onClick={() => setOpen(open === row.id ? null : row.id)}>
                            {open === row.id ? "Close" : "Answers and messages"}
                          </Button>
                        ) : null}
                      </td>
                      <td className="py-2">
                        {row.focus ?? <span className="text-muted-foreground">Not answered</span>}
                        {row.focusSource === "booking" ? <span className="block text-xs text-muted-foreground">From the booking form</span> : null}
                      </td>
                      <td className="py-2">
                        {row.fit ? (
                          row.fit.complete ? (
                            <>
                              <span className="font-medium tabular-nums">{row.fit.score}</span> · {row.fit.tier}
                            </>
                          ) : (
                            <span className="text-muted-foreground">Incomplete · {row.fit.missing} missing</span>
                          )
                        ) : (
                          <span className="text-muted-foreground">Not scored</span>
                        )}
                        {row.fit?.flags.length ? <span className="block text-xs text-muted-foreground">{row.fit.flags.join(" · ")}</span> : null}
                        <span className="block text-xs text-muted-foreground">{PROVIDER[row.provider]}</span>
                      </td>
                      <td className="py-2">{row.recruiterIntro ? INTRO[row.recruiterIntro] : <span className="text-muted-foreground">—</span>}</td>
                      <td className="py-2">
                        {row.status === "accepted" && row.past ? (
                          <span className="flex flex-wrap gap-1">
                            <Button size="xs" variant={row.attended === true ? "secondary" : "ghost"} disabled={busy} onClick={() => void run(() => mark({ bookingId: row.id, attended: true }))}>
                              Attended
                            </Button>
                            {(["attendee", "host", "unknown"] as const).map((absence) => (
                              <Button key={absence} size="xs" variant={row.attended === false && (row.absence ?? "unknown") === absence ? "secondary" : "ghost"} disabled={busy} onClick={() => void run(() => mark({ bookingId: row.id, attended: false, absence }))}>
                                {ABSENCE[absence]}
                              </Button>
                            ))}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">{row.attended === null ? "—" : row.attended ? "Attended" : ABSENCE[row.absence ?? "unknown"]}</span>
                        )}
                      </td>
                    </tr>
                    {open === row.id ? (
                      <tr>
                        <td colSpan={6} className="pb-4">
                          <DemoCall bookingId={row.id} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {data.followUp ? <DemoFollowUpPanel /> : null}
    </>
  );
}

"use client";

/**
 * HQ › Sales › Booked calls: whether bookings are getting in, the calls themselves, the emails and texts around them,
 * and the older GoHighLevel calendar's secret. Admin's Setup funnel keeps only how new companies set up.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { CopyButton } from "@/components/app/recruiter-forms/share";
import { PageHeader, Panel } from "@/components/app/shell";
import { formatWhen } from "@/components/staff/ui";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import { DemoBookingsPanel } from "./demo-bookings";
import { GhlSecretPanel } from "./ghl-secret";

const STATE = {
  accepted: { label: "Bookings are getting in", variant: "success" },
  waiting: { label: "Nothing received yet", variant: "warning" },
  refused: { label: "Bookings are being refused", variant: "error" },
  no_secret: { label: "Not connected", variant: "error" },
} as const;

/** What Cal.com's deliveries say about the connection, and what to do when they aren't believed. */
export function CalConnection() {
  const data = useQuery(api.demoBookings.calConnection, {});
  if (data === undefined) return <Skeleton className="h-28 rounded-2xl" />;
  const state = STATE[data.state];
  const connected = data.state === "accepted";
  return (
    <Panel flush title="Cal.com" action={<Badge variant={state.variant}>{state.label}</Badge>}>
      <div className="grid gap-3 px-4 py-4 text-sm sm:px-5">
        <p className="text-muted-foreground">
          {data.state === "accepted"
            ? `Last booking message accepted ${formatWhen(data.acceptedAt!)}. Each one is filed on the contact and moves the pipeline.`
            : data.state === "refused"
              ? `The last message was refused ${formatWhen(data.refusedAt!)} because its signature didn’t match, so the secret in Cal.com and the one here are different. Until they match, no booking reaches this page, the pipeline, or any email or text.`
              : data.state === "waiting"
                ? "The secret is set here, but Cal.com hasn’t sent anything yet. Send its test, or book a call."
                : "The secret isn’t set here, so every booking message from Cal.com is refused."}
        </p>
        {connected ? null : (
          <ol className="grid list-decimal gap-1.5 pl-5 text-strong">
            <li>In Cal.com, open Settings › Developer › Webhooks and edit the webhook that posts to {data.address ? "the address below" : "this backend’s /webhooks/cal"}.</li>
            <li>Give it a new secret, and save the same value in Convex production as CAL_WEBHOOK_SECRET, with no spaces.</li>
            <li>Send Cal.com’s test. This card changes by itself when it is accepted.</li>
          </ol>
        )}
        {connected || !data.address ? null : (
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 rounded-md bg-muted px-2 py-1 font-mono text-xs break-all text-strong">{data.address}</code>
            <CopyButton value={data.address} label="Copy" />
          </div>
        )}
        {data.callsListed ? null : (
          <p className="text-muted-foreground">
            <span className="font-medium text-strong">Emails and texts can’t start yet:</span> no sales call is listed on the server. Set DEMO_CAL_EVENT_TYPE_IDS and DEMO_CAL_ORGANIZERS in Convex, then use Switches and checks below.
          </p>
        )}
      </div>
    </Panel>
  );
}

export function BookedCalls() {
  const status = useQuery(api.growthSettings.status, {});
  return (
    <div className="grid gap-5 [&>*]:min-w-0">
      <PageHeader
        title="Booked calls"
        lead="Who booked a sales call, what they want help with, whether they came, and what we send around it."
        actions={
          <Link href="/sales/settings/booking" className="text-sm font-medium text-brand-600 underline-offset-4 hover:underline">
            Booking connections
          </Link>
        }
      />
      <CalConnection />
      <DemoBookingsPanel />
      {/* The older GoHighLevel calendar only matters while that sync is on. */}
      {status?.highLevel ? <GhlSecretPanel /> : null}
    </div>
  );
}

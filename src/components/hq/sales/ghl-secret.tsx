"use client";

/**
 * HQ › Sales › Booked calls: the secret Selestial's GoHighLevel workflow sends with each demo booking
 * (convex/demoBookings.ts rotateGhlSecret). Admins only. The backend makes the secret and keeps only a hash:
 * this panel shows the value once, right after it is made, to be pasted into GHL's Custom Webhook header.
 * Replacing it keeps the old one working for an hour, so GHL can be updated without a booking being refused.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { CopyButton } from "@/components/app/recruiter-forms/share";
import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";

const HEADER = "x-selestial-secret";
const when = (at: number | null) => (at ? new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never");

/** The backend's HTTP address: the deployment's .convex.site twin of NEXT_PUBLIC_CONVEX_URL. */
function webhookUrl(): string | null {
  const match = /^https:\/\/([a-z0-9-]+)\.convex\.cloud\/?$/i.exec(process.env.NEXT_PUBLIC_CONVEX_URL?.trim() ?? "");
  return match ? `https://${match[1]}.convex.site/webhooks/ghl` : null;
}

function Copyable({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 break-all rounded-md bg-muted px-2 py-1 font-mono text-xs text-strong">{value}</code>
        <CopyButton value={value} label="Copy" />
      </div>
    </div>
  );
}

export function GhlSecretPanel() {
  const status = useQuery(api.demoBookings.ghlSecretStatus, {});
  const rotate = useMutation(api.demoBookings.rotateGhlSecret);
  const endPrevious = useMutation(api.demoBookings.endPreviousGhlSecret);
  const { run, busy, error } = useRun();
  const [shown, setShown] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // Not an admin (or still loading): nothing to show.
  if (!status) return null;
  const url = webhookUrl();
  const current = status.current;

  const make = async () => {
    const result = await run(() => rotate({}));
    setConfirming(false);
    if (result) setShown(result.secret);
  };

  return (
    <Panel flush title="GoHighLevel booking webhook">
      <div className="grid gap-4 px-4 py-4 text-sm sm:px-5">
        <p className="text-muted-foreground">
          GHL&apos;s workflow sends each demo booking here with this secret in the <code className="font-mono text-xs">{HEADER}</code> header. Selestial keeps only a scrambled copy, so the secret is shown once, when it&apos;s made.
        </p>

        {url ? <Copyable label="Webhook URL (Custom Webhook › URL, method POST)" value={url} /> : null}
        <Copyable label="Header name" value={HEADER} />

        {shown ? (
          <div role="status" className="grid gap-2 rounded-xl border border-warning/40 bg-warning/10 p-4">
            <p className="font-medium text-strong">Copy this secret into GHL now. It won&apos;t be shown again.</p>
            <Copyable label="Header value" value={shown} />
            <p className="text-xs text-muted-foreground">In GHL: Automation › Workflows › each Selestial demo workflow › Custom Webhook › Headers › {HEADER}. Save and publish both workflows.</p>
            <div>
              <Button size="xs" variant="outline" onClick={() => setShown(null)}>
                I&apos;ve copied it
              </Button>
            </div>
          </div>
        ) : null}

        <dl className="grid gap-3 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">Current secret</dt>
            <dd className="text-strong">{current ? `…${current.hint}` : "None yet: every GHL delivery is refused"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Made</dt>
            <dd className="text-strong">{current ? `${when(current.createdAt)}${current.createdBy ? ` by ${current.createdBy}` : ""}` : "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Last used by GHL</dt>
            <dd className="text-strong">{current ? when(current.lastUsedAt) : "—"}</dd>
          </div>
        </dl>

        {status.previous ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2">
            <span>
              The old secret (…{status.previous.hint}) keeps working until {when(status.previous.endsAt)}, so bookings aren&apos;t lost while GHL is updated.
            </span>
            <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => endPrevious({}))}>
              End it now
            </Button>
          </div>
        ) : null}

        <FormError message={error} />

        <div className="flex flex-wrap items-center gap-2">
          {!current ? (
            <Button size="sm" loading={busy} onClick={() => void make()}>
              Create secret
            </Button>
          ) : confirming ? (
            <>
              <span className="text-strong">Replace the secret? GHL must get the new one within an hour.</span>
              <Button size="sm" loading={busy} onClick={() => void make()}>
                Yes, replace it
              </Button>
              <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>
                Keep the current one
              </Button>
            </>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
              Replace secret
            </Button>
          )}
        </div>
      </div>
    </Panel>
  );
}

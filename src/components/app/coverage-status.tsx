"use client";

/**
 * Where a saved property stands against the company's coverage, from the server (the same evaluator every
 * booking path uses), with the Owner's or Manager's approval to serve it anyway. Office staff see the
 * warning and why; they cannot approve. The reason is required and kept on the property, bound to the
 * address it was given for.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, messageOf, TextArea } from "@/components/app/form";
import { CheckCircle2, MapPin, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

export function CoverageStatus({ companyId, propertyId, className }: { companyId: Id<"companies">; propertyId: Id<"properties">; className?: string }) {
  const status = useQuery(api.coverage.forProperty, { companyId, propertyId });
  const approve = useMutation(api.coverage.approveOutside);
  const withdraw = useMutation(api.coverage.withdrawApproval);
  const locate = useMutation(api.coverage.locate);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!status) return null;
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      setOpen(false);
      setReason("");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };
  const { coverage } = status;
  if (coverage.state === "anywhere") return null;
  if (status.overridden && status.override) {
    return (
      <div className={cn("grid gap-1 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-sm", className)} role="status">
        <p className="flex items-start gap-1.5 text-strong">
          <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" />
          <span>
            <span className="font-semibold">Approved outside coverage</span> by the {status.override.role === "owner" ? "Owner" : "a Manager"} on {new Date(status.override.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}: “{status.override.reason}”
          </span>
        </p>
        <p className="text-xs text-muted-foreground">Coverage said: {status.override.coverageWas}</p>
        {status.canOverride ? (
          <div>
            <Button type="button" size="sm" variant="ghost" loading={busy} onClick={() => void run(() => withdraw({ companyId, propertyId }))}>
              Withdraw approval
            </Button>
          </div>
        ) : null}
        <FormError message={error} />
      </div>
    );
  }
  if (coverage.state === "in") {
    return (
      <p className={cn("flex items-center gap-1.5 text-xs text-success-foreground", className)} role="status">
        <CheckCircle2 aria-hidden className="size-3.5" /> {status.words}
      </p>
    );
  }
  const unknown = coverage.state === "unknown";
  return (
    <div className={cn("grid gap-2 rounded-xl border px-3 py-2 text-sm", unknown ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15" : "border-destructive/30 bg-destructive/6", className)} role="status">
      <p className="flex items-start gap-1.5 text-strong">
        {unknown ? <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" /> : <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive-foreground" />}
        <span>
          <span className="font-semibold">{unknown ? "Coverage can't be checked yet. " : "Outside your coverage. "}</span>
          {status.words}
        </span>
      </p>
      {status.canOverride ? (
        open ? (
          <div className="grid gap-2">
            <Field label="Why serve this address?" hint="Kept on the property with your name. It applies only to this address.">
              <TextArea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={300} placeholder="Long-time client who moved just outside our area" />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={!reason.trim()} loading={busy} onClick={() => void run(() => approve({ companyId, propertyId, reason }))}>
                Approve this address
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {unknown ? (
              <Button type="button" size="sm" variant="outline" loading={busy} onClick={() => void run(() => locate({ companyId, propertyId }))}>
                Find it on the map
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
              Approve anyway
            </Button>
          </div>
        )
      ) : (
        <p className="text-xs text-muted-foreground">An Owner or Manager can approve this address before it is booked.</p>
      )}
      <FormError message={error} />
    </div>
  );
}

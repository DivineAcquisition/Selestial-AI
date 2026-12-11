"use client";

/**
 * Records kept from an earlier quick import: appointments, recurring service and history brought from the
 * company's old system, shown on a client's services tab for reference. Moving in now happens in Company ›
 * Move to Selestial (/app/migration).
 */
import { useQuery } from "convex/react";

import { canManage, useCompany } from "@/components/app/company";
import { ChevronDown } from "@/components/icons";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CADENCE_WORDS } from "../../../../convex/lib/migration/records";

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

/** On a client's services tab: what was imported for them, kept as it came. */
export function ImportedRecords({ customerId }: { customerId: Id<"customers"> }) {
  const { companyId, role } = useCompany();
  const rows = useQuery(api.migrationImports.forClient, canManage(role) ? { companyId, customerId } : "skip");
  if (!rows?.length) return null;
  return (
    <details className="rounded-2xl border border-border bg-card [&_summary::-webkit-details-marker]:hidden">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium text-strong">
        Brought from your old system ({rows.length})
        <ChevronDown className="ml-auto size-4 text-muted-foreground" aria-hidden />
      </summary>
      <ul className="grid gap-1 border-t border-border p-3 text-sm">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap gap-x-3 rounded-lg px-2 py-1.5">
            <span className="w-24 shrink-0 tabular-nums text-muted-foreground">{row.day ?? "—"}</span>
            <span className="min-w-0 flex-1 text-strong">
              {row.kind === "recurring" ? `Recurring: ${row.cadence ? CADENCE_WORDS[row.cadence] : (row.frequency ?? "")}` : row.kind === "appointment" ? `Appointment${row.time ? ` at ${row.time}` : ""}` : "History"}
              {row.description ? ` · ${row.description}` : ""}
              {row.reference ? ` · #${row.reference}` : ""}
            </span>
            {row.amountCents !== null ? <span className="tabular-nums text-muted-foreground">{money(row.amountCents)}</span> : null}
          </li>
        ))}
      </ul>
      <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">Kept for reference as it came. Nothing here is booked, billed or sent.</p>
    </details>
  );
}

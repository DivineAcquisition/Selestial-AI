"use client";

/**
 * Accounts that stopped moving, for Selestial staff: in signup, billing, setup or the first action, with no
 * progress for a day (convex/setupProgress.ts `stuck`). Each row opens the company's staff page.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";

const STAGE_WORDS = { signup: "Signup", billing: "Billing", setup: "Setup", first_action: "First action" } as const;

function waited(ms: number): string {
  const hours = Math.max(1, Math.round(ms / 3_600_000));
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

export function StuckAccounts() {
  const stuck = useQuery(api.setupProgress.stuck, {});
  // eslint-disable-next-line react-hooks/purity -- an age shown to staff; a re-render after the query updates is enough.
  const now = Date.now();
  return (
    <section className="grid gap-3" aria-labelledby="stuck-heading">
      <div>
        <h2 id="stuck-heading" className="font-heading text-lg text-strong">
          Stuck accounts
        </h2>
        <p className="text-sm text-muted-foreground">No progress for a day in signup, billing, setup or the first action. Longest waiting first.</p>
      </div>
      {!stuck ? (
        <Skeleton className="h-32 rounded-2xl" />
      ) : stuck.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No account is stuck.</p>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Accounts with no progress for a day</caption>
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="py-2 font-medium">Company</th>
              <th scope="col" className="py-2 font-medium">Stage</th>
              <th scope="col" className="py-2 font-medium">Waiting on</th>
              <th scope="col" className="py-2 text-right font-medium">For</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {stuck.rows.map((row) => (
              <tr key={row.companyId}>
                <th scope="row" className="py-2 text-left font-medium text-strong">
                  <Link href={`/staff/companies?company=${row.companyId}&q=${encodeURIComponent(row.name)}`} className="hover:underline">
                    {row.name}
                  </Link>
                </th>
                <td className="py-2">{STAGE_WORDS[row.stage]}</td>
                <td className="py-2">
                  {row.waiting}
                  {row.lastStep ? <span className="block text-xs text-muted-foreground">Last step: {row.lastStep}</span> : null}
                </td>
                <td className="py-2 text-right tabular-nums">{waited(now - row.since)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {stuck && stuck.total > stuck.rows.length ? <p className="text-xs text-muted-foreground">Showing {stuck.rows.length} of {stuck.total}.</p> : null}
    </section>
  );
}

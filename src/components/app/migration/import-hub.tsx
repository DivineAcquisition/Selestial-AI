"use client";

/**
 * Settings › Business › Import & Migration: the way in for every kind of record. The guided move keeps its own page
 * (/app/migration) and everything saved there; cleaners and service prices have an importer of their own, in the
 * workspace that owns them. Each row links only to an importer that supports that record.
 */
import Link from "next/link";

import { canManage, useCompany } from "@/components/app/company";
import { MIGRATION_PATH, MigrationEntry } from "@/components/app/migration/entry";
import { ArrowRight } from "@/components/icons";

const ONE_KIND = [
  { label: "Clients, properties and upcoming visits", href: `${MIGRATION_PATH}?step=files`, words: "Upload a file and review every record before anything is created. Imported work is held until the Owner releases it." },
  { label: "Cleaners", href: "/app/cleaners/import", words: "Bring in a list of people. Each one starts in onboarding, and nobody is offered work until you make them active." },
  { label: "Services and prices", href: "/app/services/new?mode=import", words: "Read a price list into service drafts. Nothing is live until the Owner publishes it." },
] as const;

export function ImportHub() {
  const { role } = useCompany();
  return (
    <div className="grid gap-5">
      <MigrationEntry />
      {canManage(role) ? (
        <section aria-labelledby="one-kind" className="grid gap-2">
          <h2 id="one-kind" className="text-sm font-semibold text-strong">
            Import one kind of record
          </h2>
          <ul className="grid divide-y divide-border rounded-xl border border-border">
            {ONE_KIND.map((row) => (
              <li key={row.href}>
                <Link href={row.href} className="flex items-center gap-3 px-4 py-3 first:rounded-t-xl last:rounded-b-xl hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="text-sm font-medium text-strong">{row.label}</span>
                    <span className="text-xs text-muted-foreground">{row.words}</span>
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

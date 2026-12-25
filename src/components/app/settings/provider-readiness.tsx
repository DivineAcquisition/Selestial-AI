"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

/**
 * Provider readiness (convex/providerReadiness.ts): what each outside provider an agent depends on needs, who acts, and
 * a retest that only re-reads records and settings. States are labels in words, never only a color.
 */
const TONE: Record<string, string> = {
  successful: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200",
  revoked: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  unauthorized: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  uncertain: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
};
const WHO: Record<string, string> = { selestial: "Selestial", owner: "You", vendor: "The provider" };

export function ProviderReadiness() {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const items = useQuery(api.providerReadiness.report, canManage(role) ? { companyId } : "skip");
  const retest = useMutation(api.providerReadiness.retest);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!canManage(role) || !items) return null;
  return (
    <Panel title="Provider readiness">
      <ul className="grid gap-4">
        {items.map((item) => (
          <li key={item.key} className="grid gap-1">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium text-strong">{item.label}</span>
              <span className={cn("rounded-full px-2 py-0.5 text-xs", TONE[item.state] ?? "bg-muted text-foreground")}>{item.stateWords}</span>
            </p>
            <p className="text-sm">{item.words}</p>
            {item.missing ? (
              <p className="text-xs text-muted-foreground">
                Missing: {item.missing}
                {item.responsible ? ` · Who acts: ${WHO[item.responsible]}` : ""}
              </p>
            ) : null}
            <p className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              {item.lastCheckedAt && now ? <span>Last checked {whenLabel(item.lastCheckedAt, now, timezone)}</span> : <span>Not checked yet</span>}
              {item.repair ? (
                <Link href={item.repair.href} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                  {item.repair.label}
                </Link>
              ) : null}
              {item.retest ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={async () => {
                    setBusy(item.key);
                    setError(null);
                    try {
                      await retest({ companyId, key: item.key });
                    } catch (caught) {
                      setError(messageOf(caught));
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {busy === item.key ? "Checking…" : "Check again"}
                </Button>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
      {error ? <p className="mt-3 text-sm text-destructive">{error}</p> : null}
    </Panel>
  );
}

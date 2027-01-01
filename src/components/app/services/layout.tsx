"use client";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef } from "react";

import { useCompany } from "@/components/app/company";
import { useRun } from "@/components/app/form";
import { LoadProblem } from "@/components/app/load-problem";

import { api } from "../../../../convex/_generated/api";

/** Every Services page sits inside this. Each page brings its own headline and way back; this only moves the Owner's services from Settings into the one catalog, the first time the Owner opens any of them. */
export function ServicesLayout({ children }: { children: React.ReactNode }) {
  const { companyId, role } = useCompany();
  const catalog = useQuery(api.services.catalog, role === "owner" ? { companyId } : "skip");
  const migrate = useMutation(api.services.migrateFromSettings);
  const { busy, error, run, again } = useRun({ repeatable: true });
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !catalog || catalog.legacyWaiting === 0 || !catalog.canPublish) return;
    asked.current = true;
    void run(() => migrate({ companyId }));
  }, [catalog, companyId, migrate, run]);
  return (
    <div className="min-w-0">
      {error ? (
        <LoadProblem title="Your services in Settings weren't brought here" busy={busy} onRetry={again} className="mb-4">
          {error} They&rsquo;re still in Settings.
        </LoadProblem>
      ) : null}
      {children}
    </div>
  );
}

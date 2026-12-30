"use client";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef } from "react";

import { useCompany } from "@/components/app/company";
import { useQuietly } from "@/lib/app/report-failure";

import { api } from "../../../../convex/_generated/api";

/** Every Services page sits inside this. Each page brings its own headline and way back; this only moves the Owner's services from Settings into the one catalog, the first time the Owner opens any of them. */
export function ServicesLayout({ children }: { children: React.ReactNode }) {
  const quietly = useQuietly();
  const { companyId, role } = useCompany();
  const catalog = useQuery(api.services.catalog, role === "owner" ? { companyId } : "skip");
  const migrate = useMutation(api.services.migrateFromSettings);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !catalog || catalog.legacyWaiting === 0 || !catalog.canPublish) return;
    asked.current = true;
    quietly(migrate({ companyId }), "services.migrate");
  }, [catalog, companyId, migrate, quietly]);
  return <div className="min-w-0">{children}</div>;
}

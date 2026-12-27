"use client";

/**
 * A Supervisor's workspace: the buildings they were given, each one's shifts, inspections, crew and supplies. It asks only for
 * what the backend opens to them (convex/supervisors.test.ts), so there is no price, payment or setting to hide.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

import { CompanyProvider } from "@/components/app/company";
import { ContractPanel } from "@/components/app/sales/contract-panel";
import { UnhandledFailures } from "@/components/app/unhandled-failures";
import { ArrowLeft } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { BUILDINGS_PATH, CLIENTS_PATH } from "@/lib/app/clients";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { BuildingsScreen } from "./clients/buildings";
import { Closures, CrewCard, FacilityShifts, RunningCard, useFacility } from "./clients/facility";
import { SiteInspections } from "./clients/inspections";
import { SiteSupplies, SuppliesScreen } from "./clients/supplies";

const SUPPLIES_PATH = `${CLIENTS_PATH}/supplies`;
const siteOf = (path: string) => /^\/app\/clients\/[^/]+\/properties\/([^/]+)$/.exec(path)?.[1] ?? null;

export function SupervisorBuilding({ propertyId }: { propertyId: Id<"properties"> }) {
  const view = useFacility(propertyId, true);
  return (
    <div className="grid gap-5">
      <Link href={BUILDINGS_PATH} className="inline-flex min-h-9 w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-strong">
        <ArrowLeft aria-hidden className="size-4" /> Buildings
      </Link>
      {view === undefined ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : !view?.allowed ? (
        <p className="text-sm text-muted-foreground">{view ? view.why : "This isn’t an office or commercial building."}</p>
      ) : (
        <>
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight text-strong">{view.name}</h1>
            <p className="text-sm text-muted-foreground">{view.address}</p>
          </div>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div className="grid min-w-0 gap-5">
              <FacilityShifts view={view} />
              {view.contract ? <ContractPanel setupId={view.contract.setupId} siteKey={view.contract.siteKey} /> : null}
              <SiteSupplies propertyId={propertyId} />
            </div>
            <div className="grid min-w-0 gap-5">
              <SiteInspections propertyId={propertyId} />
              <CrewCard view={view} propertyId={propertyId} />
              <Closures view={view} propertyId={propertyId} />
              <RunningCard view={view} propertyId={propertyId} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function SupervisorWorkspace({ companyId, userId, businesses, onSwitch, onSignOut, loading }: { companyId: Id<"companies">; userId: string; businesses: { companyId: string; name: string }[]; onSwitch: (companyId: string) => void; onSignOut: () => void; loading: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const mine = useQuery(api.branches.list, { companyId });
  const site = siteOf(path);
  const known = path === BUILDINGS_PATH || site !== null || path === SUPPLIES_PATH;
  useEffect(() => {
    if (!known) router.replace(BUILDINGS_PATH);
  }, [known, router]);
  if (!mine || !known) return loading;
  const pages = [{ href: BUILDINGS_PATH, label: "Buildings" }, ...(mine.company.supplies ? [{ href: SUPPLIES_PATH, label: "Supplies" }] : [])];
  const reach = [...mine.branches.map((row) => row.name), ...mine.sites.map((row) => row.name)];
  return (
    // The screens under it take their controls from what each read allows, so the role here is only the least one they know.
    <CompanyProvider company={{ companyId, name: mine.company.name, timezone: mine.company.timezone, role: "office", supervisor: true, userId }}>
      <UnhandledFailures />
      <div data-app-text data-operator className="min-h-dvh bg-background">
        <header className="border-b border-border bg-card">
          <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
            <div className="min-w-0">
              {businesses.length > 1 ? (
                <Select aria-label="Company" density="compact" value={companyId as string} onValueChange={(next) => next && onSwitch(next)} options={businesses.map((row) => ({ value: row.companyId, label: row.name }))} />
              ) : (
                <p className="font-heading font-semibold text-strong">{mine.company.name}</p>
              )}
              <p className="text-xs text-muted-foreground">{mine.limited ? (reach.length > 3 ? `${reach.slice(0, 3).join(", ")} and ${reach.length - 3} more` : reach.join(", ") || "No building yet") : "Every building"}</p>
            </div>
            <nav aria-label="Main" className="flex flex-wrap items-center gap-1">
              {pages.map((page) => (
                <Link key={page.href} href={page.href} aria-current={path === page.href || (page.href === BUILDINGS_PATH && site) ? "page" : undefined} className={cn("rounded-lg px-3 py-2 text-sm font-medium", path === page.href || (page.href === BUILDINGS_PATH && site) ? "bg-brand-500/10 text-strong" : "text-muted-foreground hover:text-strong")}>
                  {page.label}
                </Link>
              ))}
              <Button size="sm" variant="ghost" onClick={onSignOut}>
                Sign out
              </Button>
            </nav>
          </div>
        </header>
        <main className="@container/main mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
          {mine.limited && !reach.length ? <p className="text-sm text-muted-foreground">You haven’t been given a building yet. Ask the Owner.</p> : site ? <SupervisorBuilding propertyId={site as Id<"properties">} /> : path === SUPPLIES_PATH ? <SuppliesScreen back={false} /> : <BuildingsScreen />}
        </main>
      </div>
    </CompanyProvider>
  );
}

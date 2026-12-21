"use client";

/**
 * Home: Today (the work in front of the team) or Performance (how the business is doing), one click apart. Each
 * person's Home opens where they chose in Performance's Customize; nobody's choice changes anyone else's. A member
 * whose access doesn't include Reporting sees Today only, with no switch.
 */
import { useQuery } from "convex/react";
import { useSearchParams } from "next/navigation";

import { useCompany } from "@/components/app/company";
import { HomeSwitch } from "@/components/app/performance/home-switch";
import { PerformanceScreen } from "@/components/app/performance/performance-screen";
import { OverviewScreen } from "@/components/app/screens/overview";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";

export function HomeScreen() {
  const { companyId } = useCompany();
  const params = useSearchParams();
  const landing = useQuery(api.overview.landing, { companyId });
  if (landing === undefined) return <Skeleton className="h-56 rounded-2xl" />;
  const asked = params.get("show");
  const show = !landing.performance ? "today" : asked === "today" || asked === "performance" ? asked : landing.landing;
  if (show === "performance") return <PerformanceScreen />;
  return (
    <div className="grid gap-4">
      {landing.performance ? <HomeSwitch current="today" /> : null}
      <OverviewScreen />
    </div>
  );
}

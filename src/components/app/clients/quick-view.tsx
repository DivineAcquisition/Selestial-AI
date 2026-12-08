"use client";

/**
 * A look at one client from the directory without leaving it, beside the list on a wide screen and under
 * it on a narrow one: the search, filters and scroll position stay. "Open the full profile" goes to the client's own page for deeper work.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { useCompany } from "@/components/app/company";
import { ArrowUpRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { clientPath } from "@/lib/app/clients";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { OverviewTab } from "./overview";
import { ProfileHeader } from "./profile";
import { rememberScroll } from "./state";

function Body({ customerId }: { customerId: string }) {
  const { companyId } = useCompany();
  const profile = useQuery(api.clients.profile, { companyId, customerId: customerId as Id<"customers"> });
  if (profile === undefined) {
    return (
      <div className="grid gap-4 p-5 sm:p-6" aria-busy="true" aria-label="Loading the client">
        <Skeleton className="h-20 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    );
  }
  return (
    <div className="grid gap-4 p-5 sm:p-6">
      <div>
        <ProfileHeader profile={profile} onDialog={() => undefined} compact />
      </div>
      <Button variant="outline" size="sm" className="w-fit" render={<Link href={clientPath(customerId)} onClick={rememberScroll} />}>
        Open the full profile
        <ArrowUpRight aria-hidden />
      </Button>
      <OverviewTab profile={profile} onBook={() => undefined} compact />
    </div>
  );
}

/** One client drawn beside the directory: the profile's header and overview, and the way to the full profile. */
export function ClientRecord({ customerId }: { customerId: string }) {
  return <Body key={customerId} customerId={customerId} />;
}

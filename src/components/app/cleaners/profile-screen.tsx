"use client";

/** A worker's own page: /app/cleaners/<id>/<section>. Each section has its own address to link to. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSyncExternalStore } from "react";

import { BranchLine } from "@/components/app/branch-switch";
import { ArrowLeft } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";

import { PersonOverview, PersonSection } from "./person";
import { PendingRequests, useProfile } from "./profile";
import { CLEANERS_PATH, directoryHref, profilePath, type SectionId } from "./state";

const noSubscription = () => () => undefined;

export function CleanerProfileScreen({ cleanerId, section }: { cleanerId: string; section: SectionId }) {
  const profile = useProfile(cleanerId);
  const router = useRouter();
  // The way back keeps the directory's search and filters, read once the page is in the browser.
  const back = useSyncExternalStore(noSubscription, directoryHref, () => CLEANERS_PATH);
  return (
    <div className="grid gap-5">
      {section === "overview" ? (
        <Link href={back} className="inline-flex min-h-9 w-fit items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          <ArrowLeft className="size-4" aria-hidden />
          Cleaners
        </Link>
      ) : null}
      {profile === undefined ? (
        <div className="grid gap-4" aria-busy="true" aria-label="Loading the profile">
          <div className="flex items-center gap-4">
            <Skeleton className="size-20 rounded-full" />
            <div className="grid flex-1 gap-2">
              <Skeleton className="h-7 w-64" />
              <Skeleton className="h-4 w-40" />
            </div>
          </div>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      ) : section !== "overview" ? (
        <>
          <PersonSection profile={profile} section={section} onBack={profilePath(cleanerId)} />
          <PendingRequests cleanerId={profile.cleanerId} />
        </>
      ) : (
        <>
          <PendingRequests cleanerId={profile.cleanerId} />
          <BranchLine record={{ kind: "cleaner", id: profile.cleanerId }} />
          <PersonOverview profile={profile} onSection={(next) => router.push(profilePath(cleanerId, next))} />
        </>
      )}
    </div>
  );
}

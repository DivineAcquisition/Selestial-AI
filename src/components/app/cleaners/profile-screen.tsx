"use client";

/** A worker's own page: /app/cleaners/<id>/<section>. Each section has its own address to link to. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSyncExternalStore } from "react";

import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { RecordFacts, RecordHeader } from "@/components/app/record-header";
import { useNow } from "@/components/app/use-now";
import { ArrowLeft } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { ago, whenLabel } from "@/lib/app/format";

import { PendingRequests, ProfileActions, ProfileHeader, SectionBody, SectionTabs, useProfile, type Profile } from "./profile";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CLEANERS_PATH, directoryHref, profilePath, type SectionId } from "./state";

const noSubscription = () => () => undefined;

export function CleanerProfileScreen({ cleanerId, section }: { cleanerId: string; section: SectionId }) {
  const profile = useProfile(cleanerId);
  const router = useRouter();
  // The way back keeps the directory's search and filters, read once the page is in the browser.
  const back = useSyncExternalStore(noSubscription, directoryHref, () => CLEANERS_PATH);
  return (
    <div className="grid gap-5">
      <Link href={back} className="inline-flex w-fit items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        <ArrowLeft className="size-4" aria-hidden />
        Cleaners
      </Link>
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
      ) : (
        <>
          <RecordHeader identity={<ProfileHeader profile={profile} />} actions={<ProfileActions profile={profile} />} facts={<CleanerFacts profile={profile} />} />
          <WhoHandles status={profile.status} hired={profile.hiredFrom !== null} />
          <PendingRequests cleanerId={profile.cleanerId} />
          <SectionTabs cleanerId={cleanerId} active={section} />
          <SectionBody section={section} profile={profile} onSection={(next) => router.push(profilePath(cleanerId, next))} />
        </>
      )}
    </div>
  );
}

/** Whether they can work, what they have next, when they say they work, and what needs a person. */
function CleanerFacts({ profile }: { profile: Profile }) {
  const { timezone } = useCompany();
  const now = useNow();
  const open = useDetail();
  const r = profile.readiness;
  const accepted = profile.upcoming.find((row) => row.status === "accepted");
  const offers = profile.upcoming.filter((row) => row.status !== "accepted").length;
  return (
    <RecordFacts
      facts={[
        { label: "Readiness", value: r.summary, attention: r.state === "blocked", detail: r.progress.total > 0 && r.progress.met < r.progress.total ? `${r.progress.met} of ${r.progress.total} requirements met` : null, href: profilePath(profile.cleanerId, "onboarding") },
        accepted ? { label: "Next accepted visit", value: now ? whenLabel(accepted.startsAt, now, timezone) : "", detail: accepted.conflict ? `Conflict: ${accepted.conflict}` : accepted.label.split(",")[0], attention: Boolean(accepted.conflict), onOpen: () => open({ kind: "job", id: accepted.jobId as Id<"jobs"> }) } : { label: "Next accepted visit", value: "None in the next three weeks", detail: offers ? `${offers} ${offers === 1 ? "offer" : "offers"} not answered` : null },
        { label: "Weekly hours", value: profile.availability.summary, detail: profile.availability.confirmedAt && now ? `Confirmed ${ago(profile.availability.confirmedAt, now, timezone)}` : profile.availability.confirmedAt ? null : "Never confirmed with them", href: profilePath(profile.cleanerId, "availability") },
        { label: "Needs attention", value: profile.attention.length ? `${profile.attention.length} to look at` : "Nothing needs a person", attention: profile.attention.length > 0, href: profile.attention.length ? profilePath(profile.cleanerId, "overview") : null },
      ]}
    />
  );
}

/**
 * This workspace holds the record; each next step has one owner. Recruiter prepares a new cleaner, Dispatch
 * coordinates the visits they can take, and Finance keeps their pay. The links say who, without copies.
 */
function WhoHandles({ status, hired }: { status: string; hired: boolean }) {
  const { role } = useCompany();
  const next =
    status === "onboarding"
      ? hired
        ? "Recruiter is handling their onboarding. They're offered no work until an Owner approves their readiness."
        : "They're onboarding. They're offered no work until a person makes the engagement active."
      : status === "ready"
        ? "Dispatch considers them for visits that match their availability, skills and service area, and checks each visit."
        : "They're not offered new work while their engagement is not active.";
  const link = "text-xs font-medium text-muted-foreground underline-offset-2 hover:text-strong hover:underline";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-muted/60 px-3 py-2.5">
      <p className="min-w-0 basis-full text-xs text-strong @2xl/main:flex-1 @2xl/main:basis-0">{next}</p>
      {hired ? (
        <Link href="/app/agents/recruiter/applicants?view=onboarding" className={link}>
          View onboarding in Recruiter
        </Link>
      ) : null}
      <Link href="/app/agents/dispatch" className={link}>
        View assignments in Dispatch
      </Link>
      {role === "owner" || role === "manager" ? (
        <Link href="/app/finance?tab=team-pay" className={link}>
          View earnings in Revenue
        </Link>
      ) : null}
    </div>
  );
}

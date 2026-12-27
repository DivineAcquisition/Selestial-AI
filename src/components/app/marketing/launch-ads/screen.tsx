"use client";

/** One launch, on whichever of its screens the address names. Every part reads the same saved record, so a refresh loses nothing. */
import Link from "next/link";

import { EmptyState } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { LiveScreen } from "./live";
import { card, LAUNCH_PATH, MetaReturn, Steps, useLaunchEdit, useStep, type Launch } from "./parts";
import { PlanScreen, WhatScreen } from "./plan";
import { ReviewScreen } from "./review";

export function LaunchScreen({ launchId }: { launchId: Id<"marketingLaunches"> }) {
  const { companyId } = useCompany();
  const launch = useStableQuery(api.marketingLaunches.get, { companyId, launchId });
  if (launch === undefined)
    return (
      <div className="grid gap-5" aria-busy="true" aria-label="Loading the plan">
        <Skeleton className="h-11 rounded-xl" />
        <Skeleton className="h-72 rounded-[1.75rem]" />
      </div>
    );
  if (launch === null) return <EmptyState art="megaphone" title="That launch isn't here" detail="It may belong to another company, or have been put away." action={<Button render={<Link href={LAUNCH_PATH} />}>Launch ads</Button>} />;
  return <Loaded launch={launch} />;
}

function Loaded({ launch }: { launch: Launch }) {
  const { timezone } = useCompany();
  const [step, setStep] = useStep(launch);
  const editing = useLaunchEdit(launch);
  const live = launch.ran || launch.authorization !== null;
  return (
    <>
      <Steps step={step} onStep={setStep} live={live} />
      <MetaReturn launch={launch} />
      {launch.reason ? <p className={`${card} mb-5 text-sm text-strong`}>{launch.reason}</p> : null}
      {live && step !== "live" ? (
        <p className={`${card} mb-5 flex flex-wrap items-center justify-between gap-3 text-sm`}>
          <span className="text-strong">{launch.ran ? "These ads have run. To change more than the budget, run it again as a new launch." : "This launch is authorized. Changing it means approving it again."}</span>
          <Button size="sm" variant="outline" className="max-sm:h-11" onClick={() => setStep("live")}>
            See how it&apos;s doing
          </Button>
        </p>
      ) : null}
      {step === "what" ? <WhatScreen launch={launch} editing={editing} onStep={setStep} /> : step === "plan" ? <PlanScreen launch={launch} editing={editing} onStep={setStep} timezone={timezone} /> : step === "review" ? <ReviewScreen launch={launch} editing={editing} onStep={setStep} timezone={timezone} /> : <LiveScreen launch={launch} onStep={setStep} timezone={timezone} />}
    </>
  );
}

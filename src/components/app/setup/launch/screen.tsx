"use client";

/** /app/setup/launch: the review until something is approved, then the result. `?edit=1` opens the review again. */
import { useQuery } from "convex/react";
import { useSearchParams } from "next/navigation";

import { useCompany } from "@/components/app/company";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import { LaunchResult } from "./result";
import { LaunchReview } from "./review";

export function LaunchScreen() {
  const { companyId } = useCompany();
  const editing = useSearchParams().get("edit") === "1";
  const status = useQuery(api.launch.status, { companyId });
  if (status === undefined) return <Skeleton className="mx-auto mt-8 h-96 w-full max-w-4xl rounded-2xl" />;
  return status === null || status.status === "undone" || editing ? <LaunchReview approvedBefore={status !== null} /> : <LaunchResult status={status} />;
}

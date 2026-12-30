"use client";

/**
 * Applicants. A company that screens by rules has a searchable list over everyone, prepared once in the background; until it
 * is whole, and for everyone else, the page shows the newest of each stage. Either way it is the same page (everyone.tsx).
 */
import { useMutation, useQuery } from "convex/react";
import { useEffect } from "react";

import { useCompany } from "@/components/app/company";

import { api } from "../../../../../convex/_generated/api";
import { EveryoneWaiting, FoundApplicants, ListedApplicants } from "./everyone";

export function ApplicantsScreen() {
  const { companyId } = useCompany();
  const state = useQuery(api.applicantSearch.state, { companyId });
  const ensure = useMutation(api.applicantSearch.ensure);
  const building = state?.offered === true && !state.ready;
  useEffect(() => {
    if (building) void ensure({ companyId }).catch(() => undefined);
  }, [building, companyId, ensure]);
  if (!state) return <EveryoneWaiting />;
  return state.ready ? <FoundApplicants /> : <ListedApplicants />;
}

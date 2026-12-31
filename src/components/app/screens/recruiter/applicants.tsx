"use client";

/**
 * Applicants. A company that screens by rules has a searchable list over everyone, prepared once in the background; until it
 * is whole, and for everyone else, the page shows the newest of each stage. Either way it is the same page (everyone.tsx).
 */
import { useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Button } from "@/components/ui/button";

import { api } from "../../../../../convex/_generated/api";
import { EveryoneWaiting, FoundApplicants, ListedApplicants } from "./everyone";

const WAIT_MS = 8000;

export function ApplicantsScreen() {
  const { companyId } = useCompany();
  const state = useQuery(api.applicantSearch.state, { companyId });
  const ensure = useMutation(api.applicantSearch.ensure);
  const building = state?.offered === true && !state.ready;
  const [slowFor, setSlowFor] = useState<string | null>(null);
  useEffect(() => {
    if (building) void ensure({ companyId }).catch(() => undefined);
  }, [building, companyId, ensure]);
  useEffect(() => {
    if (state) return;
    const timer = window.setTimeout(() => setSlowFor(companyId), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [companyId, state]);
  if (!state && slowFor === companyId) {
    return (
      <div role="alert" className="mx-auto grid w-full max-w-lg gap-3 rounded-2xl border border-border bg-card px-5 py-8 text-center">
        <p className="text-base font-semibold text-strong">Applicants didn’t load.</p>
        <p className="text-sm leading-relaxed text-muted-foreground">The list is taking longer than usual. Try again.</p>
        <div>
          <Button type="button" onClick={() => window.location.reload()}>
            Retry
          </Button>
        </div>
      </div>
    );
  }
  if (!state) return <EveryoneWaiting />;
  return state.ready ? <FoundApplicants /> : <ListedApplicants />;
}

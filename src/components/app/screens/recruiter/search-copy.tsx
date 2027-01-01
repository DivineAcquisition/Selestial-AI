"use client";

/**
 * The searchable list over everyone who applied, which a company that screens by rules has prepared once in the background.
 * Whoever opens a page that reads it asks for it. If that fails they are told, and can ask again: what is on the page
 * until then is only the newest of each stage.
 */
import { useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useState } from "react";

import { useCompany } from "@/components/app/company";
import { LoadProblem } from "@/components/app/load-problem";

import { api } from "../../../../../convex/_generated/api";

export function useSearchCopy() {
  const { companyId } = useCompany();
  const state = useQuery(api.applicantSearch.state, { companyId });
  const ensure = useMutation(api.applicantSearch.ensure);
  const building = state?.offered === true && !state.ready;
  const [asked, setAsked] = useState<{ companyId: string; is: "asking" | "failed" } | null>(null);
  const ask = useCallback(() => {
    ensure({ companyId }).then(
      () => setAsked(null),
      () => setAsked({ companyId, is: "failed" }),
    );
  }, [companyId, ensure]);
  useEffect(() => {
    if (building) ask();
  }, [building, ask]);
  const problem = building && asked?.companyId === companyId;
  return {
    state,
    /** Said above the list. Null while all is well. */
    notice: problem ? (
      <LoadProblem title="Search over everyone isn’t ready." busy={asked.is === "asking"} onRetry={() => (setAsked({ companyId, is: "asking" }), ask())}>
        Preparing it didn’t work. Until it does, this shows the newest applicants at each step.
      </LoadProblem>
    ) : null,
  };
}

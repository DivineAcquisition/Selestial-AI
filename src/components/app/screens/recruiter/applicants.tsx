"use client";

/**
 * Applicants. A company that screens by rules has a searchable list over everyone, prepared once in the background; until it
 * is whole, and for everyone else, the page shows the newest of each stage. Either way it is the same page (everyone.tsx).
 */
import { EveryoneWaiting, FoundApplicants, ListedApplicants } from "./everyone";
import { useSearchCopy } from "./search-copy";

export function ApplicantsScreen() {
  const { state, notice } = useSearchCopy();
  if (!state) return <EveryoneWaiting />;
  if (state.ready) return <FoundApplicants />;
  return (
    <>
      {notice ? <div className="mx-auto mb-5 w-full max-w-6xl">{notice}</div> : null}
      <ListedApplicants />
    </>
  );
}

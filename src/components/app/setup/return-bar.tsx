"use client";

/**
 * The bar on top of a page setup sent the owner to (an integration, an import, a draft, an approval) while
 * setup is still in progress. "Return to setup" goes back to the stage they were on, with everything they
 * saved. It works the same after an OAuth redirect, a reload or in a new tab, because the stage comes
 * from the server, not from this browser.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

import { useCompany } from "@/components/app/company";
import { ArrowLeft } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useQuietly } from "@/lib/app/report-failure";

import { api } from "../../../../convex/_generated/api";
import { setupDestination, type HandoffKind } from "../../../../convex/lib/setup/routes";

const WORDS: Record<HandoffKind, string> = {
  integration: "connecting a tool",
  inbox: "connecting your hiring inbox",
  import: "importing records",
  migration: "bringing your business in",
  records: "adding a record",
  review: "reviewing a draft",
  approvals: "reviewing approvals",
  billing: "setting up billing",
  texting: "setting up business texting",
  help: "reading a guide",
};

/** OAuth providers return here with the outcome in the address; failures are recorded for the funnel. */
const FAILED = new Set(["failed", "expired", "declined", "error", "denied"]);

export function ReturnToSetup() {
  const quietly = useQuietly();
  const { companyId } = useCompany();
  const pathname = usePathname();
  const params = useSearchParams();
  const view = useQuery(api.setup.state, { companyId });
  const record = useMutation(api.setup.handoff);
  const told = useRef<string | null>(null);
  const result = params.get("result");
  useEffect(() => {
    if (!result || told.current === `${pathname}:${result}`) return;
    told.current = `${pathname}:${result}`;
    if (FAILED.has(result)) quietly(record({ companyId, href: pathname, phase: "failed" }), "setup.return");
  }, [result, pathname, record, companyId, quietly]);
  // eslint-disable-next-line selestial/no-silent-failure -- the press is the link back, which works either way; this only records it for the funnel
  const noteReturn = () => quietly(record({ companyId, href: pathname, phase: "returned" }), "setup.return");
  if (!view?.setup || view.setup.status !== "in_progress") return null;
  const kind = setupDestination(pathname);
  const step = view.setup.handoff?.step ?? view.setup.step;
  return (
    <div className="border-b border-brand-500/20 bg-state-selected" role="region" aria-label="Setup in progress">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2 text-sm sm:px-6">
        <p className="min-w-0 flex-1 text-strong">
          <span className="font-medium">Your setup is saved.</span> {kind ? `You’re ${WORDS[kind]}. ` : ""}Come back whenever you&apos;re ready{result && FAILED.has(result) ? ": the connection didn't finish, and you can continue setup without it." : "."}
        </p>
        <Button
          variant="primary"
          size="sm"
          render={<Link href={`/app/setup?step=${encodeURIComponent(step)}&from=handoff`} />}
          onClick={noteReturn}
        >
          <ArrowLeft aria-hidden />
          Return to setup
        </Button>
      </div>
    </div>
  );
}

/** On a page Recruiter's guided setup links to (billing, help, Gmail, a draft): the way back, with nothing lost. */
export function ReturnToRecruiterSetup() {
  return (
    <div className="border-b border-brand-500/20 bg-state-selected" role="region" aria-label="Recruiter setup in progress">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2 text-sm sm:px-6">
        <p className="min-w-0 flex-1 text-strong">
          <span className="font-medium">Your Recruiter setup is saved.</span> Come back to finish whenever you&apos;re ready.
        </p>
        <Button variant="primary" size="sm" render={<Link href="/app/recruiter-start" />}>
          <ArrowLeft aria-hidden />
          Back to Recruiter setup
        </Button>
      </div>
    </div>
  );
}

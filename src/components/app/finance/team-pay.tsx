"use client";

/**
 * Finance › Team Pay (docs/finance/pay-run-page.md): the front page and the pages it leads to. Which one is open, and what it
 * is about, lives in the address, so a link opens the same page and the browser's Back returns to the one before.
 */
import { useMutation } from "convex/react";
import { useEffect, useState } from "react";

import { useCompany } from "@/components/app/company";
import { useQuietly } from "@/lib/app/report-failure";

import { api } from "../../../../convex/_generated/api";
import type { Period } from "./pay-shared";
import { PayBank } from "./pay/bank";
import { PayCheck } from "./pay/check";
import { pageOf, type PayNav } from "./pay/data";
import { PayHome } from "./pay/home";
import { PayPeople } from "./pay/people";
import { PayPersonPage } from "./pay/person";
import { PayRun } from "./pay/run";
import { PayRunsPage } from "./pay/runs";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function TeamPay({ nav }: { nav: PayNav }) {
  const { companyId } = useCompany();
  const quietly = useQuietly();
  const refresh = useMutation(api.teamPay.refresh);
  // Opening Team Pay brings every recent finished job's pay up to date.
  useEffect(() => { quietly(refresh({ companyId }), "finance.team-pay.refresh"); }, [refresh, companyId, quietly]);
  // Kept while the Owner looks at someone else's page and comes back: a person they left out stays out until the run is approved.
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const from = nav.params.get("from"), to = nav.params.get("to");
  const period: Period | null = from && to && DATE.test(from) && DATE.test(to) && from <= to ? { from, to } : null;
  const page = pageOf(nav.params);
  return (
    <div className="mx-auto w-full max-w-[77.5rem] [--color-warning-foreground:var(--state-selected-ink)] [--warning-foreground:var(--state-selected-ink)]">
      {page === "check" ? <PayCheck nav={nav} /> : page === "run" ? <PayRun nav={nav} out={out} setOut={setOut} period={period} onPeriod={(p) => nav.set({ from: p.from, to: p.to, step: null, who: null })} /> : page === "runs" ? <PayRunsPage nav={nav} /> : page === "person" ? <PayPersonPage key={nav.params.get("cleaner")} nav={nav} /> : page === "people" ? <PayPeople nav={nav} /> : page === "bank" ? <PayBank nav={nav} /> : <PayHome nav={nav} />}
    </div>
  );
}

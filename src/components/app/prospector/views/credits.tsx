"use client";

/** What Prospector may use this month, what it used, and a receipt for each step: what was asked, what came of it, and what it cost. */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Modal } from "@/components/app/modal";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ago, longDay } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../../convex/_generated/api";
import { ACCOUNTS_PATH, PROSPECTOR_PATH } from "../shared";
import type { Shell } from "./frame";

export function CreditsDialog({ open, onClose, credits }: { open: boolean; onClose: () => void; credits: Shell["credits"] }) {
  if (credits?.wallet)
    return (
      <Modal open={open} onClose={onClose} title="Prospector credits" description={`${credits.wallet.available.toLocaleString()} left${credits.wallet.held ? `, and ${credits.wallet.held.toLocaleString()} set aside for work under way` : ""}.`}>
        <div className="grid gap-4">
          <Wallet wallet={credits.wallet} cap={credits.cap} used={credits.used + credits.held} />
          <Receipts />
        </div>
      </Modal>
    );
  return (
    <Modal open={open} onClose={onClose} title="Prospector credits" description={credits ? `${credits.used.toLocaleString()} used this month${credits.held ? `, ${credits.held.toLocaleString()} set aside for work under way` : ""}. ${credits.remaining.toLocaleString()} left of the ${credits.cap.toLocaleString()} it may use.` : undefined}>
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          These are your plan’s credits, up to a monthly limit you set. Looking, filtering, saving, importing and writing by hand never use any.{" "}
          <Link href={`${PROSPECTOR_PATH}/playbook`} className="font-medium text-brand-600 hover:underline dark:text-brand-300">
            Change the limit
          </Link>
        </p>
        <Receipts />
      </div>
    </Modal>
  );
}

/** Prospector's own credits: what comes with the plan, what was bought, and what came in and ended. Nothing here buys or changes anything. */
function Wallet({ wallet, cap, used }: { wallet: NonNullable<NonNullable<Shell["credits"]>["wallet"]>; cap: number; used: number }) {
  const { companyId, timezone } = useCompany();
  const history = useQuery(api.prospectorDiscover.wallet, { companyId });
  const facts: [string, string, string | null][] = [
    [wallet.trial ? "With your trial" : "With your plan", wallet.included.toLocaleString(), wallet.endsAt ? `Used first. What is left ends ${longDay(wallet.endsAt, timezone)}.` : wallet.why],
    ["Bought", wallet.purchased.toLocaleString(), "These carry over from month to month."],
    ["Your monthly limit", `${used.toLocaleString()} of ${cap.toLocaleString()}`, "Used or set aside this month. Work stops here, however many credits are left."],
  ];
  return (
    <>
      <dl className="divide-y divide-border rounded-2xl white-box px-4 text-sm">
        {facts.map(([label, value, hint]) => (
          <div key={label} className="flex items-start justify-between gap-4 py-3">
            <dt className="min-w-0">
              <span className="block font-medium text-strong">{label}</span>
              {hint ? <span className="block text-muted-foreground">{hint}</span> : null}
            </dt>
            <dd className="shrink-0 font-semibold text-strong tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {history?.rows.length ? (
        <ul aria-label="Credits in and out" className="divide-y divide-border rounded-2xl white-box px-4">
          {history.rows.map((row) => (
            <li key={row.id} className="flex justify-between gap-4 py-2.5 text-sm">
              <span>
                {row.words}, {longDay(row.at, timezone)}
              </span>
              <span className="font-semibold text-strong tabular-nums">{row.change > 0 ? `+${row.change.toLocaleString()}` : `−${Math.abs(row.change).toLocaleString()}`}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

export function Receipts() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const [before, setBefore] = useState<string[]>([]);
  const page = useStableQuery(api.prospectorDiscover.receipts, { companyId, ...(before.length ? { cursor: before.at(-1)! } : {}) });
  if (!page) return <Skeleton className="h-40 rounded-2xl" aria-label="Loading receipts" />;
  if (!page.rows.length && !before.length && !page.next) return <p className="rounded-2xl white-box px-4 py-6 text-center text-sm text-muted-foreground">Nothing has used credits yet.</p>;
  return (
    <div className="grid gap-3">
      <ul aria-label="Receipts" className="divide-y divide-border rounded-2xl white-box px-4">
        {page.rows.map((row) => (
          <li key={row.id} className="flex items-start justify-between gap-3 py-3 text-sm">
            <span className="min-w-0">
              <span className="block font-medium text-strong">{row.what}</span>
              <span className="block text-muted-foreground [overflow-wrap:anywhere]">
                {row.business ? (
                  <Link href={`${ACCOUNTS_PATH}?account=${row.business.id}`} className="hover:underline">
                    {row.business.name}
                  </Link>
                ) : null}
                {row.business ? ", " : ""}
                {[row.campaign ? `for ${row.campaign}` : null, now ? ago(row.at, now, timezone) : null].filter(Boolean).join(", ")}
              </span>
              {row.note ? <span className="block text-xs text-muted-foreground">{row.note}</span> : null}
            </span>
            <span className="shrink-0 text-right">
              <span className="block font-semibold text-strong tabular-nums">{row.held ? `${row.held} set aside` : row.credits ? `−${row.credits}` : "0"}</span>
              <span className="block text-xs text-muted-foreground">{row.statusWords}</span>
            </span>
          </li>
        ))}
      </ul>
      {before.length || page.next ? (
        <div className="flex justify-between gap-2">
          <Button size="sm" variant="outline" disabled={!before.length} onClick={() => setBefore((all) => all.slice(0, -1))}>
            Newer
          </Button>
          <Button size="sm" variant="outline" disabled={!page.next} onClick={() => page.next && setBefore((all) => [...all, page.next!])}>
            Older
          </Button>
        </div>
      ) : null}
    </div>
  );
}

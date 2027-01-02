"use client";

/** Every commercial contract (7.11): the one to decide first, then the rest, the ones ending soonest at the top. */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { Answer, FOCUS } from "@/components/app/agreements/look";
import { CLIENTS_PATH } from "@/lib/app/clients";
import { Box, H2, listBox, listRow, Small } from "@/components/app/clients/look";
import { canManage, useCompany } from "@/components/app/company";
import { ChevronRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usd } from "@/lib/app/agreement-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { Decide, endWords, leftSays, needsDeciding } from "./contract";
import { Agent, Mark, NEED, Row, Tell } from "./look";
import { Go } from "./site";

export function ContractsScreen() {
  const { companyId, role } = useCompany();
  const data = useQuery(api.commercialBilling.contracts, { companyId });
  const [deciding, setDeciding] = useState<string | null>(null);
  if (data === undefined)
    return (
      <div className="grid gap-4">
        <Answer page={CLIENTS_PATH} name="Contracts" />
        <Skeleton className="h-64 rounded-3xl" />
      </div>
    );
  if (!data.allowed)
    return (
      <div className="grid gap-4">
        <Answer page={CLIENTS_PATH} name="Contracts" title="Not on your plan yet." />
        <Row picture={<Agent agent="retention" className="size-11" />} title="Contracts and renewals" detail={`${data.why} Contracts you already have keep running.`} />
      </div>
    );
  if (!data.rows.length)
    return (
      <div className="grid gap-4">
        <Answer page={CLIENTS_PATH} name="Contracts" title="No contracts yet." />
        <Box trace className="flex flex-wrap items-center gap-x-5 gap-y-4">
          <Agent agent="sales" className="size-12" />
          <div className="min-w-0 flex-1 basis-56">
            <H2>Sales writes the first one</H2>
            <Small>A contract shows here when a client accepts a commercial proposal with dated tasks or a monthly fee, and service starts.</Small>
          </div>
          <Go href="/app/agents/sales/new?mode=proposal&from=clients" variant="primary" size="lg">
            Write a bid
          </Go>
        </Box>
      </div>
    );
  const manage = canManage(role);
  const decide = data.rows.filter((row) => row.state !== "ended" && needsDeciding(row.renewal));
  const first = manage ? decide[0] : undefined;
  const title = decide.length ? (decide.length === 1 ? "Retention needs one answer." : `Retention needs ${decide.length} answers.`) : data.rows.length === 1 ? "1 contract." : `${data.rows.length}${data.more ? "+" : ""} contracts.`;
  const open = data.rows.find((row) => row.id === deciding);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer page={CLIENTS_PATH} name="Contracts" title={title} />
      {first ? (
        <Row
          trace
          stack
          className="rounded-3xl p-4 @2xl/main:p-5"
          picture={<Agent agent="retention" tone="you" className="size-12" />}
          title={<span className="text-lg tracking-[-0.03em]">{first.client} {first.renewal!.renewsItself ? "renews" : "ends"} {endWords(first.renewal!.endsOn)}. Renew it?</span>}
          detail={[first.fee ? `${usd(first.fee.cents)} a month` : null, first.renewal!.renewsItself ? "It renews by itself unless someone gives notice" : "Nothing renews by itself"].filter(Boolean).join(". ") + "."}
          right={
            <Button variant="primary" size="lg" className="max-sm:w-full" onClick={() => setDeciding(first.id)}>
              Decide
            </Button>
          }
        />
      ) : null}
      <ul aria-label="Contracts" className={listBox}>
        {data.rows
          .filter((row) => row !== first)
          .map((row) => {
            const term = row.renewal;
            const price = row.state === "ended" ? "Service ended" : row.state === "pending" ? "Not started yet" : row.fee ? `${usd(row.fee.cents)} a month` : data.role === "owner" ? "Billed by the visit" : "In service";
            const end = term ? `${term.renewsItself ? "Renews" : term.daysLeft < 0 ? "Ended" : "Ends"} ${endWords(term.endsOn, true)}` : row.state === "ended" ? "" : "No end date";
            const soon = needsDeciding(term);
            const say = term ? (term.decision ? term.decision.words : soon ? `Decide, ${leftSays(term.daysLeft)}` : leftSays(term.daysLeft)) : "";
            const name = row.sites.join(", ") || "No site started yet";
            return (
              <li key={row.id} className={listRow}>
                <Link href={`/app/agents/sales/setups/${row.setupId}`} className={cn("grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 px-4 py-3 hover:bg-brand-500/[.045] dark:hover:bg-white/5 @3xl/main:grid-cols-[auto_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] @3xl/main:px-5", FOCUS, "focus-visible:-outline-offset-2")}>
                  <Mark name={row.client} />
                  <span className="min-w-0">
                    <span className="block truncate text-[0.95rem] font-semibold tracking-[-0.02em] text-strong">{row.client}</span>
                    <span className="block truncate text-sm text-muted-foreground">{name}</span>
                  </span>
                  <span className="col-start-2 row-start-2 text-sm text-strong @3xl/main:col-start-3 @3xl/main:row-start-1">{price}</span>
                  <span className="col-start-2 text-sm @3xl/main:col-start-auto">
                    <span className="font-medium text-strong @3xl/main:block">{end}</span>
                    {say ? <span className={cn("@max-3xl/main:before:content-[',_']", soon ? NEED : "text-muted-foreground")}>{say}</span> : null}
                  </span>
                  <ChevronRight aria-hidden className="col-start-3 row-span-3 row-start-1 size-4 text-brand-300 @3xl/main:col-start-auto @3xl/main:row-span-1 @3xl/main:row-start-auto" />
                </Link>
              </li>
            );
          })}
      </ul>
      {data.more ? <Small className="px-1">Only the first 200 are shown.</Small> : null}
      {open?.renewal ? <Decide open contractId={open.id} term={open.renewal} fee={open.fee?.cents ?? null} onClose={() => setDeciding(null)} /> : null}
      <Tell agent="retention" chips={["Which contracts end this spring?", "Who is most likely to leave?"]} />
    </div>
  );
}

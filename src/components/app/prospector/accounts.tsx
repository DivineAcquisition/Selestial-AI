"use client";

/**
 * Prospector's Accounts: every business it found, where each stands, who it is writing to there and what happens
 * next. A view is a plain filter on the recorded stage; search matches the name, website or city. Opening an
 * account shows its research, people and thread over the list.
 */
import Link from "next/link";
import { useDeferredValue, useState } from "react";

import { useCompany } from "@/components/app/company";
import { TextInput } from "@/components/app/form";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Search } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { AccountDrawer } from "./account";
import { plural, PROSPECTOR_PATH, StageBadge, useAccountParam } from "./shared";

const VIEWS = [
  { id: "all", label: "All" },
  { id: "working", label: "Working on" },
  { id: "replied", label: "Replied" },
  { id: "sales", label: "With Sales" },
  { id: "set_aside", label: "Set aside" },
] as const;
type ViewId = (typeof VIEWS)[number]["id"];

const VERIFIED: Record<string, string> = { valid: "Verified", invalid: "Invalid", accept_all: "Accepts all", unknown: "Unverified", stale: "Check again" };

export function ProspectorAccountsScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const { openId, open, close } = useAccountParam();
  const [view, setView] = useState<ViewId>("all");
  const [search, setSearch] = useState("");
  const term = useDeferredValue(search.trim());
  const result = useStableQuery(api.prospectorAccounts.accounts, { companyId, view, search: term || undefined });
  const crumbs = [{ label: "Prospector", href: PROSPECTOR_PATH }, { label: "Accounts" }];

  if (result && !result.started) {
    return (
      <>
        <PageHeader title="Accounts" crumbs={crumbs} />
        <p className="rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">
          Prospector isn&apos;t set up yet.{" "}
          <Link className="font-medium text-brand-300 hover:underline" href={PROSPECTOR_PATH}>
            Set it up
          </Link>
        </p>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Accounts" lead="The businesses Prospector found, where each stands and what happens next. Open one for its research, people and thread." crumbs={crumbs} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <TextInput value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name, website or city" aria-label="Search accounts" className="pl-9" maxLength={80} />
        </div>
        <SegmentedControl
          label="Show"
          hideLabel
          density="compact"
          value={view}
          options={VIEWS.map((row) => ({ id: row.id, label: result?.started ? <>{row.label}<span className="ml-1 tabular-nums opacity-70">{result.counts[row.id]}</span></> : row.label }))}
          onChange={setView}
        />
      </div>

      {result === undefined ? (
        <div className="grid gap-2" aria-busy="true" aria-label="Loading accounts">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-16 rounded-xl" />
          ))}
        </div>
      ) : result.counts.all === 0 ? (
        <p className="rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">No accounts yet. They appear here as the first batch finds them, or when you upload a list on the Overview.</p>
      ) : result.rows.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">Nothing matches.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {result.rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => open(row.id)}
                  className={cn("grid w-full gap-1.5 rounded-xl border bg-card px-4 py-3 text-left hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500", row.stage === "replied" ? "border-brand-500/40" : "border-border")}
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm font-semibold text-strong">{row.name}</span>
                      {row.place ? <span className="hidden truncate text-xs text-muted-foreground sm:inline">{row.place}</span> : null}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{row.lastContactedAt ? `Last written to ${ago(row.lastContactedAt, now, timezone)}` : `Updated ${ago(row.updatedAt, now, timezone)}`}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    <StageBadge stage={row.stage} words={row.stageWords} />
                    {row.target ? (
                      <Badge variant="outline" size="sm">
                        {row.target}
                      </Badge>
                    ) : null}
                    {row.qualified ? (
                      <Badge variant="success" size="sm">
                        Qualified reply
                      </Badge>
                    ) : null}
                    {row.paused ? (
                      <Badge variant="warning" size="sm">
                        Paused
                      </Badge>
                    ) : null}
                    {row.contact ? (
                      <span className="text-xs text-muted-foreground">
                        {[row.contact.name, row.contact.title].filter(Boolean).join(", ") || "A contact"}
                        {row.contact.verification ? ` · ${VERIFIED[row.contact.verification] ?? row.contact.verification}` : ""}
                      </span>
                    ) : null}
                  </span>
                  {row.nextAction ? <span className="line-clamp-1 text-sm text-muted-foreground">{row.nextAction}</span> : null}
                </button>
              </li>
            ))}
          </ul>
          {result.more || result.capped ? (
            <p className="mt-3 text-xs text-muted-foreground">
              Showing {plural(result.rows.length, "account")}
              {result.capped ? " from the 1,000 most recently updated" : ""}. Search to find one that isn&apos;t shown.
            </p>
          ) : null}
        </>
      )}
      <AccountDrawer organizationId={openId} onClose={close} />
    </>
  );
}

"use client";

/**
 * Prospector's Conversations: replies from people, newest first, one row per thread, with what each was read as and
 * what happens next. Prospector's email lives here, beside its accounts, as Sales' does on its own page: the
 * central Inbox holds texts. Once a business is with Sales, its conversation continues in Sales.
 */
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { AccountDrawer } from "./account";
import { PROSPECTOR_PATH, StageBadge, useAccountParam } from "./shared";

const SHOW = [
  { id: "people", label: "From people" },
  { id: "all", label: "Everything" },
] as const;
type ShowId = (typeof SHOW)[number]["id"];

export function ProspectorConversationsScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const { openId, open, close } = useAccountParam();
  const [show, setShow] = useState<ShowId>("people");
  const result = useStableQuery(api.prospectorAccounts.conversations, { companyId, include: show });
  const crumbs = [{ label: "Prospector", href: PROSPECTOR_PATH }, { label: "Conversations" }];

  return (
    <>
      <PageHeader title="Conversations" lead="Replies to Prospector's emails, what each was read as, and what happens next. Open one for the whole thread and the account." crumbs={crumbs} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SegmentedControl label="Show" hideLabel density="compact" value={show} options={SHOW.map((row) => ({ id: row.id, label: row.label }))} onChange={setShow} />
        {show === "all" ? <p className="text-xs text-muted-foreground">Includes automatic replies and delivery notices.</p> : null}
      </div>

      {result === undefined ? (
        <div className="grid gap-2" aria-busy="true" aria-label="Loading conversations">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-20 rounded-xl" />
          ))}
        </div>
      ) : !result.started ? (
        <p className="rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">
          Prospector isn&apos;t set up yet.{" "}
          <Link className="font-medium text-brand-300 hover:underline" href={PROSPECTOR_PATH}>
            Set it up
          </Link>
        </p>
      ) : result.rows.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">No replies yet. When someone answers one of Prospector&apos;s emails, it appears here.</p>
      ) : (
        <ul className="grid gap-2">
          {result.rows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => open(row.organizationId)}
                className={cn("grid w-full gap-1.5 rounded-xl border bg-card px-4 py-3 text-left hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500", row.waitingForYou ? "border-brand-500/40" : "border-border")}
              >
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    {row.waitingForYou ? <span aria-hidden className="size-2 shrink-0 rounded-full bg-brand-500" /> : null}
                    <span className="truncate text-sm font-semibold text-strong">{row.organization}</span>
                    {row.contact ? <span className="hidden truncate text-xs text-muted-foreground sm:inline">{row.contact}</span> : null}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{ago(row.at, now, timezone)}</span>
                </span>
                <span className="line-clamp-2 text-sm text-muted-foreground">{row.excerpt}</span>
                <span className="flex flex-wrap items-center gap-1.5">
                  {row.categoryWords ? (
                    <Badge variant="info" size="sm">
                      {row.categoryWords}
                    </Badge>
                  ) : null}
                  <StageBadge stage={row.stage} words={row.stageWords} />
                  {row.waitingForYou ? (
                    <Badge variant="warning" size="sm">
                      An answer waits for your approval
                    </Badge>
                  ) : null}
                  {row.owner === "sales" ? <span className="text-xs text-muted-foreground">Continues in Sales</span> : row.what ? <span className="line-clamp-1 text-xs text-muted-foreground">{row.what}</span> : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <AccountDrawer organizationId={openId} onClose={close} />
    </>
  );
}

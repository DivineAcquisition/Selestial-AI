"use client";

/**
 * Prospector's Conversations: what people wrote back, newest first, one row per thread, their words first. The ones waiting on
 * a person lead. A running campaign shows the same rows for its own replies (`ReplyRow`). Prospector's email lives here,
 * beside its accounts, as Sales' does on its own page: the central Inbox holds texts. Once a business is with Sales, its
 * conversation continues in Sales.
 */
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Headline } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { AccountDrawer } from "./account";
import { BuildingThumb } from "./look";
import { NotSetUp, plural, PROSPECTOR_PATH, useAccountParam } from "./shared";

const SHOW = [
  { id: "people", label: "From people" },
  { id: "all", label: "Everything" },
] as const;
type ShowId = (typeof SHOW)[number]["id"];

export type Reply = Extract<FunctionReturnType<typeof api.prospectorAccounts.conversations>, { started: true }>["rows"][number];
/** Whether a person has the next move: an answer waits for approval, or they wrote and Prospector still has the business. */
export const isYours = (row: Reply) => row.waitingForYou || (row.owner === "prospector" && row.stage === "replied");

export function ReplyRow({ row }: { row: Reply }) {
  const { timezone } = useCompany();
  const now = useNow();
  const yours = isYours(row);
  const next = row.waitingForYou ? "An answer waits for your approval" : row.owner === "sales" ? "Continues in Sales" : row.what;
  return (
    <li className="min-w-0">
      <Link href={`${PROSPECTOR_PATH}/conversations?account=${row.organizationId}`} scroll={false} className="group flex min-w-0 items-center gap-3 rounded-2xl py-4 focus-visible:outline-2 focus-visible:outline-brand-500 sm:gap-4">
        <BuildingThumb target={row.target} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-base leading-snug font-semibold tracking-[-0.015em] text-strong [overflow-wrap:anywhere] group-hover:underline">“{row.excerpt}”</span>
          <span className="mt-0.5 block truncate text-sm text-muted-foreground">{[row.contact, row.organization].filter(Boolean).join(", ")}</span>
          <span className="block truncate text-sm text-muted-foreground">{[now ? ago(row.at, now, timezone) : null, row.categoryWords].filter(Boolean).join(", ")}</span>
          {next ? <span className="mt-0.5 hidden truncate text-sm text-foreground sm:block">{next}</span> : null}
        </span>
        {yours ? (
          <span className="ui-btn-primary inline-flex min-h-11 shrink-0 items-center rounded-xl bg-[#6838ef] px-4 text-sm font-semibold text-white">{row.waitingForYou ? "Read the answer" : "Open it"}</span>
        ) : (
          <span className={cn("shrink-0 rounded-full px-3 py-1.5 text-sm font-semibold", row.owner === "sales" ? "bg-[#d3f3e6] text-[#0a4c39] dark:bg-[#12392f] dark:text-[#a5ecd3]" : "bg-muted text-muted-foreground")}>{row.stageWords}</span>
        )}
      </Link>
    </li>
  );
}

const box = "divide-y divide-border rounded-[1.5rem] border border-border bg-card px-4 shadow-(--elevation-xs) sm:px-5";

export function ProspectorConversationsScreen() {
  const { companyId } = useCompany();
  const { openId, close } = useAccountParam();
  const [show, setShow] = useState<ShowId>("people");
  const result = useStableQuery(api.prospectorAccounts.conversations, { companyId, include: show });
  if (result && !result.started) return <NotSetUp title="Conversations" />;
  const rows = result?.rows ?? [];
  const yours = rows.filter(isYours);
  const rest = rows.filter((row) => !isYours(row));
  return (
    <div className="min-w-0">
      <Headline
        over="Conversations"
        title={!result ? "Conversations" : yours.length ? `${plural(yours.length, "person is", "people are")} waiting on you.` : rows.length ? "Nobody is waiting on you." : "No replies yet."}
        actions={<SegmentedControl label="Show" hideLabel value={show} options={SHOW.map((row) => ({ id: row.id, label: row.label }))} onChange={setShow} />}
      />
      {!result ? (
        <div className="grid gap-2" aria-busy="true" aria-label="Loading conversations">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-20 rounded-[1.35rem]" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-[1.5rem] border border-dashed border-border bg-card px-5 py-10 text-center text-base text-muted-foreground">When someone answers one of Prospector&apos;s emails, their words show here.</p>
      ) : (
        <div className="grid gap-5">
          {yours.length ? (
            <ul aria-label="Waiting on you" className={box}>
              {yours.map((row) => (
                <ReplyRow key={row.id} row={row} />
              ))}
            </ul>
          ) : null}
          {rest.length ? (
            <section aria-labelledby="conversations-rest" className="grid gap-2.5">
              {yours.length ? (
                <h2 id="conversations-rest" className="font-heading type-section text-strong">
                  Moving on their own
                </h2>
              ) : (
                <h2 id="conversations-rest" className="sr-only">
                  Every conversation
                </h2>
              )}
              <ul className={box}>
                {rest.map((row) => (
                  <ReplyRow key={row.id} row={row} />
                ))}
              </ul>
            </section>
          ) : null}
          {show === "all" ? <p className="text-sm text-muted-foreground">Includes automatic replies and delivery notices.</p> : null}
        </div>
      )}
      <AccountDrawer organizationId={openId} onClose={close} />
    </div>
  );
}

"use client";

/** Campaigns in the five views (docs/prospector/08-five-views.md): where each stands, how far along it is, what stops it, and the one way on. Opening one is its own page (campaign.tsx). */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../../convex/_generated/api";
import { plural, PROSPECTOR_PATH } from "../shared";
import { ViewsFrame } from "./frame";
import { Evidence, LIST, Nothing, RowsWaiting } from "./parts";

type Answer = FunctionReturnType<typeof api.prospectorDiscover.campaigns>;
type Campaign = Answer["rows"][number];

const STANDING: Record<Campaign["standing"], { label: string; tone: "bid" | "signal" | "check" | "quiet"; press: string }> = {
  draft: { label: "Draft", tone: "quiet", press: "Go on" },
  awaiting_review: { label: "Waiting for your review", tone: "check", press: "Review" },
  running: { label: "Running", tone: "bid", press: "Open" },
  paused: { label: "Paused", tone: "check", press: "Resume" },
  archived: { label: "Archived", tone: "quiet", press: "Open" },
};

export function CampaignsView() {
  return (
    <ViewsFrame view="campaigns">
      <Campaigns />
    </ViewsFrame>
  );
}

function Campaigns() {
  const { companyId } = useCompany();
  const router = useRouter();
  const answer = useStableQuery(api.prospectorDiscover.campaigns, { companyId });
  const create = useMutation(api.prospectorCampaigns.create);
  const { busy, error, run } = useRun();
  const start = answer?.canManage ? (
    <Button variant="primary" className="min-h-11 sm:min-h-10" loading={busy} onClick={() => void run(async () => router.push(`${PROSPECTOR_PATH}/campaigns/${await create({ companyId, source: "find" })}`))}>
      <Plus aria-hidden /> New campaign
    </Button>
  ) : null;
  return (
    <div className="@container/list grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">You read the first email and approve exactly who gets it. One campaign runs at a time.</p>
        {answer?.rows.length ? start : null}
      </div>
      <FormError message={error} />
      {answer === undefined ? (
        <RowsWaiting label="Loading campaigns" />
      ) : !answer.rows.length ? (
        <Nothing title="No campaigns yet" words="Write one email for a few businesses you chose. Writing and saving it is free, and nothing goes until you approve it.">
          {start}
          <Button variant="outline" className="min-h-11" render={<Link href={`${PROSPECTOR_PATH}/guide`} />}>
            See an example
          </Button>
        </Nothing>
      ) : (
        <ul aria-label="Campaigns" className={LIST}>
          {answer.rows.map((row) => (
            <Row key={row.id} row={row} manage={answer.canManage} owner={answer.isOwner} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Row({ row, manage, owner }: { row: Campaign; manage: boolean; owner: boolean }) {
  const { timezone } = useCompany();
  const now = useNow();
  const standing = STANDING[row.standing];
  // Said against what it is part of, and only once there is something to count.
  const progress = [
    `${plural(row.chosen, "business", "businesses")} chosen`,
    row.emailed ? `${row.emailed.toLocaleString()} of ${row.chosen.toLocaleString()} written to` : null,
    row.wrote ? `${row.wrote.toLocaleString()} of ${row.emailed.toLocaleString()} wrote back` : null,
  ].filter(Boolean);
  const label = row.standing === "awaiting_review" && !owner ? "Waiting for the Owner’s review" : standing.label;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-5">
      <div className="min-w-0 flex-[1_1_16rem]">
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <Link href={row.href} className="text-base leading-tight font-semibold tracking-[-0.015em] text-strong [overflow-wrap:anywhere] hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            {row.name}
          </Link>
          <Evidence tone={standing.tone}>{label}</Evidence>
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {progress.join(" · ")}
          {row.nextSendAt && now ? ` · next ${whenLabel(row.nextSendAt, now, timezone)}` : ""}
        </p>
        {row.why && row.standing !== "running" ? <p className="mt-1 text-sm text-strong">{row.why}</p> : null}
        {row.unsure ? <p className="mt-1 text-sm text-strong">{plural(row.unsure, "email")} may not have arrived. Prospector won’t send {row.unsure === 1 ? "it" : "them"} again by itself.</p> : null}
      </div>
      <Button variant={row.standing === "awaiting_review" && owner ? "primary" : "outline"} className="min-h-11 sm:min-h-9" render={<Link href={row.href} />}>
        {manage ? standing.press : "Open"} <ArrowRight aria-hidden />
      </Button>
    </li>
  );
}

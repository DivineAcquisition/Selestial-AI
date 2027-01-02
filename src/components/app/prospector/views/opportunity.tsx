"use client";

/** One bid or signal opened: every fact its source gave, what it didn't say, and the next step its evidence supports. Nothing is sent or bid on. */
import { useMutation, useQuery } from "convex/react";
import { useEffect } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Check, ExternalLink, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuietly } from "@/lib/app/report-failure";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { dateLabel, safeLink } from "../shared";
import { AccountRecord, NextBox } from "./business";
import { deadlineWords, toneOf } from "./deadline";
import { Evidence, Facts } from "./parts";

export function OpportunityRecord({ id }: { id: string }) {
  const { companyId, role, timezone } = useCompany();
  const record = useQuery(api.prospectorDiscover.opportunity, { companyId, id });
  const mark = useMutation(api.prospectorDiscover.markNotice);
  const add = useMutation(api.prospectorWatches.add);
  const dismiss = useMutation(api.prospectorWatches.dismiss);
  const reopen = useMutation(api.prospectorDiscover.reopenSpotted);
  const { busy, error, run } = useRun();
  const quietly = useQuietly();
  const manage = canManage(role);
  // Opened by someone who can act on it: what changed has been seen.
  const unseen = manage && record?.type === "notice" && record.tracked && record.changed !== null;
  useEffect(() => {
    if (unseen) quietly(mark({ companyId, noticeId: id as Id<"publicNotices">, status: "seen" }), "prospector.opportunity.seen");
  }, [unseen, mark, companyId, id, quietly]);
  if (record === undefined)
    return (
      <div className="grid gap-4 p-5" aria-busy="true" aria-label="Loading the opportunity">
        <Skeleton className="h-16 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
      </div>
    );
  if (record === null)
    return (
      <div className="grid gap-1 p-5">
        <p className="text-base font-semibold text-strong">This isn’t here any more</p>
        <p className="text-sm text-muted-foreground">It may have closed or been taken down. Choose another from the list.</p>
      </div>
    );
  const link = safeLink(record.url);
  const notice = record.type === "notice" ? (id as Id<"publicNotices">) : null;
  const spotted = record.type === "spotted" ? (id as Id<"prospectorSpotted">) : null;
  const when = deadlineWords(record, timezone);
  const open = link ? (
    <Button variant={record.type === "notice" || !record.adds ? "primary" : "outline"} size="lg" className="min-h-11 w-full justify-center" render={<a href={link} target="_blank" rel="noopener noreferrer nofollow" />}>
      {record.evidence === "signal" ? "Read the source" : "Open the official notice"} <ExternalLink aria-hidden />
    </Button>
  ) : null;
  return (
    <div className="grid gap-4 p-4 pb-8">
      <header className="grid gap-2">
        <Evidence tone={toneOf(record.evidence)}>{record.label}</Evidence>
        <h2 className="font-heading text-xl leading-tight font-semibold tracking-[-0.03em] text-strong">{record.type === "spotted" && record.evidence !== "signal" ? record.who : record.title}</h2>
        <p className="text-sm text-muted-foreground">{record.type === "spotted" ? record.excerpt : record.who}</p>
      </header>
      {record.type === "notice" && record.changed ? (
        <NextBox title="Changed since you looked">
          <p className="text-sm text-muted-foreground">{record.changed}</p>
        </NextBox>
      ) : null}
      {when ? (
        <p className="grid rounded-2xl bg-muted/50 px-4 py-3 text-sm">
          <span className="text-muted-foreground">{record.evidence === "over" ? "Was due" : "Due"}</span>
          <span className="text-base font-semibold text-strong">{when.main}</span>
          {when.note ? <span className="text-muted-foreground">{when.note}</span> : null}
        </p>
      ) : null}
      {record.evidence === "signal" ? (
        record.type === "spotted" && record.organizationId ? null : (
          <NextBox title={record.type === "spotted" && record.adds ? "A reason to look, not a request for cleaning" : "Somebody asked. A person decides whether to answer"}>
            {record.type === "spotted" && record.adds && manage ? (
              <Button variant="primary" size="lg" loading={busy} className="min-h-11 w-full justify-center" onClick={() => void run(() => add({ companyId, spottedId: spotted! }))}>
                Save to Accounts, free
              </Button>
            ) : null}
            {open}
          </NextBox>
        )
      ) : (
        <NextBox title={record.evidence === "open_bid" ? "Check who may bid, any required visit and how to submit" : record.evidence === "check_deadline" ? "Find the full deadline before you plan around it" : record.evidence === "planned" ? "Not taking bids yet" : "Nothing left to do here"}>
          {open}
          {manage && notice ? (
            <div className="flex flex-wrap gap-2">
              {record.tracked ? (
                <Button variant="outline" loading={busy} className="min-h-11 flex-1 justify-center" onClick={() => void run(() => mark({ companyId, noticeId: notice, status: "new" }))}>
                  <Check aria-hidden /> Following
                </Button>
              ) : (
                <Button variant="outline" loading={busy} className="min-h-11 flex-1 justify-center" onClick={() => void run(() => mark({ companyId, noticeId: notice, status: "tracked" }))}>
                  Follow it, free
                </Button>
              )}
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">Selestial never bids or writes to an agency for you.</p>
        </NextBox>
      )}
      <FormError message={error} />
      <Facts rows={record.facts} />
      {record.conflict ? <p className="text-sm text-muted-foreground">{record.conflict}</p> : null}
      <p className="text-xs text-muted-foreground">
        From {record.source}, read {dateLabel(record.foundAt, timezone)}.{record.type === "notice" ? " The official notice is what counts." : " Nobody at Selestial has checked the page."}
      </p>
      {record.changes.length ? (
        <section aria-label="What changed" className="text-sm">
          <h3 className="font-semibold text-strong">What changed</h3>
          <ul className="mt-1 grid gap-1">
            {record.changes.map((change, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span>{change.words}</span>
                <span className="shrink-0 text-muted-foreground">{dateLabel(change.at, timezone)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {manage && record.evidence !== "over" ? (
        record.dismissed ? (
          <Button variant="outline" loading={busy} className="min-h-11 w-fit" onClick={() => void run(() => (notice ? mark({ companyId, noticeId: notice, status: "new" }) : reopen({ companyId, spottedId: spotted! })))}>
            Bring it back
          </Button>
        ) : record.type === "spotted" && record.organizationId ? null : (
          <Button variant="ghost" loading={busy} className="min-h-11 w-fit" onClick={() => void run(() => (notice ? mark({ companyId, noticeId: notice, status: "dismissed" }) : dismiss({ companyId, spottedId: spotted! })))}>
            <X aria-hidden /> Dismiss
          </Button>
        )
      ) : null}
      {record.type === "spotted" && record.organizationId ? <AccountRecord organizationId={record.organizationId} /> : null}
    </div>
  );
}

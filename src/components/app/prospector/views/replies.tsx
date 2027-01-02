"use client";

/** Replies in the five views (docs/prospector/08-five-views.md): who wrote back, whose move it is, and the whole conversation beside it. Texts are in the Inbox; once Sales has a business its conversation goes on there. */
import { useMutation } from "convex/react";
import { useSearchParams } from "next/navigation";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";

import { ViewTabs } from "@/components/app/agentic/list-toolbar";
import { useOpenRecord } from "@/components/app/agentic/record-split";
import { useCompany } from "@/components/app/company";
import { RecordBeside } from "@/components/app/records/beside";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { ago } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { useQuietly } from "@/lib/app/report-failure";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { OpenRecord } from "./business";
import { ViewsFrame } from "./frame";
import { Evidence, LIST, ListRow, Nothing, RowsWaiting, useManages } from "./parts";

type Reply = Extract<FunctionReturnType<typeof api.prospectorDiscover.replies>, { started: true }>["rows"][number];
/** Threads listed before someone asks for more. Whatever waits for a person is always among them, however old. */
const PAGE = 50;
const needsReview = (row: Reply) => row.owner === "prospector" && (row.needsReview || row.waitingForYou);
const CUTS = {
  all: () => true,
  unread: (row: Reply) => row.unread,
  review: needsReview,
  active: (row: Reply) => row.owner === "prospector" && (row.stage === "contacted" || row.stage === "replied"),
  sales: (row: Reply) => row.owner === "sales",
} as const;
type Cut = keyof typeof CUTS;
const WORDS: Record<Cut, { label: string; none: string }> = {
  all: { label: "All", none: "When someone answers one of Prospector’s emails, their words show here." },
  unread: { label: "Unread", none: "You have read every reply." },
  review: { label: "Needs review", none: "No reply is waiting for you to decide." },
  active: { label: "Active", none: "Nobody is in a conversation with Prospector right now." },
  sales: { label: "With Sales", none: "Nobody who wrote back has gone to Sales yet." },
};

export function RepliesView() {
  return (
    <ViewsFrame view="replies">
      <Replies />
    </ViewsFrame>
  );
}

function Replies() {
  const { companyId, timezone } = useCompany();
  const manages = useManages();
  const now = useNow();
  const params = useSearchParams();
  const asked = params.get("show") ?? "all";
  const cut: Cut = asked in CUTS ? (asked as Cut) : "all";
  const { openId, open, close } = useOpenRecord({ legacy: "account" });
  const markRead = useMutation(api.prospectorDiscover.markRead);
  const quietly = useQuietly();
  const [limit, setLimit] = useState(PAGE);
  const answer = useStableQuery(api.prospectorDiscover.replies, { companyId, limit });
  const all = answer?.started ? answer.rows : [];
  const rows = all.filter(CUTS[cut]);
  const show = (next: Cut) => {
    const url = new URL(window.location.href);
    if (next === "all") url.searchParams.delete("show");
    else url.searchParams.set("show", next);
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  };
  const unread = all.some((row) => row.organizationId === openId && row.unread);
  useEffect(() => {
    if (openId && unread && manages) quietly(markRead({ companyId, organizationId: openId as Id<"prospectorOrganizations"> }), "prospector.reply.read");
  }, [openId, unread, manages, markRead, companyId, quietly]);
  return (
    <RecordBeside
      openId={openId}
      label="Conversation"
      back="Replies"
      onClose={close}
      record={openId ? <OpenRecord id={openId} onMoved={open} /> : null}
      list={
        <div className="@container/list grid min-w-0 gap-3">
          <ViewTabs label="Which replies" value={cut} views={(Object.keys(CUTS) as Cut[]).map((id) => ({ id, label: WORDS[id].label, ...(answer ? { count: all.filter(CUTS[id]).length } : {}) }))} onChange={show} />
          {answer === undefined ? (
            <RowsWaiting label="Loading replies" />
          ) : !rows.length ? (
            <Nothing title={cut === "all" ? "No replies yet" : "Nothing here"} words={WORDS[cut].none}>
              {cut !== "all" && all.length ? (
                <Button variant="outline" className="min-h-11" onClick={() => show("all")}>
                  See every reply
                </Button>
              ) : null}
            </Nothing>
          ) : (
            <ul aria-label="Replies" className={LIST}>
              {rows.map((row) => (
                <ListRow
                  key={row.id}
                  id={row.organizationId}
                  open={row.organizationId === openId}
                  segment={row.target}
                  title={
                    <>
                      {row.unread ? <span className="mr-2 inline-block size-2 rounded-full bg-brand-500 align-middle"><span className="sr-only">Unread. </span></span> : null}“{row.excerpt}”
                    </>
                  }
                  detail={[row.contact, row.organization].filter(Boolean).join(", ")}
                  place={now ? ago(row.at, now, timezone) : ""}
                  badge={<Evidence tone={row.owner === "sales" ? "quiet" : needsReview(row) ? "check" : "signal"}>{row.owner === "sales" ? "With Sales" : row.waitingForYou ? "Answer waits for you" : (row.categoryWords ?? row.stageWords)}</Evidence>}
                  onOpen={() => open(row.organizationId)}
                />
              ))}
            </ul>
          )}
          {answer?.started && answer.more && cut !== "unread" && cut !== "review" ? (
            <p className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm text-muted-foreground">
              <span>The newest are shown, and every one that waits for you.</span>
              <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setLimit((all) => all + PAGE)}>
                Show older
              </Button>
            </p>
          ) : null}
        </div>
      }
    />
  );
}

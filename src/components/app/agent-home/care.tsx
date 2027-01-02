"use client";

/** Care's Home: what clients asked for, from today's new ones to done. */
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { ListChecks, MessagesSquare, Clock } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { linkTo } from "@/lib/app/navigation-helpers";
import { useStableQuery } from "@/lib/app/stable-query";
import Link from "next/link";

import { api } from "../../../../convex/_generated/api";
import { AgentHome, HomeNotice, HomeWaiting, waitingOnYou } from "./frame";
import { careRows, needsOf, useAsked } from "./rows";

const ROOT = linkTo("customer-care")!;
const REQUESTS = `${ROOT}/requests`;
export const REPLIES_PROMPT = "Which clients still need a response today? Include promised follow-ups and draft replies for review without sending.";

export function CareHome() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.clientCare.overview, now ? { companyId, asOf: now } : "skip");
  const own = data ? careRows(data) : [];
  const asked = useAsked("customer-care", data !== undefined && !own.length);
  if (!data) return <HomeWaiting name="Care" />;
  const c = data.counts;
  const rows = own.length ? own : asked;
  const needs = needsOf(rows, now, timezone, "Open");
  // The lists are cut at eight each, so a full one says "at least".
  const cut = [data.urgent, data.decisions, data.dueUpdates, data.blocked].some((list) => list.length === 8);
  const failed = data.troubled.length;
  return (
    <AgentHome
      title={own.length ? waitingOnYou(own.length, "request", "requests", cut) : asked.length ? waitingOnYou(asked.length, "decision", "decisions") : c.open || c.resolvedWeek ? "Nobody is waiting on you." : "No requests yet."}
      primary={
        <Button size="lg" variant="outline" render={<Link href={REQUESTS} />}>
          <MessagesSquare aria-hidden /> All requests
        </Button>
      }
      notice={
        !data.agent.available ? (
          <HomeNotice href={`${ROOT}/playbook`} press="See what it needs">{data.agent.reason ?? "Care is only writing requests down for now."}</HomeNotice>
        ) : failed ? (
          <HomeNotice bad href={`${ROOT}?work=records`} press="Put it right">{failed === 1 ? "One thing Care did may not have gone through." : `${failed} things Care did may not have gone through.`}</HomeNotice>
        ) : null
      }
      caption="What clients asked for"
      started={c.open + c.resolvedWeek + c.unread > 0}
      start={[{ icon: MessagesSquare, title: "Connect your texting", detail: "So clients’ messages arrive here", href: "/app/texting" }]}
      stops={[
        { key: "new", name: "New today", count: c.newToday, detail: c.unread ? `${c.unread} still to read` : c.newToday ? "came in today" : "nobody new", href: REQUESTS },
        { key: "you", name: "Your call", count: c.decisions, detail: c.decisions ? "waiting on you" : "nothing waiting", yours: c.decisions > 0, href: REQUESTS },
        { key: "team", name: "With your team", count: c.waitingTeam, detail: c.waitingTeam ? "being done" : "nothing now", href: REQUESTS },
        { key: "client", name: "With the client", count: c.waitingClient, detail: c.waitingClient ? "waiting for a reply" : "nobody now", href: REQUESTS },
        { key: "done", name: "Done", count: c.resolvedWeek, detail: "last 7 days", href: REQUESTS },
      ]}
      needs={needs}
      more={{ count: needs.length - 2, href: own.length ? `${ROOT}?work=records` : linkTo("approvals")! }}
      suggestions={[
        { label: "Draft responses", prompt: REPLIES_PROMPT },
        { label: "Review requests", href: `${ROOT}?work=records` },
      ]}
      ways={[
        { icon: ListChecks, title: "Every request", detail: `${c.open} open`, href: REQUESTS },
        { icon: Clock, title: "Promised updates", detail: c.dueUpdates ? `${c.dueUpdates} due soon` : "none due", href: linkTo("customer-care.follow-ups")! },
      ]}
    />
  );
}

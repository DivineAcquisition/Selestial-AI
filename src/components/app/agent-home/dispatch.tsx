"use client";

/** Dispatch's Home: today's and tomorrow's visits, from needing a crew to finished. */
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { ListChecks, MapPin, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { addLocalDays, localDayStart } from "@/lib/app/format";
import { linkTo } from "@/lib/app/navigation-helpers";
import { useStableQuery } from "@/lib/app/stable-query";
import Link from "next/link";

import { api } from "../../../../convex/_generated/api";
import { AgentHome, HomeNotice, HomeWaiting, waitingOnYou } from "./frame";
import { dispatchRows, needsOf, useAsked } from "./rows";

const BOARD = linkTo("dispatch.dispatch-board")!;
export const COVER_PROMPT = "Show tomorrow’s visits without coverage. Compare eligible cleaners, conflicts and outstanding offers. Do not send offers.";

export function DispatchHome() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const today = localDayStart(now, timezone);
  const data = useStableQuery(api.dispatchViews.board, now ? { companyId, from: today, to: addLocalDays(today, 2, timezone) } : "skip");
  const own = data ? dispatchRows(data) : [];
  const asked = useAsked("dispatch", data !== undefined && !own.length);
  if (!data) return <HomeWaiting name="Dispatch" />;
  const jobs = data.jobs.filter((job) => job.status !== "cancelled");
  const count = (...groups: string[]) => jobs.filter((job) => groups.includes(job.group)).length;
  const short = count("needs_staffing", "partially_staffed", "awaiting_approval");
  const review = count("awaiting_completion_review");
  const finished = count("closed") + review;
  const rows = own.length ? own : asked;
  const needs = needsOf(rows, now, timezone, "Open");
  return (
    <AgentHome
      title={own.length ? waitingOnYou(own.length, "visit", "visits", data.truncated) : asked.length ? waitingOnYou(asked.length, "decision", "decisions") : jobs.length ? "Every visit is covered." : "No visits today or tomorrow."}
      primary={
        <Button size="lg" variant="outline" render={<Link href={BOARD} />}>
          <MapPin aria-hidden /> Dispatch Board
        </Button>
      }
      notice={data.truncated ? <HomeNotice href={BOARD} press="See the rest">Only the first 200 visits are counted here.</HomeNotice> : null}
      caption="Visits today and tomorrow"
      started={jobs.length > 0}
      start={[
        { icon: Plus, title: "Book a job", detail: "Dispatch finds the crew", href: "/app/agents/sales/internal-booking" },
        { icon: MapPin, title: "Look at another day", detail: "Every visit, by day", href: BOARD },
      ]}
      stops={[
        { key: "short", name: "Needs crew", count: short, atLeast: data.truncated, detail: short ? "no full crew yet" : "none short", yours: short > 0, href: BOARD },
        { key: "asked", name: "Asked", count: count("offers_out"), atLeast: data.truncated, detail: count("offers_out") ? "waiting for a yes" : "nobody asked", href: linkTo("dispatch.offers-coverage") ?? BOARD },
        { key: "covered", name: "Covered", count: count("fully_staffed"), atLeast: data.truncated, detail: "crew said yes", href: BOARD },
        { key: "now", name: "Working now", count: count("in_progress"), atLeast: data.truncated, detail: count("in_progress") ? "on the job" : "nobody yet", href: linkTo("dispatch.live-jobs") ?? BOARD },
        { key: "done", name: "Finished", count: finished, atLeast: data.truncated, detail: review ? `${review} to look over` : "today and tomorrow", yours: review > 0, href: BOARD },
      ]}
      needs={needs}
      more={{ count: needs.length - 2, href: own.length ? `${linkTo("dispatch")}?work=records` : linkTo("approvals")! }}
      suggestions={[
        { label: "Find coverage", prompt: COVER_PROMPT },
        { label: "Review coverage", href: `${linkTo("dispatch")}?work=records` },
      ]}
      ways={[
        { icon: MapPin, title: "Live Jobs", href: linkTo("dispatch.live-jobs") ?? BOARD },
        { icon: ListChecks, title: "Offers and coverage", href: linkTo("dispatch.offers-coverage") ?? BOARD },
      ]}
    />
  );
}

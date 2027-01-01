"use client";

/** Quality's Home: finished visits to look over, and what was wrong until it is put right. */
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { Eye, ListChecks, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { linkTo } from "@/lib/app/navigation-helpers";
import { useStableQuery } from "@/lib/app/stable-query";
import Link from "next/link";

import { api } from "../../../../convex/_generated/api";
import { AgentHome, HomeNotice, HomeWaiting, waitingOnYou } from "./frame";
import { needsOf, qualityRows, useAsked } from "./rows";

const ROOT = linkTo("quality")!;
const REVIEWS = linkTo("quality.reviews")!;
export const EVIDENCE_PROMPT = "Show visits missing required photos. Compare the evidence with the checklist, flag existing cases and suggest corrective steps.";

export function QualityHome() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.quality.overview, now ? { companyId, asOf: now } : "skip");
  const own = data ? qualityRows(data) : [];
  const asked = useAsked("quality", data !== undefined && !own.length);
  if (!data) return <HomeWaiting name="Quality" />;
  const c = data.counts;
  const needs = needsOf(own.length ? own : asked, now, timezone, "Look");
  const total = own.length ? c.decisions : asked.length;
  // What waits is concerns and visit reviews together. Concerns come at most eight at a time: past that, only the reviews listed are sure.
  const cut = data.needsAttention.length === 8;
  const reviews = cut ? data.reviews.length : c.decisions - data.needsAttention.length;
  const problem = data.problems[0];
  return (
    <AgentHome
      title={own.length ? waitingOnYou(total, "check", "checks") : total ? waitingOnYou(total, "decision", "decisions") : c.cases || c.waiting || c.verifiedRecently ? "Nothing is waiting on you." : "No visits to check yet."}
      primary={
        <Button size="lg" variant="outline" render={<Link href={REVIEWS} />}>
          <Eye aria-hidden /> All reviews
        </Button>
      }
      notice={problem ? <HomeNotice href={problem.action?.href ?? `${ROOT}?view=operations`} press="Look">{problem.words}</HomeNotice> : null}
      caption="Visits and concerns"
      started={c.decisions + c.cases + c.waiting + c.verifiedRecently > 0}
      start={[
        { icon: ShieldCheck, title: "Say what done looks like", detail: "The checklist each visit is checked against", href: `${ROOT}/standards` },
        { icon: Eye, title: "See the reviews", detail: "One for each finished visit", href: REVIEWS },
      ]}
      stops={[
        { key: "check", name: "To look over", count: reviews, atLeast: cut && data.reviews.length === 6, detail: reviews ? "waiting on you" : "nothing waiting", yours: reviews > 0, href: REVIEWS },
        { key: "open", name: "Being put right", count: c.cases, detail: c.serious ? `${c.serious} serious` : c.cases ? "open now" : "nothing open", href: `${ROOT}/cases` },
        { key: "asked", name: "Asked", count: c.waiting, detail: c.waiting ? "waiting for an answer" : "nobody asked", href: `${ROOT}?view=operations` },
        { key: "done", name: "Put right", count: c.verifiedRecently, detail: "last 14 days", href: `${ROOT}/cases` },
      ]}
      needs={needs}
      more={{ count: total - 2, href: own.length ? `${ROOT}?view=operations` : linkTo("approvals")! }}
      suggestions={[
        { label: "Check evidence", prompt: EVIDENCE_PROMPT },
        { label: "Review exceptions", href: `${ROOT}?work=records` },
      ]}
      ways={[
        { icon: ShieldCheck, title: "Your standards", href: `${ROOT}/standards` },
        { icon: ListChecks, title: "Every concern", href: `${ROOT}/cases` },
      ]}
    />
  );
}

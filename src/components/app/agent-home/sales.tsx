"use client";

/** Sales's Home: every job from just asked to booked, and the message or customer that waits on you. */
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { useRecordLink } from "@/components/app/agentic/record-split";
import { WEEK_MS } from "@/components/app/agentic/overview-parts";
import { NewInquiryDialog } from "@/components/app/screens/sales-agent/new-inquiry";
import { salesNeeds } from "@/components/app/screens/sales-agent/review";
import { useNow } from "@/components/app/use-now";
import { BarChart3, CalendarIcon, Clock, FileText, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { linkTo } from "@/lib/app/navigation-helpers";
import { recordHref } from "@/lib/app/record-link";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import { AgentHome, HomeNotice, HomeWaiting, missing, waitingOnYou } from "./frame";

const ROOT = linkTo("sales")!;
const PIPELINE = linkTo("sales.pipeline")!;
export const FOLLOW_UP_PROMPT = "Review open estimates from last week. Show eligible recipients and exclusions, and draft a follow-up for my review without sending.";

export function SalesAgentHome() {
  const { companyId } = useCompany();
  const now = useNow();
  const router = useRouter();
  const open = useRecordLink("opportunity");
  const data = useStableQuery(api.salesInquiries.overview, now ? { companyId, asOf: now } : "skip");
  const waiting = useQuery(api.salesActions.waiting, { companyId });
  const readiness = useStableQuery(api.salesInquiries.readiness, { companyId });
  const [adding, setAdding] = useState(false);
  if (!data || !waiting) return <HomeWaiting name="Sales" />;
  const c = data.counts;
  const needs = salesNeeds(waiting, data.attention, now, open);
  const booked = data.bookedThisWeek ?? data.recentBookings.filter((row) => now - row.wonAt <= WEEK_MS).length;
  const gaps = (readiness ?? []).filter((row) => !row.ok);
  const going = c.open + (c.byHand ?? 0);
  const names = (rows: readonly { customer: string }[]) => rows.map((row) => row.customer);
  return (
    <>
      <AgentHome
        title={needs.length ? waitingOnYou(needs.length, "lead", "leads", data.attention.length === 12) : booked ? `${booked} ${booked === 1 ? "job" : "jobs"} booked this week.` : going ? "Nobody is waiting on you." : "Bring in your first job."}
        primary={
          <Button size="lg" variant="outline" onClick={() => setAdding(true)}>
            <Plus aria-hidden /> Add an inquiry
          </Button>
        }
        notice={
          gaps.length ? (
            <HomeNotice href={`${ROOT}?view=operations`} press="Set up">
              Not set up yet: {missing(gaps.map((row) => row.label))}.
            </HomeNotice>
          ) : null
        }
        caption={c.byHand ? `What Sales is working on. You follow ${c.byHand} more yourself, in the Pipeline.` : "What Sales is working on"}
        started={going + booked > 0}
        start={[
          { icon: FileText, title: "Set up a booking form", detail: "A page where customers ask for a job", href: `${ROOT}/booking-forms` },
          { icon: Plus, title: "Add an inquiry", detail: "Someone who called or wrote to you", onPress: () => setAdding(true) },
          { icon: CalendarIcon, title: "Book a job", detail: "You already agreed it", href: `${ROOT}/internal-booking` },
        ]}
        stops={[
          { key: "new", name: "Just asked", count: c.newInquiries, detail: c.newInquiries ? "Sales is on it" : "nobody new", href: PIPELINE },
          { key: "asked", name: "Finding out", count: c.awaitingDetails, detail: c.awaitingDetails ? "customer is answering" : "no question out", href: PIPELINE },
          { key: "quoted", name: "Quote out", count: c.quotesWithCustomer, detail: c.quotesWithCustomer ? "waiting for a yes" : "none out", names: names(data.openQuotes ?? []), href: PIPELINE },
          { key: "book", name: "To book", count: c.bookingPending, detail: c.bookingPending ? "said yes" : "none now", href: PIPELINE },
          { key: "booked", name: "Booked", count: booked, detail: "last 7 days", names: names(data.recentBookings.filter((row) => now - row.wonAt <= WEEK_MS)), href: PIPELINE },
        ]}
        needs={needs}
        more={{ count: needs.length - 2, href: `${ROOT}?view=operations` }}
        suggestions={[
          { label: "Draft follow-ups", prompt: FOLLOW_UP_PROMPT },
          { label: "Review opportunities", href: `${ROOT}?work=records` },
        ]}
        ways={[
          { icon: Clock, title: "Follow-ups", detail: c.followUpsDue ? `${c.followUpsDue} due by tomorrow` : "none due", href: linkTo("sales.follow-ups")! },
          { icon: BarChart3, title: `Last ${data.measures.days} days`, detail: data.measures.inquiries ? `${data.measures.inquiries} asked, ${data.measures.bookings} booked` : "no inquiry yet", href: `${ROOT}?view=performance` },
        ]}
      />
      <NewInquiryDialog open={adding} onClose={() => setAdding(false)} onCreated={(id) => router.push(recordHref("opportunity", id))} />
    </>
  );
}

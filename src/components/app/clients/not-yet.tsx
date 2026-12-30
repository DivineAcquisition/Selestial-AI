"use client";

/**
 * Someone who isn't a client yet: what they were offered, whose move it is, and the ways to go on. It is all read from Sales,
 * which is where it is changed. Booking a visit there makes them a client, on this same record.
 */
import Link from "next/link";

import { Choice, Line, plainText, Who } from "@/components/app/agreements/look";
import { SmallPaper } from "@/components/app/agreements/paper";
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { CalendarIcon, ChatIcon, Phone } from "@/components/icons";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { usd } from "@/lib/app/agreement-words";
import { clientPath } from "@/lib/app/clients";
import { callClient, visitWhen } from "@/lib/app/client-words";

import { AgentFace, Box, Doors, Figure, H2, Heading, Small } from "./look";
import { SaidCard, type Latest } from "./overview";
import type { Summary } from "./parts";
import type { Profile } from "./profile";
import { salesRows, useClientSales, type Sales } from "./sales";
import { Happened } from "./work";

type Offer = { title: string; figure: string | null; detail: string; href: string };
/** The one thing they were offered that still stands: a quote or proposal sent or accepted, or a booking they asked for. */
function offerOf(sales: Sales, who: string): Offer | null {
  const open = (words: string) => words !== "Expired";
  const booking = sales.bookings.find((b) => b.status === "requested" || b.status === "awaiting");
  const taken = sales.quotes.find((q) => q.status === "accepted");
  const sent = sales.quotes.find((q) => q.status === "sent" && open(q.statusWords));
  const quote = taken ?? sent;
  const proposal = sales.proposals.find((p) => ["sent", "changes_requested", "accepted"].includes(p.status));
  const saved = sales.quotes.find((q) => q.status === "saved" || q.status === "awaiting_approval");
  if (booking) return { title: `${who} asked to book.`, figure: usd(booking.priceCents), detail: [booking.property, booking.statusWords, booking.payment].join(". "), href: booking.href };
  if (quote) return { title: taken ? `${who} said yes.` : `${who} has a quote.`, figure: usd(quote.visitCents), detail: [quote.cadence, quote.property, quote.statusWords].filter(Boolean).join(". "), href: quote.href };
  if (proposal) return { title: proposal.status === "accepted" ? `${who} said yes.` : proposal.status === "changes_requested" ? `${who} asked for changes.` : `${who} has a proposal.`, figure: null, detail: [proposal.title, proposal.statusWords, proposal.viewCount ? `Opened ${proposal.viewCount === 1 ? "once" : `${proposal.viewCount} times`}` : null].filter(Boolean).join(". "), href: proposal.href };
  if (saved) return { title: `${who}’s quote isn’t sent.`, figure: usd(saved.visitCents), detail: [saved.cadence, saved.property, saved.statusWords].filter(Boolean).join(". "), href: saved.href };
  return null;
}

export function NotYet({ profile, summary, latest }: { profile: Profile; summary: Summary | undefined; latest: Latest | undefined }) {
  const { timezone } = useCompany();
  const now = useNow();
  const sales = useClientSales(profile);
  if (sales === undefined || summary === undefined)
    return (
      <>
        <Skeleton className="h-9 w-full max-w-lg rounded-xl" />
        <Skeleton className="h-56 rounded-3xl" />
      </>
    );
  const who = callClient(profile);
  const offer = offerOf(sales, who);
  const deal = sales.deals.find((d) => d.open);
  const phone = profile.contacts.find((row) => row.roles.includes("primary"))?.phone ?? profile.phone;
  const book = offer?.href ?? sales.newBooking;
  const rest = salesRows(sales, now, timezone);
  const title = `${offer?.title ?? (deal ? `${who} is asking.` : `${who} isn’t a client yet.`)}${deal?.overdue ? " Follow up today." : ""}`;
  return (
    <>
      <div className="grid items-start gap-5 @4xl/main:grid-cols-2">
        <div className="grid min-w-0 gap-4">
          <Heading>{title}</Heading>
          <Box trace className="grid gap-4" label="What they were offered">
            {offer ? (
              <div className="flex items-center gap-4">
                {offer.figure ? <SmallPaper size="sm" figure={offer.figure} tilt={-2} /> : null}
                <div className="min-w-0 flex-1">
                  {offer.figure ? <Figure className="text-2xl">{offer.figure}</Figure> : null}
                  <Small className={offer.figure ? "mt-1.5" : undefined}>{offer.detail}.</Small>
                </div>
              </div>
            ) : (
              <Small>{deal ? `${deal.title}. Nothing has been quoted yet.` : "Quote them a price, or book their first visit."}</Small>
            )}
            <div className="flex flex-wrap gap-2">
              {phone ? (
                <a href={`tel:${phone}`} className={buttonClasses({ variant: "primary", size: "lg", className: "flex-1 basis-40" })}>
                  <Phone aria-hidden /> Call {who}
                </a>
              ) : (
                <Link href={clientPath(profile.id, "conversations")} className={buttonClasses({ variant: "primary", size: "lg", className: "flex-1 basis-40" })}>
                  <ChatIcon aria-hidden /> Write to {who}
                </Link>
              )}
              <Link href={book} className={buttonClasses({ variant: "outline", size: "lg" })}>
                {offer ? "Open it in Sales" : "Quote or book"}
              </Link>
            </div>
          </Box>
          {deal?.nextAction ? <Choice picture={deal.owner ? <Who name={deal.owner} className="size-10" /> : <AgentFace agent="sales" />} href={deal.href} title={deal.nextAction} detail={[deal.nextActionAt && now ? `${deal.overdue ? "Was due" : "Due"} ${visitWhen(deal.nextActionAt, now, timezone)}` : null, deal.owner ?? "Nobody has it yet"].filter(Boolean).join(". ")} /> : null}
          {latest ? <SaidCard profile={profile} latest={latest} /> : null}
        </div>
        <Box className="grid gap-3" label="So far">
          <H2>So far</H2>
          <Happened items={summary.activity} most={6} faces={false} />
          {rest.length > 1 ? (
            <Link href={clientPath(profile.id, "documents")} className={buttonClasses({ variant: "ghost", className: "justify-self-start" })}>
              See all {rest.length} from Sales
            </Link>
          ) : null}
          <p className={plainText}>They become a client once a visit is booked.</p>
        </Box>
      </div>
      {summary.nextVisit ? <Line icon={CalendarIcon} title={now ? visitWhen(summary.nextVisit.startsAt, now, timezone) : ""} detail={summary.nextVisit.service} /> : null}
      <Doors profile={profile} waiting={latest?.waiting} />
    </>
  );
}

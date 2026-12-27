"use client";

/**
 * Prospector's opening question (docs/prospector/06-calls-and-visits.md): who should we win today? Three ways to reach a
 * business, each with how many are ready for it and the one press that starts it. What came back, every business found and
 * the company's own list are doors under them.
 */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { Door, Doors, Headline } from "@/components/app/one-answer";
import { Panel } from "@/components/app/shell";
import { Building2, MessagesSquare, Upload } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { Building, onWay, WAY, WayPanel, type Way } from "./look";
import { plural, PROSPECTOR_PATH } from "./shared";
import { UploadList } from "./upload";

export type EmailWay = { count: number; words: string; press: { label: string; href?: string; onPress?: () => void; busy?: boolean } | null };

function WayCard({ way, count, words, target, press }: { way: Way; count: number; words: string; target: string; press: EmailWay["press"] }) {
  const { label, icon: Icon } = WAY[way];
  return (
    <WayPanel way={way} label={label} className="flex min-h-60 min-w-0 flex-col p-5 @3xl/main:min-h-[25rem] @3xl/main:p-6 @5xl/main:p-7">
      <Building target={target} className={cn("absolute -right-2 bottom-0 -z-10 h-40 @3xl/main:right-4 @3xl/main:bottom-24 @3xl/main:h-40 @5xl/main:h-52", way === "email" && "h-44 @5xl/main:h-60", way === "visit" && "h-32 @3xl/main:h-28 @5xl/main:h-40")} />
      <h3 className="flex items-center gap-2.5 text-lg font-semibold">
        <Icon className="size-6" aria-hidden /> {label}
      </h3>
      <p className="mt-3 @3xl/main:mt-5">
        <span className="block font-heading text-[3.4rem] leading-none font-semibold tracking-[-0.06em] tabular-nums @5xl/main:text-[4.6rem]">{count.toLocaleString()}</span>
        <span className="mt-1.5 block max-w-[11rem] text-lg leading-snug font-medium">{words}</span>
      </p>
      <div className="mt-auto pt-5">
        {!press ? null : press.href ? (
          <Link href={press.href} className={cn(onWay(way), "@3xl/main:w-full")}>
            {press.label}
          </Link>
        ) : (
          <button type="button" disabled={press.busy} onClick={press.onPress} className={cn(onWay(way), "@3xl/main:w-full")}>
            {press.label}
          </button>
        )}
      </div>
    </WayPanel>
  );
}

export function WaysToday({ email, actions }: { email: EmailWay; actions?: ReactNode }) {
  const { companyId, role } = useCompany();
  const params = useSearchParams();
  const today = useStableQuery(api.prospectorTouches.today, { companyId });
  const [adding, setAdding] = useState(() => params.get("add") === "list");
  if (today && !today.started) return null;
  return (
    <section aria-label="Who should we win today?" className="grid min-w-0 gap-5">
      <Headline heading="h2" className="mb-0" over="Email, call or knock" title="Who should we win today?" actions={actions} />
      {today ? (
        <>
          <div className="grid min-w-0 gap-4 @3xl/main:grid-cols-3 @5xl/main:grid-cols-[1.12fr_1fr_1fr]">
            <WayCard way="email" target="office" {...email} />
            <WayCard way="call" target="dental" count={today.call.count} words={today.call.count ? "worth a call" : today.call.noNumber ? "with a phone number" : "to call yet"} press={{ label: today.call.count ? "Start calling" : "See calls", href: today.call.first ? `${PROSPECTOR_PATH}/calls/${today.call.first.id}` : `${PROSPECTOR_PATH}/calls` }} />
            <WayCard way="visit" target="fitness" count={today.visit.count} words={today.visit.count > 1 ? (today.visit.planned ? "on today's trip" : "close together") : today.visit.count ? "door to knock on" : "doors yet"} press={{ label: today.visit.count ? "See the route" : "See visits", href: `${PROSPECTOR_PATH}/visits` }} />
          </div>
          <Doors label="More from Prospector" className="@2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
            <Door icon={MessagesSquare} title={today.replies ? plural(today.replies, "reply", "replies") : "Replies"} detail={today.replies ? "Waiting for someone to pick it up" : "None waiting"} href={`${PROSPECTOR_PATH}/conversations`} flag={today.replies ? "New" : null} />
            <Door icon={Building2} title={`${today.accounts >= 1000 ? "1,000+" : today.accounts.toLocaleString()} ${today.accounts === 1 ? "business" : "businesses"}`} detail="Everything found about each" href={`${PROSPECTOR_PATH}/accounts`} />
            <Door icon={Upload} title="Add your own list" detail="A spreadsheet of businesses" onPress={() => setAdding(!adding)} expanded={adding} current={adding} />
          </Doors>
          {adding ? (
            <Panel title="Add your own list">
              <UploadList canManage={role === "owner" || role === "manager"} />
            </Panel>
          ) : null}
        </>
      ) : (
        <div className="grid gap-4 @3xl/main:grid-cols-3" aria-busy="true" aria-label="Loading who to win today">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-60 rounded-[1.75rem] @3xl/main:h-[25rem]" />
          ))}
        </div>
      )}
    </section>
  );
}

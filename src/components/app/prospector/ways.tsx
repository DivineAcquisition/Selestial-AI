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
import { FIGURE } from "@/components/app/white-glass";
import { Building2, MessagesSquare, Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { Building, WAY, WayPanel, type Way } from "./look";
import { ACCOUNTS_PATH, callHref, CALLS_PATH, plural, PROSPECTOR_PATH, VISITS_PATH } from "./shared";
import { UploadList } from "./upload";

export type EmailWay = { count: number; words: string; press: { label: string; href?: string; onPress?: () => void; busy?: boolean } | null };

function WayCard({ way, count, words, target, press, lead }: { /** The one to start with. */ lead?: boolean; way: Way; count: number; words: string; target: string; press: EmailWay["press"] }) {
  const { label, icon: Icon } = WAY[way];
  return (
    <WayPanel way={way} label={label} trace={lead} className="flex min-h-48 min-w-0 flex-col p-5 @3xl/main:min-h-72">
      <Building target={target} className="absolute right-3 bottom-0 -z-10 h-24 opacity-90 @3xl/main:right-5 @3xl/main:bottom-20 @3xl/main:h-24" />
      <h3 className="flex items-center gap-2.5 text-base font-semibold text-strong">
        <Icon className="size-5 text-brand-300" aria-hidden /> {label}
      </h3>
      <p className="mt-3">
        <span className={cn(FIGURE, "block text-5xl")}>{count.toLocaleString()}</span>
        <span className="mt-1.5 block max-w-[11rem] text-base leading-snug font-medium text-strong">{words}</span>
      </p>
      <div className="mt-auto pt-5">
        {!press ? null : press.href ? (
          <Button size="lg" variant={lead ? "primary" : "outline"} className="@3xl/main:w-full" render={<Link href={press.href} />}>
            {press.label}
          </Button>
        ) : (
          <Button size="lg" variant={lead ? "primary" : "outline"} loading={press.busy} onClick={press.onPress} className="@3xl/main:w-full">
            {press.label}
          </Button>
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
            <WayCard lead way="email" target="office" {...email} />
            <WayCard way="call" target="dental" count={today.call.count} words={today.call.count ? "worth a call" : today.call.noNumber ? "with a phone number" : "to call yet"} press={{ label: today.call.count ? "Start calling" : "See calls", href: today.call.first ? callHref(today.call.first.id) : CALLS_PATH }} />
            <WayCard way="visit" target="fitness" count={today.visit.count} words={today.visit.count > 1 ? (today.visit.planned ? "on today's trip" : "close together") : today.visit.count ? "door to knock on" : "doors yet"} press={{ label: today.visit.count ? "See the route" : "See visits", href: VISITS_PATH }} />
          </div>
          <Doors label="More from Prospector" className="@2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
            <Door icon={MessagesSquare} title={today.replies ? plural(today.replies, "reply", "replies") : "Replies"} detail={today.replies ? "Waiting for someone to pick it up" : "None waiting"} href={`${PROSPECTOR_PATH}/conversations`} flag={today.replies ? "New" : null} />
            <Door icon={Building2} title={`${today.accounts >= 1000 ? "1,000+" : today.accounts.toLocaleString()} ${today.accounts === 1 ? "business" : "businesses"}`} detail="Everything found about each" href={ACCOUNTS_PATH} />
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
            <Skeleton key={i} className="h-48 rounded-3xl @3xl/main:h-72" />
          ))}
        </div>
      )}
    </section>
  );
}

"use client";

/** Retention's Home: the four ways it keeps a client, and who to look after first. */
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError } from "@/components/app/form";
import { CaseDrawer } from "@/components/app/screens/retention/drawer";
import { lookAfter } from "@/components/app/screens/retention/home";
import { caseLine, dueWords, useCasePress, useSignalPress } from "@/components/app/screens/retention/rows";
import { RETENTION_PATH, type CaseCard, type Signal } from "@/components/app/screens/retention/shared";
import { useNow } from "@/components/app/use-now";
import { BarChart3, HistoryIcon, ListChecks } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { whenLabel } from "@/lib/app/format";
import { linkTo } from "@/lib/app/navigation-helpers";
import { useStableQuery } from "@/lib/app/stable-query";
import Link from "next/link";

import { api } from "../../../../convex/_generated/api";
import { AgentHome, HomeNotice, HomeWaiting, missing, waitingOnYou, type Need } from "./frame";

export const QUIET_PROMPT = "Find regular customers who stopped booking. Show last visits, reasons and exclusions. Draft check-ins for review without sending or applying discounts.";

type Press = { busy: boolean; error: string | null; label: string; press: () => void };
function DoIt({ press, lead, name }: { press: Press; lead: boolean; name: string }) {
  return (
    <span className="grid justify-items-end gap-1.5">
      <Button variant={lead ? "primary" : "outline"} className="min-h-11" loading={press.busy} aria-label={`${press.label}: ${name}`} onClick={press.press}>
        {press.label}
      </Button>
      <FormError message={press.error} />
    </span>
  );
}
const CasePress = ({ card, lead, onOpen }: { card: CaseCard; lead: boolean; onOpen: (id: string) => void }) => <DoIt press={useCasePress(card, onOpen)} lead={lead} name={card.customer} />;
function SignalPress({ signal, lead, onOpen }: { signal: Signal; lead: boolean; onOpen: (id: string) => void }) {
  const press = useSignalPress(signal, onOpen);
  // Someone who may only read it goes to the page that says where it comes from.
  return press ? (
    <DoIt press={press} lead={lead} name={signal.customer} />
  ) : (
    <Button variant={lead ? "primary" : "outline"} className="min-h-11" render={<Link href={`${RETENTION_PATH}?view=operations`} aria-label={`Look: ${signal.customer}`} />}>
      Look
    </Button>
  );
}

export function RetentionAgentHome() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const args = now ? { companyId, asOf: now } : "skip";
  const data = useStableQuery(api.retentionAgent.overview, args);
  const signals = useStableQuery(api.retentionAgent.signals, args);
  const plans = useStableQuery(api.retentionAgent.continuity, args);
  const former = useStableQuery(api.retentionAgent.reengagement, args);
  const [opened, setOpened] = useState<string | null>(null);
  if (!data || !signals) return <HomeWaiting name="Retention" />;
  const c = data.counts;
  const items = lookAfter(data, signals);
  const clients = new Set(items.map((item) => item.customer)).size;
  const cut = c.needsOwner > data.needsOwner.length || c.overdue > data.overdue.length;
  const needs: Need[] = items.map((item) =>
    "card" in item
      ? { key: item.key, name: item.customer, title: item.customer, late: item.card.overdue ? "Overdue." : null, detail: `${caseLine(item.card)}${item.card.overdue ? "" : ` · ${dueWords(item.card, now, timezone)}`}`, action: (lead) => <CasePress card={item.card} lead={lead} onOpen={setOpened} /> }
      : { key: item.key, name: item.customer, title: item.customer, late: item.signal.late ? "Deadline passed." : null, detail: [item.signal.kindWords, item.signal.deadlineAt && !item.signal.late ? `by ${whenLabel(item.signal.deadlineAt, now, timezone)}` : null].filter(Boolean).join(", "), action: (lead) => <SignalPress signal={item.signal} lead={lead} onOpen={setOpened} /> },
  );
  const fixing = c.recovering ?? data.working.filter((card) => card.kind === "recovery").length;
  const first = c.firstVisits ?? data.working.filter((card) => card.kind === "follow_through").length;
  const eligible = former?.candidates.filter((row) => row.eligible).length ?? null;
  const gaps = data.readiness.filter((row) => !row.ok);
  return (
    <>
      <AgentHome
        title={items.length ? waitingOnYou(clients, "client", "clients", cut) : c.open || data.outcomes.length ? "Nobody is waiting on you." : "Nobody to look after yet."}
        primary={
          <Button size="lg" variant="outline" render={<Link href={linkTo("retention.recovery")!} />}>
            <HistoryIcon aria-hidden /> All cases
          </Button>
        }
        notice={gaps.length && !data.paused ? <HomeNotice href={`${RETENTION_PATH}?view=operations`} press="Look">Not ready yet: {missing(gaps.map((row) => row.label))}.</HomeNotice> : null}
        caption="Clients it is looking after"
        joined={false}
        started={items.length + c.open + data.outcomes.length + (plans?.plans.length ?? 0) + (eligible ?? 0) > 0}
        start={[{ icon: HistoryIcon, title: "See clients who stopped booking", detail: "Retention never writes to one until you say so", href: linkTo("retention.re-engagement")! }]}
        stops={[
          { key: "first", name: "First visits", count: first, detail: first ? "asked how it went" : "nobody new", href: `${RETENTION_PATH}?view=operations` },
          { key: "fix", name: "Putting right", count: fixing, detail: fixing ? "being worked on" : "nothing open", href: linkTo("retention.recovery")! },
          { key: "renew", name: "Renewals", count: c.renewals, detail: c.renewals ? "coming up" : "none coming up", href: linkTo("retention.continuity-renewals")! },
          { key: "back", name: "Ask back", count: eligible, detail: eligible ? "could come back" : "nobody now", href: linkTo("retention.re-engagement")! },
        ]}
        needs={needs}
        more={{ count: needs.length - 2, href: `${RETENTION_PATH}?view=operations` }}
        suggestions={[
          { label: "Find quiet clients", prompt: QUIET_PROMPT },
          { label: "Review recovery", href: `${RETENTION_PATH}?work=records` },
        ]}
        ways={[
          { icon: ListChecks, title: "How cases ended", detail: `${data.outcomes.length} in the last 30 days`, href: `${RETENTION_PATH}?view=operations` },
          { icon: BarChart3, title: "The numbers", href: `${RETENTION_PATH}?view=performance` },
        ]}
      />
      <CaseDrawer id={opened} onClose={() => setOpened(null)} />
    </>
  );
}

"use client";

/** Prospector's Home: how many businesses there are to email, call and visit today, and who wrote back. */
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { withReturn } from "@/components/app/prospector/readiness";
import { ACCOUNTS_PATH, callHref, CALLS_PATH, plural, PROSPECTOR_PATH, VISITS_PATH } from "@/components/app/prospector/shared";
import { Building2, Eye, FileText, Mail, MessagesSquare, Plus, Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import { AgentHome, HomeNotice, HomeWaiting, waitingOnYou, type Need } from "./frame";

const OPERATIONS = `${PROSPECTOR_PATH}?view=operations`;

export function ProspectorAgentHome() {
  const { companyId } = useCompany();
  const router = useRouter();
  const home = useStableQuery(api.prospectorCampaigns.home, { companyId });
  const today = useStableQuery(api.prospectorTouches.today, { companyId });
  // A company set up before campaigns has its first email, and what is in the way, on the overview it always had.
  const before = useStableQuery(api.prospector.overview, home?.legacy ? { companyId } : "skip");
  const create = useMutation(api.prospectorCampaigns.create);
  const { busy, error, run } = useRun();
  if (!home || !today || (home.legacy && !before)) return <HomeWaiting name="Prospector" />;
  const start = (source: "find" | "upload") =>
    void run(async () => {
      const id = await create({ companyId, source });
      router.push(`${PROSPECTOR_PATH}/campaigns/${id}${source === "upload" ? "?step=who&source=upload" : ""}`);
    });

  const t = today.started ? today : null;
  const old = before?.started ? before : null;
  const review = old?.sending.firstReview;
  const live = home.campaigns.find((row) => row.status === "active") ?? home.campaigns.find((row) => row.status === "paused") ?? null;
  const replies = t?.replies ?? 0;
  const waiting: Need[] = [
    ...(replies ? [{ key: "replies", name: "Wrote back", icon: MessagesSquare, title: `${plural(replies, "business", "businesses")} wrote back`, detail: "Nobody has answered yet", press: "Read", href: `${PROSPECTOR_PATH}/conversations` }] : []),
    ...(review?.state === "open" ? [{ key: "first", name: "First email", icon: Mail, title: "Read Prospector’s first email", detail: home.isOwner ? "Nothing is sent until you approve it" : "Nothing is sent until the Owner approves it", press: home.isOwner ? "Review" : "See it", href: `/app/approvals?open=approval:${review.approvalId}` }] : []),
    ...home.campaigns.filter((row) => row.status === "draft").map((row) => ({ key: row.id, name: row.name, icon: FileText, title: `Finish “${row.name}”`, detail: row.chosen ? `${plural(row.chosen, "business", "businesses")} chosen` : "Nobody chosen yet", press: "Finish", href: row.next.href })),
    ...home.campaigns.filter((row) => row.status === "paused").map((row) => ({ key: row.id, name: row.name, icon: FileText, title: `“${row.name}” is paused`, detail: row.pausedReason, press: "Look", href: row.next.href })),
  ];
  // Nothing waits: the day's own calls and doors are what comes next.
  const day: Need[] = [
    ...(t?.call.first ? [{ key: "call", name: t.call.first.name, title: `Call ${t.call.first.name}`, detail: t.call.count === 1 ? "Worth a call today" : `The first of ${t.call.count} worth a call today`, press: "Start", href: callHref(t.call.first.id) }] : []),
    ...(t?.visit.first ? [{ key: "visit", name: t.visit.first.name, title: `Visit ${t.visit.first.name}`, detail: t.visit.count === 1 ? "One door to knock on" : `${t.visit.count} doors ${t.visit.planned ? "on today’s trip" : "close together"}`, press: "See the route", href: VISITS_PATH }] : []),
  ];
  const needs = [...waiting, ...day].slice(0, Math.max(2, waiting.length));
  const stuck = home.readiness.checks.find((row) => (row.status === "needs_setup" || row.status === "unavailable") && row.next) ?? null;
  const blocker = old?.blockers[0] ?? null;
  const going = Boolean(t && t.accounts > 0) || home.campaigns.length > 0;
  return (
    <AgentHome
      title={waiting.length ? waitingOnYou(waiting.length, "thing", "things") : going ? "Who should we win today?" : "Who should we win first?"}
      primary={
        home.canManage ? (
          <Button size="lg" variant="outline" loading={busy} onClick={() => start("find")}>
            <Plus aria-hidden /> {home.campaigns.length ? "New campaign" : "Start outreach"}
          </Button>
        ) : null
      }
      notice={
        blocker ? (
          <HomeNotice href={blocker.href ?? OPERATIONS} press={blocker.href ? "Fix this" : "Look"}>{blocker.words}</HomeNotice>
        ) : stuck ? (
          <HomeNotice href={stuck.next!.href ? withReturn(stuck.next!.href, PROSPECTOR_PATH) : OPERATIONS} press={stuck.next!.href ? stuck.next!.label : "Look"}>{stuck.reason}</HomeNotice>
        ) : null
      }
      caption="Businesses to win"
      joined={false}
      started={going}
      start={[
        ...(home.canManage
          ? [
              { icon: Building2, title: "Find businesses near you", detail: "You choose who, and read the first email before it goes", onPress: () => start("find") },
              { icon: Upload, title: "Import my list", detail: "A spreadsheet of businesses", onPress: () => start("upload") },
            ]
          : []),
        { icon: Eye, title: "See an example", detail: "It costs nothing", href: `${PROSPECTOR_PATH}/guide` },
      ]}
      stops={[
        { key: "email", name: "To email", count: t?.email.ready ?? 0, detail: live ? `${live.chosen} in ${live.name}` : "ready to write to", href: live?.next.href ?? ACCOUNTS_PATH },
        { key: "call", name: "To call", count: t?.call.count ?? 0, detail: t?.call.count ? "worth a call today" : t?.call.noNumber ? "no phone number yet" : "nobody today", href: CALLS_PATH },
        { key: "visit", name: "To visit", count: t?.visit.count ?? 0, detail: t?.visit.count ? (t.visit.planned ? "on today’s trip" : "close together") : "no doors today", href: VISITS_PATH },
        { key: "back", name: "Wrote back", count: replies, detail: replies ? "waiting on you" : "nobody new", yours: replies > 0, href: `${PROSPECTOR_PATH}/conversations` },
      ]}
      needs={needs}
      more={{ count: waiting.length - 2, href: OPERATIONS }}
      suggestions={[
        { label: "Who to go after", prompt: "Which kinds of local businesses should we go after first, and why? Use our services and areas. Don’t contact anyone." },
        { label: "Every campaign", href: OPERATIONS },
      ]}
      ways={[
        { icon: Building2, title: "Every business", detail: t ? `${t.accounts >= 1000 ? "1,000+" : t.accounts.toLocaleString("en-US")} found` : "none yet", href: ACCOUNTS_PATH },
        { icon: FileText, title: "Campaigns", detail: home.campaigns.length ? `${home.campaigns.length} so far` : "none yet", href: OPERATIONS },
      ]}
    >
      <FormError message={error} />
    </AgentHome>
  );
}

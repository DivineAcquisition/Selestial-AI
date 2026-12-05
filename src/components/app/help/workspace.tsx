"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/shell";
import { ArrowLeft, Info } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { TutorialDirectory } from "../tutorials/directory";
import { HelpBoundary } from "./boundary";
import type { HelpView } from "./context";
import { seesHealth, SnapshotView } from "./health";
import { ENTRIES, HelpBody, useHelpOverview } from "./hub";
import { RequestThread } from "./requests";
import { exactTime, isArea } from "./parts";

export type HelpTab = "answers" | "report" | "guides" | "requests" | "health";
export const HELP_TABS: readonly HelpTab[] = ["answers", "report", "guides", "requests", "health"];

/** The tabs a person sees: Account health is for the Owner and Managers. */
const TAB_ENTRIES = [...ENTRIES.map((entry) => ({ id: entry.id as HelpTab, label: entry.label })), { id: "health" as HelpTab, label: "Account health" }];

export function asTab(value: string | undefined): HelpTab {
  return (HELP_TABS as readonly string[]).includes(value ?? "") ? (value as HelpTab) : "answers";
}

/**
 * Help & Support full size: the same four entries as the panel, as tabs. The tab is in the address, so a link
 * from an email or a "Need help?" button opens the right one.
 */
export function HelpWorkspace({ tab: initial, area }: { tab: HelpTab; area?: string }) {
  const { companyId, role } = useCompany();
  const overview = useHelpOverview(companyId);
  const router = useRouter();
  const ids = useId();
  const tabs = TAB_ENTRIES.filter((entry) => entry.id !== "health" || seesHealth(role));
  const order = tabs.map((entry) => entry.id);
  const start = order.includes(initial) ? initial : "answers";
  const [tab, setTab] = useState<HelpTab>(start);
  const [view, setView] = useState<HelpView>(() => viewFor(start, area));

  // Following a link to another tab of this page (adjusted while rendering, not after).
  const [linked, setLinked] = useState(`${start}:${area ?? ""}`);
  if (linked !== `${start}:${area ?? ""}`) {
    setLinked(`${start}:${area ?? ""}`);
    setTab(start);
    setView(viewFor(start, area));
  }

  const choose = (next: HelpTab) => {
    setTab(next);
    setView(viewFor(next));
    router.replace(next === "answers" ? "/app/help" : `/app/help?tab=${next}`, { scroll: false });
  };
  const go = (next: HelpView) => {
    if (next.name === "request") return router.push(`/app/help/requests/${next.id}`);
    if (next.name === "home") return choose("answers");
    const nextTab: HelpTab = next.name === "report" ? "report" : next.name === "requests" ? "requests" : next.name === "health" ? "health" : "answers";
    setTab(nextTab);
    setView(next);
    router.replace(nextTab === "answers" ? "/app/help" : `/app/help?tab=${nextTab}`, { scroll: false });
  };

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-4">
      <PageHeader title="Help & Support" lead="Answers, setup guides, and a direct line to Selestial's team. Everything you send us and every reply stays here." />
      <div role="tablist" aria-label="Help & Support" className="-mx-1 flex gap-1 overflow-x-auto border-b border-border px-1">
        {tabs.map((entry) => {
          const selected = tab === entry.id;
          const count = entry.id === "requests" ? (overview?.attention ?? 0) : 0;
          return (
            <button
              key={entry.id}
              id={`${ids}-tab-${entry.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${ids}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => choose(entry.id)}
              onKeyDown={(event) => {
                const at = order.indexOf(tab);
                const next = event.key === "ArrowRight" ? order[(at + 1) % order.length] : event.key === "ArrowLeft" ? order[(at + order.length - 1) % order.length] : null;
                if (!next) return;
                event.preventDefault();
                choose(next);
                document.getElementById(`${ids}-tab-${next}`)?.focus();
              }}
              className={cn(
                "relative -mb-px inline-flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-brand-500",
                selected ? "border-brand-500 text-strong" : "border-transparent text-muted-foreground hover:text-strong",
              )}
            >
              {entry.label}
              {count ? <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1.5 text-[11px] font-semibold text-white">{count}</span> : null}
            </button>
          );
        })}
      </div>
      <section id={`${ids}-panel`} role="tabpanel" aria-labelledby={`${ids}-tab-${tab}`} className="min-w-0 pt-1">
        {/* The open tab's name as a heading, so the sections inside sit under it for screen-reader navigation. */}
        <h2 className="sr-only">{tabs.find((entry) => entry.id === tab)?.label}</h2>
        {tab === "guides" ? (
          <TutorialDirectory embedded />
        ) : (
          <div className={cn("grid gap-4", tab === "report" ? "max-w-2xl" : "max-w-3xl")}>
            <HelpBoundary>
              <HelpBody companyId={companyId} overview={overview} view={view} go={go} isOwner={role === "owner"} role={role} page={null} onGuides={() => choose("guides")} />
            </HelpBoundary>
          </div>
        )}
      </section>
    </div>
  );
}

function viewFor(tab: HelpTab, area?: string): HelpView {
  if (tab === "report") return { name: "report", ...(isArea(area) ? { area } : {}) };
  if (tab === "requests") return { name: "requests" };
  if (tab === "health") return { name: "health" };
  return { name: "answers" };
}

/** One request, full size, with what was sent along with it. */
export function HelpRequestPage({ requestId }: { requestId: string }) {
  const { companyId, role } = useCompany();
  const overview = useHelpOverview(companyId);
  const router = useRouter();
  const id = requestId as Id<"supportRequests">;
  return (
    <div className="mx-auto grid w-full max-w-5xl gap-4">
      <Link href="/app/help?tab=requests" className="inline-flex items-center gap-1 justify-self-start rounded-md text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        <ArrowLeft className="size-4" aria-hidden /> My requests
      </Link>
      <HelpBoundary onBack={() => router.push("/app/help?tab=requests")}>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
          <RequestThread
            companyId={companyId}
            requestId={id}
            isOwner={role === "owner"}
            readOnly={overview?.inSupportSession ?? false}
            emailUpdates={overview?.replyByEmail ?? false}
            onReportNew={() => router.push("/app/help?tab=report")}
            titleLevel={1}
          />
          <SentWith companyId={companyId} requestId={id} />
        </div>
      </HelpBoundary>
    </div>
  );
}

function SentWith({ companyId, requestId }: { companyId: Id<"companies">; requestId: Id<"supportRequests"> }) {
  const data = useQuery(api.supportRequests.get, { companyId, requestId });
  if (!data) return null;
  const { request } = data;
  const rows: [string, string | null][] = [
    ["Category", request.categoryLabel],
    ["Opened", exactTime(request.createdAt)],
    ["Page", request.context.page],
    ["Browser", request.context.browser],
    ["Window size", request.context.viewport],
    ["Time zone", request.context.timezone],
    ["App version", request.context.appVersion],
  ];
  return (
    <aside className="grid content-start gap-3 rounded-2xl border border-border bg-card p-4 text-sm" aria-label="About this request">
      <h2 className="flex items-center gap-1.5 font-semibold text-strong">
        <Info className="size-4 text-brand-300" aria-hidden /> About this request
      </h2>
      <dl className="grid gap-2">
        {rows
          .filter((row): row is [string, string] => Boolean(row[1]))
          .map(([label, value]) => (
            <div key={label} className="grid gap-0.5">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="break-words text-strong">{value}</dd>
            </div>
          ))}
        {request.references.length ? (
          <div className="grid gap-0.5">
            <dt className="text-xs text-muted-foreground">Related</dt>
            {request.references.map((ref) => (
              <dd key={`${ref.table}:${ref.id}`} className="text-strong">
                {ref.href ? (
                  <Link href={ref.href} className="font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                    {ref.label}
                  </Link>
                ) : (
                  ref.label
                )}
              </dd>
            ))}
          </div>
        ) : null}
      </dl>
      {request.diagnostics ? (
        <div className="grid gap-2 border-t border-border pt-3">
          <h3 className="text-xs font-semibold text-strong">Account status</h3>
          <SnapshotView snapshot={request.diagnostics} heading="Sent with this request" />
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">Only Selestial&rsquo;s support team and people in your company who can see this request can read it.</p>
    </aside>
  );
}

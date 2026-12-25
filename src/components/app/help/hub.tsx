"use client";

import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { BookOpen, ChevronRight, CircleHelp, Flag, Mail, MessagesSquare } from "@/components/icons";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Area } from "../../../../convex/lib/support/requestCatalog";
import { GetAnswers } from "./answers";
import { useLiveChat } from "@/components/app/live-chat/live-chat";
import { AssistantAnswers } from "./assistant";
import { OpenIssues } from "./fixes";
import { AccountHealth, HealthSummary, seesHealth } from "./health";
import { HelpBoundary } from "./boundary";
import type { HelpView } from "./context";
import { ReportForm, SentNotice, type Sent } from "./report-form";
import { RequestList, RequestThread } from "./requests";

export type HelpOverview = FunctionReturnType<typeof api.supportRequests.overview>;

export const SUPPORT_MAILTO = "mailto:support@selestial.io";

export function useHelpOverview(companyId: Id<"companies">) {
  return useQuery(api.supportRequests.overview, { companyId });
}

type Entry = { id: "answers" | "report" | "guides" | "requests"; label: string; detail: string; icon: typeof CircleHelp };
export const ENTRIES: readonly Entry[] = [
  { id: "answers", label: "Get answers", detail: "Ask a question, search the guides, or talk to our team.", icon: CircleHelp },
  { id: "report", label: "Report a problem", detail: "Something isn't working. Tell us; a person will look.", icon: Flag },
  { id: "guides", label: "Setup guides", detail: "Step-by-step help for setup and moving your records.", icon: BookOpen },
  { id: "requests", label: "My requests", detail: "Everything you've sent us and our replies.", icon: MessagesSquare },
];

/** The four ways in. Guides are open to everyone; requests need a Selestial plan (a locked or cancelled one counts). */
export function HelpHome({ overview, onPick, guides = true, health }: { overview: HelpOverview | undefined; onPick: (entry: Entry["id"]) => void; guides?: boolean; health?: { companyId: Id<"companies">; onOpen: () => void } }) {
  const chat = useLiveChat();
  return (
    <div className="grid gap-3">
      {chat ? (
        <button type="button" onClick={chat.openChat} className="flex w-full items-center gap-3 rounded-2xl border border-brand-500/45 bg-card p-3 text-left hover:border-brand-500 focus-visible:outline-2 focus-visible:outline-brand-500">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-500/10 text-brand-300" aria-hidden>
            <MessagesSquare className="size-4.5" />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="text-sm font-semibold text-strong">Chat with our team</span>
            <span className="text-xs text-muted-foreground">Write to a person at Selestial. Replies come back in the chat.</span>
          </span>
          {chat.unread ? (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1.5 text-2xs font-semibold text-white" aria-label={`${chat.unread} new`}>
              {chat.unread}
            </span>
          ) : null}
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      ) : null}
      {health ? <HealthSummary companyId={health.companyId} onOpen={health.onOpen} /> : null}
      {health ? (
        <HelpBoundary compact>
          <OpenIssues companyId={health.companyId} compact />
        </HelpBoundary>
      ) : null}
      <ul className="grid gap-2">
        {ENTRIES.filter((entry) => guides || entry.id !== "guides").map((entry) => {
          const Icon = entry.icon;
          const count = entry.id === "requests" && overview ? overview.attention : 0;
          const inner = (
            <>
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-500/10 text-brand-300" aria-hidden>
                <Icon className="size-4.5" />
              </span>
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="text-sm font-semibold text-strong">{entry.label}</span>
                <span className="text-xs text-muted-foreground">{entry.detail}</span>
              </span>
              {count ? (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1.5 text-2xs font-semibold text-white" aria-label={`${count} need${count === 1 ? "s" : ""} you`}>
                  {count}
                </span>
              ) : null}
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </>
          );
          const classes = "flex w-full items-center gap-3 rounded-2xl border border-border bg-card p-3 text-left hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500";
          return (
            <li key={entry.id}>
              <button type="button" onClick={() => onPick(entry.id)} className={classes}>
                {inner}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
        <Mail className="size-3.5" aria-hidden />
        Can&rsquo;t use the app? Email{" "}
        <a href={SUPPORT_MAILTO} className="font-medium text-brand-300 underline-offset-4 hover:underline">
          support@selestial.io
        </a>
      </p>
    </div>
  );
}

/** Shown in place of the form and the list when the company has no Selestial plan. */
export function NotOpen({ words }: { words: string }) {
  return (
    <div className="grid gap-2 rounded-2xl border border-border bg-muted/30 p-4 text-sm" role="status">
      <p className="text-strong">{words}</p>
      <a href={SUPPORT_MAILTO} className="inline-flex items-center gap-1.5 justify-self-start font-medium text-brand-300 underline-offset-4 hover:underline">
        <Mail className="size-4" aria-hidden /> Email support@selestial.io
      </a>
    </div>
  );
}

/**
 * The body of Help & Support for one view. The panel, the full page and the locked screen each keep their
 * own idea of "where am I" and pass it here with the ways to move.
 */
export function HelpBody({
  companyId,
  overview,
  view,
  go,
  isOwner = false,
  role = null,
  compact = false,
  page,
  onGuides,
  assistant = true,
}: {
  companyId: Id<"companies">;
  overview: HelpOverview | undefined;
  view: HelpView;
  go: (view: HelpView) => void;
  isOwner?: boolean;
  /** The person's role: the Owner and Managers see account health (Office reports problems without it). */
  role?: string | null;
  compact?: boolean;
  page?: string | null;
  onGuides?: () => void;
  /** Get answers asks the support assistant. Off on the locked screen, which offers guides and the team only. */
  assistant?: boolean;
}) {
  const [sent, setSent] = useState<Sent | null>(null);
  const home = () => go({ name: "home" });
  const health = seesHealth(role) ? role : null;
  if (view.name === "home") return <HelpHome overview={overview} guides={Boolean(onGuides)} health={health ? { companyId, onOpen: () => go({ name: "health" }) } : undefined} onPick={(entry) => (entry === "guides" ? onGuides?.() : go({ name: entry }))} />;
  if (view.name === "health") {
    if (!health) return <HelpHome overview={overview} guides={Boolean(onGuides)} onPick={(entry) => (entry === "guides" ? onGuides?.() : go({ name: entry }))} />;
    return (
      <HelpBoundary compact={compact}>
        <AccountHealth companyId={companyId} role={health} compact={compact} onReport={(area) => go({ name: "report", area })} />
      </HelpBoundary>
    );
  }
  if (view.name === "answers") {
    const askTeam = (question: string) => go({ name: "report", kind: "question", subject: question.slice(0, 140) || undefined });
    // The locked screen keeps guides and people only (the Owner's decision): no assistant there.
    if (!assistant) return <GetAnswers compact={compact} onGuides={onGuides} onAskTeam={askTeam} />;
    return (
      <HelpBoundary compact={compact}>
        {/* The full page has no home screen: its open issues sit above a new question. */}
        {health && !compact && !view.conversation ? (
          <div className="mb-4">
            <OpenIssues companyId={companyId} />
          </div>
        ) : null}
        <AssistantAnswers
          companyId={companyId}
          conversationId={view.conversation ?? null}
          onConversation={(id) => go(id ? { name: "answers", conversation: id } : { name: "answers" })}
          onAskTeam={askTeam}
          onOpenRequest={(id) => go({ name: "request", id })}
          onHealth={health ? () => go({ name: "health" }) : undefined}
          onGuides={onGuides}
          compact={compact}
          page={page}
        />
      </HelpBoundary>
    );
  }
  if (overview === undefined) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!overview.open) return <NotOpen words={overview.notOpenWords ?? ""} />;
  if (view.name === "report") {
    if (overview.inSupportSession) return <p className="rounded-xl border border-border bg-muted/30 p-3 text-sm text-muted-foreground">You&rsquo;re in a support session. Requests are written by the company&rsquo;s own people.</p>;
    if (sent) {
      return (
        <SentNotice
          sent={sent}
          emailUpdates={overview.emailUpdates}
          onOpen={() => {
            setSent(null);
            go({ name: "request", id: sent.requestId });
          }}
          onDone={() => {
            setSent(null);
            home();
          }}
        />
      );
    }
    return (
      <HelpBoundary compact={compact}>
        <ReportForm key={`${view.kind ?? "problem"}:${view.area ?? ""}:${view.subject ?? ""}`} companyId={companyId} kind={view.kind ?? "problem"} initialArea={view.area as Area | undefined} initialSubject={view.subject} compact={compact} page={page} onSent={setSent} onCancel={home} />
      </HelpBoundary>
    );
  }
  if (view.name === "requests") {
    return (
      <HelpBoundary compact={compact}>
        <RequestList companyId={companyId} seesCompany={overview.seesCompany} compact={compact} onOpen={(id) => go({ name: "request", id })} onReport={overview.inSupportSession ? undefined : () => go({ name: "report" })} />
      </HelpBoundary>
    );
  }
  return (
    <HelpBoundary compact={compact} onBack={() => go({ name: "requests" })}>
      <RequestThread
        key={view.id}
        companyId={companyId}
        requestId={view.id}
        isOwner={isOwner}
        readOnly={overview.inSupportSession}
        emailUpdates={overview.replyByEmail}
        compact={compact}
        onBack={() => go({ name: "requests" })}
        onReportNew={() => go({ name: "report" })}
      />
    </HelpBoundary>
  );
}

export function viewTitle(view: HelpView): string {
  if (view.name === "answers") return "Get answers";
  if (view.name === "report") return view.kind === "question" ? "Ask our team" : "Report a problem";
  if (view.name === "requests") return "My requests";
  if (view.name === "request") return "Request";
  if (view.name === "health") return "Account health";
  return "Help & Support";
}

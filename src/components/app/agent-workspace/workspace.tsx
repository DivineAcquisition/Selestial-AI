"use client";

import { usePaginatedQuery, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowLeft, HistoryIcon, ListChecks, Settings2 } from "@/components/icons";
import { LiveStatus } from "@/components/motion/live";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useOnline } from "@/lib/app/use-online";
import { whenLabel } from "@/lib/app/format";
import { recordHref } from "@/lib/app/record-link";
import { workspaceHref } from "@/lib/app/sales-workspace";
import { linkTo } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Agent } from "../../../../convex/lib/statuses";
import { Conversation } from "../agent-chat/conversation";
import { Shown } from "../agent-chat/display";
import { AgentOrb, ACTIVITY_WORDS } from "../agent-chat/orb";
import { useAgentChat } from "../agent-chat/panel";
import { BriefingReturn } from "../agent-operations/layout";
import { controlsHref } from "../agent-operations/views";
import { ChatBoundary } from "../chat/boundary";
import { useCompany } from "../company";
import { AgentFacts, AgentProfileHeader } from "../agent-profile";
import { Modal } from "../modal";
import { NewInquiryButton } from "../screens/sales-agent/new-inquiry";
import { useNow } from "../use-now";
import { ViewWorkflows } from "../workflows/view-workflows";
import { domains } from "./domains";
import { RecruiterBrief } from "./briefing";
import { ArtifactFrame, SplitHandle, useSplit, type ArtifactKind } from "./artifact";
import { ACTIVE, phaseOf, preparesWork, requestWords } from "./execution";
import { ExecutionPlan, ExecutionStrip } from "./execution-view";

const Application = lazy(() => import("./application"));
const Estimate = lazy(() => import("./estimate"));
const ChooseApplication = lazy(() => import("./application").then((m) => ({ default: m.ChooseApplication })));
type Released = Exclude<Agent, "prospector">;
type Thread = Id<"agentThreads">;

function History({ agent, feedId, root, close }: { agent: Released; feedId: Thread | null; root: string; close: () => void }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const history = usePaginatedQuery(api.agentChat.history, { companyId, agent }, { initialNumItems: 15 });
  return (
    <div className="grid max-h-[65dvh] gap-2 overflow-auto text-sm">
      <Link href={root} onClick={close} className="p-2 font-medium text-brand-300">
        New conversation
      </Link>
      {feedId && (
        <Link href={root + "?thread=" + feedId} onClick={close} className="rounded-lg bg-muted p-3">
          Agent updates
        </Link>
      )}
      {history.results.map((row) => (
        <Link
          key={row.id}
          onClick={close}
          href={root + "?thread=" + row.id}
          className="grid min-w-0 gap-1 rounded-lg border border-border p-3 hover:border-brand-500"
        >
          <span className="truncate font-medium">
            {row.unread && "Unread · "}
            {row.title}
          </span>
          <span className="text-xs text-muted-foreground">{whenLabel(row.lastAt, now, timezone)}</span>
        </Link>
      ))}
      {history.status === "Exhausted" && !history.results.length && <p>No previous conversations.</p>}
      {history.status !== "Exhausted" && (
        <Button loading={history.isLoading} variant="outline" onClick={() => history.loadMore(15)}>
          Earlier conversations
        </Button>
      )}
    </div>
  );
}

function watchAnchor(notify: () => void) {
  window.addEventListener("hashchange", notify);
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener("hashchange", notify);
    window.removeEventListener("popstate", notify);
  };
}

export default function AgentWorkspace({ agent, children }: { agent: Released; children: ReactNode }) {
  const params = useSearchParams();
  const id = params.get("thread") as Thread | null;
  const root = linkTo(agent)!;
  const records = params.get("work") === "records" && agent !== "recruiter";
  // Existing bookmarks with a filter or an overview anchor still land on the operational screen.
  const anchor = useSyncExternalStore(
    watchAnchor,
    () => !!window.location.hash,
    () => false,
  );
  if (params.get("view") === "operations" || (!records && !id && (anchor || [...params.keys()].some((key) => key !== "thread"))))
    // The operations page draws its own "Back to briefing" in its header (agent-operations/layout.tsx).
    return <BriefingReturn.Provider value={root}>{children}</BriefingReturn.Provider>;
  return (
    <ChatBoundary key={id || (records ? "records" : "brief")}>
      <Desk records={records} agent={agent} id={id} root={root} />
    </ChatBoundary>
  );
}

function Desk({ agent, id, root, records }: { records: boolean; agent: Released; id: Thread | null; root: string }) {
  const { companyId, role } = useCompany();
  const online = useOnline();
  const router = useRouter();
  const { register, close, drafts, rememberThread } = useAgentChat();
  const operations = root + "?view=operations";
  const agents = useQuery(api.agentChat.agents, { companyId, agent });
  const info = agents?.find((row) => row.agent === agent);
  const readiness = useQuery(api.agentReadiness.forAgent, role !== "office" && info ? { companyId, agent } : "skip");
  const view = useQuery(api.agentChat.thread, id && info ? { companyId, threadId: id, agent } : "skip");
  const [modal, setModal] = useState<"history" | "application" | null>(null);
  const [seed, setSeed] = useState<{ text: string }>();
  const [closed, setClosed] = useState(false);
  const [wide, setWide] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const desk = useRef<HTMLDivElement>(null);
  const [share, setShare] = useSplit();
  const focus = useCallback(
    (thread?: Thread | null) => {
      if (thread && thread !== id) window.history.pushState(null, "", root + "?thread=" + thread);
      else {
        setWide(false);
        if (window.innerWidth < 1150) setClosed(true);
        requestAnimationFrame(() => document.getElementById("agent-composer-" + agent)?.focus());
      }
    },
    [agent, id, root],
  );
  const present = Boolean(info);
  // The conversation open here is the one "Ask <agent>" reopens from the operations views, so switching views never
  // starts a new thread or loses the draft.
  useEffect(() => {
    if (present) rememberThread(agent, id);
  }, [rememberThread, agent, id, present]);
  useEffect(() => {
    if (!present) return;
    close();
    register({ agent, focus });
    return () => register(null);
  }, [register, close, agent, focus, present]);
  if (!agents) return <Skeleton className="h-56" />;
  if (!info) return <p role="alert">Your access does not include this agent. Ask your owner about access.</p>;

  const paused = readiness?.status === "paused";
  const status = !online
    ? "Offline"
    : paused
      ? "Paused"
      : !info.available
        ? "Unavailable"
        : info.activity !== "idle"
          ? ACTIVITY_WORDS[info.activity]
          : readiness?.status === "needs_setup"
            ? "Setup needed"
            : readiness?.status === "limited"
              ? "Limited"
              : "Chat available";
  const ask = (text: string) => {
    setModal(null);
    setSeed({ text });
    focus();
  };
  const Domain = agent === "recruiter" ? null : domains[agent];
  const reference = role !== "office" && agent === "recruiter" ? view?.recruiting : null;
  // The opportunity's booking draft this Sales conversation is about, bound by the tools that read, priced or quoted it.
  const selling = agent === "sales" ? view?.selling : null;
  const estimate = selling?.draftId ?? null;
  const latestMessage = view?.messages.findLast((m) => m.run);
  const latestRun = latestMessage?.run;
  // Plans use PlanAnswerContext, which belongs to the inline conversation.
  const shown = latestRun?.steps.flatMap((step) => step.display) ?? [];
  const items = shown.some((item) => item.kind === "plan") || view?.kind === "feed" ? [] : shown;
  const approval = latestRun?.status === "waiting_approval";
  // A run that changed or prepared something earns the preview even before it has an output to show.
  const preparing = view?.kind !== "feed" && preparesWork(latestRun);
  const kind: ArtifactKind = reference ? "application" : estimate ? "estimate" : items.length ? "results" : records ? "records" : "execution";
  const phase = kind === "records" && !latestRun ? null : phaseOf(latestRun, kind !== "execution");
  const working = !!latestRun && (ACTIVE.has(latestRun.status) || latestRun.status === "waiting_approval" || latestRun.status === "failed");
  const composer = (
    <Conversation
      key={id}
      agent={agent}
      name={info.name}
      about={info.responsibility}
      why={info.why}
      threadId={id}
      compact
      context={{ path: root, label: info.name }}
      workspace={{
        ask,
        resting: !id && !records,
        hideResults: kind === "results" ? latestRun?.id : undefined,
        // The conversation keeps the step list unless the preview beside it is actually showing those steps.
        hideWork: kind === "execution" && !closed && (records || !!reference || !!estimate || items.length > 0 || preparing) ? latestRun?.id : undefined,
        offline: !online,
        seed,
        drafts,
        draftKey: agent + ":" + (id ?? "new"),
      }}
      onThread={(next) => {
        if (window.location.pathname === root && new URLSearchParams(window.location.search).get("thread") === id)
          window.history.pushState(null, "", root + "?thread=" + next + (records ? "&work=records" : ""));
      }}
    />
  );
  const hasPreview = records || !!reference || !!estimate || items.length > 0 || preparing;
  const split = hasPreview && !closed;
  const closePreview = () => {
    setClosed(true);
    setWide(false);
    toggle.current?.focus();
  };
  const props = { agent, activity: info.activity, composer, ask, create: () => setModal("application"), operations };
  // The agent's home opens on its profile; a conversation or a record keeps a one-line header so the work has the room.
  const resting = !id && !records;
  const ownHome = resting && (agent === "sales" || agent === "marketing" || agent === "retention");
  const state = (
    <span role="status">
      <LiveStatus value={status}>
        <span
          className={cn(
            "rounded-full px-2 py-1 text-xs font-medium whitespace-nowrap",
            status === "Chat available"
              ? "bg-success/10 text-success-foreground"
              : info.activity === "working" && online && !paused
                ? "bg-brand-500/10 text-brand-300"
                : info.activity === "waiting" && online && !paused
                  ? "bg-warning/10 text-warning-foreground"
                  : "bg-muted text-muted-foreground",
          )}
        >
          {status}
        </span>
      </LiveStatus>
    </span>
  );
  const controls = (
    <>
      <ViewWorkflows agent={agent} variant="ghost" />
      <Button size="sm" variant="ghost" aria-label="Operations" title="Operations" render={<Link href={operations} />}>
        <ListChecks aria-hidden />
        <span className="hidden sm:inline">Operations</span>
      </Button>
      <Button size="sm" variant="ghost" aria-label="History" title="History" onClick={() => setModal("history")}>
        <HistoryIcon aria-hidden />
        <span className="hidden sm:inline">History</span>
        {info.unread && <span className="text-xs text-brand-300">New</span>}
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="Agent controls" title="Agent controls" render={<Link href={controlsHref(root)} />}>
        <Settings2 aria-hidden />
      </Button>
    </>
  );
  return (
    <div className="@container/desk min-w-0">
      {/* Sales, Marketing and Retention open on their own headline (screens/sales-agent/home.tsx, marketing/home.tsx, screens/retention/home.tsx), with the same status and buttons beside it. */}
      {ownHome ? null : resting ? (
        <AgentProfileHeader agent={agent} title={info.name} heading="p" lead={info.responsibility} status={state} actions={controls}>
          <AgentFacts agent={agent} />
        </AgentProfileHeader>
      ) : (
        <header className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
          <Link className="flex items-center gap-2 font-semibold tracking-tight text-strong" href={root} aria-label={info.name + " briefing"}>
            {(id || records) && <ArrowLeft aria-hidden className="size-4" />}
            <AgentOrb agent={agent} activity={info.activity} size="sm" />
            {info.name}
          </Link>
          {state}
          <div className="ml-auto flex items-center gap-1">{controls}</div>
        </header>
      )}
      {!online && (
        <p role="status" className="p-2 text-sm">
          Offline. Your draft is here. Reconnect to send.
        </p>
      )}
      {info.why || (readiness && readiness.status !== "ready") ? (
        <p role="status" className="mt-2 rounded-lg bg-warning/10 p-3 text-sm">
          {info.why || readiness?.headline}{" "}
          <Link className="underline" href={controlsHref(root)}>
            Review controls
          </Link>
        </p>
      ) : null}
      {resting ? (
        Domain ? (
          <Domain
            {...props}
            preview={false}
            controls={
              ownHome ? (
                <>
                  {state}
                  {agent === "retention" ? null : <NewInquiryButton onCreated={(opportunity) => router.push(recordHref("opportunity", opportunity))} />}
                  {controls}
                </>
              ) : undefined
            }
          />
        ) : (
          <RecruiterBrief {...props} />
        )
      ) : (
        <div className="flex h-[calc(100dvh-14rem-var(--app-bottom-bar,0px))] min-h-80 flex-col gap-3 pt-3">
          <div className="flex items-center gap-2">
            <h1 className="min-w-0 flex-1 truncate text-base font-semibold text-strong">{view?.title ?? info.name}</h1>
            {hasPreview && (
              <Button ref={toggle} size="sm" variant="outline" aria-expanded={split} onClick={() => (split ? closePreview() : setClosed(false))}>
                {split ? (
                  approval ? (
                    "Review approval"
                  ) : (
                    <>
                      <span className="@min-[860px]/desk:hidden">Show conversation</span>
                      <span className="hidden @min-[860px]/desk:inline">Hide preview</span>
                    </>
                  )
                ) : (
                  "Show preview"
                )}
              </Button>
            )}
          </div>
          <div ref={desk} className="flex min-h-0 flex-1 gap-4" style={{ "--split": share + "%" } as React.CSSProperties}>
            <div
              className={cn("mx-auto flex min-w-0 flex-1 flex-col", split ? "hidden @min-[860px]/desk:flex" : "max-w-3xl", wide && "@min-[860px]/desk:hidden")}
            >
              {composer}
            </div>
            {split && !wide && <SplitHandle value={share} onChange={setShare} container={desk} />}
            {hasPreview && (
              <aside
                aria-label="Work preview"
                className={cn(
                  "flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-muted/40",
                  !wide && "@min-[860px]/desk:flex-[0_0_var(--split)]",
                  closed && "hidden",
                )}
              >
                <ArtifactFrame
                  kind={kind}
                  phase={phase}
                  href={kind === "application" && reference?.formId ? "/app/agents/recruiter/forms/" + reference.formId : kind === "estimate" && estimate ? workspaceHref(estimate) : null}
                  wide={wide}
                  onWide={() => setWide(!wide)}
                  onClose={closePreview}
                  strip={kind !== "execution" && working && latestRun && phase ? <ExecutionStrip key={latestRun.id} run={latestRun} phase={phase} agentName={info.name} /> : null}
                />
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 [overflow-wrap:anywhere]">
                  <ChatBoundary compact>
                    <Suspense fallback={<Skeleton className="h-32" />}>
                      {kind === "application" && reference ? (
                        <Application reference={reference} ask={ask} />
                      ) : kind === "estimate" && estimate ? (
                        <Estimate key={estimate} draftId={estimate} ask={ask} />
                      ) : kind === "results" ? (
                        <Shown items={items} />
                      ) : kind === "records" && Domain ? (
                        <Domain {...props} preview />
                      ) : latestRun && phase ? (
                        <ExecutionPlan run={latestRun} phase={phase} request={requestWords(latestMessage?.text)} agentName={info.name} />
                      ) : null}
                    </Suspense>
                  </ChatBoundary>
                </div>
              </aside>
            )}
          </div>
        </div>
      )}
      <Modal
        open={modal !== null}
        onClose={() => setModal(null)}
        title={modal === "history" ? "Conversation history" : "Create application"}
      >
        {modal === "history" && <History agent={agent} feedId={info.feedId} root={root} close={() => setModal(null)} />}
        {modal === "application" && (
          <Suspense fallback={<Skeleton className="h-20" />}>
            <ChooseApplication onStart={ask} />
          </Suspense>
        )}
      </Modal>
    </div>
  );
}

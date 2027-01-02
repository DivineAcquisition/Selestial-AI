"use client";

/**
 * An agent's own page: what waits on the person, what it finished, and its records. Talking to the agent happens in Chat:
 * the box here opens it with this agent addressed, and a suggestion opens it with the words waiting to be read and sent.
 * An address that named one of this page's own conversations before (`?thread=`) opens the same conversation there.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { lazy, Suspense, useState, useSyncExternalStore, type ReactNode } from "react";

import { ArrowLeft, ArrowUp, ChatIcon } from "@/components/icons";
import { LiveStatus } from "@/components/motion/live";
import { Skeleton } from "@/components/ui/skeleton";
import { chatLink } from "@/lib/app/chat/links";
import { linkTo } from "@/lib/app/navigation-helpers";
import { useOnline } from "@/lib/app/use-online";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Agent } from "../../../../convex/lib/statuses";
import { ACTIVITY_WORDS, AgentOrb } from "../agent-chat/orb";
import { CareHome } from "../agent-home/care";
import { DispatchHome } from "../agent-home/dispatch";
import { AgentFrame, HomeNotice, type Frame } from "../agent-home/frame";
import { MarketingAgentHome } from "../agent-home/marketing";
import { ProspectorAgentHome } from "../agent-home/prospector";
import { QualityHome } from "../agent-home/quality";
import { RetentionAgentHome } from "../agent-home/retention";
import { SalesAgentHome } from "../agent-home/sales";
import { BriefingReturn, defaultTools, MoreMenu } from "../agent-operations/layout";
import { controlsHref, isOperationsValue } from "../agent-operations/views";
import { ChatBoundary } from "../chat/boundary";
import { useChat } from "../chat/chat-context";
import { MovedChat } from "../chat/hub/screens";
import { mayDo, useCompany } from "../company";
import { PRESS } from "../glass";
import { Modal } from "../modal";
import { workflowsOf } from "../workflows/view-workflows";
import { RecruiterHome } from "../screens/recruiter/home";
import { domains } from "./domains";

/** Prospector's five views, for the companies they are on for (docs/prospector/08-five-views.md). Its Home is Discover. */
const DiscoverView = lazy(() => import("../prospector/views/discover").then((m) => ({ default: m.DiscoverView })));

const ChooseApplication = lazy(() => import("./application").then((m) => ({ default: m.ChooseApplication })));

/** Every agent's Home, one layout (agent-home/frame.tsx). */
const HOMES: Record<Exclude<Agent, "recruiter">, () => ReactNode> = { sales: SalesAgentHome, marketing: MarketingAgentHome, prospector: ProspectorAgentHome, dispatch: DispatchHome, quality: QualityHome, "customer-care": CareHome, retention: RetentionAgentHome };

function watchAnchor(notify: () => void) {
  window.addEventListener("hashchange", notify);
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener("hashchange", notify);
    window.removeEventListener("popstate", notify);
  };
}

export default function AgentWorkspace({ agent, children }: { agent: Agent; children: ReactNode }) {
  const params = useSearchParams();
  const thread = params.get("thread");
  const root = linkTo(agent)!;
  const records = params.get("work") === "records" && agent in domains;
  // Existing bookmarks with a filter or an overview anchor still land on the operational screen.
  const anchor = useSyncExternalStore(
    watchAnchor,
    () => !!window.location.hash,
    () => false,
  );
  const { prospectorViews } = useCompany();
  if (thread) return <MovedChat thread={thread} back={root} />;
  if (agent === "prospector" && prospectorViews && !isOperationsValue(params.get("view")))
    return (
      <Suspense fallback={<Skeleton className="h-96 rounded-3xl" />}>
        <DiscoverView />
      </Suspense>
    );
  if (params.get("view") === "operations" || (!records && (anchor || [...params.keys()].length > 0)))
    // The operations page draws its own "Back to briefing" in its header (agent-operations/layout.tsx).
    return <BriefingReturn.Provider value={root}>{children}</BriefingReturn.Provider>;
  return (
    <ChatBoundary key={records ? "records" : "brief"}>
      <Desk records={records} agent={agent} root={root} />
    </ChatBoundary>
  );
}

/** Looks like the place to write because it leads to it: one press opens Chat with this agent addressed. */
function AskBox({ agent, name, waiting, blocked }: { agent: Agent; name: string; waiting: boolean; blocked: string | null }) {
  const { hrefFor } = useChat();
  if (blocked) return <p className="rounded-2xl border border-dashed border-border px-4 py-3.5 text-left text-sm text-muted-foreground">{blocked} You can still read earlier conversations in Chat.</p>;
  return (
    <Link href={hrefFor({ to: agent })} data-ask-agent={agent} className={cn("group flex min-h-14 w-full items-center gap-3 rounded-full py-2 pr-2 pl-5 text-left", PRESS)}>
      <ChatIcon className="size-[18px] shrink-0 text-brand-600" aria-hidden />
      <span className="min-w-0 flex-1 text-base text-muted-foreground group-hover:text-strong">{waiting ? `Finish your message to ${name}` : `Message ${name}`}</span>
      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-state-selected text-state-selected-ink" aria-hidden>
        <ArrowUp className="size-[18px] rotate-45" />
      </span>
    </Link>
  );
}

function Desk({ agent, root, records }: { records: boolean; agent: Agent; root: string }) {
  const company = useCompany();
  const { companyId, role } = company;
  const online = useOnline();
  const { openChat, drafts } = useChat();
  const operations = root + "?view=operations";
  const agents = useQuery(api.agentChat.agents, { companyId, agent });
  const info = agents?.find((row) => row.agent === agent);
  const readiness = useQuery(api.agentReadiness.forAgent, role !== "office" && info ? { companyId, agent } : "skip");
  const [choosing, setChoosing] = useState(false);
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
    setChoosing(false);
    openChat({ to: agent, text });
  };
  const Domain = agent in domains ? domains[agent as keyof typeof domains] : null;
  const composer = <AskBox agent={agent} name={info.name} waiting={drafts.waiting(`new:${agent}`)} blocked={info.available ? null : info.why} />;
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
  const earlier = chatLink({ kind: "history", to: agent });
  const tools = [
    ...defaultTools(agent, root, role, company.prospectorViews),
    { label: "Everything, in full", href: operations },
    ...(mayDo(company, "view") ? [{ label: "Workflows", href: workflowsOf(agent) }] : []),
    { label: "Earlier chats", href: earlier },
    { label: "Controls", href: controlsHref(root) },
  ];
  // Asking first is a choice the Owner made, not a problem: the word beside the name is enough.
  const stopped = info.why ?? (readiness && readiness.status !== "ready" && readiness.status !== "limited" ? readiness.headline : null);
  const notice = !online ? (
    <HomeNotice>Offline. What you see may be out of date.</HomeNotice>
  ) : stopped ? (
    <HomeNotice href={controlsHref(root)} press="Review controls">{stopped}</HomeNotice>
  ) : null;
  const frame: Frame = { agent, name: info.name, root, state, responsibility: info.responsibility, notice, tools, composer, ask, unread: info.unread ? earlier : null, operations };
  const Home = agent === "recruiter" ? null : HOMES[agent];
  return (
    <div className="@container/desk min-w-0">
      {records && Domain ? (
        <>
          <header className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
            <Link className="flex items-center gap-2 font-semibold tracking-tight text-strong" href={root} aria-label={info.name + " briefing"}>
              <ArrowLeft aria-hidden className="size-4" />
              <AgentOrb agent={agent} activity={info.activity} size="sm" />
              {info.name}
            </Link>
            {state}
            <MoreMenu name={info.name} items={[]} tools={tools} className="ml-auto" />
          </header>
          {notice}
          <div className="mx-auto grid max-w-4xl gap-4 pt-4 [overflow-wrap:anywhere]">
            {composer}
            <Domain agent={agent} ask={ask} />
          </div>
        </>
      ) : (
        <AgentFrame.Provider value={frame}>{Home ? <Home /> : <RecruiterHome create={() => setChoosing(true)} />}</AgentFrame.Provider>
      )}
      <Modal open={choosing} onClose={() => setChoosing(false)} title="Create application">
        {choosing && (
          <Suspense fallback={<Skeleton className="h-20" />}>
            <ChooseApplication onStart={ask} />
          </Suspense>
        )}
      </Modal>
    </div>
  );
}

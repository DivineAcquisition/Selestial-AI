"use client";

/**
 * An agent's own page: what waits on the person, what it finished, and its records. Talking to the agent happens in Chat:
 * the box here opens it with this agent addressed, and a suggestion opens it with the words waiting to be read and sent.
 * An address that named one of this page's own conversations before (`?thread=`) opens the same conversation there.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { lazy, Suspense, useState, useSyncExternalStore, type ReactNode } from "react";

import { ArrowLeft, ArrowUp, ChatIcon, HistoryIcon, ListChecks, Settings2 } from "@/components/icons";
import { LiveStatus } from "@/components/motion/live";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { chatLink } from "@/lib/app/chat/links";
import { linkTo } from "@/lib/app/navigation-helpers";
import { recordHref } from "@/lib/app/record-link";
import { useOnline } from "@/lib/app/use-online";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Agent } from "../../../../convex/lib/statuses";
import { ACTIVITY_WORDS, AgentOrb } from "../agent-chat/orb";
import { BriefingReturn } from "../agent-operations/layout";
import { controlsHref } from "../agent-operations/views";
import { AgentFacts, AgentProfileHeader } from "../agent-profile";
import { ChatBoundary } from "../chat/boundary";
import { useChat } from "../chat/chat-context";
import { MovedChat } from "../chat/hub/screens";
import { useCompany } from "../company";
import { Modal } from "../modal";
import { NewInquiryButton } from "../screens/sales-agent/new-inquiry";
import { ViewWorkflows } from "../workflows/view-workflows";
import { RecruiterHome } from "../screens/recruiter/home";
import { domains } from "./domains";

const ChooseApplication = lazy(() => import("./application").then((m) => ({ default: m.ChooseApplication })));
type Released = Exclude<Agent, "prospector">;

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
  const thread = params.get("thread");
  const root = linkTo(agent)!;
  const records = params.get("work") === "records" && agent !== "recruiter";
  // Existing bookmarks with a filter or an overview anchor still land on the operational screen.
  const anchor = useSyncExternalStore(
    watchAnchor,
    () => !!window.location.hash,
    () => false,
  );
  if (thread) return <MovedChat thread={thread} back={root} />;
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
function AskBox({ agent, name, waiting, blocked }: { agent: Released; name: string; waiting: boolean; blocked: string | null }) {
  const { hrefFor } = useChat();
  if (blocked) return <p className="rounded-2xl border border-(--glass-line) bg-card px-4 py-3.5 text-left text-sm text-muted-foreground">{blocked} You can still read earlier conversations in Chat.</p>;
  return (
    <Link href={hrefFor({ to: agent })} data-ask-agent={agent} className="group flex min-h-14 w-full items-center gap-3 rounded-[1.375rem] border border-(--glass-line) bg-card py-2 pr-2 pl-4 text-left shadow-(--glass-lift) hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-brand-500">
      <ChatIcon className="size-[18px] shrink-0 text-brand-600" aria-hidden />
      <span className="min-w-0 flex-1 text-base text-muted-foreground group-hover:text-strong">{waiting ? `Finish your message to ${name}` : `Message ${name}`}</span>
      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-state-selected text-state-selected-ink" aria-hidden>
        <ArrowUp className="size-[18px] rotate-45" />
      </span>
    </Link>
  );
}

function Desk({ agent, root, records }: { records: boolean; agent: Released; root: string }) {
  const { companyId, role } = useCompany();
  const online = useOnline();
  const router = useRouter();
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
  const Domain = agent === "recruiter" ? null : domains[agent];
  const composer = <AskBox agent={agent} name={info.name} waiting={drafts.waiting(`new:${agent}`)} blocked={info.available ? null : info.why} />;
  const props = { agent, activity: info.activity, composer, ask, create: () => setChoosing(true), operations };
  // Sales, Marketing, Retention and Recruiter open on their own headline (screens/sales-agent/home.tsx, marketing/home.tsx, screens/retention/home.tsx, screens/recruiter/home.tsx), with the same status and buttons beside it.
  const ownHome = agent === "recruiter" || (!records && (agent === "sales" || agent === "marketing" || agent === "retention"));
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
      <Button size="sm" variant="ghost" aria-label={info.unread ? "Conversations, something new" : "Conversations"} title="Conversations" render={<Link href={chatLink({ kind: "history", to: agent })} />}>
        <HistoryIcon aria-hidden />
        <span className="hidden sm:inline">Conversations</span>
        {info.unread && <span className="text-xs text-brand-300">New</span>}
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="Agent controls" title="Agent controls" render={<Link href={controlsHref(root)} />}>
        <Settings2 aria-hidden />
      </Button>
    </>
  );
  return (
    <div className="@container/desk min-w-0">
      {ownHome ? null : records ? (
        <header className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
          <Link className="flex items-center gap-2 font-semibold tracking-tight text-strong" href={root} aria-label={info.name + " briefing"}>
            <ArrowLeft aria-hidden className="size-4" />
            <AgentOrb agent={agent} activity={info.activity} size="sm" />
            {info.name}
          </Link>
          {state}
          <div className="ml-auto flex items-center gap-1">{controls}</div>
        </header>
      ) : (
        <AgentProfileHeader agent={agent} title={info.name} heading="p" lead={info.responsibility} status={state} actions={controls}>
          <AgentFacts agent={agent} />
        </AgentProfileHeader>
      )}
      {!online && (
        <p role="status" className="p-2 text-sm">
          Offline. What you see may be out of date.
        </p>
      )}
      {/* On Recruiter's own page, asking first is a choice the Owner made, not a problem: the word beside its name is enough. */}
      {info.why || (readiness && readiness.status !== "ready" && !(agent === "recruiter" && readiness.status === "limited")) ? (
        <p role="status" className="mt-2 rounded-lg bg-warning/10 p-3 text-sm">
          {info.why || readiness?.headline}{" "}
          <Link className="underline" href={controlsHref(root)}>
            Review controls
          </Link>
        </p>
      ) : null}
      {records && Domain ? (
        <div className="mx-auto grid max-w-4xl gap-4 pt-4 [overflow-wrap:anywhere]">
          {composer}
          <Domain {...props} preview />
        </div>
      ) : Domain ? (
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
        <RecruiterHome state={state} unread={info.unread} create={props.create} operations={operations} />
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

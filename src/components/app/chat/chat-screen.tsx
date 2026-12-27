"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { useChat } from "@/components/app/chat/chat-context";
import { SessionActions, SessionSwitcher, StateBadge, type SessionRow } from "@/components/app/chat/sessions";
import { ChatThread } from "@/components/app/chat/thread";
import { DocumentWorkspace } from "@/components/app/chat/workspace";
import { PlanWorkspace } from "@/components/app/plans/plan-workspace";
import { useCompany } from "@/components/app/company";
import { Brain, Plus, Search } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

/** Where company knowledge lives now: Chat reads only approved entries, and what it is taught waits for approval there. */
function CompanyKnowledge() {
  const { companyId } = useCompany();
  const workspace = useQuery(api.knowledgeBase.workspace, { companyId });
  if (!workspace) return null;
  return (
    <section aria-label="Company knowledge" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-strong">
          <Brain className="size-4 text-brand-500 dark:text-brand-300" aria-hidden /> Company knowledge
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Chat answers from approved entries and cites them. Say &ldquo;remember this for the company&rdquo; to draft a new one; it is used once an Owner or Manager approves it.
          {workspace.started ? ` ${workspace.approved} approved${workspace.needsReview ? `, ${workspace.needsReview} waiting for review` : ""}.` : ""}
        </p>
      </div>
      <Link href="/app/knowledge" className="shrink-0 text-sm font-medium text-brand-600 hover:underline">
        Open Company knowledge
      </Link>
    </section>
  );
}

function Header({ conversationId }: { conversationId: string | null }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const thread = useQuery(api.chat.thread, conversationId ? { companyId, conversationId } : "skip");
  const row: SessionRow | null = thread ? (thread.conversation as SessionRow) : null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
      <div className="min-w-0 basis-full xl:basis-0 xl:flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="min-w-0 truncate font-heading text-xl tracking-tight text-strong">{row ? row.title : "Chat"}</h1>
          {row && row.state !== "idle" ? <StateBadge state={row.state} /> : null}
          {row?.shelf === "archived" ? <span className="rounded-full border border-border px-1.5 py-0.5 text-2xs font-semibold text-muted-foreground">Archived</span> : null}
        </div>
      </div>
      <div className="ml-auto flex w-full items-center gap-2 sm:w-auto">
        <div className="min-w-0 flex-1 sm:w-44 sm:flex-none">
          <SessionSwitcher label="Chats" current={conversationId} onPick={(id) => router.push(`/app/chat/${id}`)} onNew={() => router.push("/app/chat")} />
        </div>
        <Link href="/app/chats" aria-label="Search all chats" className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          <Search className="size-4" aria-hidden />
        </Link>
        {conversationId ? (
          <Button variant="outline" onClick={() => router.push("/app/chat")} aria-label="New chat">
            <Plus className="size-4" aria-hidden />
            <span className="hidden sm:inline">New chat</span>
          </Button>
        ) : null}
        {row ? <SessionActions row={row} onDeleted={() => router.push("/app/chat")} /> : null}
      </div>
    </div>
  );
}

/**
 * The full conversation workspace. The open chat is shared with the side panel, so expanding the panel
 * lands here on the same conversation, and a draft opens in a column beside it (full screen on a phone).
 */
export function ChatScreen({ conversationId }: { conversationId: string | null }) {
  const router = useRouter();
  const { setConversationId, artifactId, openArtifact, planId, openPlan } = useChat();
  const side = Boolean(artifactId || planId);
  useEffect(() => {
    if (conversationId) setConversationId(conversationId);
  }, [conversationId, setConversationId]);

  return (
        // The conversation fills the page down to its bottom edge (cancelling the room the shell keeps there), so the composer sits at the bottom.
    <div className={cn("-mb-[calc(var(--app-dock-clearance)+var(--app-bottom-bar))] grid min-h-[calc(100dvh-var(--app-chrome-height)-1.5rem)] gap-0", side ? "@4xl/main:grid-cols-[minmax(0,1fr)_minmax(24rem,34rem)] @4xl/main:gap-5" : "")}>
      <div className="mx-auto flex w-full max-w-[47.5rem] min-w-0 flex-col">
        <Header conversationId={conversationId} />
        <ChatThread
          conversationId={conversationId}
          autoFocus
          onStarted={(id) => {
            setConversationId(id);
            router.push(`/app/chat/${id}`);
          }}
        />
        {conversationId ? null : (
          <div className="pb-6">
            <CompanyKnowledge />
          </div>
        )}
      </div>
      {side ? (
        // Beside the conversation on a wide screen; a full-screen sheet on a phone, closed with its own button.
        <div className="fixed inset-0 z-modal flex flex-col @4xl/main:sticky @4xl/main:top-app-sticky @4xl/main:z-auto @4xl/main:h-[calc(100dvh-var(--app-sticky-top)-var(--app-sticky-gap))] @4xl/main:overflow-hidden @4xl/main:rounded-2xl @4xl/main:border @4xl/main:border-border">
          {planId ? <PlanWorkspace planId={planId} onClose={() => openPlan(null)} /> : <DocumentWorkspace artifactId={artifactId!} onClose={() => openArtifact(null)} />}
        </div>
      ) : null}
    </div>
  );
}

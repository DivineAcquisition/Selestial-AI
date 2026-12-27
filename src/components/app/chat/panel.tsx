"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { ChatBoundary } from "@/components/app/chat/boundary";
import { useChat } from "@/components/app/chat/chat-context";
import { DocumentWorkspace } from "@/components/app/chat/workspace";
import { useOptionalCompany } from "@/components/app/company";
import { PlanWorkspace } from "@/components/app/plans/plan-workspace";
import { LogoCircle } from "@/components/brand/logo";
import { isChatPath } from "@/lib/app/chat/links";

/** "Selestial AI" in the app header: the way into Chat from any page, about that page. Chat itself doesn't show it. */
export function AskButton() {
  const { hrefFor, page, drafts } = useChat();
  const pathname = usePathname();
  const limited = useOptionalCompany()?.limited;
  if (limited || isChatPath(pathname)) return null;
  return (
    <Link
      href={hrefFor()}
      onClick={() => page && drafts.pages.set(page.path, page.label)}
      // On a phone the words are hidden, so the link is named for screen readers either way.
      aria-label="Ask Selestial AI"
      className="glass-control inline-flex h-9 items-center gap-1.5 px-2.5 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500 sm:pr-3"
    >
      <LogoCircle className="size-5" />
      <span className="hidden sm:inline">Selestial AI</span>
    </Link>
  );
}

/**
 * A document or a plan opened from a tool that keeps its own conversation beside it (the service, workflow and campaign
 * editors, hiring setup). In Chat itself they open in Chat's side column (hub/frame.tsx).
 */
export function ChatSheets() {
  const { artifactId, openArtifact, planId, openPlan } = useChat();
  const pathname = usePathname();
  if (!(artifactId || planId) || isChatPath(pathname)) return null;
  return (
    <div className="fixed inset-0 z-modal flex sm:inset-y-0 sm:right-0 sm:left-auto sm:w-[min(36rem,100vw)] sm:border-l sm:border-border sm:shadow-2xl">
      <div className="flex min-h-0 w-full flex-col">
        <ChatBoundary compact>{planId ? <PlanWorkspace planId={planId} onClose={() => openPlan(null)} /> : <DocumentWorkspace artifactId={artifactId!} onClose={() => openArtifact(null)} />}</ChatBoundary>
      </div>
    </div>
  );
}

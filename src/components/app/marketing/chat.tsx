"use client";

/**
 * Marketing's own chat, in a panel over the Overview or beside one campaign. It is a real conversation (it is also
 * in Chat's history), it can use Marketing's tools only, and what it builds is saved as real campaigns and versions
 * the person sees and edits on the page. It never launches, posts or spends: those tools do not exist.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { ChatBoundary } from "@/components/app/chat/boundary";
import { Composer, type Outgoing } from "@/components/app/chat/composer";
import { ConversationBody } from "@/components/app/chat/thread";
import { useCompany } from "@/components/app/company";
import { FormError, messageOf } from "@/components/app/form";
import { Plus, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { useRetryKey } from "@/lib/app/retry-key";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useStoredValue } from "./shared";

const keyFor = (companyId: string, campaignId: string | undefined) => `selestial:marketing-chat:${companyId}:${campaignId ?? "overview"}`;

const STARTERS_OVERVIEW = ["What should I market next, based on my schedule?", "Build a campaign to fill open dates next week", "Plan next month's posts for Facebook and Instagram"];
const STARTERS_CAMPAIGN = ["Draft the stages I haven't written", "Make the offer stronger without going past my discount limit", "What's missing before I can approve this?"];

export function MarketingChat({ open, onClose, campaignId, campaignName }: { open: boolean; onClose: () => void; campaignId?: Id<"marketingCampaigns">; campaignName?: string }) {
  const { companyId } = useCompany();
  // The last Marketing conversation on this page comes back when the panel opens again.
  const [conversationId, remember] = useStoredValue(keyFor(companyId, campaignId));

  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup side="right" className="flex max-w-lg flex-col bg-card">
        <header className="flex items-center gap-3 border-b border-border px-4 py-3">
          <AgentAvatar agent="marketing" size="sm" />
          <div className="min-w-0 flex-1">
            <SheetTitle className="text-sm font-semibold text-strong">Ask Marketing</SheetTitle>
            <p className="truncate text-xs text-muted-foreground">{campaignName ? `About ${campaignName}` : "Plans and drafts from your records. You launch it."}</p>
          </div>
          {conversationId ? (
            <Button size="xs" variant="ghost" onClick={() => remember(null)}>
              <Plus className="size-3.5" aria-hidden /> New
            </Button>
          ) : null}
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
            <X className="size-4" aria-hidden />
          </Button>
        </header>
        {/* A conversation deleted from Chat can't be read: the boundary says so, and New starts another. */}
        <ChatBoundary key={conversationId ?? "new"} compact>
          <Conversation conversationId={conversationId} campaignId={campaignId} onStarted={remember} />
        </ChatBoundary>
      </SheetPopup>
    </Sheet>
  );
}

function Conversation({ conversationId, campaignId, onStarted }: { conversationId: string | null; campaignId?: Id<"marketingCampaigns">; onStarted: (id: string) => void }) {
  const { companyId } = useCompany();
  const send = useMutation(api.chat.send);
  const stop = useMutation(api.chat.stop);
  // The same message tried again after an error keeps its key, so it is answered once (audit finding 06).
  const sendKey = useRetryKey("marketing-chat");
  const [error, setError] = useState<string | null>(null);
  const thread = useQuery(api.chat.thread, conversationId ? { companyId, conversationId } : "skip");
  const live = thread?.run?.status === "running" || thread?.run?.status === "queued";

  const submit = async (text: string, files: { storageId: string; name: string }[] = []) => {
    setError(null);
    try {
      const result = await send({
        companyId,
        conversationId: conversationId ?? undefined,
        text,
        clientKey: sendKey.key(JSON.stringify([conversationId, text, files.map((file) => file.storageId)])),
        origin: { kind: "marketing", ...(campaignId ? { campaignId } : {}) },
        page: typeof window === "undefined" ? undefined : window.location.pathname,
        attachments: files.map((file) => ({ storageId: file.storageId as Id<"_storage">, name: file.name })),
      });
      sendKey.done();
      onStarted(result.conversationId as string);
    } catch (caught) {
      setError(messageOf(caught));
      throw caught;
    }
  };

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" role="log" aria-label="Conversation with Marketing">
        {conversationId ? (
          <ConversationBody conversationId={conversationId} compact onChoice={(text) => void submit(text).catch(() => undefined)} />
        ) : (
          <div className="grid gap-3">
            <p className="text-sm text-strong">Tell Marketing what you want more of. It reads your schedule, services, areas and reviews first, asks what it can&apos;t find, and saves what it builds as a campaign you can edit.</p>
            <div className="grid gap-2" role="group" aria-label="Ways to start">
              {(campaignId ? STARTERS_CAMPAIGN : STARTERS_OVERVIEW).map((text) => (
                <button key={text} type="button" onClick={() => void submit(text).catch(() => undefined)} className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-left text-sm text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="grid gap-1.5 border-t border-border px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <FormError message={error} />
        <Composer
          compact
          working={live}
          stopping={Boolean(thread?.run?.stopping)}
          placeholder={campaignId ? "Ask about this campaign, or ask for a change…" : "What should Marketing work on?"}
          onSend={(outgoing: Outgoing) => submit(outgoing.text, outgoing.files)}
          onStop={() => (conversationId ? stop({ companyId, conversationId }).then(() => undefined) : Promise.resolve())}
        />
        <p className="px-1 text-[11px] text-muted-foreground">Each answer uses one credit; a draft says its cost before it runs. Marketing never launches, posts or spends.</p>
      </div>
    </>
  );
}

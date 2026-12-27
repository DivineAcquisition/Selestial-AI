"use client";

/** Pin, rename, archive and delete one conversation, whichever kind it is. Each goes to that kind's own server function. */
import { Menu } from "@base-ui/react/menu";
import { useMutation } from "convex/react";
import { useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { ArchiveIcon, EllipsisVertical, PenLine, PinIcon, Trash2, UnpinIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { overlayCollisionPadding } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { HistoryAction } from "../../../../../convex/chatHistory";
import type { Id } from "../../../../../convex/_generated/dataModel";

export type Subject = { source: "general" | "agent" | "updates"; id: string; title: string; pinned: boolean; shelf: "active" | "archived"; actions: readonly HistoryAction[] };

export function usePin(subject: Subject | null) {
  const { companyId } = useCompany();
  const general = useMutation(api.chat.setPinned);
  const agent = useMutation(api.agentChat.setPinned);
  return async () => {
    if (!subject) return;
    if (subject.source === "general") await general({ companyId, conversationId: subject.id, pinned: !subject.pinned });
    else await agent({ companyId, threadId: subject.id as Id<"agentThreads">, pinned: !subject.pinned });
  };
}

const item = "flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm text-strong outline-none data-[highlighted]:bg-state-hover pointer-coarse:min-h-11";

export function ConversationMenu({ subject, onGone, className }: { subject: Subject; /** It was deleted or archived: the open conversation is no longer there. */ onGone?: () => void; className?: string }) {
  const { companyId } = useCompany();
  const [asking, setAsking] = useState<"rename" | "delete" | null>(null);
  const [title, setTitle] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const pin = usePin(subject);
  const renameGeneral = useMutation(api.chat.rename);
  const renameAgent = useMutation(api.agentChat.rename);
  const archive = useMutation(api.chat.setArchived);
  const removeGeneral = useMutation(api.chat.remove);
  const removeAgent = useMutation(api.agentChat.remove);
  const { busy, error, run } = useRun();
  const may = (action: HistoryAction) => subject.actions.includes(action);
  const threadId = subject.id as Id<"agentThreads">;
  if (!["rename", "pin", "archive", "delete"].some((action) => may(action as HistoryAction))) return null;
  return (
    <>
      <Menu.Root>
        <Menu.Trigger ref={trigger} aria-label={`Options for ${subject.title}`} className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-state-hover hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:size-11", className)}>
          <EllipsisVertical className="size-4" aria-hidden />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner side="bottom" align="end" sideOffset={4} collisionPadding={overlayCollisionPadding()} className="z-popover">
            <Menu.Popup className="w-52 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg shadow-black/10 outline-none">
              {may("pin") ? (
                <Menu.Item className={item} onClick={() => void run(pin)}>
                  {subject.pinned ? <UnpinIcon className="size-4 text-muted-foreground" aria-hidden /> : <PinIcon className="size-4 text-muted-foreground" aria-hidden />}
                  {subject.pinned ? "Unpin" : "Pin"}
                </Menu.Item>
              ) : null}
              {may("rename") ? (
                <Menu.Item
                  className={item}
                  onClick={() => {
                    setTitle(subject.title);
                    setAsking("rename");
                  }}
                >
                  <PenLine className="size-4 text-muted-foreground" aria-hidden /> Rename
                </Menu.Item>
              ) : null}
              {may("archive") ? (
                <Menu.Item
                  className={item}
                  onClick={() =>
                    void run(async () => {
                      await archive({ companyId, conversationId: subject.id, archived: subject.shelf !== "archived" });
                      if (subject.shelf !== "archived") onGone?.();
                    })
                  }
                >
                  <ArchiveIcon className="size-4 text-muted-foreground" aria-hidden /> {subject.shelf === "archived" ? "Move back to Chat" : "Archive"}
                </Menu.Item>
              ) : null}
              {may("delete") ? (
                <Menu.Item className={cn(item, "text-destructive-foreground")} onClick={() => setAsking("delete")}>
                  <Trash2 className="size-4" aria-hidden /> Delete
                </Menu.Item>
              ) : null}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      {error && !asking ? (
        <p role="alert" className="absolute top-full right-0 z-popover mt-1 w-64 rounded-lg border border-destructive/30 bg-card p-2 text-xs text-destructive-foreground shadow-lg">
          {error}
        </p>
      ) : null}
      <Modal open={asking === "rename"} onClose={() => setAsking(null)} title="Rename conversation" description="Only you see this name." returnFocus={trigger}>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              if (subject.source === "general") await renameGeneral({ companyId, conversationId: subject.id, title });
              else await renameAgent({ companyId, threadId, title });
              setAsking(null);
            });
          }}
        >
          <label className="grid gap-1.5 text-sm font-medium text-strong">
            Topic
            <input autoFocus value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} className="h-11 rounded-lg border border-field bg-(--field-bg) px-3 text-base font-normal text-strong outline-none focus-visible:border-brand-500 focus-visible:outline-2 focus-visible:outline-brand-500 sm:text-sm" />
          </label>
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAsking(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy} disabled={!title.trim()}>
              Save
            </Button>
          </div>
        </form>
      </Modal>
      <Modal open={asking === "delete"} onClose={() => setAsking(null)} title="Delete this conversation?" description={`“${subject.title}” and its messages are removed for good.`} returnFocus={trigger}>
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">
            {subject.source === "general" ? "Drafts it saved, and the record of what it did, stay." : "If the agent is still working on it, that stops, and anything it asked you to approve is withdrawn. The record of what it already did stays."}
          </p>
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAsking(null)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              loading={busy}
              onClick={() =>
                void run(async () => {
                  if (subject.source === "general") await removeGeneral({ companyId, conversationId: subject.id });
                  else await removeAgent({ companyId, threadId });
                  setAsking(null);
                  onGone?.();
                })
              }
            >
              Delete
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

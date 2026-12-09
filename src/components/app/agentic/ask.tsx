"use client";

import { useContext } from "react";

import { ChatContextValue } from "@/components/app/chat/chat-context";
import { Sparkles } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * "Ask Selestial" beside a business object. It opens a new chat in the side panel, with the page and any
 * records the page offers as context, and `prompt` waiting in the composer for the person to edit and send.
 * Nothing is sent by clicking it. Outside the workspace (a test, a public page) it renders nothing.
 */
export function AskAbout({ prompt, label = "Ask Selestial AI", className, variant = "button" }: { prompt: string; label?: string; className?: string; variant?: "button" | "link" }) {
  const chat = useContext(ChatContextValue);
  if (!chat) return null;
  return (
    <button
      type="button"
      onClick={() => chat.ask(prompt)}
      className={cn(
        variant === "link"
          ? "inline-flex items-center gap-1 text-xs font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
          : "inline-flex h-9 items-center gap-1.5 rounded-lg border border-brand-500/30 bg-gradient-to-b from-brand-500/10 to-transparent px-3 text-sm font-medium text-strong hover:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500",
        className,
      )}
    >
      <Sparkles className="size-4 text-brand-300" aria-hidden />
      {label}
    </button>
  );
}

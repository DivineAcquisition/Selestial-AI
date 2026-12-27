"use client";

import { useContext } from "react";

import { ChatContextValue } from "@/components/app/chat/chat-context";
import { Sparkles } from "@/components/icons";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

/**
 * "Ask Selestial" beside a business object. It opens a new conversation in Chat, with the page and any records the page
 * offers as context, and `prompt` waiting in the message box for the person to edit and send.
 * Nothing is sent by clicking it. Outside the workspace (a test, a public page) it renders nothing. As a button it
 * is the design system's ai variant: the height of the page's other actions, never competing with the primary.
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
          : buttonVariants({ variant: "ai" }),
        className,
      )}
    >
      <Sparkles className="size-4 text-brand-300" aria-hidden />
      {label}
    </button>
  );
}

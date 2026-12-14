"use client";

/**
 * The one save indicator beside a form's header (section 26). It shows the form's own save state in four words a
 * person reads at a glance: Saving…, Saved, Waiting for connection, Changes need attention. Unsaved edits read as
 * "Unsaved changes" until the form saves them.
 *
 * "Waiting for connection" replaces Saving… and Unsaved changes while the browser is offline, because nothing can
 * save until it is back; the edits stay on screen. Nothing here moves on its own: every state is the form's.
 */
import { AlertTriangle, Check, Loader2, WifiOff } from "@/components/icons";
import { useOnline } from "@/lib/app/use-online";
import { cn } from "@/lib/utils";

export type SaveIndicatorState = "saving" | "saved" | "unsaved" | "attention";

export const SAVE_WORDS = {
  saving: "Saving…",
  saved: "Saved",
  unsaved: "Unsaved changes",
  offline: "Waiting for connection",
  attention: "Changes need attention",
} as const;

/** What the indicator says, for a state and whether the browser is online. Pure, for tests. */
export function saveLook(state: SaveIndicatorState, online: boolean): { words: string; tone: "quiet" | "busy" | "waiting" | "attention" } {
  if (!online && (state === "saving" || state === "unsaved")) return { words: SAVE_WORDS.offline, tone: "waiting" };
  if (state === "saving") return { words: SAVE_WORDS.saving, tone: "busy" };
  if (state === "unsaved") return { words: SAVE_WORDS.unsaved, tone: "busy" };
  if (state === "attention") return { words: SAVE_WORDS.attention, tone: "attention" };
  return { words: SAVE_WORDS.saved, tone: "quiet" };
}

export function SaveIndicator({
  state,
  saved,
  detail,
  className,
}: {
  state: SaveIndicatorState;
  /** The saved words when there is more to say, such as when and by whom ("Saved 2:14 PM · Dana"). */
  saved?: string;
  /** A short reason after "Changes need attention", already in words a person can read (messageOf). */
  detail?: string | null;
  className?: string;
}) {
  const online = useOnline();
  const look = saveLook(state, online);
  const words = look.tone === "quiet" && saved ? saved : look.words;
  const Icon = look.tone === "attention" ? AlertTriangle : look.tone === "waiting" ? WifiOff : look.tone === "busy" && state === "saving" ? Loader2 : look.tone === "quiet" ? Check : null;
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn(
        "inline-flex max-w-full min-w-0 items-center gap-1 text-xs",
        look.tone === "attention" ? "text-destructive-foreground" : look.tone === "waiting" ? "text-warning-foreground" : look.tone === "busy" ? "text-strong" : "text-muted-foreground",
        className,
      )}
    >
      {Icon ? <Icon className={cn("size-3 shrink-0", state === "saving" && online && "animate-spin motion-reduce:animate-none")} aria-hidden /> : null}
      <span className="truncate">
        {words}
        {look.tone === "attention" && detail ? `: ${detail}` : ""}
      </span>
    </span>
  );
}

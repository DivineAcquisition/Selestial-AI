"use client";

/**
 * An integration that needs someone to act (section 26): the provider's mark, where the connection stands, a short
 * explanation, what is paused until it is fixed, and the one action that fixes it. The words come from the server's
 * health notice (convex/lib/integrationHealth.ts); the action is the screen's own connect or reconnect control.
 */
import type { ReactNode } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { PauseCircleIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export function IntegrationRecoveryCard({
  id,
  name,
  status,
  explanation,
  affected,
  action,
  className,
}: {
  /** The integration's id, for its mark. */
  id: string;
  name: string;
  /** Where the connection stands, in words ("Gmail needs reconnecting"). */
  status: string;
  explanation: string;
  /** What waits until it is fixed ("Inbox monitoring"). */
  affected: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={`${name}: ${status}`} className={cn("grid gap-2.5 rounded-xl border border-[#6838ef]/25 bg-[#eee8ff] p-3.5 dark:bg-brand-500/10", className)}>
      <div className="flex items-center gap-2.5">
        <IntegrationMark id={id} size="sm" />
        <p role="status" className="min-w-0 flex-1 text-sm font-medium text-strong">
          {status}
        </p>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{explanation}</p>
      <p className="flex items-center gap-1.5 text-xs text-strong">
        <PauseCircleIcon className="size-3.5 shrink-0 text-[#5126c7] dark:text-brand-300" aria-hidden />
        <span>
          <span className="font-medium">Paused:</span> {affected}
        </span>
      </p>
      {action ? <div className="border-t border-[#6838ef]/15 pt-2.5">{action}</div> : null}
    </section>
  );
}

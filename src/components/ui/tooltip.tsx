"use client";

import { Tooltip as Base } from "@base-ui/react/tooltip";

import { overlayCollisionPadding } from "@/components/ui/selection/tokens";

/** Tooltips close to each other share one wait: after the first, the next one opens at once. */
export function TooltipProvider({ children }: { children: React.ReactNode }) {
  return <Base.Provider delay={250}>{children}</Base.Provider>;
}

/**
 * A few words beside a control, on hover and on keyboard focus. It repeats what the control's own accessible name
 * says, for people who see only an icon. Nothing may be said here alone: a touch screen never shows it.
 */
export function Tooltip({ label, side = "right", offset = 8, children }: { label: React.ReactNode; side?: "top" | "right" | "bottom" | "left"; offset?: number; children: React.ReactElement }) {
  return (
    <Base.Root>
      <Base.Trigger render={children} />
      <Base.Portal>
        <Base.Positioner side={side} sideOffset={offset} collisionPadding={overlayCollisionPadding()} className="z-popover">
          <Base.Popup className="max-w-64 rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs font-medium text-strong shadow-lg shadow-black/10 transition-opacity duration-(--duration-fast) data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 motion-reduce:transition-none">{label}</Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

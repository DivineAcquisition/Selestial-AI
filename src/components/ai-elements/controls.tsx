"use client";

/**
 * Adapted from AI Elements' Controls (Apache-2.0, see ./LICENSE and ./README.md). React Flow's full theme is
 * not loaded, so the buttons are sized and coloured here, with a visible focus ring.
 */
import { Controls as ControlsPrimitive } from "@xyflow/react";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

export type ControlsProps = ComponentProps<typeof ControlsPrimitive>;

export const Controls = ({ className, ...props }: ControlsProps) => (
  <ControlsPrimitive
    className={cn(
      "flex gap-px overflow-hidden rounded-lg border border-border bg-card p-1 text-strong",
      "[&>button]:flex [&>button]:size-8 [&>button]:items-center [&>button]:justify-center [&>button]:rounded-md [&>button]:bg-transparent [&>button]:hover:bg-muted",
      "[&>button]:focus-visible:outline-2 [&>button]:focus-visible:outline-brand-500 [&_svg]:size-3.5 [&_svg]:fill-current",
      className,
    )}
    {...props}
  />
);

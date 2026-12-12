"use client";

/**
 * Adapted from AI Elements' Node (Apache-2.0, see ./LICENSE and ./README.md): a step drawn as our Card, with
 * its connections at the top (in) and bottom (out) so a workflow reads downwards.
 */
import { Handle, Position } from "@xyflow/react";
import type { ComponentProps } from "react";

import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardPanel, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export type NodeProps = ComponentProps<typeof Card> & {
  handles: {
    target: boolean;
    source: boolean;
  };
};

/** The handles only anchor the connections; nobody drags them, so they are not drawn. */
const HANDLE = "pointer-events-none !size-1 !min-w-0 !border-0 !bg-transparent";

export const Node = ({ handles, className, children, ...props }: NodeProps) => (
  <Card className={cn("node-container relative size-full gap-0 rounded-xl p-0", className)} {...props}>
    {handles.target ? <Handle position={Position.Top} type="target" isConnectable={false} className={HANDLE} /> : null}
    {handles.source ? <Handle position={Position.Bottom} type="source" isConnectable={false} className={HANDLE} /> : null}
    {children}
  </Card>
);

export type NodeHeaderProps = ComponentProps<typeof CardHeader>;

export const NodeHeader = ({ className, ...props }: NodeHeaderProps) => <CardHeader className={cn("gap-0.5 p-3", className)} {...props} />;

export type NodeTitleProps = ComponentProps<typeof CardTitle>;

export const NodeTitle = ({ className, ...props }: NodeTitleProps) => <CardTitle className={cn("text-sm leading-snug font-semibold text-strong", className)} {...props} />;

export type NodeDescriptionProps = ComponentProps<typeof CardDescription>;

export const NodeDescription = ({ className, ...props }: NodeDescriptionProps) => <CardDescription className={cn("text-xs", className)} {...props} />;

export type NodeActionProps = ComponentProps<typeof CardAction>;

export const NodeAction = (props: NodeActionProps) => <CardAction {...props} />;

export type NodeContentProps = ComponentProps<typeof CardPanel>;

export const NodeContent = ({ className, ...props }: NodeContentProps) => <CardPanel className={cn("p-3", className)} {...props} />;

export type NodeFooterProps = ComponentProps<typeof CardFooter>;

export const NodeFooter = ({ className, ...props }: NodeFooterProps) => <CardFooter className={cn("rounded-b-xl border-t bg-muted/40 p-3", className)} {...props} />;

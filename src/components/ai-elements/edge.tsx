"use client";

/**
 * Adapted from AI Elements' Edge (Apache-2.0, see ./LICENSE and ./README.md).
 *
 * - `Animated` is AI Elements' moving edge, turned to run top to bottom. The moving dot is hidden for people who
 *   ask for reduced motion. It is for showing the path a live run is on.
 * - `Outcome` is ours: it follows the route the layout worked out (so a "try the next cleaner" loop goes around
 *   the steps instead of through them) and carries the outcome's words as its label.
 */
import type { EdgeProps, InternalNode, Node } from "@xyflow/react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, Position, useInternalNode } from "@xyflow/react";

import type { Point } from "@/lib/app/workflow-graph";
import { cn } from "@/lib/utils";

const getHandleCoordsByPosition = (node: InternalNode<Node>, handlePosition: Position) => {
  // Top is where a step is entered, bottom where it is left.
  const handleType = handlePosition === Position.Top ? "target" : "source";
  const handle = node.internals.handleBounds?.[handleType]?.find((h) => h.position === handlePosition);
  if (!handle) return [0, 0] as const;

  let offsetX = handle.width / 2;
  let offsetY = handle.height / 2;
  // The handle's origin is its top-left corner; move to the edge it sits on so the marker stays visible.
  switch (handlePosition) {
    case Position.Left:
      offsetX = 0;
      break;
    case Position.Right:
      offsetX = handle.width;
      break;
    case Position.Top:
      offsetY = 0;
      break;
    case Position.Bottom:
      offsetY = handle.height;
      break;
    default:
      throw new Error(`Invalid handle position: ${handlePosition}`);
  }
  return [node.internals.positionAbsolute.x + handle.x + offsetX, node.internals.positionAbsolute.y + handle.y + offsetY] as const;
};

const Animated = ({ id, source, target, markerEnd, style }: EdgeProps) => {
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  if (!(sourceNode && targetNode)) return null;

  const [sx, sy] = getHandleCoordsByPosition(sourceNode, Position.Bottom);
  const [tx, ty] = getHandleCoordsByPosition(targetNode, Position.Top);
  const [edgePath] = getBezierPath({ sourcePosition: Position.Bottom, sourceX: sx, sourceY: sy, targetPosition: Position.Top, targetX: tx, targetY: ty });

  return (
    <>
      <BaseEdge id={id} markerEnd={markerEnd} path={edgePath} style={style} />
      <circle fill="var(--brand)" r="4" className="motion-reduce:hidden">
        <animateMotion dur="2s" path={edgePath} repeatCount="indefinite" />
      </circle>
    </>
  );
};

/** What an outcome edge carries: the route from the layout, the outcome's words, and whether it is lit. */
export type OutcomeEdgeData = { points?: readonly Point[]; label?: { text: string; x: number; y: number }; lit?: boolean };

/** A path through the layout's points, with the corners rounded. */
export function routedPath(points: readonly Point[]): string {
  if (points.length < 2) return "";
  const [first] = points;
  const last = points[points.length - 1];
  let path = `M ${first.x},${first.y}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const point = points[index];
    const next = points[index + 1];
    path += ` Q ${point.x},${point.y} ${(point.x + next.x) / 2},${(point.y + next.y) / 2}`;
  }
  return `${path} L ${last.x},${last.y}`;
}

const Outcome = ({ id, data, markerEnd, sourceX, sourceY, targetX, targetY }: EdgeProps) => {
  const edge = (data ?? {}) as OutcomeEdgeData;
  const path =
    edge.points && edge.points.length > 1
      ? routedPath(edge.points)
      : getSmoothStepPath({ sourceX, sourceY, sourcePosition: Position.Bottom, targetX, targetY, targetPosition: Position.Top })[0];
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{ stroke: edge.lit ? "var(--brand)" : "color-mix(in srgb, var(--muted-foreground) 70%, transparent)", strokeWidth: edge.lit ? 2 : 1.5 }}
      />
      {edge.label ? (
        <EdgeLabelRenderer>
          <div
            className={cn(
              "nodrag nopan pointer-events-none absolute max-w-40 rounded-full border bg-card px-2 py-0.5 text-center text-[11px] leading-tight",
              edge.lit ? "border-brand-500/50 font-medium text-strong" : "border-border text-muted-foreground",
            )}
            style={{ transform: `translate(-50%, -50%) translate(${edge.label.x}px, ${edge.label.y}px)` }}
          >
            {edge.label.text}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
};

export const Edge = {
  Animated,
  Outcome,
};

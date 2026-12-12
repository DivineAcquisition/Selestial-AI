"use client";

/**
 * Adapted from AI Elements' Canvas (Apache-2.0, see ./LICENSE and ./README.md): React Flow with our defaults.
 * The canvas sits inside a scrolling page, so the wheel scrolls the page; zoom is the controls, a pinch, or
 * Ctrl with the wheel. Nothing on it can be deleted from the keyboard.
 */
import type { Edge, Node, ReactFlowProps } from "@xyflow/react";
import { Background, ReactFlow } from "@xyflow/react";
import type { ReactNode } from "react";

import "@xyflow/react/dist/base.css";

type CanvasProps<N extends Node, E extends Edge> = ReactFlowProps<N, E> & {
  children?: ReactNode;
};

export const Canvas = <N extends Node = Node, E extends Edge = Edge>({ children, ...props }: CanvasProps<N, E>) => (
  <ReactFlow<N, E>
    deleteKeyCode={null}
    fitView
    panOnDrag
    panOnScroll={false}
    zoomOnScroll={false}
    zoomActivationKeyCode="Control"
    preventScrolling={false}
    zoomOnDoubleClick={false}
    {...props}
  >
    <Background bgColor="var(--sidebar)" color="var(--border)" />
    {children}
  </ReactFlow>
);

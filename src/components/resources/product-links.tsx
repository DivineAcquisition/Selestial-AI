"use client";

import type { ReactNode } from "react";

import { trackResource } from "@/lib/resources/analytics";
import type { ResourceId } from "@/lib/resources/content";

/** Counts a click on the links inside it, which are ordinary links and work without it. */
export function ProductLinks({ resource, className, children }: { resource: ResourceId; className?: string; children: ReactNode }) {
  return (
    <div
      className={className}
      onClick={(event) => {
        const href = (event.target as Element).closest("a")?.getAttribute("href");
        if (href) trackResource("resource_product_link", resource, href.startsWith("/agents/") ? "agent" : "trial");
      }}
    >
      {children}
    </div>
  );
}

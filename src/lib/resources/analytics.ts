/**
 * The four counts for the free resources (docs/website/04-resources.md, approved by the Owner on December 26, 2026). They go
 * only to tools the visitor's consent already loaded (src/components/consent/trackers.tsx); with none loaded, nothing happens.
 * Each carries which resource, and for a link which link. Never anything typed, copied or ticked.
 */
import type { ResourceId } from "./content";

export type ResourceEvent = "resource_used" | "resource_copied" | "resource_printed" | "resource_product_link";
export type ProductLink = "agent" | "trial";

type Win = Window & { va?: (...args: unknown[]) => void; gtag?: (...args: unknown[]) => void };

export function trackResource(event: ResourceEvent, resource: ResourceId, link?: ProductLink) {
  if (typeof window === "undefined") return;
  const win = window as Win;
  const data = { resource, ...(link ? { link } : {}) };
  try {
    win.va?.("event", { name: event, data });
    win.gtag?.("event", event, data);
  } catch {
    // Counting never breaks the page.
  }
}

const used = new Set<ResourceId>();

/** The first time a tool is really used in this visit: a number typed, a task ticked or a name filled in. */
export function trackResourceUsed(resource: ResourceId) {
  if (used.has(resource)) return;
  used.add(resource);
  trackResource("resource_used", resource);
}

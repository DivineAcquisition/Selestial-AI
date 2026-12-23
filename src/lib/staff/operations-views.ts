/**
 * The Staff › Operations views and their addresses (/staff/operations/<slug>). A plain module, not a client
 * component file: the server page reads this list to decide which address exists, and a constant exported from a
 * "use client" file reaches a server component as a client reference, not as the array.
 */
export const OPERATIONS_VIEWS = [
  { slug: "", label: "Overview" },
  { slug: "attention", label: "Needs attention" },
  { slug: "agents", label: "Agent work" },
  { slug: "agent-health", label: "Agent health" },
  { slug: "testing", label: "Testing Center" },
  { slug: "communications", label: "Communications" },
  { slug: "connections", label: "Connections" },
  { slug: "billing", label: "Billing" },
  { slug: "activity", label: "Activity" },
] as const;
export type OperationsView = (typeof OPERATIONS_VIEWS)[number]["slug"];

/** The view an address names, or null for one that doesn't exist (the overview lives at /staff/operations itself). */
export function operationsViewFor(slug: string): OperationsView | null {
  const found = OPERATIONS_VIEWS.find((item) => item.slug === slug && item.slug !== "");
  return found ? found.slug : null;
}

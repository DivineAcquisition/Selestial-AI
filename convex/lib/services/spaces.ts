/**
 * A focused clean: a service sold by the spaces a customer picks (a kitchen, two bedrooms) instead of the whole place.
 * The spaces are what is bought, not extras on a base, and each one brings its own tasks: the scope under its section.
 * Tasks in a section no space names ("Everywhere") are always done.
 */
import type { ScopeItem, Space, Spec } from "./spec";

export type ChosenSpace = { id: string; quantity: number };

export const spacesOf = (spec: Pick<Spec, "pricing">): readonly Space[] => (spec.pricing.method === "spaces" ? spec.pricing.spaces : []);

/** The known spaces chosen, in the service's order, each at most as many times as it is sold. */
export function chosenSpaces(spec: Pick<Spec, "pricing">, chosen: readonly ChosenSpace[] | undefined): { space: Space; quantity: number }[] {
  return spacesOf(spec).flatMap((space) => {
    const asked = chosen?.find((row) => row.id === space.id)?.quantity ?? 0;
    const quantity = Math.min(Math.max(0, Math.round(asked)), space.maxQuantity);
    return quantity > 0 ? [{ space, quantity }] : [];
  });
}

const same = (a: string | undefined, b: string | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** Whether a task under this section is part of what was chosen. Every task of a service that isn't sold by the space is. */
export function inChosenSpaces(spec: Pick<Spec, "pricing">, chosen: readonly ChosenSpace[] | undefined, section: string | undefined): boolean {
  const owners = spacesOf(spec).filter((space) => space.section && same(space.section, section));
  if (!owners.length) return true;
  return chosenSpaces(spec, chosen).some(({ space }) => owners.some((owner) => owner.id === space.id));
}

/** The service's tasks for what was chosen. */
export const scopeFor = (spec: Pick<Spec, "pricing" | "included">, chosen: readonly ChosenSpace[] | undefined): ScopeItem[] => spec.included.filter((item) => inChosenSpaces(spec, chosen, item.section));

/** "Kitchen, Bedroom × 2" */
export const spaceWords = (rows: readonly { space: Space; quantity: number }[]): string => rows.map(({ space, quantity }) => (quantity > 1 ? `${space.label} × ${quantity}` : space.label)).join(", ");

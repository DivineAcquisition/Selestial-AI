/**
 * The one set of looks every selection control shares: heights, radii, focus, the selected surface,
 * popups and options. A control picks its accent from `--sel-accent`, which falls back to Selestial
 * Violet. A public page sets `--sel-accent` to the customer's own brand colour on its wrapper, so the
 * same controls carry the customer's branding instead of the workspace's.
 */

export type Density = "default" | "compact";

/** Control heights come from the --spacing-control-* tokens. Compact stays 32px, still a usable touch target. */
export const controlHeight: Record<Density, string> = {
  default: "min-h-control-md",
  compact: "min-h-control-sm",
};

export const controlPadding: Record<Density, string> = {
  default: "px-3",
  compact: "px-2.5",
};

/** The accent, as a CSS colour. Every selected indicator, focus ring and selected surface derives from it. */
export const ACCENT = "var(--sel-accent,var(--brand))";

// `outline-none` sets Tailwind's outline style to none, and `outline-2` only adds a width, so the focused state names
// the style again (outline-solid); without it no ring is drawn.
export const focusRing = "outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color-mix(in_srgb,var(--sel-accent,var(--brand))_55%,transparent)]";

/** Inside a composite (a card, a row) the ring is drawn by the wrapper when its control has focus. */
export const focusWithin = "has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[color-mix(in_srgb,var(--sel-accent,var(--brand))_55%,transparent)]";

/** A closed field: the trigger of a select, the input of a searchable one. */
export const fieldSurface =
  "w-full rounded-lg border border-field bg-(--field-bg) text-sm text-strong transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none hover:border-field-hover data-[popup-open]:border-[var(--sel-accent,var(--brand))] aria-invalid:border-destructive/70 data-[invalid]:border-destructive/70 data-[disabled]:cursor-not-allowed data-[disabled]:border-control data-[disabled]:bg-muted data-[disabled]:text-muted-foreground data-[readonly]:bg-muted/50";

/** The selected surface: soft lavender on light, a quiet violet tint on dark. Never colour alone: a mark always goes with it. */
export const selectedSurface = "border-[var(--sel-accent,var(--brand))] bg-[color-mix(in_srgb,var(--sel-accent,var(--brand))_7%,var(--card))]";
export const restingSurface = "border-border bg-card hover:border-[color-mix(in_srgb,var(--sel-accent,var(--brand))_40%,var(--border))]";

/** A popup list for select, searchable select and multi-select. */
export const popupSurface =
  "max-h-[min(22rem,var(--available-height))] min-w-[var(--anchor-width)] max-w-[min(32rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain rounded-xl border border-(--raised-border) bg-popover p-1 text-popover-foreground shadow-[var(--raised-shadow)] outline-none origin-[var(--transform-origin)] transition-[opacity,scale] duration-150 motion-reduce:transition-none data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0";

/**
 * One option in a popup list. The check sits on the left so long labels never push it out of view. The highlighted
 * option is tinted with the accent on public pages; inside the workspace --option-highlight makes it a neutral grey,
 * so lavender is kept for what is selected.
 */
export const optionRow =
  "relative grid cursor-default grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-2 rounded-lg px-2 py-2 text-sm text-strong outline-none select-none data-[highlighted]:bg-[var(--option-highlight,color-mix(in_srgb,var(--sel-accent,var(--brand))_9%,transparent))] data-[disabled]:cursor-not-allowed data-[disabled]:text-muted-foreground";

/** The square or round mark for checkboxes, radios and selection cards. */
export const markBase = "grid size-[1.125rem] shrink-0 place-items-center border transition-colors duration-100 motion-reduce:transition-none";
/** An empty mark keeps a stronger edge than a text field (--mark-border in the workspace), so it never fades out. */
export const markOff = "border-[var(--mark-border,var(--field-border))] bg-(--field-bg)";
export const markOn = "border-[var(--sel-accent,var(--brand))] bg-[var(--sel-accent,var(--brand))] text-white";

/** Space between fields in a form, and between a label and its control. */
export const fieldGap = "gap-1.5";
export const formGap = "gap-4";

/**
 * Where a popup may go. It keeps 12px from the edges of the screen, and on a workspace page it keeps clear
 * of the sticky header (and any banner or toolbar under it), so a list that opens upward never hides the
 * header or slides beneath it. Read when the popup opens, so a banner that came and went is accounted for.
 */
export function overlayCollisionPadding(): { top: number; right: number; bottom: number; left: number } {
  if (typeof window === "undefined") return { top: 12, right: 12, bottom: 12, left: 12 };
  const root = getComputedStyle(document.documentElement);
  const px = (name: string) => Number.parseFloat(root.getPropertyValue(name)) || 0;
  // The variables are only measured inside the workspace shell; elsewhere (a public page) they are unset.
  const chrome = document.documentElement.style.getPropertyValue("--app-chrome-height") ? px("--app-chrome-height") + px("--app-toolbar-height") : 0;
  return { top: 12 + chrome, right: 12, bottom: 12, left: 12 };
}


/**
 * A view switch: one tray with the chosen option raised on it. The segmented radio group uses it, and so do the
 * few tab lists that switch a view in place (Home's days, the applicant views), so every switcher looks the same.
 * Every option keeps the same weight, so choosing one never shifts the others. In the workspace the tray is a recessed
 * well and the chosen option a raised capsule (`--tray-*`, violet-glass.css); elsewhere each falls back to a flat look.
 */
export const trayGroup = "inline-flex max-w-full flex-wrap gap-0.5 justify-self-start rounded-[var(--tray-radius,var(--radius))] border border-[var(--tray-edge,var(--border))] bg-[var(--tray-fill,var(--muted))] p-0.5 shadow-[var(--tray-well,0_0_#0000)]";
/** The chosen option, raised on the tray. */
export const trayOn =
  "ui-tray-on bg-[var(--tray-on,var(--card))] text-[color:var(--tray-on-ink,var(--strong))] shadow-[var(--tray-on-shadow,var(--elevation-xs))] ring-1 ring-[var(--tray-on-rim,var(--border))] dark:bg-[var(--tray-on,rgb(255_255_255/0.1))]";
export function trayItem(on: boolean, density: Density = "compact"): string {
  return [
    "inline-flex cursor-pointer items-center rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] font-medium transition-[background-color,color,box-shadow] duration-150 motion-reduce:transition-none",
    density === "compact" ? "min-h-[max(1.5rem,calc(var(--spacing-control-sm)-6px))] px-2.5 text-xs" : "min-h-[max(1.75rem,calc(var(--spacing-control-md)-6px))] px-3 py-1 text-sm",
    on ? trayOn : "text-muted-foreground hover:bg-card/60 hover:text-strong dark:hover:bg-white/5",
  ].join(" ");
}

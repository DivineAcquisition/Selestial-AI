/**
 * One row of a sidebar, the same in the company workspace (sidebar.tsx, sidebar-rail.tsx) and in Selestial's own HQ
 * (src/components/hq/shell.tsx), so a change to the navigation's look reaches both.
 */
export const row = "flex min-h-(--density-nav) w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 type-nav";
/** The column an icon or portrait sits in. */
export const MARK = "flex size-6 shrink-0 items-center justify-center";
/** A group's name above its rows. */
export const heading = "px-2 text-xs font-medium text-fg-tertiary";

// Rows read in the sidebar's ink (darker than secondary text); the open page sits under a lavender lens
// (glass-lens) with a stronger label and a violet icon, so it is found at a glance without relying on colour alone.
export const linked = "text-sidebar-foreground transition-colors duration-(--duration-fast) ease-standard hover:bg-state-hover hover:text-strong focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 [&_svg]:text-muted-foreground hover:[&_svg]:text-strong";
export const current = "glass-lens relative bg-state-selected font-semibold text-state-selected-ink";

/**
 * The bottom corner of every page, where the agent chat button floats, with live chat beside it. It sits above any bar fixed to the
 * bottom and any save bar stuck there, and inside the phone's safe area. Below a modal it is covered like the
 * rest of the page (globals.css, overlay layers).
 */
export function AgentDock({ children }: { children: React.ReactNode }) {
  return (
    <div className="pointer-events-none fixed right-(--app-dock-offset) bottom-[calc(var(--app-dock-offset)+max(var(--app-bottom-bar),var(--app-dock-lift))+env(safe-area-inset-bottom))] z-floating flex gap-2">
      {children}
    </div>
  );
}

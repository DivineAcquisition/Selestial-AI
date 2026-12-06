/**
 * The presenter console's screenshot page: the real demo strip, console and start screen, over the answers a
 * real run on the test backend gave (convex/presenterSnapshot.test.ts). `?screen=` picks what to show.
 */
import { createRoot } from "react-dom/client";

import { LinkPageDemoStrip } from "@/components/cleaner/demo-strip";
import { DemoIndicator, PresenterConsole, PresenterStart } from "@/components/app/presenter/presenter";

function Workspace() {
  return (
    <div className="min-h-dvh bg-muted/50">
      <DemoIndicator />
      <div className="flex">
        <aside className="hidden h-[calc(100dvh-1.75rem)] w-60 shrink-0 border-r border-border bg-card p-4 lg:block">
          <p className="text-sm font-semibold text-strong">Juniper Cleaning Co.</p>
          <p className="mt-1 text-xs text-muted-foreground">(stand-in for the product&apos;s sidebar)</p>
        </aside>
        <main className="flex-1 p-8">
          <h1 className="text-2xl font-semibold text-strong">Dispatch</h1>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">Stand-in for the product page behind the console. In the demo the real product page is here.</p>
        </main>
      </div>
      <PresenterConsole />
    </div>
  );
}

function Page() {
  const screen = new URLSearchParams(location.search).get("screen") ?? "console";
  if (screen === "start") return <PresenterStart />;
  if (screen === "link") {
    return (
      <div className="min-h-dvh bg-background">
        <LinkPageDemoStrip />
        <div className="p-6 text-sm text-muted-foreground">(a cleaner&apos;s or customer&apos;s link page)</div>
      </div>
    );
  }
  return <Workspace />;
}

createRoot(document.getElementById("root")!).render(<Page />);

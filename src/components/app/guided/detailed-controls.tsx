"use client";

/**
 * The third layer of the interaction model: advanced configuration (timing and limits, conditions and exceptions,
 * permissions, per-workflow overrides, history, connection diagnostics) kept on the page but out of the way, behind a
 * clearly worded heading. Never an unlabeled icon, and never only reachable through Chat.
 *
 * Built on the shared Disclosure, so it is a native <details>: keyboard and screen-reader behavior come for free, and
 * the content stays in the page for find-in-page once opened.
 */
import { Settings2 } from "@/components/icons";
import { Disclosure } from "@/components/ui/fields";

export function DetailedControls({ title = "Detailed controls", summary, children, defaultOpen, id }: { title?: string; summary: string; children: React.ReactNode; defaultOpen?: boolean; id?: string }) {
  return (
    <section id={id} className="scroll-mt-20">
      <Disclosure
        defaultOpen={defaultOpen}
        title={
          <span className="inline-flex items-center gap-2">
            <Settings2 className="size-4 text-muted-foreground" aria-hidden />
            {title}
          </span>
        }
        summary={summary}
      >
        <div className="grid gap-4">{children}</div>
      </Disclosure>
    </section>
  );
}

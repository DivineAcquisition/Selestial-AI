/**
 * B · Dispatch workspace. A docked inspector beside a map, board or list that stays live: choosing another job swaps what
 * it shows, and nothing is dimmed or blocked. The next action is the largest thing on it. On a phone it is the app's
 * existing bottom sheet.
 */
import { useEffect, useRef } from "react";

import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";

import { CloseButton, CrewList, exceptionOf, Heading, nextOf, onSite, OpenRecord, PrimaryAction, serviceTime, showIssue, StateWord, Steps, TabBody, Tabs, TaskBar, windowWords, type PanelProps } from "./parts";
import type { Tab } from "./store";

const TITLE = "mt-0.5 truncate font-heading text-lg leading-6 font-semibold tracking-tight text-strong outline-none";

type Props = PanelProps & { tab: Tab; onTab: (tab: Tab) => void };

function Inspector({ data, now, position, onClose, tab, onTab, title }: Props & { title?: React.Ref<HTMLHeadingElement> }) {
  const body = useRef<HTMLDivElement>(null);
  const visit = data.row;
  const next = nextOf(visit, now);
  const exception = exceptionOf(visit);
  const jobId = visit.jobId;
  useEffect(() => {
    body.current?.scrollTo(0, 0);
  }, [jobId]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-line px-4 pt-2.5 pb-3">
        <div className="-mx-1.5 flex items-center justify-between">
          <Steps position={position} />
          <CloseButton onClose={onClose} />
        </div>
        {title ? (
          <SheetTitle ref={title} tabIndex={-1} className={TITLE}>
            {visit.customer}
          </SheetTitle>
        ) : (
          <h2 className={TITLE}>{visit.customer}</h2>
        )}
        <p className="truncate text-sm text-fg-secondary tabular-nums">
          {visit.serviceType}, {serviceTime(visit)}
        </p>
        <p className="truncate text-sm text-fg-secondary tabular-nums">
          {visit.field.street} · arrive {windowWords(visit).replace(/^At/, "at")}
        </p>
      </header>

      <div ref={body} data-panel-scroll className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <p className="flex items-center justify-between gap-3 border-b border-line-subtle bg-surface-canvas [overflow-anchor:none] px-4 py-2 text-sm text-fg-secondary tabular-nums">
          <StateWord visit={visit} />
          <span className="truncate">
            {onSite(visit)} · {visit.checklist.done} of {visit.checklist.total} tasks
          </span>
        </p>

        <section aria-label="Next action" key={visit.jobId} className="border-b border-line-subtle px-4 py-4 [overflow-anchor:none]">
          <div className="grid gap-3 rounded-2xl border border-brand-500/25 bg-brand-soft/55 p-4 shadow-[0_0_0_4px_rgb(104_56_239/0.05),0_16px_32px_-24px_rgb(104_56_239/0.6)] dark:bg-brand-soft/25">
            <div>
              <h3 className="text-xs font-semibold text-brand-700 dark:text-brand-300">
                Next action · {next.owner}
                {next.at ? <span className="tabular-nums"> · {next.at}</span> : null}
              </h3>
              <p className="mt-1 font-heading text-base leading-6 font-semibold text-strong">{next.words}</p>
              {exception ? (
                <p className="mt-1 text-sm text-strong/85 tabular-nums">
                  {exception.title}. {exception.words}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <PrimaryAction
                visit={visit}
                onSection={(to, focus) => {
                  onTab(to);
                  if (focus) showIssue(body.current);
                  else requestAnimationFrame(() => body.current?.querySelector('[role="tablist"]')?.scrollIntoView({ block: "start" }));
                }}
              />
              <OpenRecord visit={visit} />
            </div>
          </div>
        </section>

        <section className="grid gap-1 px-4 pt-4 pb-3">
          <Heading aside={`${visit.acceptedCrew} of ${visit.requiredCrew} accepted`}>Crew</Heading>
          <CrewList key={visit.jobId} visit={visit} now={now} dense />
        </section>
        <section className="grid gap-2 border-t border-line-subtle px-4 pt-3 pb-4">
          <TaskBar visit={visit} />
        </section>

        <Tabs tab={tab} onTab={onTab} className="sticky top-0 z-10 bg-card px-2" />
        <div role="tabpanel" key={`${visit.jobId}-${tab}`} className="px-4 py-4">
          <TabBody tab={tab} data={data} now={now} />
        </div>
      </div>
    </div>
  );
}

export function DockedInspector(props: Props) {
  return (
    <aside aria-label={`Visit details: ${props.data.row.customer}`} data-inspector tabIndex={-1} className="h-full border-l border-line bg-card shadow-[-18px_0_36px_-28px_rgb(39_19_86/0.4)] outline-none motion-safe:animate-in motion-safe:duration-200 motion-safe:slide-in-from-right-10 motion-safe:fade-in">
      <Inspector {...props} />
    </aside>
  );
}

/** The app's existing phone sheet, at the height it has now. */
export function InspectorSheet({ quiet, ...props }: Props & { quiet: boolean }) {
  const title = useRef<HTMLHeadingElement>(null);
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <SheetPopup side="bottom" showCloseButton={false} initialFocus={quiet ? false : title} className="h-[88dvh] overflow-hidden rounded-t-2xl bg-card">
        <span aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
        <Inspector {...props} title={title} />
      </SheetPopup>
    </Sheet>
  );
}

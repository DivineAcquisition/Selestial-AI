import { AlertTriangle, CheckCircle2, CircleDashed } from "@/components/icons";
import type { PartState, Status } from "@/lib/status";
import { cn } from "@/lib/utils";

import { LocalTime } from "./refresh";

const HEADLINE: Record<Status["overall"], { title: string; words: string }> = {
  ok: { title: "Selestial is working", words: "Nothing needs your attention." },
  trouble: { title: "Part of Selestial is having trouble", words: "The rest is working. What is waiting goes ahead by itself once this clears." },
  down: { title: "Selestial isn't answering", words: "We're working on it. Nothing you saved is lost. Check back here: this page keeps itself up to date." },
};
const LOOK: Record<PartState, { word: string; icon: typeof CheckCircle2; tone: string }> = {
  ok: { word: "Working", icon: CheckCircle2, tone: "text-success" },
  trouble: { word: "Having trouble", icon: AlertTriangle, tone: "text-warning" },
  down: { word: "Not answering", icon: AlertTriangle, tone: "text-destructive" },
  unknown: { word: "Not known", icon: CircleDashed, tone: "text-muted-foreground" },
};

export function StatusView({ status }: { status: Status }) {
  const headline = HEADLINE[status.overall];
  return (
    <div className="mx-auto max-w-[40rem]">
      <h1 className="font-display text-[26px] leading-tight font-semibold tracking-tight text-balance text-strong sm:text-[32px]">{headline.title}</h1>
      <p className="mt-2 text-pretty text-muted-foreground">{headline.words}</p>
      <ul className="mt-7 divide-y divide-border rounded-2xl border border-border bg-card px-4 sm:px-5">
        {status.parts.map((part) => {
          const look = LOOK[part.state];
          return (
            <li key={part.id} className="flex items-start justify-between gap-4 py-3.5 text-sm">
              <span className="min-w-0">
                <span className="font-medium text-strong">{part.name}</span>
                {part.state === "ok" ? null : (
                  <span className="mt-0.5 block text-pretty text-muted-foreground">
                    {part.words}
                    {part.since ? (
                      <>
                        {" "}
                        Since <LocalTime at={part.since} day />.
                      </>
                    ) : null}
                  </span>
                )}
              </span>
              <span className={cn("flex shrink-0 items-center gap-1.5 font-medium", look.tone)}>
                <look.icon className="size-4" aria-hidden />
                {look.word}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">
        Checked at <LocalTime at={status.checkedAt} />. A problem shows here once it has lasted ten minutes.
      </p>
    </div>
  );
}

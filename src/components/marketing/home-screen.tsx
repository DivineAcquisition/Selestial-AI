import { CheckCircle2, Hand, Loader2, type LucideIcon } from "@/components/icons";
import { AgentMark, AgentName } from "@/components/marketing/agent-mark";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { EXAMPLE_RECORDS, HOME_SCREEN } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

type RecordState = (typeof HOME_SCREEN.records)[number]["state"];

const STATE: Record<RecordState, { icon: LucideIcon; variant: NonNullable<BadgeProps["variant"]>; frame: string }> = {
  handled: { icon: CheckCircle2, variant: "success", frame: "border-border" },
  working: { icon: Loader2, variant: "info", frame: "border-[#6838ef]/30" },
  decision: { icon: Hand, variant: "warning", frame: "border-warning/50" },
};

/**
 * The hero picture: three records an owner might open to. One handled, one being carried forward, one decision
 * that needs them. A few readable records, not a whole dashboard. Still, so the headline is what moves first.
 */
export function HomeScreen() {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-[0_30px_70px_-40px_rgba(81,38,199,0.45)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-strong">
          {HOME_SCREEN.title} <span className="font-normal text-muted-foreground">· {HOME_SCREEN.company}</span>
        </p>
        <Badge variant="outline" size="sm">
          {EXAMPLE_RECORDS}
        </Badge>
      </div>
      <ol className="mt-4 grid gap-3">
        {HOME_SCREEN.records.map((record) => {
          const state = STATE[record.state];
          const Icon = state.icon;
          return (
            <li key={record.state} className={cn("rounded-xl border bg-background p-3.5 sm:p-4", state.frame)}>
              <div className="flex items-center justify-between gap-3">
                <Badge variant={state.variant} size="sm">
                  <Icon aria-hidden />
                  {record.label}
                </Badge>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <AgentMark id={record.agent} size="sm" />
                  <AgentName id={record.agent} className="text-xs" />
                </span>
              </div>
              <p className="mt-2.5 text-[15px] font-medium leading-snug text-strong">{record.title}</p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{record.detail}</p>
              {"options" in record ? (
                <div className="mt-3 flex flex-wrap items-center gap-2" aria-hidden>
                  {record.options.map((option, index) => (
                    <span key={option} className={cn("inline-flex h-8 items-center rounded-lg border px-3 text-xs font-medium", index === 0 ? "border-[#3f1d9e]/45 bg-[#6838ef] text-white" : "border-border bg-card text-strong")}>
                      {option}
                    </span>
                  ))}
                </div>
              ) : null}
              <p className="mt-2.5 text-xs font-medium text-strong">{record.meta}</p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

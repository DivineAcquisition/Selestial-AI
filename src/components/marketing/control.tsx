import { CheckCircle2, Hand, PauseCircleIcon, PenLine, ScrollTextIcon, ShieldCheck, TriangleAlert, UserCheckIcon, type LucideIcon } from "@/components/icons";
import { AgentMark, AgentName } from "@/components/marketing/agent-mark";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { CONTROL, LEVEL_WORDS } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

type Result = (typeof CONTROL.examples)[number]["result"];

const RESULT: Record<Result, { icon: LucideIcon; variant: NonNullable<BadgeProps["variant"]> }> = {
  proceeds: { icon: CheckCircle2, variant: "success" },
  waits: { icon: Hand, variant: "warning" },
  owner: { icon: UserCheckIcon, variant: "warning" },
  escalated: { icon: TriangleAlert, variant: "error" },
};

const WAY_ICON: Record<(typeof CONTROL.ways)[number]["id"], LucideIcon> = {
  review: ScrollTextIcon,
  instruct: PenLine,
  takeover: Hand,
  pause: PauseCircleIcon,
};

/** Four situations, four different outcomes: permission belongs to the action, not the agent. */
export function PermissionExamples() {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {CONTROL.examples.map((example) => {
        const result = RESULT[example.result];
        const Icon = result.icon;
        const ceiling = CONTROL.ceilingOf(example.key) as keyof typeof LEVEL_WORDS;
        return (
          <li key={example.key} className="flex flex-col rounded-2xl border border-border bg-card p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <AgentMark id={example.agent} size="sm" />
                <AgentName id={example.agent} className="text-xs" />
              </span>
              <Badge variant={result.variant} size="sm">
                <Icon aria-hidden />
                {example.resultLabel}
              </Badge>
            </div>
            <p className="mt-3 text-[15px] font-medium leading-snug text-strong">{example.situation}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{example.why}</p>
            <p className="mt-auto pt-3 text-xs text-muted-foreground">
              <span className="font-medium text-strong">{CONTROL.actionLabel(example.key)}</span> · highest setting: {LEVEL_WORDS[ceiling].label}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/** How an owner reviews, redirects, takes over or pauses, and what is never an agent's to decide. */
export function ControlWays() {
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
      <ul className="grid gap-3 sm:grid-cols-2">
        {CONTROL.ways.map((way) => {
          const Icon = WAY_ICON[way.id];
          return (
            <li key={way.id} className="rounded-2xl border border-border bg-card p-4">
              <span className="grid size-8 place-items-center rounded-lg border border-border bg-background text-[#5126c7]" aria-hidden>
                <Icon className="size-4" />
              </span>
              <p className="mt-3 font-heading text-base tracking-tight text-strong">{way.title}</p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{way.body}</p>
            </li>
          );
        })}
      </ul>
      <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <p className="flex items-center gap-2 text-sm font-semibold text-strong">
          <ShieldCheck className="size-4 text-[#5126c7]" aria-hidden />
          {CONTROL.personOnlyTitle}
        </p>
        <ul className="mt-3 grid gap-2">
          {CONTROL.personOnly.map((line) => (
            <li key={line} className={cn("flex items-start gap-2 text-sm leading-snug text-strong")}>
              <UserCheckIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              {line}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

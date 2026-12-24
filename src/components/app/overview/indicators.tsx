import { CalendarCheckIcon, ScheduleIcon, type LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export type Indicators = {
  jobs: { total: number; completed: number; inProgress: number; upcoming: number };
  coverage: { needing: number; accepted: number; awaiting: number; partly: number; uncovered: number };
  decisions: { count: number; nextDeadline: number | null };
  payments: { state: "not_set_up" };
};

function Tile({ icon: Icon, label, value, detail, tone, onClick }: { icon: LucideIcon; label: string; value: string; detail: string; tone?: "attention" | "good" | "muted"; onClick?: () => void }) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Icon className="size-4" aria-hidden />
        {label}
      </span>
      <span className={cn("mt-2 block font-heading text-2xl tracking-tight tabular-nums", tone === "attention" ? "text-warning-foreground" : tone === "muted" ? "text-base font-medium text-muted-foreground" : "text-strong")}>{value}</span>
      <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{detail}</span>
    </>
  );
  const frame = cn("block w-full rounded-2xl border bg-card p-4 text-left shadow-(--panel-shadow)", tone === "attention" ? "border-warning/50" : "border-(--panel-border)");
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(frame, "hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500")}>
      {body}
    </button>
  ) : (
    <div className={frame}>{body}</div>
  );
}

/**
 * Today's operations, in two tiles: the jobs and their coverage. Decisions are counted once, in Needs you,
 * and money is not shown until something measures it, so neither takes a tile here.
 */
export function IndicatorRow({ indicators, onSchedule }: { indicators: Indicators; onSchedule: () => void }) {
  const { jobs, coverage } = indicators;
  const open = coverage.awaiting + coverage.partly + coverage.uncovered;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Tile
        icon={ScheduleIcon}
        label="Today’s jobs"
        value={String(jobs.total)}
        detail={jobs.total === 0 ? "Nothing scheduled today" : `${jobs.completed} completed · ${jobs.inProgress} in progress · ${jobs.upcoming} upcoming`}
        onClick={onSchedule}
      />
      <Tile
        icon={CalendarCheckIcon}
        label="Coverage"
        value={coverage.needing === 0 ? "—" : `${coverage.accepted} of ${coverage.needing}`}
        detail={coverage.needing === 0 ? "No visits to cover today" : open === 0 ? "Every visit has every cleaner it needs, accepted" : `${coverage.awaiting} awaiting an answer · ${coverage.partly} partly staffed · ${coverage.uncovered} with no cleaner`}
        tone={open > 0 ? "attention" : "good"}
        onClick={onSchedule}
      />
    </div>
  );
}

/**
 * Activity: the visit as one line through time. Above "Now" is the record: what people and agents did, and each message
 * with what is known about whether it arrived. Below it is what is expected, drawn hollow and dashed and headed as such,
 * so neither reads as the other. The messages themselves are under it, word for word.
 */
import { ConversationsOnRecord } from "@/components/app/agent-collab/on-record";
import { clock, dayName, localDate } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { Section } from "./drawer";
import { expected, recorded, type Expected, type Recorded, type VisitData } from "./glance";
import { MessageHistory } from "./messages";

const ROW = "relative grid grid-cols-[4.25rem_1rem_minmax(0,1fr)] gap-x-2.5 pb-3.5 text-sm";
const DELIVERY: Record<string, { words: string; bad: boolean }> = { sent: { words: "sent, not confirmed", bad: false }, delivered: { words: "delivered", bad: false }, not_sent: { words: "not sent", bad: true }, failed: { words: "didn’t arrive", bad: true }, unknown: { words: "not known if it went", bad: true } };

function Dot({ kind }: { kind: "record" | "problem" | "expected" | "end" }) {
  return (
    <span aria-hidden className="relative flex justify-center">
      {kind === "end" ? null : <span className={cn("absolute top-3 -bottom-5 w-0 border-l-2", kind === "expected" ? "border-dashed border-line-strong" : "border-brand-500/35")} />}
      <span className={cn("relative z-[1] mt-1.5 size-2.5 rounded-full", kind === "record" ? "bg-brand-500" : kind === "problem" ? "bg-warning" : "border-[1.5px] border-dashed border-line-field bg-card")} />
    </span>
  );
}

function Event({ entry, timezone, day }: { entry: Recorded; timezone: string; day: boolean }) {
  const delivery = entry.message ? DELIVERY[entry.message] : null;
  return (
    <li className={ROW}>
      <time dateTime={new Date(entry.at).toISOString()} className="pt-px text-right text-xs leading-5 text-muted-foreground tabular-nums">
        {day ? <span className="block">{dayName(entry.at, timezone)}</span> : null}
        {clock(entry.at, timezone)}
      </time>
      <Dot kind={delivery?.bad ? "problem" : "record"} />
      <p className="min-w-0 leading-5 break-words text-strong">
        <span className={cn("font-semibold", entry.agent && "text-brand-700 dark:text-brand-300")}>{entry.who}</span>
        {entry.message ? ": " : " "}
        {entry.words}
        {delivery ? <span className={cn("block text-xs", delivery.bad ? "text-warning-foreground" : "text-muted-foreground")}>{`${delivery.words.charAt(0).toUpperCase()}${delivery.words.slice(1)}${entry.why ? `: ${entry.why}` : ""}`}</span> : null}
      </p>
    </li>
  );
}

function Ahead({ step, last, now, timezone }: { step: Expected; last: boolean; now: number; timezone: string }) {
  const other = step.at !== null && localDate(step.at, timezone) !== localDate(now, timezone);
  return (
    <li className={cn(ROW, last && "pb-0")}>
      <span className="pt-px text-right text-xs leading-5 text-muted-foreground tabular-nums">
        {other ? <span className="block">{dayName(step.at!, timezone)}</span> : null}
        {step.at === null ? "Later" : clock(step.at, timezone)}
      </span>
      <Dot kind={last ? "end" : "expected"} />
      <p className="min-w-0 leading-5 break-words text-fg-secondary">
        {step.words}
        <span className="block text-xs text-muted-foreground">{step.when}</span>
      </p>
    </li>
  );
}

export function ActivityTab({ data, now, timezone }: { data: VisitData; now: number; timezone: string }) {
  const events = recorded(data, timezone);
  const today = localDate(data.row.startsAt, timezone);
  // The day of the visit is what a dispatcher follows. Booking, offers and earlier questions are one press away.
  const split = events.findIndex((e) => localDate(e.at, timezone) >= today);
  const before = split < 0 ? events : events.slice(0, split);
  const during = split < 0 ? [] : events.slice(split);
  const ahead = expected(data.row, { now, hold: data.hold, qualityPaused: data.quality.paused });
  const list = (entries: Recorded[]) => (
    <ol>
      {entries.map((entry, i) => (
        <Event key={entry.key} entry={entry} timezone={timezone} day={localDate(entry.at, timezone) !== today && (i === 0 || localDate(entries[i - 1]!.at, timezone) !== localDate(entry.at, timezone))} />
      ))}
    </ol>
  );
  return (
    <div className="grid gap-6">
      <section aria-label="Timeline">
        <h3 className="sr-only">What was recorded</h3>
        {events.length === 0 ? <p className="mb-3 text-sm text-muted-foreground">Nothing recorded yet.</p> : null}
        {before.length && during.length ? (
          <details className="mb-3.5">
            <summary className="cursor-pointer pl-[5.75rem] text-xs font-medium text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500">
              {before.length} earlier, before the day of the visit
            </summary>
            <div className="pt-3">{list(before)}</div>
          </details>
        ) : (
          list(before)
        )}
        {list(during)}
        <p data-now className={cn(ROW, "scroll-my-24 items-center")}>
          <span className="text-right text-xs font-semibold text-brand-700 tabular-nums dark:text-brand-300">{clock(now, timezone)}</span>
          <span aria-hidden className="relative z-[1] mx-auto size-3 rounded-full bg-brand-500 shadow-[0_0_0_4px_rgb(104_56_239/0.18),0_0_14px_rgb(104_56_239/0.65)]" />
          <span className="flex items-center gap-2 text-xs font-semibold text-brand-700 after:h-px after:flex-1 after:bg-brand-500/30 dark:text-brand-300">Now</span>
        </p>
        {ahead.length ? (
          <>
            <h3 className="mb-3 pl-[5.75rem] text-xs font-semibold text-muted-foreground">Expected next. None of this has happened yet.</h3>
            <ol>
              {ahead.map((step, i) => (
                <Ahead key={step.key} step={step} last={i === ahead.length - 1} now={now} timezone={timezone} />
              ))}
            </ol>
          </>
        ) : (
          <p className="pl-[5.75rem] text-xs text-muted-foreground">Nothing more is expected on this visit.</p>
        )}
      </section>
      <ConversationsOnRecord table="jobs" id={data.row.jobId} />
      <Section title="Messages, word for word">
        <MessageHistory said={data.said} now={now} timezone={timezone} />
      </Section>
    </div>
  );
}

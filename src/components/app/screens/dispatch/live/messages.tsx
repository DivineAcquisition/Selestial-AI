/**
 * What was said about one visit: every text to each cleaner on it, in order, and apart from those what the customer was
 * sent. Handed over, delivered, waiting and not sent are different things and are said as such, with the reason. Links
 * are never shown: the server leaves them out (convex/lib/field/history.ts).
 */
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { whenLabel } from "@/lib/app/format";

import type { Said } from "../../../../../../convex/lib/field/history";

type Variant = NonNullable<BadgeProps["variant"]>;
const STATE: Record<Said["state"], { label: string; variant: Variant }> = {
  planned: { label: "Going out", variant: "outline" },
  waiting: { label: "Waiting", variant: "warning" },
  sent: { label: "Sent, not confirmed", variant: "info" },
  delivered: { label: "Delivered", variant: "success" },
  not_sent: { label: "Not sent", variant: "outline" },
  failed: { label: "Didn’t arrive", variant: "error" },
  unknown: { label: "Not known if it went", variant: "warning" },
};

function List({ rows, now, timezone, named }: { rows: Said[]; now: number; timezone: string; named: boolean }) {
  return (
    <ol className="grid gap-2">
      {rows.map((row) => {
        const state = STATE[row.state];
        return (
          <li key={row.id} className="grid gap-1 rounded-lg border border-border bg-background px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <p className="min-w-0">
                <span className="font-medium text-strong">{named ? `${row.what} to ${row.name}` : row.what}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {" "}
                  · {whenLabel(row.at, now, timezone)} · {row.channel === "sms" ? "Text" : "Email"}
                </span>
              </p>
              <Badge variant={state.variant} size="sm">
                {state.label}
              </Badge>
            </div>
            {row.why ? <p className="text-xs text-warning-foreground">{row.why}</p> : null}
            <details>
              <summary className="cursor-pointer text-xs font-medium text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500">Read it</summary>
              <p className="mt-1 rounded-lg bg-muted px-2.5 py-2 text-xs leading-relaxed break-words whitespace-pre-line text-strong">{row.body}</p>
            </details>
          </li>
        );
      })}
    </ol>
  );
}

export function MessageHistory({ said, now, timezone }: { said: Said[]; now: number; timezone: string }) {
  const crew = said.filter((row) => row.to === "cleaner");
  const customer = said.filter((row) => row.to === "customer");
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <h4 className="text-xs font-medium text-strong">To the crew</h4>
        {crew.length ? <List rows={crew} now={now} timezone={timezone} named /> : <p className="text-sm text-muted-foreground">Nobody on the crew has been texted about this visit.</p>}
      </div>
      <div className="grid gap-2">
        <h4 className="text-xs font-medium text-strong">To the customer</h4>
        {customer.length ? <List rows={customer} now={now} timezone={timezone} named={false} /> : <p className="text-sm text-muted-foreground">The customer hasn’t been sent anything about this visit from here.</p>}
      </div>
    </div>
  );
}

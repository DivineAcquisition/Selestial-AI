"use client";

/**
 * Staff › Growth › Pipeline: the Sales board (commercial stage) and the Implementation board (setup and migration),
 * kept apart. A card can be dragged between sales stages, which is recorded as an override; it can never be dragged
 * into Paid, which only a payment verified by billing sets. Implementation moves with the scope and the account's
 * own records, so that board is read-only here.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { FilterTabs, ListSkeleton, Monogram } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { LEVEL_WORDS } from "./shared";

type Board = NonNullable<ReturnType<typeof useQuery<typeof api.growth.pipeline>>>;
type Card = Board["columns"][number]["cards"][number];

function CardView({ card, draggable, onDrag }: { card: Card; draggable: boolean; onDrag: (id: Id<"prospects"> | null) => void }) {
  return (
    <Link
      href={`/staff/growth/contacts/${card.id}`}
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", card.id);
        e.dataTransfer.effectAllowed = "move";
        onDrag(card.id);
      }}
      onDragEnd={() => onDrag(null)}
      className="grid gap-1.5 rounded-xl border border-border bg-card p-3 text-left transition-[border-color,box-shadow] hover:border-brand-500/45 hover:shadow-[0_10px_28px_-20px_rgba(var(--brand-rgb),0.6)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
    >
      <span className="flex items-start gap-2">
        <Monogram name={card.title} className="size-7" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-strong">{card.title}</span>
          <span className="block truncate text-[11px] text-muted-foreground">{card.source ?? card.email ?? card.phone ?? "—"}</span>
        </span>
      </span>
      <span className="flex flex-wrap gap-1">
        {card.triage ? (
          <Badge size="sm" variant={LEVEL_WORDS[card.triage.fit]?.variant}>
            Fit: {LEVEL_WORDS[card.triage.fit]?.label}
          </Badge>
        ) : null}
        {card.unread ? <Badge size="sm" variant="error">Reply waiting</Badge> : null}
        {card.takeover ? <Badge size="sm" variant="warning">Taken over</Badge> : null}
        {card.appointmentAt ? <Badge size="sm" variant="info">Call {new Date(card.appointmentAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</Badge> : null}
      </span>
      <span className="text-[11px] text-muted-foreground">{card.nextAction ? `Next: ${card.nextAction}` : "No next step"}</span>
    </Link>
  );
}

export function GrowthPipeline() {
  const params = useSearchParams();
  const router = useRouter();
  const view = params.get("view") === "implementation" ? "implementation" : "sales";
  const data = useQuery(api.growth.pipeline, { view });
  const move = useMutation(api.growth.moveStage);
  const { run, error, setError } = useRun();
  const [dragging, setDragging] = useState<Id<"prospects"> | null>(null);
  const [over, setOver] = useState<string | null>(null);
  return (
    <div className="grid gap-5">
      <PageHeader title="Pipeline" lead={view === "sales" ? "Where each opportunity stands commercially. Calls, consent and setup are tracked beside the stage, not as stages." : "Paid and soon-to-be customers, from scope to their first useful result."} />
      <FilterTabs
        label="Board"
        value={view}
        onChange={(v) => router.replace(v === "sales" ? "/staff/growth/pipeline" : "/staff/growth/pipeline?view=implementation")}
        options={[
          { value: "sales", label: "Sales" },
          { value: "implementation", label: "Implementation" },
        ]}
      />
      <FormError message={error} />
      {data === undefined ? (
        <ListSkeleton rows={3} />
      ) : (
        <>
          <div className="-mx-1 overflow-x-auto pb-3">
            <div className="flex min-w-max gap-3 px-1">
              {data.columns.map((column) => {
                const canDrop = view === "sales" && column.droppable;
                return (
                  <section
                    key={column.key}
                    aria-label={column.name}
                    onDragOver={(e) => {
                      if (!dragging || view !== "sales") return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = canDrop ? "move" : "none";
                      setOver(column.key);
                    }}
                    onDragLeave={() => setOver(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setOver(null);
                      const id = e.dataTransfer.getData("text/plain") as Id<"prospects">;
                      if (!id) return;
                      if (!canDrop) {
                        setError("Paid can't be set by moving a card: only a payment verified by billing makes a customer. Share the approved checkout instead.");
                        return;
                      }
                      const from = data.columns.find((c) => c.cards.some((card) => card.id === id));
                      if (from?.key === column.key) return;
                      void run(() => move({ prospectId: id, stage: column.key }));
                    }}
                    className={cn("flex w-64 shrink-0 flex-col rounded-2xl border bg-muted/40 transition-colors", over === column.key ? (canDrop ? "border-brand-500 bg-brand-500/6" : "border-destructive/50 bg-destructive/6") : "border-border")}
                  >
                    <header className="border-b border-border px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[13px] font-semibold text-strong">{column.name}</h3>
                        <span className="rounded-md bg-overlay/[0.06] px-1.5 text-[11px] text-muted-foreground tabular-nums">
                          {column.cards.length}
                          {column.more ? "+" : ""}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">{column.key === "customer_paid" ? "Set only by a verified payment" : column.hint}</p>
                    </header>
                    <div className="grid max-h-[36rem] gap-2 overflow-y-auto p-2">
                      {column.cards.length === 0 ? <p className="px-1 py-4 text-center text-xs text-muted-foreground">None</p> : column.cards.map((card) => <CardView key={card.id} card={card} draggable={view === "sales" && card.stage !== "customer_paid"} onDrag={setDragging} />)}
                      {column.more ? (
                        <Link className="px-1 py-1 text-center text-xs text-muted-foreground underline-offset-4 hover:underline" href={view === "sales" ? `/staff/growth/contacts?view=all` : "/staff/growth/contacts?view=customers"}>
                          Showing the 40 most recent. See all in Contacts
                        </Link>
                      ) : null}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
          {data.closed.length ? (
            <p className="text-xs text-muted-foreground">
              {data.closed.map((c) => `${c.name}: ${c.count}${c.capped ? "+" : ""}`).join(" · ")} (not shown on the board;{" "}
              <Link href="/staff/growth/contacts?view=all" className="underline underline-offset-4">
                find them in Contacts
              </Link>
              )
            </p>
          ) : null}
          {view === "sales" ? <p className="text-xs text-muted-foreground">Drag a card to change its stage, or open it to act. Keyboard users: open the card and use Stage in its actions.</p> : null}
        </>
      )}
    </div>
  );
}

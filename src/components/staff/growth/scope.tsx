"use client";

/**
 * Staff › Growth › a contact's Setup & Migration Plan: what Selestial will set up and move for them, what is left
 * out, what the owner provides and how completion is judged. Drafted from what is on record, edited by staff, sent
 * for review, then agreed by someone with the publish permission (audited). After purchase the agreed version is
 * carried into the customer's onboarding intake.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, ListSkeleton, formatWhen } from "@/components/staff/ui";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { IMPLEMENTATION_WORDS } from "./shared";

type Data = NonNullable<ReturnType<typeof useQuery<typeof api.growthScope.get>>>;
type Plan = NonNullable<Data["current"]>;

const LISTS = [
  ["records", "Records we move", "Customers, addresses, visits, recurring plans…"],
  ["workflows", "Workflows we set up", "What they do today that Selestial will take over"],
  ["exports", "Exports they provide", "Files or access we need from the old system"],
  ["access", "Access and integrations", "Accounts, numbers, calendars to connect"],
  ["priorityAgents", "Where the agents start", "The first focus; they still have the full platform"],
  ["configuration", "Configuration", "Settings, messages, pricing rules"],
  ["exclusions", "Not included", "Be explicit: anything not listed is out of scope"],
  ["ownerResponsibilities", "The owner's part", "What they must do, and by when"],
  ["completionCriteria", "Done when", "How both sides know setup is complete"],
] as const;
type ListKey = (typeof LISTS)[number][0];

const STATE_BADGE = { draft: { label: "Draft", variant: "outline" }, in_review: { label: "In review", variant: "info" }, agreed: { label: "Agreed", variant: "success" }, superseded: { label: "Superseded", variant: "outline" } } as const;

function Editor({ plan, editable }: { plan: Plan; editable: boolean }) {
  const save = useMutation(api.growthScope.save);
  const { run, busy, error } = useRun();
  const [platform, setPlatform] = useState(plan.currentPlatform);
  const [lists, setLists] = useState<Record<ListKey, string>>(() => Object.fromEntries(LISTS.map(([key]) => [key, plan[key].join("\n")])) as Record<ListKey, string>);
  const [milestones, setMilestones] = useState(plan.milestones.map((m) => `${m.title}${m.weeksAfterStart !== undefined ? ` | ${m.weeksAfterStart}` : ""}`).join("\n"));
  const split = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  if (!editable)
    return (
      <div className="grid gap-4 p-4 text-sm">
        <p>
          <span className="font-medium text-strong">Current platform:</span> {plan.currentPlatform || "Not recorded"}
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          {LISTS.map(([key, label]) => (
            <div key={key}>
              <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{label}</p>
              {plan[key].length ? (
                <ul className="mt-1 list-disc pl-5">
                  {plan[key].map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-muted-foreground">None listed</p>
              )}
            </div>
          ))}
          <div>
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Milestones</p>
            <ol className="mt-1 list-decimal pl-5">
              {plan.milestones.map((m, i) => (
                <li key={i}>
                  {m.title}
                  {m.weeksAfterStart !== undefined ? <span className="text-muted-foreground"> · week {m.weeksAfterStart}</span> : null}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    );
  return (
    <form
      className="grid gap-4 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() =>
          save({
            scopeId: plan.id,
            currentPlatform: platform,
            ...(Object.fromEntries(LISTS.map(([key]) => [key, split(lists[key])])) as Record<ListKey, string[]>),
            milestones: split(milestones).map((line) => {
              const [title, weeks] = line.split("|").map((x) => x.trim());
              return { title: title ?? "", ...(weeks && !Number.isNaN(Number(weeks)) ? { weeksAfterStart: Number(weeks) } : {}) };
            }),
          }),
        );
      }}
    >
      <Field label="Current platform">
        <Input value={platform} onChange={(e) => setPlatform(e.target.value)} />
      </Field>
      <div className="grid gap-4 md:grid-cols-2">
        {LISTS.map(([key, label, hint]) => (
          <Field key={key} label={label} hint={`${hint}. One per line.`}>
            <Textarea rows={4} value={lists[key]} onChange={(e) => setLists({ ...lists, [key]: e.target.value })} />
          </Field>
        ))}
        <Field label="Milestones" hint="One per line: title | weeks after start">
          <Textarea rows={4} value={milestones} onChange={(e) => setMilestones(e.target.value)} />
        </Field>
      </div>
      <FormError message={error} />
      <Button size="sm" type="submit" disabled={busy} className="w-fit">
        Save the draft
      </Button>
    </form>
  );
}

export function GrowthScope({ prospectId }: { prospectId: Id<"prospects"> }) {
  const data = useQuery(api.growthScope.get, { prospectId });
  const start = useMutation(api.growthScope.start);
  const submit = useMutation(api.growthScope.submit);
  const agree = useMutation(api.growthScope.agree);
  const setImpl = useMutation(api.growthScope.setImplementation);
  const { run, busy, error } = useRun();
  const [note, setNote] = useState("");
  const [blockReason, setBlockReason] = useState("");
  if (data === undefined) return <ListSkeleton rows={3} />;
  if (!data.prospect) return <EmptyState title="That contact no longer exists" />;
  const plan = data.current;
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Setup & Migration Plan"
        crumbs={[
          { label: "Contacts", href: "/staff/growth/contacts" },
          { label: data.prospect.title, href: `/staff/growth/contacts/${prospectId}` },
          { label: "Setup plan" },
        ]}
        eyebrow={
          <span className="flex flex-wrap gap-1.5">
            {plan ? (
              <Badge variant={STATE_BADGE[plan.state].variant}>
                v{plan.version} · {STATE_BADGE[plan.state].label}
              </Badge>
            ) : null}
            <Badge variant="outline">Implementation: {IMPLEMENTATION_WORDS[data.prospect.implementation]}</Badge>
          </span>
        }
        lead="Sold with the subscription; there is no separate implementation fee by default. Reviewed by staff before it is presented."
      />
      {!plan ? (
        <Panel flush title="Start the plan">
          <div className="grid gap-3 p-4 text-sm sm:p-5">
            <p className="text-muted-foreground">The draft starts from what is on record: their current software, bottleneck, triage focus and the call brief. Every line can be changed.</p>
            <Button size="sm" className="w-fit" disabled={busy} onClick={() => void run(() => start({ prospectId }))}>
              Draft the plan
            </Button>
          </div>
        </Panel>
      ) : (
        <>
          <Panel title={plan.state === "draft" ? "Draft" : "The plan"} flush>
            <Editor key={`${plan.id}-${plan.state}`} plan={plan} editable={plan.state === "draft"} />
          </Panel>
          <Panel flush title="Review">
            <div className="grid gap-3 p-4 text-sm sm:p-5">
              {plan.state === "draft" ? (
                <Button size="sm" className="w-fit" disabled={busy} onClick={() => void run(() => submit({ scopeId: plan.id }))}>
                  Send for review
                </Button>
              ) : null}
              {plan.state === "in_review" ? (
                <div className="grid gap-2">
                  <Input aria-label="Review note" placeholder="Note for the record (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={busy} onClick={() => void run(() => agree({ scopeId: plan.id, note: note || undefined }))}>
                      Agree this plan
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => submit({ scopeId: plan.id, back: true }))}>
                      Back to draft
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">Agreeing is a scope commitment and is audited. It needs the Growth publish permission.</p>
                </div>
              ) : null}
              {plan.state === "agreed" ? (
                <div className="grid gap-2">
                  <p>
                    Agreed {plan.agreedAt ? formatWhen(plan.agreedAt) : ""}.{" "}
                    {plan.handedOffAt ? `Carried into their onboarding intake ${formatWhen(plan.handedOffAt)}.` : "It is carried into their onboarding intake when billing verifies the payment."}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" render={<Link href={`/staff/growth/contacts/${prospectId}`} />}>
                      Share the approved checkout
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => start({ prospectId }))}>
                      Start a new version
                    </Button>
                  </div>
                </div>
              ) : null}
              <ol className="grid gap-0.5 border-t border-border pt-3 text-xs text-muted-foreground">
                {plan.history
                  .slice()
                  .reverse()
                  .map((h, i) => (
                    <li key={i}>
                      {formatWhen(h.at)} · {h.by} · {h.action}
                      {h.note ? ` · “${h.note}”` : ""}
                    </li>
                  ))}
              </ol>
            </div>
          </Panel>
        </>
      )}
      <Panel flush title="Implementation status">
        <div className="flex flex-wrap items-center gap-2 p-4 text-sm sm:p-5">
          {data.prospect.implementation === "blocked" ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => setImpl({ prospectId, status: "none" }))}>
              Mark unblocked
            </Button>
          ) : (
            <>
              <Input aria-label="What is blocking" placeholder="What is blocking setup or migration" value={blockReason} onChange={(e) => setBlockReason(e.target.value)} className="h-9 min-w-56 flex-1" />
              <Button size="sm" variant="destructive-outline" disabled={busy || !blockReason.trim()} onClick={() => void run(() => setImpl({ prospectId, status: "blocked", reason: blockReason }))}>
                Mark blocked
              </Button>
            </>
          )}
          <p className="w-full text-xs text-muted-foreground">After purchase, onboarding, migrating, activating and active come from the account&apos;s own records, not from this button.</p>
        </div>
      </Panel>
      {data.versions.length > 1 ? (
        <p className="text-xs text-muted-foreground">
          Versions: {data.versions.map((v) => `v${v.version} ${v.state.replace("_", " ")}`).join(" · ")}
        </p>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

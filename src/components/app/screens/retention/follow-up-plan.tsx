"use client";

/**
 * The follow-up plan Retention drafts during setup (convex/lib/retention/followUpPlan.ts): who it is about, when to reach
 * out, how, and the words, for the Owner to change or mark reviewed. It is a private draft. Reviewing it turns nothing
 * on; sending stays with Retention's permissions and the rule the Owner publishes in Workflows.
 */
import { useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { CheckCircle2, PenLine } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, SelectionCards } from "@/components/ui/selection";
import { NumberField } from "@/components/ui/fields";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../../convex/_generated/api";

type Plan = NonNullable<FunctionReturnType<typeof api.retentionAgent.followUpPlan>>;
type Cadence = Plan["cadence"];
const CADENCE: { value: Exclude<Cadence, null> | "open"; label: string }[] = [
  { value: "weekly", label: "Every week" },
  { value: "biweekly", label: "Every two weeks" },
  { value: "monthly", label: "Every month" },
  { value: "open", label: "Not decided yet" },
];
const formOf = (plan: Plan) => ({ cadence: plan.cadence, lapse: String(plan.lapseDays), follow: String(plan.followUpDays), channels: plan.channels, message: plan.message });

export function FollowUpPlanCard() {
  const { companyId } = useCompany();
  const plan = useQuery(api.retentionAgent.followUpPlan, { companyId });
  // A link from setup or Home names this card; it loads after the page, so the browser's own jump has already missed it.
  const ready = Boolean(plan);
  useEffect(() => {
    if (ready && window.location.hash === "#follow-up-plan") document.getElementById("follow-up-plan")?.scrollIntoView({ block: "start" });
  }, [ready]);
  if (!plan) return null;
  return <Card key={plan.revision} plan={plan} />;
}

function Card({ plan }: { plan: Plan }) {
  const { companyId } = useCompany();
  const save = useMutation(api.retentionAgent.saveFollowUpPlan);
  const review = useMutation(api.retentionAgent.reviewFollowUpPlan);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => formOf(plan));
  const reviewed = plan.reviewedAt !== undefined;
  const channels = plan.channels.map((id) => plan.channelChoices.find((choice) => choice.id === id)?.words ?? id);
  return (
    <div id="follow-up-plan" className="scroll-mt-20">
      <Panel title="Your follow-up plan">
        <div className="grid gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={reviewed ? "success" : "warning"}>{reviewed ? "Reviewed by you" : "Draft for your review"}</Badge>
            <p className="text-muted-foreground">
              {plan.eligible > 0 ? `${plan.eligible} ${plan.eligible === 1 ? "customer" : "customers"} on record had one visit and no repeat when this was drafted.` : "No past customers are on record yet, so it’s ready for when there are."} Nothing is sent from it.
            </p>
          </div>
          {editing ? (
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  await save({ companyId, revision: plan.revision, cadence: form.cadence, lapseDays: Number(form.lapse), followUpDays: Number(form.follow), channels: form.channels, message: form.message });
                  setEditing(false);
                });
              }}
            >
              <fieldset className="grid gap-2">
                <legend className="mb-1 font-medium text-strong">What to offer them</legend>
                <SelectionCards compact type="single" columns={2} aria-label="What to offer them" value={form.cadence ?? "open"} onValueChange={(next) => setForm({ ...form, cadence: next === "open" ? null : (next as Cadence) })} options={CADENCE} />
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Reach out this long after the last visit">
                  <NumberField value={form.lapse} onChange={(lapse) => setForm({ ...form, lapse })} suffix="days" stepper />
                </Field>
                <Field label="Follow up once, this long after">
                  <NumberField value={form.follow} onChange={(follow) => setForm({ ...form, follow })} suffix="days" stepper />
                </Field>
              </div>
              <fieldset className="grid gap-2">
                <legend className="mb-1 font-medium text-strong">How</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {plan.channelChoices.map((choice) => (
                    <label key={choice.id} className="flex min-h-11 items-center gap-2 sm:min-h-0">
                      <Checkbox checked={form.channels.includes(choice.id)} onCheckedChange={(checked) => setForm({ ...form, channels: checked ? [...form.channels, choice.id] : form.channels.filter((id) => id !== choice.id) })} />
                      {choice.words}
                    </label>
                  ))}
                </div>
              </fieldset>
              <Field label="The message" hint="{first name} is filled in for each customer. Leave out prices and discounts: offers follow the prices you approve in Sales.">
                <TextArea rows={4} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })} maxLength={600} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy}>
                  Save my version
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11 sm:min-h-8"
                  onClick={() => {
                    setForm(formOf(plan));
                    setEditing(false);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <>
              <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
                <Fact label="Offers them" value={CADENCE.find((row) => row.value === (plan.cadence ?? "open"))!.label} open={plan.cadence === null} />
                <Fact label="When" value={`${plan.lapseDays} days after a visit, then once more ${plan.followUpDays} days later`} />
                <Fact label="How" value={channels.length ? channels.join(", ") : "Not decided yet"} open={!channels.length} />
              </dl>
              <blockquote className="rounded-xl bg-muted/50 px-3.5 py-3 text-strong">{plan.message}</blockquote>
              {plan.canEdit ? (
                <div className="flex flex-wrap gap-2">
                  {!reviewed ? (
                    <Button variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy} onClick={() => void run(async () => void (await review({ companyId, revision: plan.revision })))}>
                      <CheckCircle2 aria-hidden />
                      This looks right
                    </Button>
                  ) : null}
                  <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setEditing(true)}>
                    <PenLine aria-hidden />
                    Change it
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Only the Owner changes this plan.</p>
              )}
            </>
          )}
          <FormError message={error} />
        </div>
      </Panel>
    </div>
  );
}

function Fact({ label, value, open = false }: { label: string; value: string; open?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={open ? "text-muted-foreground italic" : "text-strong"}>{value}</dd>
    </div>
  );
}

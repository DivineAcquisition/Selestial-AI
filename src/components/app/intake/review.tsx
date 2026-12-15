"use client";

/**
 * For a new customer who booked a call before buying (convex/acquisitionIntake.ts): what they told us, to confirm or
 * correct, and which agents their answers suggest starting with. Nothing here turns an agent on or allows it to
 * message anyone or change a schedule; those stay in each agent's own setup and controls.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";

export function IntakeReview() {
  const { companyId, role } = useCompany();
  const data = useQuery(api.acquisitionIntake.intake, role === "owner" ? { companyId } : "skip");
  const confirm = useMutation(api.acquisitionIntake.confirmIntake);
  const { run, busy, error } = useRun();
  const [values, setValues] = useState<Record<string, string>>({});
  if (!data || data.state === "confirmed") return null;
  return (
    <Panel flush title="Review what you told us before your call">
      <div className="grid gap-4 p-5">
        <p className="text-sm text-muted-foreground">We’ve filled this in from your booking answers. Correct anything that has changed. It only helps order your setup; nothing is switched on from it.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {data.fields.map((field) => (
            <label key={field.id} className="grid gap-1 text-sm">
              <span className="text-xs text-muted-foreground">{field.question}</span>
              <select className="h-9 rounded-lg border border-input bg-background px-2.5 text-sm text-strong" value={values[field.id] ?? field.value ?? ""} onChange={(e) => setValues({ ...values, [field.id]: e.target.value })}>
                <option value="" disabled>
                  Choose…
                </option>
                {field.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {data.priorities.length ? <p className="text-sm text-strong">Suggested first: {data.priorities.map((p) => p.name).join(", ")}. Each agent asks for your approval settings when you set it up.</p> : null}
        <FormError message={error} />
        <Button size="sm" className="w-fit" disabled={busy} onClick={() => void run(() => confirm({ companyId, constraint: values.time_drain, cleaners: values.team_size, platform: values.current_system }))}>
          Looks right
        </Button>
      </div>
    </Panel>
  );
}

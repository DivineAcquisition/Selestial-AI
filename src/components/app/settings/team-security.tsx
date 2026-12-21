"use client";

import { useMutation, useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";

/**
 * The Owner's team sign-in rule (convex/teamSecurity.ts). Shown to the Owner only; everyone else's
 * Security page is unchanged. Off unless the Owner turns it on.
 */
export function TeamSecuritySetting() {
  const { companyId, role } = useCompany();
  const settings = useQuery(api.teamSecurity.settings, role === "owner" ? { companyId } : "skip");
  const set = useMutation(api.teamSecurity.setRequireTwoStep);
  const { run, busy, error } = useRun();
  if (role !== "owner" || !settings) return null;
  const on = settings.requireTwoStep;
  return (
    <Panel flush title="Team sign-in">
      <div className="grid gap-3 p-4 text-sm sm:p-5">
        <p className="text-muted-foreground">
          {on
            ? "Everyone on your team must use two-step verification to open the workspace. Anyone without it is asked to set it up first."
            : "Require everyone on your team to use two-step verification. People without it will be asked to set it up before they can open the workspace."}
        </p>
        {!on && !settings.ownerHasTwoStep ? <p className="text-muted-foreground">Turn on two-step for your own account above first, then sign in again.</p> : null}
        <FormError message={error} />
        <div>
          <Button type="button" size="sm" variant={on ? "outline" : "primary"} loading={busy} disabled={!on && !settings.ownerHasTwoStep} onClick={() => void run(() => set({ companyId, required: !on }))}>
            {on ? "Stop requiring two-step" : "Require two-step for everyone"}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

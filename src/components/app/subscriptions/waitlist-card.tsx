"use client";

/**
 * Expand's waitlist inside the workspace (the Owner's brief, sections 07 and 09): a signed-in Owner or Manager joins in one
 * step, with what Selestial already knows filled in (convex/waitlist.ts joinFromApp), and every member sees that the
 * company is on the list, on any device (waitlist.mine). No price is shown: Expand opens by invitation.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Check } from "@/components/icons";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import { WAITLIST_WORDS } from "../../../../convex/lib/subscriptions/waitlist";
import { WAITLIST_REASONS, type WaitlistReason } from "../../../../convex/lib/subscriptions/waitlistOptions";

export const EXPAND_PITCH = {
  title: "Expand with confidence",
  body: "Support larger teams, pursue commercial opportunities and maintain service standards across multiple locations. Expand adds Quality and Prospector to your AI team, with more office users, cleaners and locations.",
} as const;

export function ExpandWaitlistCard({ source = "plan_tab" }: { source?: string }) {
  const { companyId, role } = useCompany();
  const mine = useQuery(api.waitlist.mine, { companyId });
  const join = useMutation(api.waitlist.joinFromApp);
  const { busy, error, run } = useRun();
  const [reasons, setReasons] = useState<WaitlistReason[]>([]);
  const joined = mine?.find((row) => row.plan === "expand");
  const canJoin = role === "owner" || role === "manager";
  return (
    <section aria-labelledby="expand-waitlist" className="relative overflow-hidden rounded-3xl bg-[#211a35] p-5 text-white sm:p-6">
      <div aria-hidden className="pointer-events-none absolute -top-20 -right-16 size-60 rounded-full bg-[radial-gradient(closest-side,rgba(104,56,239,0.55),transparent)] blur-2xl" />
      <div className="relative">
        <p className="text-xs font-semibold tracking-[0.14em] text-[#d9ceff] uppercase">Coming soon</p>
        <h2 id="expand-waitlist" className="mt-1 font-heading text-2xl tracking-tight">
          {EXPAND_PITCH.title}
        </h2>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#cfc8e3]">{EXPAND_PITCH.body}</p>
        {joined ? (
          <p role="status" className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-sm ring-1 ring-white/15">
            <Check aria-hidden className="size-4 text-[#cdbfff]" />
            {joined.converted ? "You’re on Expand." : joined.invited ? "You’re invited to start Expand. Choose it from your plans above." : `You’re on the Expand waitlist since ${new Date(joined.joinedAt).toLocaleDateString("en-US", { month: "long", day: "numeric" })}. We’ll let you know when it opens for you.`}
          </p>
        ) : canJoin ? (
          <div className="mt-4 grid gap-3">
            <fieldset>
              <legend className="text-sm text-[#cfc8e3]">What would you like Expand to help with? (optional)</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {WAITLIST_REASONS.filter((reason) => reason !== "other").map((reason) => {
                  const on = reasons.includes(reason);
                  return (
                    <button key={reason} type="button" aria-pressed={on} onClick={() => setReasons((list) => (on ? list.filter((row) => row !== reason) : [...list, reason]))} className={`rounded-full px-3 py-1.5 text-[13px] font-medium ring-1 transition-colors ${on ? "bg-white text-[#211a35] ring-white" : "text-white ring-white/25 hover:ring-white/60"}`}>
                      {WAITLIST_WORDS.reasons[reason]}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" className="border-white/25 bg-white text-[#211a35] hover:bg-[#eee8ff]" loading={busy} onClick={() => void run(() => join({ companyId, plan: "expand", reasons, source }))}>
                Join the Expand Waitlist
              </Button>
              <span className="text-xs text-[#a99fc6]">We use your name, email and company from Selestial. Joining commits you to nothing.</span>
            </div>
            <FormError message={error} />
          </div>
        ) : (
          <p className="mt-4 text-sm text-[#cfc8e3]">Ask your Owner or a Manager to join the Expand waitlist for your company.</p>
        )}
      </div>
    </section>
  );
}

"use client";

/**
 * Invite cleaner: the directory's one primary action. Name, how they work with you, and a phone or email; then
 * one review of exactly what they will be asked to do under the published onboarding (nothing is written until
 * then); then they are added and sent their link. A draft never changes what an invitation asks.
 */
import { useMutation, useQuery } from "convex/react";
import { useDeferredValue, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { useNow } from "@/components/app/use-now";
import { Check, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { EmailInput, PhoneInput } from "@/components/ui/fields";
import { SelectionCards } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Engagement } from "./bits";
import { profilePath } from "./state";

const TYPES: { value: Exclude<Engagement, "subcontractor">; label: string; description: string }[] = [
  { value: "contractor", label: "Independent contractor", description: "Works for themselves." },
  { value: "employee", label: "Employee", description: "On your payroll." },
];

export function InviteCleanerDialog({ onClose, onDone, onAddManually }: { onClose: () => void; onDone: (cleanerId: Id<"cleaners">) => void; onAddManually: () => void }) {
  const { companyId } = useCompany();
  const now = useNow();
  const add = useMutation(api.workforce.add);
  const invite = useMutation(api.portalAccess.invite);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState({ name: "", engagement: "contractor" as Exclude<Engagement, "subcontractor">, phone: "", email: "" });
  const [reviewing, setReviewing] = useState(false);
  const [different, setDifferent] = useState("");
  const [notSent, setNotSent] = useState<{ cleanerId: Id<"cleaners">; why: string } | null>(null);
  const deferred = useDeferredValue(form);
  const matches = useQuery(api.workforce.possibleDuplicates, deferred.name.trim().length >= 2 || deferred.phone.trim().length >= 7 || deferred.email.includes("@") ? { companyId, name: deferred.name, phone: deferred.phone || undefined, email: deferred.email || undefined } : "skip");
  const preview = useQuery(api.onboardingQueue.invitePreview, reviewing && now ? { companyId, engagement: form.engagement, asOf: now } : "skip");
  const contact = form.phone.trim().length >= 7 || form.email.includes("@");
  const ready = form.name.trim().length >= 2 && contact && (!matches?.length || different.trim().length > 3);

  const send = () =>
    run(async () => {
      const { cleanerId } = await add({ companyId, person: { name: form.name.trim(), engagement: form.engagement, phone: form.phone || undefined, email: form.email || undefined }, notDuplicateBecause: matches?.length ? different.trim() : undefined });
      try {
        await invite({ companyId, cleanerId, channel: form.phone.trim() ? "sms" : "email" });
      } catch (cause) {
        // Added either way: say what didn't go; the invitation can be sent from their profile.
        setNotSent({ cleanerId, why: cause instanceof Error ? cause.message : "Their invitation wasn't sent." });
        return;
      }
      onDone(cleanerId);
    });

  return (
    <Modal open onClose={onClose} title={reviewing ? `Review ${form.name.trim() || "the"} invitation` : "Invite cleaner"} description={reviewing ? "What they'll be asked to do, from your published onboarding. Nothing is saved until you send." : "They get a link to set themselves up. Nobody is offered work until every requirement for work is met and a person makes them active."}>
      {!reviewing ? (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) setReviewing(true);
          }}
        >
          <Field label="Full name" required>
            <TextInput value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} autoComplete="off" autoFocus required />
          </Field>
          <Field label="How they work with you">
            <SelectionCards compact type="single" columns={2} name="invite-engagement" value={form.engagement} onValueChange={(engagement) => setForm({ ...form, engagement })} options={TYPES} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Mobile phone" hint="The link goes by text when there is a number.">
              <PhoneInput value={form.phone} onChange={(phone) => setForm({ ...form, phone })} autoComplete="off" />
            </Field>
            <Field label="Email">
              <EmailInput value={form.email} onChange={(email) => setForm({ ...form, email })} autoComplete="off" />
            </Field>
          </div>
          {matches && matches.length > 0 ? (
            <div className="grid gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2.5" role="status">
              <p className="flex items-center gap-2 text-sm font-medium text-strong">
                <TriangleAlert className="size-4 text-brand-300" aria-hidden />
                {matches[0].name} may already be in your record ({matches[0].why})
              </p>
              <a href={profilePath(matches[0].cleanerId)} className="text-xs font-medium text-brand-300 underline-offset-4 hover:underline">
                Open them instead
              </a>
              <Field label="If this is a different person, say how you know">
                <TextInput value={different} onChange={(event) => setDifferent(event.target.value)} />
              </Field>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className="text-sm font-medium text-muted-foreground underline-offset-4 hover:text-strong hover:underline" onClick={onAddManually}>
              Add without inviting, or a subcontractor worker
            </button>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={!ready}>
                Review invitation
              </Button>
            </div>
          </div>
        </form>
      ) : (
        <div className="grid gap-4">
          {!preview ? (
            <p className="text-sm text-muted-foreground" aria-busy="true">
              Reading your published onboarding…
            </p>
          ) : (
            <>
              <ol className="grid gap-1.5" aria-label="What they'll be asked to do">
                {preview.steps.map((step, index) => (
                  <li key={step.id} className="grid grid-cols-[1.5rem_1fr] gap-x-2 rounded-lg border border-border px-3 py-2 text-sm">
                    <span className="text-xs font-semibold text-muted-foreground tabular-nums">{index + 1}</span>
                    <span className="min-w-0">
                      <span className="font-medium text-strong">{step.title}</span>
                      <span className="ml-2 text-xs text-muted-foreground">{step.who === "office" ? "You do this" : "They do this"}</span>
                      {"effect" in step && step.effect ? <span className="block text-xs text-muted-foreground">{step.effect}</span> : null}
                    </span>
                  </li>
                ))}
              </ol>
              {preview.officeTasks.length ? (
                <p className="text-sm text-muted-foreground">
                  <span className="font-medium text-strong">Yours to do:</span> {preview.officeTasks.join(", ")}.
                </p>
              ) : null}
              <p className="text-sm text-muted-foreground">
                Sent to {form.phone.trim() ? "their phone by text" : "their email"}. The link works for {preview.linkDays} days and can be sent again from their profile.
              </p>
              {preview.missing.map((line) => (
                <p key={line} className="flex items-start gap-2 rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-sm">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />
                  {line}
                </p>
              ))}
            </>
          )}
          {notSent ? <FormError message={`${form.name.trim()} was added, but the invitation wasn't sent: ${notSent.why}`} /> : <FormError message={error} />}
          <div className="flex flex-wrap justify-end gap-2">
            {notSent ? (
              <Button variant="primary" onClick={() => onDone(notSent.cleanerId)}>
                Open their profile
              </Button>
            ) : (
              <>
                <Button variant="ghost" onClick={() => setReviewing(false)}>
                  Back
                </Button>
                <Button variant="primary" loading={busy} disabled={!preview} onClick={() => void send()} className={cn(busy && "pointer-events-none")}>
                  <Check aria-hidden />
                  Add and send invitation
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

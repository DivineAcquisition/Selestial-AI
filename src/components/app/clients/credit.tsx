"use client";

/**
 * Credit a client can use on an online booking: what is left, where it came from and when it ends. The Owner gives it here;
 * a referral reward arrives by itself. Giving it moves no money: it comes off the first booking the client uses it on.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { buttonVariants } from "@/components/ui/button-variants";
import { CentsField, StoredNumberField } from "@/components/ui/fields";

import { shortDay, usd } from "@/lib/app/agreement-words";
import { dayKey } from "@/lib/app/client-words";

import { api } from "../../../../convex/_generated/api";
import { DIVIDE, Named, Small } from "./look";
import type { Profile } from "./profile";

export function useCredit(profile: Profile) {
  const { companyId } = useCompany();
  return useQuery(api.clientBilling.credit, { companyId, customerId: profile.id });
}

export function CreditCard({ profile }: { profile: Profile }) {
  const { companyId, timezone, role } = useCompany();
  // Credit changes what a client owes, so giving it and taking it back are the Owner's.
  const owner = role === "owner";
  const now = useNow();
  const on = (value: string) => shortDay(value, now ? dayKey(now, timezone) : "");
  const credit = useCredit(profile);
  const give = useMutation(api.clientBilling.addCredit);
  const withdraw = useMutation(api.clientBilling.withdrawCredit);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ cents: 0, reason: "", days: 0 });
  if (!credit) return null;
  return (
    <Named
      title="Credit"
      action={
        owner ? (
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {open ? "Close" : "Give credit"}
          </button>
        ) : undefined
      }
    >
      <Small>{credit.availableCents ? `${usd(credit.availableCents)} to use on an online booking.` : "None to use. What you give comes off their next online booking."}</Small>
      {open ? (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await give({ companyId, customerId: profile.id, amountCents: form.cents, reason: form.reason, ...(form.days ? { days: form.days } : {}) });
              setForm({ cents: 0, reason: "", days: 0 });
              setOpen(false);
            });
          }}
        >
          <Field label="Amount">
            <CentsField cents={form.cents} onCents={(cents) => setForm({ ...form, cents: cents ?? 0 })} />
          </Field>
          <Field label="Why" hint="For your own records.">
            <TextInput value={form.reason} maxLength={200} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          </Field>
          <Field label="Days it lasts" hint="0 means it doesn't end.">
            <StoredNumberField number={form.days} onNumber={(days) => setForm({ ...form, days: days ?? 0 })} suffix="days" />
          </Field>
          <FormError message={error} />
          <button type="submit" disabled={busy || form.cents <= 0 || !form.reason.trim()} className={buttonVariants({ variant: "primary", size: "sm" })}>
            {busy ? "Saving…" : `Give ${usd(form.cents)}`}
          </button>
        </form>
      ) : null}
      {credit.rows.length ? (
        <ul className={`${DIVIDE} text-sm`}>
          {credit.rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
              <span className="min-w-0 text-strong [overflow-wrap:anywhere]">
                {usd(row.cents)}, {row.reason}
                <span className="block text-xs text-muted-foreground">
                  {[`given ${on(row.givenOn)}`, row.usedCents ? `${usd(row.usedCents)} used` : null, row.heldCents ? `${usd(row.heldCents)} held for a booking` : null, row.state === "withdrawn" ? "taken back" : row.expiresOn ? `${row.state === "expired" ? "ended" : "ends"} ${on(row.expiresOn)}` : null].filter(Boolean).join(", ")}
                </span>
              </span>
              {owner && row.state === "open" && row.leftCents > 0 ? (
                <button type="button" disabled={busy} onClick={() => void run(() => withdraw({ companyId, creditId: row.id }))} className={buttonVariants({ variant: "ghost", size: "xs" })}>
                  Take back {usd(row.leftCents)}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {!open ? <FormError message={error} /> : null}
      <Small>They see it only after typing back a code sent to their email.</Small>
    </Named>
  );
}

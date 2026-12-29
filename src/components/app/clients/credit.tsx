"use client";

/**
 * Credit a client can use on an online booking: what is left, where it came from and when it ends. The Owner gives it here;
 * a referral reward arrives by itself. Giving it moves no money: it comes off the first booking the client uses it on.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { buttonVariants } from "@/components/ui/button-variants";
import { CentsField, StoredNumberField } from "@/components/ui/fields";

import { api } from "../../../../convex/_generated/api";
import { Card, money } from "./bits";
import type { Profile } from "./profile";

export function CreditCard({ profile }: { profile: Profile }) {
  const { companyId } = useCompany();
  const credit = useQuery(api.clientBilling.credit, { companyId, customerId: profile.id });
  const give = useMutation(api.clientBilling.addCredit);
  const withdraw = useMutation(api.clientBilling.withdrawCredit);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ cents: 0, reason: "", days: 0 });
  if (!credit) return null;
  return (
    <Card
      title="Credit"
      action={
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={buttonVariants({ variant: "outline", size: "xs" })}>
          {open ? "Close" : "Give credit"}
        </button>
      }
    >
      <p className="text-sm text-strong">
        <span className="font-heading text-lg tabular-nums">{money(credit.availableCents)}</span> to use on an online booking
      </p>
      {open ? (
        <form
          className="mt-3 grid gap-3 rounded-xl border border-border bg-muted/20 p-3"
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
            {busy ? "Saving…" : `Give ${money(form.cents)}`}
          </button>
        </form>
      ) : null}
      {credit.rows.length ? (
        <ul className="mt-3 divide-y divide-border text-sm">
          {credit.rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
              <span className="min-w-0 text-strong [overflow-wrap:anywhere]">
                {money(row.cents)} · {row.reason}
                <span className="block text-xs text-muted-foreground">
                  {[`given ${row.givenOn}`, row.usedCents ? `${money(row.usedCents)} used` : null, row.heldCents ? `${money(row.heldCents)} held for a booking` : null, row.state === "withdrawn" ? "withdrawn" : row.expiresOn ? `${row.state === "expired" ? "ended" : "ends"} ${row.expiresOn}` : null].filter(Boolean).join(" · ")}
                </span>
              </span>
              {row.state === "open" && row.leftCents > 0 ? (
                <button type="button" disabled={busy} onClick={() => void run(() => withdraw({ companyId, creditId: row.id }))} className={buttonVariants({ variant: "ghost", size: "xs" })}>
                  Withdraw {money(row.leftCents)}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {!open ? <FormError message={error} /> : null}
      <p className="mt-2 text-xs text-muted-foreground">Clients see it only after typing back a code sent to the email on their record.</p>
    </Card>
  );
}

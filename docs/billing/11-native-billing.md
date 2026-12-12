# Native billing: payments in Selestial, accounting in Autumn

December 2026. This covers the billing workspace, in-app checkout, disputes, renewals that need the bank's
approval, automatic AI credit top-ups, receipt preferences, the staff finance workspace, and the sandbox
end-to-end check.

## The rule that keeps Autumn the system of record

Selestial never creates a charge of its own for its plans, packs or messaging funds. It does only three things
on the Stripe customer Autumn already uses (Autumn's `stripe_id`), with Selestial's own Stripe key and no
`Stripe-Account` header, so Stripe Connect stays separate:

1. **Saves cards:** a SetupIntent shown in Stripe's Payment Element (`convex/billingCardUpdate.ts`).
2. **Edits that customer:**
   - the default method, which also moves to live subscriptions;
   - removing a method, which is refused if it is the only one, or the default while a plan is active;
   - name, billing email and address;
   - tax IDs;
   - receipt language and an invoice reference (`convex/billingWorkspace.ts`).
3. **Pays Autumn's own open invoices** with a saved method (`POST /v1/invoices/{id}/pay`).
   - Pay requests are deduplicated per invoice: a second click while one is running is not sent.
   - When the bank asks for approval (3-D Secure), the browser runs `stripe.handleNextAction` and the server reads the invoice back.

Every purchase is still Autumn's own (`billing.attach`). Autumn hears about every payment from Stripe as
before, so its plans, credits and balances never disagree with what was charged.

First-time customers who have no Stripe customer yet still use Autumn's hosted checkout for their first purchase.

## What the Owner sees

Settings → Plan & Usage → Billing (`src/components/app/billing/workspace.tsx`):
- outstanding invoices, with Pay;
- the plan and next payment;
- payment methods;
- billing information, including receipts;
- the invoice center: paginated history read from Stripe, with a detail drawer, PDF and receipt links. The Billing screen reads it through `billingWorkspace.invoicePage` (a Convex cursor, no row ceiling, ties on date never skipped or repeated); once the stored rows run out, "Show more invoices" reads the next Stripe page. The older `invoices` query (capped at 200 rows) stays for tabs opened before this change. The Plan & Usage summary of 24 recent Autumn invoices is a separate list.

The checkout dialog shows:
- the current and new plan, and what the upgrade adds;
- Autumn's proration as the order summary;
- a choice of card, with payment in the page;
- setup links for any agents the plan unlocks.

## Disputes (`convex/billingDisputes.ts`)

The `stripe-billing` webhook passes every `charge.dispute.*` event on. The handling is:
- The dispute is read back from Stripe by id: the event's own claims are ignored.
- It is matched to a company through the charge's customer.
- It is kept in `billingDisputes`, even when no company matches.
- A disputed messaging top-up has its funds held back while the dispute is open, and returned if it is won.
- A lost plan payment still reverses the partner commission.
- Every open dispute is an Operations incident (`billing_dispute`) with the evidence deadline. It is critical when fewer than 3 days remain.
- Staff answer disputes in Stripe's dashboard.

**Stripe setting (done 2026-12-11):** the live `stripe-billing` endpoint (`we_1UeekwFf3bMythdk5dO9amkF`) subscribes to:
- `charge.dispute.created`
- `charge.dispute.updated`
- `charge.dispute.closed`
- `invoice.payment_action_required`

## Renewals that need the bank's approval

`invoice.payment_action_required` goes through the same unpaid-plan record as a failed payment
(`convex/billingLock.ts`):
- The Owner is emailed once ("Approve your payment"). The email links to Billing, where Pay runs the bank's check.
- The workspace reads the invoice again, so it shows under Outstanding.
- If nobody approves it, the usual unpaid-plan countdown applies.

## Automatic AI credit top-ups (`convex/lib/billing/autoTopUp.ts`)

- **Off by default.** Only the Owner can turn it on, by ticking the exact authorization shown. The authorization is saved word for word, with who agreed and when.
- **What it buys:** one approved pack, whenever available credits fall below the Owner's level, at most 1 to 5 times a calendar month.
- **How it buys:** through the normal pack purchase. A pack whose Autumn price differs from the approved one is refused.
- **When it buys nothing:**
  - packs are not on sale (`BILLING_TOP_UP_PACKS`);
  - the plan is free or inactive;
  - a payment is past due;
  - the account is locked;
  - another automatic top-up is still running or was done in the last 15 minutes.
- **A top-up that can't be charged** stops further ones and tells the Owner, until it is paid.
- **Changed terms** (a pack's price is no longer the one in the words the Owner agreed to) buy nothing: automatic top-up turns off and the Owner is asked to agree to the new terms.

## Receipts

Stripe sends receipts to the billing email: that is Stripe's job, and Selestial does not send a second one.
The Owner can choose:
- the language of invoices and receipts (`preferred_locales`);
- a reference, such as a PO number, printed on every invoice and receipt (an invoice custom field).

**Stripe setting:** Settings → Customer emails → "Successful payments" must be on for receipts to go out.

## Staff › Finance (`convex/staffFinance.ts`)

**Recurring revenue** comes from billing sync:
- monthly recurring revenue, counting renewing paid plans only;
- plans, trials, past-due and ending plans;
- unpaid plans;
- open disputes;
- messaging funds.

**Read a month from Stripe** reads paid invoices and the balance, and shows:
- cash by what it paid for: plans, credit packs, messaging funds;
- charges, refunds, disputes, fees and net;
- Stripe Tax status and registrations;
- Autumn's catalog against the planned one: missing plans, and what a push would break;
- paid invoices Selestial can't tie to a company or to the purchase they paid for.

**Each company** has a financial timeline at `/staff/finance/<companyId>`.

**Stripe Tax (checked 2026-12-11):** active, head office in Baltimore, MD, default tax code `txcd_10103001` (SaaS, business use).
No registrations are added yet, so Stripe calculates no tax anywhere. Add each state Selestial is registered in under
Stripe → Tax → Registrations; Finance shows the list and flags it while it is empty.

Provider costs and margins stay in Account economics.

## The sandbox end-to-end check

```bash
AUTUMN_SECRET_KEY=am_sk_test_… STRIPE_SECRET_KEY=sk_test_… node scripts/billing-sandbox-e2e.mjs
```

It refuses live keys. It makes one throwaway customer and walks these steps:
1. A purchase with no card asks for payment.
2. A card saved by SetupIntent becomes the default.
3. Operate is bought, and shows active and paid in both Autumn and Stripe.
4. A credit pack and messaging funds add exactly what was paid.
5. A 3-D Secure purchase leaves an open invoice, and paying it settles Autumn's balance.
6. A disputing card opens a dispute.
7. The plan is cancelled.

It needs the sandbox catalog pushed (`billing/sandbox.env.example`) and Autumn's sandbox connected to Stripe test mode.

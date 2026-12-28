# Company-funded contractor ACH

This is an opt-in US/USD pilot for Finance → Team Pay → Pay run. An owner approves one exact set of contractor earnings now or schedules it up to 30 days ahead. The scheduler submits it automatically. Weekly and biweekly **reminders never authorize transfers**. Employees stay in payroll. Supplier workers stay on the supplier payment path.

## Funding and liability

Each cleaning company must own and fund an eligible Stripe Global Payouts financial account. Obtain Stripe approval for this integration and confirm the sender, recipient, fee payer, prefunding, bank transfer, negative balance, return, indemnity and liability terms for the applicable jurisdiction and account. Proceed only if the company bears payout costs under those terms. Code cannot override the provider contract or guarantee Selestial has zero exposure. Do not use a Selestial-owned account, pooled customer receipts, an unrelated Connect balance or the platform billing key.

The company adds cleared funds directly with Stripe. This integration does not pull money from the company's bank. It checks the company's available USD before the batch and again before each submission. Stripe controls acceptance and debits. A balance check is a snapshot, not a bank hold. Other activity can consume funds and a run can partially succeed. Do not enable overdraft funding or a fallback to platform funds.

For two contractors owed $350 and $230, a configured illustrative $2 buffer per recipient requires $584 available. Stripe receives $350 and $230 as the transfer amounts. The buffer is never sent or deducted from contractor pay. Actual fees are determined by Stripe. Reconcile the provider statement for charges, returns, separately invoiced costs and any excess buffer. No automatic fee accounting or sweeps are included.

## Provision one company

1. Use an isolated Convex sandbox and test data first. Deploy the schema, backend and UI together. Leave ACH_SEND unset until the setup is verified. Use separate test and live deployments. Never load sandbox keys into a live ledger.
2. Complete provider onboarding, funding and bank enrollment through Stripe. Confirm the company owns the sending account. Set its Stripe FinancialAccount metadata field `selestial_company` to the exact Convex company ID. Verify the financial account is open, in the US and has an available USD balance. Check access to API version `2026-12-16.endive` with the actual account before enabling.
3. Have the contractor select direct deposit and the company verify their preference. Independently confirm each contractor’s identity, bank ownership and active ACH capability with Stripe. Verify the recipient and bank method belong together and to the intended contractor. Require an independent check of changes to the mapping. Store IDs only. Never enter bank numbers or credentials in chat, source control, logs or client fields.
4. Use an approved company-specific restricted credential with financial-account read and payout-intent create/read permission. Confirm the selected API permissions and third-party integration are supported by Stripe. If unavailable, leave the route off. Store the credential as a backend secret named `ACH_KEY_<companyId>` in the relevant Convex environment. Only `rk_test_` or `rk_live_` prefixes matching the mode are accepted. Limit deployment-admin access and rotate on compromise. The existing Stripe payment connection is separate.
5. Set the server variable `ACH_CONFIG_<companyId>` to the following JSON with verified values. Use the actual deployment URL from CONVEX_CLOUD_URL and the current confirmed payoutPreferences record ID. Set the fee buffer to cover the verified fee schedule conservatively. The per-run limit includes all buffers and is not a daily limit. This manual server configuration is intended for a small pilot, subject to environment size limits.

```json
{
  "company": "<companyId>",
  "deployment": "https://<deployment>.convex.cloud",
  "account": "fa_<companyAccount>",
  "mode": "test",
  "reserveCents": 200,
  "maxRunCents": 100000,
  "destinations": {
    "<cleanerId>": {
      "recipient": "acct_<stripeRecipient>",
      "bank": "usba_<stripeBankMethod>",
      "preference": "<confirmedPreferenceId>"
    }
  }
}
```

6. For sandbox set `ACH_SEND=test`. This switch applies to all configured companies in that deployment. Check the test badge, destination suffix, fee buffer and time in company time. The date input uses device time. Verify insufficient funds, changed method, account restrictions, cancellation, unknown responses, late returns and duplicate requests. Review the UI on desktop and mobile. Test jobs still reserve ledger rows.
7. Before live activation run the repository type check and `vitest run convex/lib/finance/stripeAch.test.ts convex/teamPayRelease.test.ts` from the complete checkout. Repeat a provider end-to-end test with actual Stripe sandbox credentials. Verify ACH-only delivery, the exact recipient amount, where fees post and how Stripe reports returns. The isolated development checks used mock Stripe responses and substituted dependencies for the surrounding app. They do not establish provider eligibility or production readiness.
8. With explicit production authorization, separately provision each live company's restricted credential, live account, live recipient IDs and `mode` of `live`. Set `ACH_LIVE_URL` to the exact production deployment URL. Verify every enabled company before setting `ACH_SEND=live` last. Start with a small authorized payment and reconcile it before expanding.

## Operations and recovery

- The owner reviews amounts, bank method suffixes, fee buffer and scheduled time. Approval reserves earnings and tips. A new bank preference requires new provisioning and review. The review is valid for an hour. Maximum 50 recipients per run. A scheduled run can be canceled before dispatch. The scheduler checks owner authority, company state, holds, tax blockers, amounts and pinned payment details again. Runs over an hour late fail closed.
- Turn off new submissions by unsetting ACH_SEND. Cancel pending schedules and retain read credentials for reconciliation. A switch change cannot revoke a request already authorized or submitted. For emergencies, also use Stripe controls. No route falls back to charging the platform.
- A full-run balance failure releases unsent reservations. After dispatch, inspect every recipient separately. A failed preflight restores only unsent pay. A committed request uses one durable operation key. Timeouts or unexpected replies freeze payment until verified. Never retry in Stripe, create a replacement payment or manually mark an unknown payment paid.
- For a missing reference, a privileged operator should search the correct company's Stripe activity using the original operation key in `metadata.selestial_operation`. Once the matching intent is identified, invoke internal `payRelease.sendAch` with `paymentId`, `readOnly: true` and `recoverRef` set to the Stripe intent ID. This performs a verified GET only. A mismatch stays reserved. If Stripe cannot locate a request, escalate to Stripe and engineering for documented reconciliation. No automatic reset or resend exists.
- Automated GET checks begin after five minutes, then move to hourly and daily for roughly 90 days. Use Check status for a fresh read. Monitor scheduled function errors and reconcile provider statements independently, including later returns. A posted intent means the money left the account. Confirm receipt only after the contractor has received it. A failed, returned or action-required intent stays reserved while it might be retried. Investigate in Stripe and cancel the intent when appropriate. Only a verified canceled intent restores the affected earnings for a fresh approval. The ledger retains the original payment history.
- Operational limits include manual provisioning, no recurring blanket debit authority, no bank pulls, no webhook instant alerts and no automated provider-fee ledger import. Keep independent monitoring and reconciliation in place.

[Stripe Global Payouts](https://docs.stripe.com/global-payouts) · [Send money and handle returns](https://docs.stripe.com/global-payouts/send-money) · [Pricing details](https://docs.stripe.com/global-payouts/supplemental-pricing-information) · [Financial account](https://docs.stripe.com/api/v2/money-management/financial-accounts/retrieve) · [Payout intents](https://docs.stripe.com/api/v2/money-management/payout-intents/create)

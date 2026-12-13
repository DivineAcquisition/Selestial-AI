# Safe recovery in Selestial

## What to check before release

Use the isolated setup in [Release checks](release-checks.md). Use synthetic companies, test emails and Stripe test mode. Keep real links, invoices, one-time codes and customer data out of recordings.

| Exercise | Expected result |
| --- | --- |
| Interrupt the membership check for an existing owner | The owner can retry or sign out. Company setup stays hidden until the check confirms zero memberships. |
| Disconnect during a save for longer than three seconds | A reconnecting notice appears. Leave the tab open. The notice clears once the connection returns. |
| Edit setup from two tabs | On conflict the older tab keeps its edits and asks the owner to resolve the conflict. |
| Submit the same shared form twice in quick succession | Only the first request starts. The form becomes available after it settles. |
| Interrupt a payment confirmation or a card save | Check the existing status. Compare the original attempt with the provider record. No second confirmation should start from the same form. |
| Enter invalid card details in test mode | The customer can edit the details and resubmit. Verify a declined card and a bank challenge separately. |
| Break a single Settings query | Other sections remain usable. Retry just the failed section without reloading the whole page. |
| Use a link with an incomplete invitation | Sign-in still renders. Ask the inviter to send a fresh link. |
| Submit a fresh file, retry it and test another company's retained file | An exact retry leaves one record. The other company's file stays private and intact. |

## Handling an incident

For a server error, ask for the time, the feature and the support reference if displayed. Search the server logs for `selestial.request_failed` and that reference. The reference groups errors by Next.js digest and may repeat. Client-only failures may have no reference. This log deliberately omits the request, query, headers, error message and stack. Provider and framework logs have their own controls.

For an uncertain payment, message or invitation, check the original request and provider status before retrying. Never infer a failure from a timeout. Shared UI guards only prevent overlapping calls on that mounted form. Durable protections belong on the server, including ownership checks, request keys and webhook deduplication.

If a cross-company read or duplicate payment is observed, stop the affected operation and follow the incident and rollback procedures in the release checks. Preserve timestamps and internal record references, and avoid copying secrets into support tickets.

## Extending the shared controls

- Use `userError` for deliberately written server validation and `InputNotice` for local validation. Use `messageOf` for caught errors. Never turn a provider response into validation copy.
- Use separate `useRun` instances for independent actions. Name unsafe confirmations explicitly and set `retryable: false` for external side effects.
- For new file types, check the caller and target record, handle exact retries, verify `freshUpload`, then apply the file policy. Register any new storage references with the shared ownership checks. Freshness alone does not prove uploader identity.
- Keep production file scanning, alert delivery, provider availability and backup restoration as separate operational checks. A local test run cannot establish their production configuration.

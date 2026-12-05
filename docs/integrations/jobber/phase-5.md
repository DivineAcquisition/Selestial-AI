# Jobber integration — Phase 5: invite-only release and live verification

December 4, 2026. Builds on [phase-4.md](phase-4.md).

## What changed: Jobber declined the Marketplace listing

Jobber reviewed Selestial's app and declined to publish it in its App Marketplace. Its reasons:

- Selestial's functionality overlaps Jobber's own clients, quoting, scheduling and invoicing.
- Selestial also falls into Jobber's payment processing and MCP-adjacent categories, which it doesn't support
  for third-party apps.

Jobber's developer pages refuse automated reads, so this rests on search results quoting Jobber's custom
integrations page (developer.getjobber.com/docs/custom_integrations). **Check it in a browser.** It says:

- An app that isn't published stays a **Draft** app. It still works.
- Jobber blocks a Draft app's API access once it is connected to **more than 5 paying Jobber accounts**.
- Jobber developer testing accounts appear not to count. The page doesn't say so directly.

That cap is across all of Selestial, not per company. Going over it would cut Jobber off for every connected
company at once.

**The Owner's decision (December 4, 2026): invite-only.**

- Live Jobber sync stays, for companies Selestial invites, capped at 5 paying accounts.
- Everyone else uses the Jobber export-file import that already exists in Setup.

Not done, deliberately:

- Selestial does not work around Jobber's decision.
- No asking customers to register their own Jobber developer apps or to share credentials.
- No reading Jobber's web pages.

## What was built

| Piece | Where | What it does |
|---|---|---|
| Invitations | `jobberInvites` table, `convex/jobberInvites.ts`, `convex/lib/jobber/invites.ts` | Run from the command line by someone with deployment access (below); no browser, member or support session can change them. At most **5 paying** invitations. A company marked `testing` connects a Jobber developer testing account and doesn't count. An invitation can't be revoked while the company is connected: its Owner disconnects first, choosing whether to keep the records. Deleting a company frees its place. |
| The gate | `connectors.startJobber`, `saveJobberConnection`, both status queries | Only an invited company can start connecting. The check runs again when Jobber sends the Owner back, so an invitation that ended mid-sign-in connects nothing (result `not_invited`). This covers both live sync and the older one-time Jobber read in Setup, since both use the same sign-in. |
| Screens | `jobber/setup-flow.tsx`, `jobber/workspace.tsx`, `setup/connectors.tsx`, `lib/app/integrations.ts` | A company that isn't invited sees "Live Jobber sync is invite-only for now", with a button to **Import a Jobber export**, and no connect button. The Setup card says connecting isn't switched on and points to the export file. The Connected apps card says live sync is invite-only. |
| Live check | `jobberSchema:verify` | Phase 5's read-only check against a connected testing account (below). |

## Inviting a company

```bash
npx convex run --prod jobberInvites:list
```

```bash
npx convex run --prod jobberInvites:invite '{"companyId":"<id>","testing":true,"note":"Our Jobber testing account"}'
```

```bash
npx convex run --prod jobberInvites:invite '{"companyId":"<id>","note":"Design partner"}'
```

```bash
npx convex run --prod jobberInvites:revoke '{"companyId":"<id>"}'
```

Mark `testing` only for a company whose Jobber account is a developer testing account. Marking a paying
account as testing would risk Jobber blocking the app for everyone.

## Live verification on the testing account

Everything up to Phase 4 is **mocked**. These steps are the live checks; keep their results separate. They
run against the Jobber testing account only, never a customer's account, and send nothing to real clients.

1. **Invite and connect.** Invite your company with `"testing":true`. Then connect in Settings › Jobber with the
   Jobber testing account, and start syncing.
2. **Run the live check:**

   ```bash
   npx convex run --prod jobberSchema:verify '{"companyId":"<id>"}'
   ```

   It is read-only. It reads Jobber's schema and the first page of each record type. It returns only:
   - whether each query Selestial sends was accepted, and how many records came back;
   - whether each status word the findings compare against exists in Jobber's enums;
   - whether each webhook topic the sync relies on exists;
   - whether the candidate visit mutations exist, plus every visit mutation the account offers.

   No client, job or other business data is returned. Paste the output back so the field names, status words
   and mutation candidates can be corrected.
3. **Webhooks.** Add the URL and topics in the Developer Center (phase-2.md). Edit a quote and a visit in the
   testing account, and confirm each change reaches Selestial within a minute.
4. **Failure cases, live, on the testing account:**

   | Case | How to check |
   |---|---|
   | Wrong account | Connect a second testing account to a company whose records came from the first: refused with "That's a different Jobber account". |
   | Cross-company | Connect the same testing account from a second company: refused ("already connected to another Selestial company"). |
   | Interrupted import | Start syncing and redeploy mid-import: it resumes from its saved cursor without duplicates. |
   | Recurring visits | A recurring job in the testing account shows each visit in Records and the Calendar. |
   | Duplicate and out-of-order webhooks | Edit the same visit twice quickly: the record ends on the latest version. |
   | Throttling | A large testing import finishes; the sync log shows waits, not failures. |
   | Quote accepted before a queued follow-up | With follow-ups on "Ask me first" and a Selestial test client who consented, make a new quote, approve the follow-up, then accept the quote in Jobber before it sends: it is stopped. Use your own address as the test client's. |
   | Disconnect | Disconnect with "Keep the records": anything pending is stopped, and the records become a snapshot. |
   | Findings without outreach | Right after the import, no message is queued for any client. |

5. **Visit changes stay off** until `verify` shows the real mutation names. Correct `lib/jobber/writes.ts`,
   try each change once on the testing account, then set `verified: true`. Add the matching write scope in the
   Developer Center first.
6. **Invite design partners.** Invite paying companies one at a time, up to 5, and watch `jobberInvites:list`.

## Tests

All mocked. `convex/jobberInvites.test.ts` has 3 tests:

- **Who can connect:**
  - A company that isn't invited can't connect, and is told to use an export.
  - An invited one can.
  - An invitation revoked mid-sign-in connects nothing.
- **The cap:**
  - Paying invitations stop at 5.
  - A testing account doesn't count, but changing it to paying does.
  - A connected company's invitation can't be revoked.
- **The live check:**
  - It reports accepted and failed queries, found and missing status words and topics, and candidate mutations.
  - It returns no client data and writes nothing to Jobber.

A new render test shows the invite-only screen with the export link and no connect button. Existing tests now
invite their company before connecting.

## Still depends on you

- Read Jobber's custom integrations page in a browser, and confirm the 5-paying-account limit and that testing
  accounts don't count. If Jobber's terms say anything further about an app it declined, that comes first.
- The live steps above, on the testing account.
- Choosing which companies to invite.

## Known limitations

- Invitations are changed from the command line, not a screen.
- Selestial can't tell whether a connected Jobber account is a paying or a testing one. The `testing` flag is
  whoever sets it saying so.

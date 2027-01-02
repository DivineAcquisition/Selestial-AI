# QuickBooks Online

The Owner connects the company's QuickBooks Online company from **Settings › Connected apps › QuickBooks**
(`/app/settings/connected-apps/quickbooks`). The connection is made, checked (the company's name is read back) and kept working.
Once the Owner turns it on, invoices, payments and refunds are copied into QuickBooks: see "Copying" below.

Code: `convex/quickbooks.ts` (functions), `convex/lib/quickbooks/oauth.ts` (configuration, discovery, token
calls), `convex/lib/quickbooks/api.ts` (accounting API calls and retries), `convex/lib/quickbooks/schema.ts`
(tables), `src/components/app/screens/quickbooks-setup.tsx` (screen), tests in `convex/quickbooks.test.ts`.

## How it works

| Concern | What Selestial does |
|---|---|
| Endpoints | Read from Intuit's discovery document (`/.well-known/openid_configuration`, or `openid_sandbox_configuration`), cached for a day and kept in `quickbooksDiscovery` so the sign-in address can be built in a mutation. Only `*.intuit.com` addresses are accepted. Intuit's documented defaults are used only before the first read. |
| Sign-in (CSRF) | `startConnect` (Owner only) issues a random one-time `state`; only its hash is stored, for ten minutes. The callback refuses a missing, unknown, reused or expired state before exchanging anything, and checks the person is still the Owner. |
| Tokens | The code is exchanged with HTTP Basic auth (client id and secret). Both tokens are sealed with `MAILBOX_TOKEN_KEY`, bound to the connection id. Nothing reaches a browser. |
| Refreshing | The access token (about an hour) is reused until five minutes before it expires, then refreshed. Intuit's newest refresh token is stored before anything else, every time. |
| Expired access token | A 401 from the API: refresh once and try the call again. |
| Expired or revoked refresh token | `invalid_grant`: the connection becomes `needs_reconnect`, the tokens are deleted, and the Owner gets a "Reconnect QuickBooks" card on Home and Connected apps (operations check `quickbooks`). |
| Syntax and validation errors | A 400 from the API is not retried. Intuit's Fault details (code, message, detail, field) are kept in the error, e.g. `[2020] Required param missing … (field: Line)`. |
| Error log | Every QuickBooks error is written to the deployment's logs as one JSON line (`"event":"quickbooks_error"`, with `step`, `kind`, `status`, `intuitTid`, `companyId`, `connectionId`; never a token), and the last one is kept on the connection (`lastError`) and shown to the Owner until a later check succeeds. |
| Support | The QuickBooks screen has a "Contact Selestial support" link that pre-fills the company, realm, last error and its `intuit_tid`. Reconnect cards also offer "Contact support". |
| Transient failures | Network errors, 429 and 5xx are retried up to three times (0.5s, 1s, 2s, or longer when Intuit sends `Retry-After`). Errors carry Intuit's `intuit_tid` for support. |
| Reconnecting | The same sign-in. The same QuickBooks company brings the same connection back; a different one replaces it and the old authorization is revoked. |
| Disconnecting | Owner only. The tokens are deleted and the authorization is revoked at Intuit's revocation endpoint. Company deletion does the same. |
| Disconnected in QuickBooks | Intuit's "Disconnect URL" is `/quickbooks/disconnected` (public). Intuit has already ended access; Selestial notices on the next call (`invalid_grant`) and asks the Owner to reconnect. |

No OAuth Playground or offline tool is used: every token comes from the Owner's own sign-in.

## Copying invoices, payments and refunds

One way, from Selestial to QuickBooks. Code: `convex/quickbooksSync.ts`, what each record becomes: `convex/lib/quickbooks/map.ts`,
screen: `src/components/app/integrations/quickbooks-copying.tsx`, tests: `convex/quickbooksSync.test.ts` (a stand-in for Intuit).

**Not proven against Intuit yet.** On a live QuickBooks company it is offered only while `QUICKBOOKS_SYNC` is `on` for the Convex
deployment. A sandbox company may always use it. Run the sandbox check below before setting it.

| Selestial | QuickBooks |
|---|---|
| Client | Customer. The one already there with the same name, unless its email says it is someone else; then a new one with a mark after the name. |
| Issued invoice | Invoice, with each line on the product "Cleaning services (Selestial)", posting to the income account the Owner chose. |
| Sales tax | A line on "Sales tax collected (Selestial)", posting to the account chosen for tax. Every line is marked not taxable, so QuickBooks adds none of its own. It doesn't appear in QuickBooks' own sales tax reports. |
| Credit | A line below zero on the invoice. |
| Payment | Payment against the invoice, into the account chosen for money received. |
| Refund that settled the bill | Refund receipt. |
| Refund the customer still owes | Nothing: it is listed for the bookkeeper. |
| Voided invoice or payment | Voided. |
| Tips, card fees, expenses, pay, disputes | Not copied. |

- **When:** every ten minutes, and on "Copy now". Only invoices issued from the day the Owner chose.
- **Never twice:** `quickbooksRecords` keeps which record there is which record here, by QuickBooks company, so reconnecting copies nothing
  again. When an answer is lost, the record is looked for by Selestial's note on it before it is asked for again.
- **Checked:** QuickBooks' total has to equal the invoice's, or the invoice is listed and takes no payments.
- **Changes:** an invoice changed here is written again there, over any edit made to its lines in QuickBooks.

### The sandbox check, before turning it on for anyone

With a sandbox company connected (see "Testing with a sandbox company"), turn copying on and compare in QuickBooks:

1. An invoice with two lines, a discount and tax: same total, tax in the chosen account.
2. A part payment, then the rest: the invoice shows paid, the money is in the chosen account.
3. A credit, a refund with credit, and a voided invoice.
4. Turn on automated sales tax in the sandbox company and repeat 1. This is the likeliest place for Intuit to differ from the stand-in.
5. Press "Copy now" several times, disconnect, connect again and turn it on: nothing appears twice.

Then set `QUICKBOOKS_SYNC` to `on`, and update the wording in `src/lib/app/integrations.ts` and `src/lib/marketing/content.ts`, which say it
isn't open yet.

## Setting it up

1. In the Intuit Developer portal, create an app with the **Accounting** scope (`com.intuit.quickbooks.accounting`).
2. Redirect URI (Development and Production): `https://app.selestial.io/oauth/quickbooks/callback`
   (passed straight through to the backend by `next.config.ts`), or the backend's own
   `https://<deployment>.convex.site/oauth/quickbooks/callback`.
3. Disconnect URL: `https://www.selestial.io/quickbooks/disconnected`. Launch URL / Connect URL:
   `https://app.selestial.io/app/settings/connected-apps/quickbooks`. Privacy policy:
   `https://www.selestial.io/privacy`. EULA: `https://www.selestial.io/eula`.
4. On the Convex deployment (`npx convex env set`):

| Variable | Value |
|---|---|
| `QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_CLIENT_SECRET` | The app's Development keys (sandbox) or Production keys |
| `QUICKBOOKS_ENVIRONMENT` | `sandbox` (default) or `production`, matching the keys |
| `QUICKBOOKS_REDIRECT_URI` | Optional: `https://app.selestial.io/oauth/quickbooks/callback` |
| `MAILBOX_TOKEN_KEY` | Already set for Google; seals the QuickBooks tokens too |
| `QUICKBOOKS_SYNC` | `on` offers copying on live QuickBooks companies. Leave unset until the sandbox check has passed |

Without the client id and secret the screen says QuickBooks isn't available and nothing is attempted.

## Testing with a sandbox company

With `QUICKBOOKS_ENVIRONMENT=sandbox` and the Development keys, connect from the screen, sign in with the
Intuit developer account and choose the sandbox company. Then: **Check connection** (reads the company name),
**Disconnect** (revokes at Intuit), and connect again. To test reconnecting after Intuit ends access,
disconnect Selestial from inside the sandbox company's Apps page; the next check marks it "needs
reconnecting" and the reconnect card appears.

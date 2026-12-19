# Selestial Mobile: architecture

The mobile app (`mobile/`, Expo SDK 58, React Native, TypeScript) is a client of the same Convex backend and Clerk
sign-in as the web app. It adds no backend of its own: a few functions exist only because the phone needed something
the web did not already have. Setup, commands and the two-phone test are in [mobile/README.md](../../mobile/README.md).

## Principles

- **The server decides.**
  - Which companies and roles a sign-in may open comes from `api.mobile.contexts`.
  - Which buttons a visit shows comes from what `api.myWork.visit` reports.
  - Every refusal shows the server's words (`ConvexError` data `{ code, message }`).
  - The role switcher grants nothing: every function checks membership or the My Work binding again.
- **One calculation.**
  - The Home card's booked value is `convex/lib/metrics/dayBook.ts`, shared with reporting.
  - A cleaner's earnings are `convex/lib/finance/statement.ts`, the same statement as their statement link.
  - The phone formats numbers and computes nothing else.
  - Payment is never inferred from completion: "Paid" comes only from Team Pay's payment records.
- **No model calls to render or refresh.** Agents run only when the person asks (Ask Selestial,
  `api.agentChat.send`) or through their usual server-side triggers.
- **Nothing secret or server-side in the client.**
  - Types come from generated declarations (`mobile/.convex-types`, built by `scripts/api-types.mjs`).
  - At runtime the app uses Convex's `anyApi` references.
  - Metro sees only `mobile/`. Lint bans server, Next.js and SDK imports.
  - `scripts/check-bundle.mjs` scans the exported bundles for backend code, server SDKs and secret-shaped strings.

## Backend added for mobile

| File | What |
| --- | --- |
| `convex/mobile.ts` | `contexts`; `ownerHome` (day book card, "Next" visits, agent activity); `notices` / `cleanerNotices` and their mark-read mutations; `registerDevice` / `unregisterDevice`; `myAssignmentForJob` |
| `convex/mobilePublic.ts` | `environment`: the deployment's Clerk issuer(s) and contract version, so the app can refuse a mismatched build (listed in the public-query allowlist) |
| `convex/mobilePush.ts` | Expo push delivery: prepare (re-authorises each device), send, record tickets, check receipts, retry with backoff, retire unregistered devices |
| `convex/lib/mobile/push.ts` | which events become notices, and for whom (dedupe 6 h); the Expo message shape, which carries ids only |
| `convex/lib/mobile/schema.ts` | `mobileInstallations` (one row per app install and sign-in context) and `mobileNotices` |
| `convex/lib/metrics/dayBook.ts` | the day's booked value and counts for the company's local day |
| `convex/lib/finance/statement.ts` | the cleaner statement, shared by the statement link and `api.myWork.earnings` |
| `convex/myWork.ts` | `earnings`, `profile` (added) |
| `convex/mobileDevSeed.ts` | synthetic two-phone seed; refused on production, and on non-sandbox backends unless `MOBILE_DEV_SEED=on` |

Mobile tables are included in company deletion and data export.

## The app

- **Session** (`src/lib/session.tsx`):
  - Reads the contexts, restores the last choice per person from secure storage, and notices when the open context is
    gone.
  - Leaving a context (switch, loss or sign-out) unregisters this install's push for it and purges its offline queue.
- **Routes** (`src/app`):
  - Signed-out screens: `sign-in`, `sso-callback`.
  - Context screens: `choose` and `connect` (My Work link).
  - `notifications`.
  - `office/*` (tabs plus job, approval, chat and conversation screens), each guarded by `Stack.Protected` on the
    active context's kind.
  - `cleaner/*` (tabs plus the visit screen).
- **Offline** (`src/lib/offline`):
  - Pure rules (`rules.ts`, unit tested); the SQLite queue and private photo copies (`queue.ts`); replay (`replay.ts`).
  - Only checklist ticks and photos are queued.
  - Replay reads the visit through My Work before each batch, uploads a photo once (reusing its storage id for up to
    90 minutes), and attaches it with the queue id as `clientKey`.
  - A change shows "Received" only after the mutation returns.
- **Push** (`src/lib/push.ts`, `src/lib/pushRoutes.ts`):
  - Permission is asked only from a button.
  - A token is requested only when the build has an EAS project id.
  - Tapping a notification parses its target, switches to the right context if needed and opens the screen. It never
    runs a mutation, a tool or an approval.
- **Telemetry** (`src/lib/telemetry.ts`):
  - Logs only in development builds.
  - Redacts portal tokens, push tokens, JWTs, keys, emails and phone numbers.
  - There is no analytics SDK.

## Environments

`app.config.ts` gives each `APP_ENV` its own name, bundle identifier and URL scheme:

- `development`: `io.selestial.mobile.dev`, `selestial-dev://`
- `preview`: `io.selestial.mobile.preview`, `selestial-preview://`

Any other value fails the build. There is no production identity. `src/lib/env.ts` refuses a build whose:

- Clerk key isn't `pk_test_`;
- Convex URL or web origin is a production host;
- Clerk issuer differs from the backend's (`api.mobilePublic.environment`).

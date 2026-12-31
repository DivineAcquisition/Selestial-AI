# Configuration: every setting, where it is read, and where it lives

Audited December 4, 2026 against the code on `main` (7e40d2d), the Vercel project `selestial-ai`, and the
live Convex deployment `stoic-gazelle-731`. Only setting **names** were read. No value appears here, and none
should ever be added.

## The rule

A setting lives where the code that **reads it runs**, and nowhere else.

| Runtime | Where its settings live | What belongs there |
|---|---|---|
| **Convex** (`convex/`) | Convex dashboard › Deployment › Settings › Environment Variables, or `npx convex env set`. One set per deployment. | Every provider credential and every integration: AI, email, texting, payments, billing, Google, HighLevel, QuickBooks, Square, Jobber, Meta CAPI, webhooks' signing secrets, the sealing keys. **All third-party calls are made here.** |
| **Next.js server** (Vercel functions, `src/`) | Vercel › selestial-ai › Settings › Environment Variables, scoped to Production / Preview / Development. | Only what the site's own server needs: Clerk's server key, the form-signing secret it shares with Convex, host routing, and the server Places key for address search. |
| **Browser** (`NEXT_PUBLIC_*`) | Vercel, same screen. Inlined into public JavaScript at build time. | Public identifiers only: the Convex address, the Clerk publishable key, restricted browser API keys, analytics ids. **Never a secret.** |
| **Build** (`scripts/build.mjs`) | Vercel. Production: the live backend's production deploy key. Preview: a Convex **preview** deploy key, which can create preview deployments only. | `CONVEX_DEPLOY_KEY`. The two targets must hold different keys. |
| **A company's own accounts** | The database, sealed (AES-256-GCM) and tied to the company's connection row. See "Customer credentials" below. | OAuth tokens, API keys and tax ids a company gives Selestial. Never an environment variable. |
| **Operator scripts** (`scripts/`, `tests/e2e/`, `tutorials/`) | The operator's own shell or a git-ignored `.env.local`. | Run by hand on a laptop. Never in Vercel or Convex for this reason alone. |

Next.js calls one provider directly: Google Places, for address search (`src/app/api/address/route.ts`, with
`GOOGLE_PLACE_API`), so suggestions keep working where a browser key is refused. It answers only Selestial's
own pages, and never returns the key. Its limits (90 a minute per visitor, `ADDRESS_SEARCHES_PER_DAY` for
everyone, default 20,000) are kept in Convex (`convex/rateLimits.ts`) through `PUBLIC_FORM_SECRET`, because a
count in one server copy's memory limits nothing on Vercel; without the backend it falls back to its own count. Otherwise, file uploads go straight to Convex storage,
and Clerk's `/v1/environment` read needs no secret. Every SDK in `package.json` that talks to a provider
(`@anthropic-ai/sdk` included) is imported only under `convex/`. So apart from `GOOGLE_PLACE_API` and, when
Turnstile is turned on, `TURNSTILE_SECRET_KEY` (read only by the public form actions and the build's secret check, for
Cloudflare's Siteverify; `src/lib/turnstile/`), a provider key in Vercel has no reader.

**A value is copied into a second runtime only when both runtimes read it.** Each such copy is listed in
"Values held in both places, and why".

## Which backend each environment uses (verified December 4, 2026)

| Environment | Site | Convex backend | How it was checked |
|---|---|---|---|
| **Production** | Vercel Production (www, app, link, access, … selestial.io) | `stoic-gazelle-731` (live) | Build log of `dpl_CYxuKC7RVYVWMGC2qu74nJDrryEC`: "Deploying code to [Production] … stoic-gazelle-731" and "The app connects on https://stoic-gazelle-731.convex.cloud". Its browser bundle holds that address and a `pk_live_` Clerk key. ✅ |
| **Preview** | Vercel Preview (every pull request) | **Its own Convex preview deployment**, once Preview holds a preview `CONVEX_DEPLOY_KEY`. Until then: none. The live address is stripped at build time and refused at run time. | Verified in Vercel on December 31, 2026: `NEXT_PUBLIC_CONVEX_URL` is still Production **and** Preview; Clerk keys and `CONVEX_DEPLOY_KEY` are Production only. Code now refuses a production key or a live Clerk key on Preview. Working previews need the dashboard steps in "Preview: its own backend and sign-in". |
| **Development** | `next dev` on a laptop | Whatever the developer's `.env.local` names (`npx convex dev` writes it) | Vercel's Development scope holds only `BLOB_READ_WRITE_TOKEN`, so `vercel env pull` gives no backend. |
| **Test backend** | — | `terrific-avocet-835` (documented in 06-deployments.md) | **Not verified**: this session holds only the live deploy key, and the test backend could not be reached from here. |

Fixed in code by this audit: `scripts/build.mjs` now treats the live backend's `.convex.cloud`,
`.convex.site` and custom-domain addresses alike, using the same rule as `isLiveBackend()` in
`src/lib/app/server-backend.ts` (convex/environment.test.ts covers all three).

## Findings, and what to change in the dashboards

None of these was changed by the audit. Every removal below was checked: the name has no reader in the
runtime that holds it (repository-wide search, tests and scripts included), and production keeps working
without it. Vercel's **sensitive** values cannot be read back, so once one is removed it is gone. Save a
copy in the password manager first if the value might still be wanted somewhere else.

### 1. Provider secrets in Vercel that the site never reads, exposed to every preview (do first)

All of these are scoped **Production and Preview**, so any branch's preview build can read them. Each
provider's real key is already in Convex, where the code reads it.

| Vercel name | Read by the site? | The Convex setting that is actually used |
|---|---|---|
| `STRIPE_SECRET_KEY` | No | `STRIPE_SECRET_KEY` (Convex) |
| `STRIPE_PUBLISHABLE_KEY` | No | `STRIPE_PUBLISHABLE_KEY` (Convex serves it to the pay page) |
| `STRIPE_WEBHOOK_SECRET` | No: no code reads this name | `STRIPE_CONNECT_WEBHOOK_SECRET`, `STRIPE_BILLING_WEBHOOK_SECRET` (Convex) |
| `STRIPE_CONNECT_KEY` | No: no code reads this name | `STRIPE_SECRET_KEY` (Convex; Connect uses the platform key) |
| `TELNYX_API_KEY` | No | `TELNYX_API_KEY` (Convex) |
| `TELNYX_PUBLIC_KEY` | No | `TELNYX_PUBLIC_KEY` (Convex) |
| `CLAUDE_API_KEY` | No: no code reads this name | `ANTHROPIC_API_KEY` (Convex) |
| `GOOGLE_PRIVATE_KEY` | No: no code reads this name | `GOOGLE_SERVICE_ACCOUNT_JSON` (Convex) |
| `GOOGLE_CLIENT_ID` | No | `GOOGLE_CLIENT_ID` (Convex); the browser's picker uses `NEXT_PUBLIC_GOOGLE_CLIENT_ID` |

**Action:** delete all nine from Vercel.

### 2. Other Vercel settings with no reader

| Vercel name | Why it is unused | Action |
|---|---|---|
| `CONVEX_PROD_DEPLOY_KEY` | The build reads `CONVEX_DEPLOY_KEY`. Two copies of the live deploy key. | Delete. |
| `CLERK_JWT_ISSUER_DOMAIN` | Read only by Convex (`convex/auth.config.ts`), where it is set. | Delete from Vercel. |
| `CLERK_PUBLISHABLE_KEY` | Used only if `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is missing (see "Plain names" below). Production has the `NEXT_PUBLIC_` one, so this copy is never used. | Keep only one; delete either. |
| `GOOGLE_PICKER_API` | `NEXT_PUBLIC_GOOGLE_PICKER_API_KEY` was added on December 4, 2026, which fixes the Drive picker. This name is now accepted as a fallback too, but the `NEXT_PUBLIC_` one wins. | Keep only one; delete either. |
| `BLOB_READ_WRITE_TOKEN` | Read only by `tutorials/scripts/publish.mjs`, run on a laptop. Vercel flags it "readable-secret". | Scope to **Development only** (for `vercel env pull`), or keep it only in the operator's shell. |

### 3. Preview needs its own backend

`NEXT_PUBLIC_CONVEX_URL` is one value shared by Production and Preview, and that value is the live backend's
address. Production works because the production build replaces it with `stoic-gazelle-731.convex.cloud`
(`scripts/convex-address.mjs`). A preview build strips the live address. It does **not** point Preview at
the sandbox (`terrific-avocet-835`): that backend is shared with every session.

**Action:** follow "Preview: its own backend and sign-in" below. Do not put the production deploy key or
production Clerk keys on Preview.

### 4. Convex settings with no reader

On `stoic-gazelle-731`:

| Convex name | Why it is unused | Action |
|---|---|---|
| `CLERK_SECRET_KEY` | Convex never calls Clerk's API; it verifies tokens against `CLERK_JWT_ISSUER_DOMAIN`. A server secret copied without a need. | Delete from Convex. |
| `CLERK_FRONTEND_API_URL` | Not read. | Delete. |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Browser setting; Convex never reads it. | Delete. |
| `FOUNDING_ORIGIN` | Read only by the site's host routing (`src/lib/hosts.ts`). | Delete from Convex. |
| `GOOGLE_PICKER_API`, `GOOGLE_PLACES_API` | Not read under these names anywhere. | Delete. |
| `ELEVENLABS_API_KEY` | Read only by the tutorial narration scripts on a laptop. | Delete from Convex; keep in the operator's shell. |
| `SQUARE_ACCESS_TOKEN` | Deliberately never read (`convex/lib/finance/square.ts`): each company connects its own Square account by OAuth. A platform token that could reach a merchant account should not exist. | Delete, and revoke it in Square's developer dashboard. |

### 5. Settings the code reads that the live backend does not have

All are optional, and each has a safe default (the feature is off or says "not connected"). The ones worth
deciding on:

| Name | Without it |
|---|---|
| `TAX_ID_KEY` | Cleaners' taxpayer numbers cannot be collected (they are never stored unsealed). Set it before turning on 1099 collection. |
| `STAFF_BOOTSTRAP_EMAIL` | Only matters before the first staff admin exists. Leave unset. |
| `TEST_RECIPIENTS` | Ignored on production. **Required on the test backend.** |
| `SIGNATURE_PROVIDER`, `SIGNATURE_WEBHOOK_SECRET` | E-signature is "not connected". |
| `PLATFORM_SMS_*` | Platform verification codes and notices by text are off. |
| `SUPPORT_ACCESS`, `SUPPORT_EMAILS` | Support sessions and support emails are off. |

### 6. Customer credentials (verified in code; one defect fixed)

Every credential a company gives Selestial is stored in the database, never in an environment variable:

- **Sealed:** AES-256-GCM with a random IV (`convex/lib/recruiter/secrets.ts`). The additional data is the
  owning connection's id, so a ciphertext copied onto another company's row does not decrypt.
- **Company-scoped:** each row carries `companyId`, or hangs off a connection row that does.
- **Never exported:** the data export lists these tables as never leaving.

| Table | Holds | Scoped by |
|---|---|---|
| `googleCredentials` | Google refresh token | `companyId`, connection |
| `mailboxCredentials` (recruiter) | Gmail refresh token | `companyId`, connection |
| `highlevelCredentials` | HighLevel access and refresh tokens | `companyId`, connection |
| `quickbooksCredentials` | QuickBooks access and refresh tokens | `companyId`, connection |
| `squareConnections` | Square access and refresh tokens | `companyId`, connection |
| `connectorCredentials` | Housecall Pro / Jobber credentials | `companyId`, connection |
| `quoSecrets` | Quo API key, webhook secret | connection (→ `quoConnections.companyId`) |
| `qualityCredentials` | Review-platform keys and webhook keys | `companyId`, connection |
| `textingSetups`, `textingRequests` | The company's EIN for carrier registration (bound to `taxid:<companyId>`) | `companyId` |
| `taxDocuments` | Cleaners' taxpayer numbers (sealed with `TAX_ID_KEY`, bound to the worker) | `companyId` |
| `careMessages` | Sealed client-care intake text | `companyId` |
| `googleOAuthStates`, `squareOAuthStates`, `oauthStates` (recruiter) | Tokens between Google/Square/Gmail's return and the connection being saved, bound to the state | hashed one-time state; minutes |
| `highlevelPendingInstalls` | Tokens of an install no company has claimed yet | hashed one-time claim; expires |

**Fixed:** deleting a company removed `quoConnections` but not `quoSecrets`, which has no `companyId`. A
company that closed without disconnecting Quo first left its sealed key behind. The deletion plan can now
name child tables reached through an index (`children` in `convex/lib/trust/companyDeletion.ts`), and
`convex/companyDeletion.test.ts` checks both the cleanup and that every named index exists.

Sealing keys (`MAILBOX_TOKEN_KEY`, `TAX_ID_KEY`) live only in Convex. Changing one makes every value sealed
with it unreadable, so connections must be made again. `MAILBOX_TOKEN_KEY` seals more than mailboxes
(every connection above uses it). The name is historical.

## Plain names the website also accepts

The website reads public settings by their `NEXT_PUBLIC_` name, and also accepts the plain name when the
`NEXT_PUBLIC_` one is missing (`scripts/public-env.mjs`, applied by `next.config.ts`). If both are set, the
`NEXT_PUBLIC_` name wins. Only values that are public by nature are accepted this way, because the value ends
up in the browser. Each must also look right: a secret saved under one of these names by mistake is refused,
and the build log names the setting (never its value).

| `NEXT_PUBLIC_` name | Also accepted as |
|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `CLERK_PUBLISHABLE_KEY` (must start `pk_live_` or `pk_test_`) |
| `NEXT_PUBLIC_SITE_ORIGIN` | `SITE_ORIGIN` (an https address) |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | `GOOGLE_CLIENT_ID` (`….apps.googleusercontent.com`) |
| `NEXT_PUBLIC_GOOGLE_PICKER_API_KEY` | `GOOGLE_PICKER_API_KEY`, `GOOGLE_PICKER_API` (a Google browser key, `AIza…`) |
| `NEXT_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER` | `GOOGLE_CLOUD_PROJECT_NUMBER` |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | `GOOGLE_MAPS_API_KEY` (a Google browser key; never `GOOGLE_MAPS_SERVER_KEY`) |
| `NEXT_PUBLIC_META_PIXEL_ID` | `META_PIXEL_ID` |
| `NEXT_PUBLIC_GA4_ID`, `NEXT_PUBLIC_GOOGLE_ADS_ID` | `GA4_ID`, `GOOGLE_ADS_ID` |
| `NEXT_PUBLIC_VERCEL_ANALYTICS`, `NEXT_PUBLIC_ATTRIBUTION_COOKIE` | `VERCEL_ANALYTICS`, `ATTRIBUTION_COOKIE` (`1`) |

Not accepted under a plain name: `NEXT_PUBLIC_CONVEX_URL`. The build sets the backend's address itself and the
preview safety check reads that one name. No secret has a public alias.

Like every `NEXT_PUBLIC_` setting, these are built into the site, so changing one needs a redeploy.

## Values held in both places, and why

| Value | Vercel reads it for | Convex reads it for |
|---|---|---|
| `PUBLIC_FORM_SECRET` | Signing public form submissions in server actions (`src/app/**/actions.ts`) | Checking those signatures |
| `APP_ORIGIN`, `LINK_ORIGIN`, `ADMIN_ORIGIN`, `HQ_ORIGIN` | Which host serves which pages (`src/lib/hosts.ts`) | Building links in emails and texts |
| `NEXT_PUBLIC_SITE_ORIGIN` / `SITE_ORIGIN` | Canonical links, sitemap | Fallback for every link it builds |
| `NEXT_PUBLIC_META_PIXEL_ID` / `META_PIXEL_ID` | The browser Pixel | Server-side Conversions API events (same public dataset id) |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_ID` | The Drive picker in the browser | Google OAuth (public client id) |
| `NEXT_PUBLIC_ATTRIBUTION_COOKIE` | Writing the attribution cookie | Reading it on sign-up |

`PUBLIC_FORM_SECRET` is the only secret in this table, and the two copies must match.

`CLERK_SECRET_KEY` and `PUBLIC_FORM_SECRET` are not in the project's own variable list, yet production
reads them: the live sign-in page renders, which `src/proxy.ts` allows only when both Clerk keys are set.
They come from a team-level shared variable or an integration. Keep them **Production only** there too.

## The full table

**Sensitivity:** **Secret** (a credential; leaking it is an incident) · **Public** (ships to browsers or is
safe to publish) · **Config** (not secret, but server-side).

**Environments:** **Prod** = Vercel Production + Convex `stoic-gazelle-731`. **Preview** = Vercel Preview +
that branch's Convex preview deployment. **Dev** = a laptop's `.env.local` + a developer's own Convex deployment. "Optional" means
the code has a safe default.

### Vercel: the Next.js server and browser

| Name | Purpose | Location | Sensitivity | Environments |
|---|---|---|---|---|
| `NEXT_PUBLIC_CONVEX_URL` | The Convex client address (`<name>.convex.cloud`, never `.convex.site`) | Vercel | Public | Prod: the live backend. Preview: leave unset; the preview build sets it to that branch's Convex preview deployment. Dev: the laptop's backend |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk sign-in in the browser | Vercel | Public | Prod (`pk_live_`), Preview and Dev (`pk_test_`) |
| `CLERK_SECRET_KEY` | Clerk session checks in `src/proxy.ts` and server components | Vercel (currently team-shared) | Secret | Prod; Preview and Dev with a development instance key |
| `PUBLIC_FORM_SECRET` | Signs public form submissions to Convex | Vercel **and** Convex (must match) | Secret | Prod, Preview (test value), Dev |
| `TURNSTILE_MODE`, `TURNSTILE_FORMS` | Whether Turnstile runs (`off` default, `observe`, `enforce`) and on which forms (`waitlist`, `early_access`, `texts`, `founding_claim`); docs/website/03-cloudflare-rollout.md §4.2. `TURNSTILE_MODE=off` turns every form off | Vercel | Config | Prod: `observe`, `waitlist` (December 23, 2026). Unset = off |
| `TURNSTILE_FORM_MODES` | A mode of its own for a listed form: `waitlist=enforce,texts=observe` | Vercel | Config | Optional; not set |
| `TURNSTILE_FORM_HOSTNAMES` | Host names of its own for a form: `texts=link.selestial.io`. Default: the host that serves it | Vercel | Config | Optional; not set |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (plain name `TURNSTILE_SITE_KEY` accepted) | Turnstile widget site key | Vercel | Public | Prod (real key); Preview and Dev only Cloudflare's test keys |
| `TURNSTILE_SECRET_KEY` | Siteverify from the form actions, and the build's check that Cloudflare knows it (`scripts/turnstile-secret-check.mjs`) | Vercel | Secret | Prod (real key, **Production only**); Preview and Dev only Cloudflare's test secret |
| `TURNSTILE_HOSTNAMES` | Host names a token may be solved on for the public site's forms (default: its host). No wildcards, no preview hosts on production | Vercel | Config | Optional |
| `NEXT_PUBLIC_SITE_ORIGIN` | Canonical address, link previews, sitemap | Vercel | Public | Prod |
| `APP_ORIGIN`, `LINK_ORIGIN`, `ADMIN_ORIGIN`, `HQ_ORIGIN`, `FOUNDING_ORIGIN`, `DOCS_ORIGIN`, `UPDATES_ORIGIN`, `STATUS_ORIGIN` | Which host serves which pages (docs/foundation/02-hosts.md) | Vercel (`APP_`/`LINK_`/`ADMIN_`/`HQ_ORIGIN` also Convex) | Public | Prod only; unset elsewhere so one host serves every page |
| `GOOGLE_PLACE_API` | Address search from the site's server (`src/app/api/address/route.ts`), tried first | Vercel | Secret (server key; never shipped to browsers, and not accepted as a plain name for the browser key) | Prod; optional elsewhere |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Address search in the browser, used when the server key is missing or can't answer | Vercel | Public (referrer-restricted) | Prod; optional elsewhere |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Google Drive picker sign-in | Vercel | Public | Prod |
| `NEXT_PUBLIC_GOOGLE_PICKER_API_KEY` | Google Drive picker (added December 4, 2026) | Vercel | Public (restricted) | Prod |
| `NEXT_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER` | Google Drive picker app id | Vercel | Public | Prod |
| `NEXT_PUBLIC_META_PIXEL_ID` | Meta Pixel on allowed public pages, after consent | Vercel | Public | Prod |
| `NEXT_PUBLIC_ATTRIBUTION_COOKIE` | `"1"` keeps campaign attribution in a first-party cookie | Vercel | Public | Prod |
| `NEXT_PUBLIC_VERCEL_ANALYTICS`, `NEXT_PUBLIC_GA4_ID`, `NEXT_PUBLIC_GOOGLE_ADS_ID` | Analytics tools, each only after consent (`src/lib/consent/tools.ts`) | Vercel | Public | Prod, optional (none set today) |
| `NEXT_PUBLIC_GHL_CHAT_WIDGET` | The public marketing chat widget. On unless set to `off` (`src/lib/marketing/ghl-chat.ts`) | Vercel | Public | Optional; unset means on |
| `NEXT_PUBLIC_TUTORIAL_DEMO` | Tutorial recording mode | Laptop | Public | Dev only |
| `CONVEX_DEPLOY_KEY` | Production: the live backend's production deploy key. Preview: a Convex preview deploy key (`preview:…`). Never the same value on both targets (`scripts/build.mjs`) | Vercel | Secret | Prod: production key. Preview: preview key |
| `VERCEL_ENV`, `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA` | Set by Vercel | Vercel (system) | Config | Automatic |

### Convex: platform and identity

| Name | Purpose | Sensitivity | Environments |
|---|---|---|---|
| `CLERK_JWT_ISSUER_DOMAIN` | Which Clerk instance's tokens Convex trusts | Config | Prod, Preview, Dev (each its own instance) |
| `CLERK_WEBHOOK_SECRET` | Verifies Clerk's user webhooks | Secret | Prod, Preview |
| `ACTION_LINK_SECRET` | Signs cleaner, invitation and other action links (32+ characters) | Secret | All; must not change on a live backend |
| `MAILBOX_TOKEN_KEY` | Seals every company credential (32 bytes, base64) | Secret | All; different per backend, never changed on a live one |
| `TAX_ID_KEY` | Seals cleaners' taxpayer numbers (`docs/operations/12-tax-key.md`) | Secret | Prod, before 1099 collection is turned on |
| `TAX_ID_KEY_PREVIOUS` | Opens numbers sealed with the key before, only while it is being replaced | Secret | Only during a replacement |
| `PLATFORM_SMS_KEY` | Keyed hash of phone numbers for platform texts (falls back to `ACTION_LINK_SECRET`) | Secret | Optional |
| `SITE_ORIGIN`, `APP_ORIGIN`, `LINK_ORIGIN`, `ADMIN_ORIGIN`, `HQ_ORIGIN` | Building links in email and texts | Config | Prod; test backend its own preview hosts |
| `ALLOWED_APP_ORIGINS` | Extra return addresses OAuth flows may send someone back to | Config | Optional |
| `PUBLIC_API_ORIGIN` | The public address of HTTP routes, once `api.selestial.io` serves them | Config | Optional (see 06-deployments.md) |
| `MOVED_TO` | A retired backend forwards its old addresses here | Config | Test backend only |
| `TEST_RECIPIENTS` | The only addresses a non-production backend may email or text | Config | **Preview/test backend only** (required there) |
| `STAFF_BOOTSTRAP_EMAIL` | Names the first staff admin | Config | Once, on a new backend |
| `SIGNUP_ALERT_EMAILS` | Comma-separated addresses emailed each time someone creates a Selestial account (`convex/signupAlerts.ts`) | Config | Prod, optional; unset sends nothing |
| `SUPPORT_ACCESS`, `SUPPORT_ASSISTANT`, `SUPPORT_ASSISTANT_MONTHLY_USD`, `SUPPORT_EMAILS`, `SUPPORT_REPLY_DOMAIN` | Help & Support switches, budget, receiving domain | Config | Optional |
| `MCP_SERVER` | `on` opens `/api/mcp` to outside assistants ([MCP](../mcp/00-architecture.md)). Vercel decides whether it answers; Convex tells the screens. Open to every company on Operate or above, and staff can close one | Config | Vercel and Convex, prod; unset answers 404 |
| `MCP_SIGN_IN` | `on` lets assistants connect by signing in, once Clerk is set up for it ([steps](../mcp/00-architecture.md#turning-signing-in-on-production)) | Config | Vercel and Convex, prod; unset leaves access tokens only |
| `CONVEX_CLOUD_URL`, `CONVEX_SITE_URL` | Set by Convex; production detection and webhook addresses | Config | Automatic |

### Convex: AI

| Name | Purpose | Sensitivity | Environments |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | Claude for every agent | Secret | Prod; test backend with its own key |
| `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` | Other model providers in the AI registry (`convex/lib/ai/registry.ts`); OpenAI also generates images | Secret | Optional |
| `ELEVENLABS_API_KEY` | ElevenLabs speech to text (Scribe): transcribes recordings added to Company Knowledge (`convex/lib/ai/elevenlabs.ts`). Without it, transcription says it isn't set up and charges nothing | Secret | Optional |
| `CHAT_MODEL`, `SALES_MODEL`, `RECRUITER_MODEL`, `DISPATCH_MODEL`, `QUALITY_MODEL`, `RETENTION_MODEL`, `CARE_MODEL`, `INBOX_AI_MODEL`, `OPENROUTER_CHAT_MODEL` | Which model each agent uses (`claude`, `mock`, …) | Config | Prod; `mock` in tests |
| `CHAT_MONTHLY_RUNS`, `MEDIA_IMAGES_PER_MONTH`, `MEDIA_VIDEOS_PER_MONTH` | Usage caps | Config | Optional |
| `CHAT_MOCK_FALLBACK`, `CARE_DEBUG`, `SALES_DEBUG`, `AI_EVAL`, `AI_EVAL_MAX_FALSE_POSITIVES` | Test and debugging switches | Config | Dev/tests only |
| `CF_AI_GATEWAY_ENABLED`, `CF_AI_GATEWAY_TASKS`, `CF_ACCOUNT_ID`, `CF_AI_GATEWAY_ID` | The Cloudflare AI Gateway pilot (`convex/lib/ai/gateway.ts`, docs/website/03-cloudflare-rollout.md §5). Refused on the production backend whatever they say | Config | **A developer's own backend only**; never Prod |
| `CF_AI_GATEWAY_TOKEN` | The pilot's AI Gateway token, sent only to the gateway (`cf-aig-authorization`). An AI Gateway token, never a global Cloudflare API key | Secret | **A developer's own backend only**; never Prod |

### Convex: email and texting

| Name | Purpose | Sensitivity | Environments |
|---|---|---|---|
| `EMAIL_PROVIDER` | `resend` or `mock` | Config | All |
| `RESEND_API_KEY` | Sends email | Secret | Prod; test backend a separate key |
| `RESEND_WEBHOOK_SECRET` | Verifies Resend delivery webhooks | Secret | Per backend (each endpoint has its own) |
| `EMAIL_FROM`, `NOTIFY_EMAIL_FROM`, `COMPANY_EMAIL_FROM`, `RECRUITER_EMAIL_FROM` | Sender addresses by kind of mail | Config | Prod |
| `SALES_REPLY_DOMAIN` | Receiving domain for replies to Sales mail | Config | Prod |
| `MESSAGING_PROVIDER` | `telnyx` or `mock` | Config | All |
| `TELNYX_API_KEY` | Sends texts, manages numbers | Secret | Prod; the test backend refuses purchases anyway |
| `TELNYX_PUBLIC_KEY` | Verifies Telnyx webhooks | Public (a verification key) | Prod |
| `TELNYX_MESSAGING_PROFILE_ID`, `TELNYX_WEBHOOK_URL`, `TELNYX_BALANCE_ALERT_DOLLARS` | Messaging profile, webhook address override, low-balance alert | Config | Prod |
| `PLATFORM_SMS_CODES_FROM`, `PLATFORM_SMS_CODES_PROFILE_ID`, `PLATFORM_SMS_NOTICES_FROM`, `PLATFORM_SMS_NOTICES_PROFILE_ID`, `PLATFORM_SMS_CODES_PER_HOUR` | Selestial's own platform texts | Config | Optional |
| `ADDRESS_SEARCHES_PER_DAY` | The daily ceiling on server address searches for everyone together (`convex/rateLimits.ts`); default 20,000 | Config | Optional |
| `SMS_COMPANY_PER_MINUTE`, `SMS_NUMBER_PER_MINUTE` | Send-rate limits | Config | Optional |
| `MOBILE_APP` | Opens the backend to the mobile app (docs/mobile/00-architecture.md). `on`: its functions answer, phones can register and its in-app notices are written. Anything else: all of it is closed | Setting | Development and sandbox only; unset on production |
| `MOBILE_PUSH` | `on`, with `MOBILE_APP=on`: notices also go to registered phones through Expo (`exp.host`) | Setting | Optional; unset: in-app notices only |
| `MOBILE_DEV_SEED` | `on` lets the mobile test seed run on a development backend that isn't the sandbox. It refuses production whatever this says | Setting | Development only |
| `MESSAGING_BILLING`, `MESSAGING_RATE_CARD`, `MESSAGING_BILLING_SUBSIDY_NOTE` | Metering texts against credits | Config | Optional |

### Convex: money

| Name | Purpose | Sensitivity | Environments |
|---|---|---|---|
| `STRIPE_SECRET_KEY` | Selestial's Stripe platform key (Connect) | Secret | Prod `sk_live_`; test backend `sk_test_` (live keys are ignored there) |
| `STRIPE_PUBLISHABLE_KEY` | Served by Convex to the pay page | Public | Prod; test `pk_test_` |
| `CONNECT_PAY_KEY` | Contractor pay's own Stripe account (docs/finance/connect-pay.md). Never the key above itself | Secret | Unset: off |
| `CONNECT_PAY_COMPANIES`, `CONNECT_PAY_SEND`, `CONNECT_PAY_LIVE_URL`, `CONNECT_PAY_MAX_RUN_CENTS` | Who contractor pay is open to, its on switch, the one deployment for real money, and the most one run can charge | Setting | Unset: off |
| `COMPANY_STRIPE_PAY`, `COMPANY_STRIPE_PAY_SEND`, `COMPANY_STRIPE_PAY_MAX_RUN_CENTS` | Contractor pay from a company's own Stripe account (docs/finance/own-stripe-pay.md): who it is open to (IDs, or `all`), its on switch (`live` on production, `test` elsewhere), and the most one run can pay | Setting | Unset: off |
| `STRIPE_CONNECT_WEBHOOK_SECRET`, `STRIPE_BILLING_WEBHOOK_SECRET` | Verify Stripe webhooks | Secret | Per backend |
| `BOOKING_AUTOMATIC_CHARGES` | `live` lets companies' live Stripe accounts save and charge a customer's card with their permission (docs/booking/00-architecture.md, section 13). Anything else: test accounts only | Setting | Optional; unset until it was checked against Stripe |
| `PAYMENT_HOLDS` | Card holds before a visit (docs/finance/payment-protection.md). `test`: companies on Stripe test accounts. `live`: live accounts too, and only with `BOOKING_AUTOMATIC_CHARGES=live`. Unset: off everywhere | Setting | Optional; unset until the sandbox step in that document is done |
| `BOOKING_CAPABILITIES_OFF` | Stops `pairs`, `plans`, `auto_balance`, `credits` or `referrals` (comma separated) for every company at once | Setting | Optional |
| `AUTUMN_SECRET_KEY`, `AUTUMN_WEBHOOK_SECRET` | Plans and credits | Secret | Prod `am_sk_live_`; test `am_sk_test_` |
| `BILLING_RATE_CARD`, `BILLING_TOP_UP_PACKS`, `EARLY_OFFER`, `RECRUITER_CHECKOUT`, `SELESTIAL_RECRUITER_CREDITS` (sandbox override only), `RETENTION_OFFERS`, `RETENTION_ACROSS_PRICE_CHANGE` | Pricing and offers | Config | Prod |
| `SQUARE_APPLICATION_ID`, `SQUARE_APPLICATION_SECRET` | Square OAuth app (each company connects its own account) | ID: Public · Secret: Secret | Prod |
| `SQUARE_WEBHOOK_SIGNATURE_KEY`, `SQUARE_OAUTH_REDIRECT_URI`, `SQUARE_WEBHOOK_URL` | Square webhook verification and exact registered addresses | Key: Secret · others Config | Prod |
| `QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_CLIENT_SECRET`, `QUICKBOOKS_ENVIRONMENT`, `QUICKBOOKS_REDIRECT_URI` | QuickBooks OAuth app (docs/integrations/quickbooks.md) | Secret for the secret, Config otherwise | Prod `production` keys; test `sandbox` |

### Convex: Google, CRM and scheduling

| Name | Purpose | Sensitivity | Environments |
|---|---|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` | Google OAuth app (Gmail, Calendar, Business Profile, Ads, Drive) | Secret for the secret | Prod |
| `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_CLOUD_PROJECT` | Selestial's own Google Cloud project (Pub/Sub management) | Secret / Config | Prod |
| `GOOGLE_PUBSUB_TOPIC`, `GOOGLE_PUBSUB_PUSH_SERVICE_ACCOUNT` | Gmail push notifications | Config | Prod |
| `GOOGLE_MAPS_SERVER_KEY` | Routes API drive times (server key) | Secret | Prod |
| `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_API_VERSION` | Google Ads. The first is Selestial's switch for it: Google retired the token and ignores the value | Secret / Config | Prod |
| `AD_LAUNCHES` | Opens Marketing › Launch ads: `on` for everyone, `test:<company id>` for one company on Google test accounts. Any other value keeps it closed (`docs/marketing/07-launch.md`) | Config | Off in Prod until the live checks are done |
| `HIGHLEVEL_CLIENT_ID`, `HIGHLEVEL_CLIENT_SECRET`, `HIGHLEVEL_INSTALL_URL`, `HIGHLEVEL_API_VERSION`, `HIGHLEVEL_REDIRECT_URI` | HighLevel marketplace app (each company installs it) | Secret for the secret | Prod |
| `GHL_PRIVATE_INTEGRATION_TOKEN`, `GHL_LOCATION_ID` | Selestial's **own** HighLevel sub-account, for its prospects | Secret / Config | Prod only |
| `GHL_TRACKING_TOKEN`, `GHL_TRACKING_LOCATION_ID` | Funnel tracking into the Selestial Trial pipeline (`docs/marketing/ghl-funnel-tracking.md`) | Secret / Config | Prod only |
| `JOBBER_CLIENT_ID`, `JOBBER_CLIENT_SECRET` | Jobber OAuth app | Secret for the secret | Prod |
| `ICLOSED_API_KEY`, `ICLOSED_WEBHOOK_SECRET` | Selestial's own call bookings (iClosed) | Secret | Prod only |
| `HUNTER_API_KEY`, `HUNTER_PLATFORM_USE`, `HUNTER_CREDIT_COST_MICROS` | Prospector's data source (Hunter). No paid call until `HUNTER_PLATFORM_USE=approved`; Key health reads the free account endpoint for plan and credits left | Secret (the key) | Prod only |
| `CAL_WEBHOOK_SECRET`, `CALENDAR_PROVIDER` | Selestial's own demo bookings (Cal.com); interview calendars | Secret / Config | Optional |
| `DEMO_CAL_EVENT_TYPE_IDS`, `DEMO_CAL_ORGANIZERS`, `DEMO_CAL_FIELDS` | Which Cal.com events are Selestial's sales calls, and extra question identifiers (docs/sales/demo-follow-up.md) | Config | Prod only |
| `RELEASE_EMAILS`, `RELEASE_EMAIL_FROM` | Product news from HQ (docs/releases/00-runbook.md): whether it may really send (unset: never), and its own address, with no fallback | Config | Prod only |
| `UPDATES_ORIGIN` | Only to give the updates page another name than `updates.` in front of the site's. On Convex, where update emails link to; unset, they link to `/updates` on `SITE_ORIGIN`, which leads to the same page | Config | Optional |
| `DOCS_ORIGIN` | On Convex too, the same value as the site's: where the public changelog is read, and where product news links go. Unset: `SITE_ORIGIN` | Config | Optional |
| `VISIT_NOTICES` | `on` lets companies turn on automatic notices to customers, cleaners and the office (docs/notifications/02-rollout.md). Unset: every automatic one is off and can only be previewed. A message a person chooses to send is not behind it | Config | Unset until the rollout is approved |
| `DEMO_SEQUENCE_SENDING`, `DEMO_SEQUENCE_TEST_INBOX`, `DEMO_SEQUENCE_TEST_HANDSET` | Whether emails and texts around sales calls really send (unset: never), and the one inbox and phone for tests | Config | Prod only |
| `DEMO_FOUNDER_EMAIL_FROM`, `DEMO_HOST_EMAIL` | Malik's verified sending address, and the address copied on every booking email and told when something is waiting | Config | Prod only |
| `DEMO_SMS_FROM`, `DEMO_SMS_PROFILE_ID` | The dedicated number and messaging profile for sales call texts. Never the sign-in code, notice, Growth or a company's number | Config | Prod only |
| `DEMO_RESEARCH_SEARCH` | `on` allows web searches when reading up on a company before its call | Config | Prod only |
| `ACQUISITION_MESSAGES_LIVE`, `ACQUISITION_BOOKING_GRACE_MINUTES` | Whether acquisition follow-ups really send | Config | Prod only |
| `SIGNATURE_PROVIDER`, `SIGNATURE_WEBHOOK_SECRET` | E-signature provider | Config / Secret | Optional |
| `META_PIXEL_ID`, `META_CONVERSIONS_API_ACCESS_TOKEN`, `META_CONVERSIONS_API_ENABLED`, `META_GRAPH_API_VERSION`, `META_TEST_EVENT_CODE` | Meta Conversions API (docs/marketing/meta-conversions.md) | Token: Secret · others Config | Prod; `META_TEST_EVENT_CODE` required on a test backend |

### Operator scripts (a laptop's shell only)

| Name | Read by | Sensitivity |
|---|---|---|
| `CLERK_SECRET_KEY` | `scripts/auth-doctor.mjs`, `scripts/auth-emails.mjs`, tutorials | Secret |
| `STRIPE_SECRET_KEY`, `AUTUMN_SECRET_KEY`, `MAILBOX_TOKEN_KEY`, `ACTION_LINK_SECRET` | `scripts/retention-sandbox-check.mjs`, migration scripts. Use test keys. | Secret |
| `BLOB_READ_WRITE_TOKEN` | `tutorials/scripts/publish.mjs` | Secret |
| `ELEVENLABS_API_KEY` | `tutorials/scripts/narrate.mjs` | Secret |
| `INSTANT_SHINE_URL`, `INSTANT_SHINE_KEY` | Migration dry runs (`scripts/migration`) | Secret |
| `SMOKE_BASE`, `E2E_SITE`, `E2E_SHOTS`, `AUTH_E2E_BASE`, `TRUST_E2E_BASE`, `TUTORIAL_BASE`, `TUTORIAL_DEMO_SUBJECT`, `VISUAL_OUT`, `SALES_SNAPSHOT_DIR` | Test and tutorial runners | Config |
| `SELESTIAL_PRODUCTION_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_SITE_URL` | Set by `scripts/build.mjs` / `npx convex deploy` during the build | Config (automatic) |

CI (`.github/workflows/ci.yml`) holds **no** settings: it builds with no backend and no keys, and fails
if `CONVEX_DEPLOY_KEY` or a production `VERCEL_ENV` ever appears.

## Preview: its own backend and sign-in

Each pull request gets a Convex preview deployment named after the Git branch. Production's deploy path is
unchanged: only `VERCEL_ENV=production` with the live production key deploys `stoic-gazelle-731`. A preview
key cannot deploy to production. The build refuses a production or development key on Preview, refuses
`pk_live_` / `sk_live_` on Preview, strips the live backend address, and refuses to publish a preview whose
Convex address is the live backend or the sandbox.

The product has no seeded company. A new preview backend starts empty; the reviewer signs up and creates a
company. Do not load the sandbox sample onto a preview.

These dashboard steps cannot be done from the repository. Names only; never paste a value into git.

### Convex (project that holds `stoic-gazelle-731`)

1. Project Settings › Generate Preview Deploy Key. This key looks like `preview:<team>:<project>|…`.
2. Project Settings › Default environment variables, for **preview** deployments (new preview deployments
   copy these; existing ones keep what they already have):

| Name | Preview default |
|---|---|
| `CLERK_JWT_ISSUER_DOMAIN` | The **development** Clerk instance issuer (`https://<name>.clerk.accounts.dev`), never production Clerk |
| `ACTION_LINK_SECRET` | A new random value, 32+ characters, not production's |
| `PUBLIC_FORM_SECRET` | A new random value; the same value goes on Vercel Preview |
| `MAILBOX_TOKEN_KEY` | 32 random bytes, base64; not production's |
| `TEST_RECIPIENTS` | The team's own test emails and phones |
| `EMAIL_PROVIDER` | `mock` |
| `MESSAGING_PROVIDER` | `mock` |

Do not copy production provider keys onto preview defaults. A preview backend is not production by name, so
it already refuses live sends except to `TEST_RECIPIENTS`.

### Clerk (development instance)

Use the existing development instance (docs/foundation/03-authentication.md), not production Clerk and not
the sandbox Clerk app. Confirm it has the `convex` JWT template. Development instances accept Vercel preview
hosts; if sign-in is refused, add the preview host in Clerk.

### Vercel › selestial-ai › Environment Variables

| Name | Production | Preview |
|---|---|---|
| `CONVEX_DEPLOY_KEY` | Keep the existing **production** key. Production only. | Add the **preview** deploy key. Preview only. |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Keep `pk_live_…` | Add the development `pk_test_…` |
| `CLERK_SECRET_KEY` | Keep `sk_live_…` | Add the development `sk_test_…` |
| `PUBLIC_FORM_SECRET` | Keep the production value | Add the preview value (must match Convex preview defaults) |
| `NEXT_PUBLIC_CONVEX_URL` | Production only: `https://stoic-gazelle-731.convex.cloud` | **Remove Preview** from this variable so a preview cannot inherit the live address. The preview build sets the branch backend itself. |

Leave `APP_ORIGIN` and the other host settings Production only, so a preview host can serve every page.

After those are saved, redeploy a pull request and confirm the preview build log says it is deploying that
branch's Convex preview deployment, and that the address is not `stoic-gazelle-731`.

## Checking that each key works

Staff › Key health (`/staff/keys`) checks, on request, every provider key on the backend the page is connected
to. Each check is one harmless request: a read, an OAuth refresh with a made-up token (the provider says whether
the app's id and secret are right without issuing anything), or a request missing its required fields that the
provider refuses before acting. Nothing is sent, charged or changed. Keys that can only be proven when a
provider calls in (webhook signing secrets), or only alongside a company's own account (Google Ads), are marked
"Set" after a format check. The page keeps verdicts and short words only, never a key or a provider's answer
(`convex/lib/keyHealth.ts`, `convex/keyHealth.ts`, table `keyChecks`). Run it after changing any key, and open
it on the test backend's site to check that backend separately.

A key Convex holds that no code reads (section 4) is not checked: the check runs only what the code uses.

## Keeping this true

- A new `process.env.X` in `convex/` goes into Convex only. A new one in `src/` is either `NEXT_PUBLIC_`
  (public) or one of the few server settings above. Add a row here in the same pull request.
- A provider key is never added to Vercel. If the site seems to need one, the call belongs in a Convex action.
- A company's credential is never an environment variable: seal it with `seal(value, connectionId)` in a
  table that has `companyId`, or name it as a child in the deletion plan.
- Re-check names (never values): `npx convex env list | grep -oE '^[A-Z][A-Z0-9_]*='` and Vercel ›
  Settings › Environment Variables.
- A new provider key gets a check in `KEY_CHECKS` (convex/lib/keyHealth.ts), so Key health covers it.

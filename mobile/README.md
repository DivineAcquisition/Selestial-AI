# Selestial Mobile

One iOS and Android app with two experiences, chosen from what the server says this sign-in may open:

- **Owner, Manager, Office:** Home · Jobs · Agents · Inbox
- **Cleaner (My Work):** Today · Schedule · Earnings · Profile, plus the visit flow

It is a companion to the web app. It uses the same Convex functions and the same Clerk sign-in, and it has no backend
of its own. For how the pieces fit together, see [docs/mobile/00-architecture.md](../docs/mobile/00-architecture.md).

> Development and internal preview only. This repository has no production bundle identifier, store listing, release
> channel or production EAS profile. TestFlight and Google Play publication are separate decisions, made outside this
> folder.

## Layout

```
mobile/
  app.config.ts        identity per APP_ENV (development | preview): name, bundle id, scheme, plugins, permissions
  eas.json             development, development-simulator, preview (internal distribution only)
  metro.config.js      resolves only mobile/node_modules; the web app's node_modules, src and convex are blocked
  eslint.config.js     Expo lint + bans on server, Next.js and secret-holding imports, and on console
  scripts/api-types.mjs    generates .convex-types/ (backend API types, declarations only, git-ignored)
  scripts/check-bundle.mjs scans exported bundles for backend code, server modules and secrets
  src/app/             Expo Router routes (sign-in, choose, connect, notifications, office/*, cleaner/*)
  src/components/      UI kit (ui.tsx), visit sections, header
  src/lib/             env checks, session/context, Convex api, offline queue, push, telemetry, formatting
```

The root Next.js app ignores `mobile/` in its tsconfig, ESLint and Vitest configs. The mobile app ignores the root.
Each one installs and runs on its own.

## Mac quick start

You need: macOS with Xcode (for the iOS simulator) and/or Android Studio, Node 22+, npm, and Expo Go or a development
build on a phone.

```bash
cd Selestial-AI
```

```bash
npm ci && npm ci --prefix tools/typescript
```

```bash
cd mobile && npm ci
```

```bash
npm run api-types
```

`api-types` writes the backend API's type declarations to `mobile/.convex-types/`, using the compiler in `tools/typescript`,
so run it after any backend change. Nothing from it is bundled. Without it, typecheck fails.

Create `mobile/.env.local` from `.env.example` and fill in these names (all four are public, build-time values):

| Name | Value |
| --- | --- |
| `EXPO_PUBLIC_APP_ENV` | `development` |
| `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` | the `pk_test_…` key of the Clerk app the dev Convex deployment trusts |
| `EXPO_PUBLIC_CONVEX_URL` | `https://<dev-deployment>.convex.cloud`, never production |
| `EXPO_PUBLIC_WEB_ORIGIN` | the web app for the same backend, e.g. `https://sandbox.selestial.io` |

When the app starts, it refuses to run (with a screen that names the problem) if any of these hold:

- the key is not `pk_test_`;
- the Convex URL or web origin is a production host;
- the backend doesn't have the app turned on (`MOBILE_APP=on`);
- the backend's own Clerk issuer (`api.mobilePublic.environment`) differs from the key's.

Then:

```bash
npm start
```

Press `i` for the iOS simulator or `a` for Android. Expo Go runs most of the app. Push notifications and Google
sign-in need a development build (see Builds).

### Checks

```bash
npm run typecheck
```

```bash
npm run lint
```

```bash
npm test
```

```bash
npx expo-doctor
```

```bash
npm run bundle:ios && npm run bundle:android && npm run check:bundle
```

Exporting the bundles needs the four `EXPO_PUBLIC_` values set (placeholders are fine for a bundle check).

## Development backend

Use the sandbox deployment, or your own Convex dev deployment. Never production.

0. **Turn the app on there:** set `MOBILE_APP=on` on that deployment. Without it the functions made for the app refuse, and
   the app says so at the start. Never on production.
1. **Deploy this branch's functions there first.** The mobile app needs `mobile`, `mobilePublic`, `mobilePush` and
   the My Work earnings and profile queries. The sandbox runs whatever was deployed last
   ([docs/environments/02-sandbox.md](../docs/environments/02-sandbox.md)). From the repository root, using the
   deployment's development key and never a production key:

   ```bash
   npx convex dev --once
   ```

2. **Auth:** the deployment's `CLERK_JWT_ISSUER_DOMAIN` must be the issuer of the Clerk app whose publishable key the
   app uses. On the sandbox this is the "Selestial Sandbox" Clerk application (development instance).
3. **Seed (optional, synthetic):** creates one company, "Novara Cleaning (dev)", with you as Owner. It also creates one
   synthetic contractor whose email is the second tester's sign-in, and one priced, uncovered visit later today with a
   short checklist.
   - The seed refuses to run on production.
   - On a non-sandbox backend it also refuses unless `MOBILE_DEV_SEED=on` is set on that deployment.
   - It sends no invitation and contacts no one.

   ```bash
   npx convex run --deployment-name <dev-deployment> mobileDevSeed:run '{"ownerUserId":"user_…","ownerIssuer":"https://<clerk-frontend-api>","ownerEmail":"owner-tester@…","cleanerEmail":"cleaner-tester@…"}'
   ```

   - `ownerUserId` is your Clerk user id in that development instance.
   - `ownerIssuer` is the instance's Frontend API URL.
   - Optional fields: `timezone` (default America/New_York) and `startsInHours` (default 2).
   - Running it again reuses the same records.
4. **Accounts:** sign-up is restricted on the sandbox Clerk instance. Create both tester accounts in the Clerk
   dashboard (development instance) or through the sandbox web app's invite flow. Use mailboxes you control.

## Signing in and roles

- Sign-in accepts email + password, email code, and Google (development build). It also handles Clerk's new-device
  check and second-factor codes.
- Roles come from `api.mobile.contexts`. Office roles come from memberships; My Work comes from a connected cleaner
  record.
- The company/role switcher only changes which context is shown. It grants nothing, because every function checks
  again.
- **Cleaners connect My Work** with the portal link the office sent. Open it on the phone (`selestial-dev://connect?t=…`
  or paste the link on the Connect screen). The server binds it through `api.myWork.connect` with the same proof as the
  web: a matching verified email, or a recent code from the portal page.
- Expired, revoked, used and wrong-account links show the server's words.
- The token is kept in memory only, removed from the route at once, and redacted from logs.
- Signing out, switching, or losing access clears this phone's push registration and queued field work for that
  context.

## Offline field work

Only checklist ticks and visit photos wait on the phone (expo-sqlite, plus copies of photos in app-private storage).

- **Limits:** 80 changes, 30 photos, 15 MB a photo, 200 MB in all.
- **Identity:** each change has its own id. For a photo, the id is the server's `clientKey`, so a retry never adds a
  second copy.
- **Replay:** before sending, the app reads the visit again through My Work.
- **Status:** a change shows **Received** only after the server's mutation returns. A conflict ("already marked") or a
  refusal stays on screen until the cleaner taps OK.
- **Always live:** check-in/out, breaks, accept/decline, issues, delays, submit, corrections, approvals, chat and texting
  always need a connection at that moment.

## Push

- **Server:**
  - With `MOBILE_APP=on`, notices are written for the in-app notification centre.
  - Push delivery is off unless the deployment sets `MOBILE_PUSH=on` as well as `MOBILE_APP=on`.
  - On the sandbox, the firewall must also allow `exp.host` (`SANDBOX_ALLOWED_HOSTS`).
  - Each send re-checks that the device still belongs to someone allowed to see the notice.
  - Expo tickets and receipts are recorded, failed sends are retried three times, and devices Expo reports as
    unregistered are retired.
- **App:**
  - A push token needs the EAS project id. It is set by default (see Builds).
  - If no id is available, the app registers the device with no token and shows notices in-app only.
- **Credentials:**
  - iOS needs an APNs key and Android needs FCM V1 credentials, both uploaded to EAS (`eas credentials`).
  - None of these are in this repository.
- **Tapping a notification:** the app opens the record (switching to the right company and role if needed) and changes
  nothing.

## Builds (EAS)

| Profile | What | Distribution |
| --- | --- | --- |
| `development` | dev client, APP_ENV=development, Android APK | internal |
| `development-simulator` | dev client for the iOS simulator | internal |
| `preview` | APP_ENV=preview, release-like JS | internal |
| `preview-simulator` | the preview app for the iOS simulator (JS built in, no dev server needed) | simulator |

The EAS project is `@selestial/selestial-mobile` (development only). Its id is the default in `app.config.ts`;
`EAS_PROJECT_ID` overrides it. The project's EAS environment variables (`development` and `preview`) hold the three
public sandbox values: the Clerk publishable key, the Convex URL and the web origin. Nothing secret is stored there.
The repository-root `.easignore` limits every EAS upload to `mobile/` (about 2 MB). The web app and backend are
never uploaded.

```bash
npx eas-cli build --profile development --platform ios
```

```bash
npx eas-cli build --profile development --platform android
```

Device builds need Apple Developer / Google credentials. The `preview-simulator` and `development-simulator` profiles
need neither. Building in the cloud uses EAS build minutes.

## Configuration still to do by hand (not changed by this work)

Clerk (Selestial Sandbox, development instance):
- **Native applications:** enable the Native API. Register the iOS app (Apple Team ID + `io.selestial.mobile.dev`,
  plus `io.selestial.mobile.preview` for previews) and the Android app (`io.selestial.mobile.dev`, with the SHA-256
  fingerprint of the EAS development keystore).
- **Redirect URLs:** allow `selestial-dev://sso-callback`, and `selestial-preview://sso-callback` for previews.
- As checked on this branch, no native applications were registered and sign-up mode was restricted.

Apple and Google: create the APNs key and FCM project for the dev identifiers and upload them through `eas credentials`.

Convex (dev or sandbox only): `MOBILE_APP=on`; `MOBILE_PUSH=on` when you want real pushes; `MOBILE_DEV_SEED=on` on a non-sandbox dev
deployment to allow the seed.

## The two-phone test

1. Phone A signs in as the Owner and opens Novara Cleaning (dev). Home shows today's booked value and one "Next" visit
   that isn't covered.
2. Jobs → the visit → **Offer** to the contractor. The pay comes from Dispatch. The web app's schedule shows the same
   offer.
3. The Owner sends the contractor's portal link from the web app (synthetic contractor, safe test delivery). Phone B
   signs in as the cleaner tester, opens the link (or pastes it on Connect), and lands in My Work.
4. Phone B: Schedule → **Accept**. Phone A's visit shows Covered, without a refresh.
5. Phone B opens the visit:
   1. **Check in** (location only if allowed).
   2. Tick an item. Items that need a photo ask for one first.
   3. Add before and after photos.
   4. **Check out**.
   5. **Submit**.
6. Phone A's visit shows the same photos, the checklist, and the review's actual state.

## What was verified where

- **Static analysis:** typecheck, lint, Expo doctor (20/20), bundle export for iOS and Android, and the bundle scan.
- **The look (web render, not a phone):** after the restyle to the workspace's design system, every tab and the visit,
  decision and notification screens were rendered with react-native-web from a scratch copy whose data hooks return
  real backend output for the synthetic seed, in light and dark, at 390×844. That checks layout and colour, not
  native rendering: fonts, shadows and the tab bar on iOS and Android still need a look on a simulator or phone. The
  sign-in, company chooser, My Work connect, agent chat and text-conversation screens were not rendered (the scratch
  copy has no sign-in and no seeded conversations); they use the same components.
- **Glass and light (web render, not a phone):** the glass tab and top bars, the Agents aura, the docked composer in
  agent chat and the sign-in card (idle and with its light running, using a stand-in for Clerk) were rendered the same
  way, in light and dark. A web render can't show iOS 26 Liquid Glass or how the tint looks on Android; that needs a
  simulator or phone. These changes are JavaScript only (`expo-glass-effect` was already in the native builds), so
  the Android development build `8147c85c` runs them from the dev server with no new build.
- **Unit tests (Jest):** offline rules, push routing, portal-link parsing, time helpers, and that every glass and aura
  gradient parses (React Native silently draws nothing for one it can't read).
- **Backend integration (Vitest + convex-test, synthetic data, no network):** the whole two-phone path above runs
  against the real functions, from the seed through the Owner's view of the submitted evidence. Also covered: access
  restriction, device registration and revocation, push delivery with a stubbed Expo, and the environment contract.
- **After the port onto main of December 30, 2026:** types, lint, Jest and the backend tests ran again. The screens changed
  by it (areas on a visit, "Still coming?" and "I'm on my way", the item on a decision, earnings for people not paid
  through Team Pay) have not been rendered anywhere, and the builds below don't contain them.
- **Not verified:**
  - Nothing ran on a simulator or a phone.
  - No development deployment key was available, so nothing ran against a live dev backend.
  - Three EAS builds ran and finished. This shows the native projects compile with every plugin and module.
    None has been launched.
    - `preview-simulator` for iOS: build `c9d1b855`, from commit `50bf7f23`.
    - `development` APK for Android: build `21dc3979`, from commit `2cd33207`. EAS created and stores its signing
      keystore.
    - `development` APK for Android with the restyle: build `8147c85c`, from commit `f0167919`.
  - Cloud simulators aren't available on the `selestial` Expo account yet (waitlist).
  - There are no APNs or FCM credentials, so there was no real push.
  - Clerk native app registration was not done.
  - A JS bundle that exports cleanly is not evidence that the app works on a device.

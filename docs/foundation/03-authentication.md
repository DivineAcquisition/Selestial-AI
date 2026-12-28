# Signing in

How people get into Selestial, what is built, and what still has to be set outside this repository.

The sign-in service is Clerk. It is used without any of its own screens: every page a person sees is
Selestial's (`src/components/auth`), and Clerk's name appears nowhere in them or in the emails.
Companies, roles and invitations live in the record (Convex), not in the sign-in service.

## Who gets in, and how

| Person | How | What they get |
|---|---|---|
| A business owner | Creates an account, confirms their email, names a company | Owner of that one company |
| Invited staff | Opens an invitation link, signs in or creates an account with the invited email, accepts | The role on the invitation, in that company only |
| An existing user | Signs in | Their companies; a switcher if they have several |
| A cleaner, applicant or customer | Opens a task link sent to them (`/c/...`) | That one task. Never a session, never the workspace |

A task link is not a sign-in. The proxy does not put `/c` behind a session, and signing in or
resetting a password never turns task-link access into membership.

## Pages

| Page | Address |
|---|---|
| Sign in (and the second step, when the service asks for one) | `/login` |
| Create account | `/signup` |
| Check your email (enter the code, send a new one) | `/auth/check-email` |
| Mobile number, then the code texted to it (when the service requires a phone) | `/auth/phone` |
| Email confirmed, or a confirmation link's result | `/auth/verify` |
| After any sign-in: confirm the session, then go on | `/auth/callback` |
| Back from Google: finish the sign-in or sign-up, then go on | `/auth/sso-callback` |
| First sign-in with Google: agree to the Terms (and give a name, if Google shared none) | `/auth/continue` |
| Forgot password | `/forgot-password` |
| Enter the reset code, then set a new password | `/reset-password` |
| Password updated | `/auth/password-updated` |
| Accept an invitation | `/invite/[token]` |
| A link or session that cannot be used | `/auth/error` |
| Workspace setup (name the company, or join one you were invited to) | `/app`, when the person has no company |
| Security: email, password, sessions | `/app/settings#security` |
| People and invitations (Owner) | `/app/settings` |

Every one of them is a drawing of where the person stands, then one question at a time
(`src/components/auth/shell.tsx`; the drawings are in `src/components/art/arrive.tsx`). Creating an account asks for the
email, then a password, then who the person is (name, date of birth) with the Terms and Privacy agreement. A new password
is typed once, with a button to show it. After the email is confirmed, the last question is a mobile number and the code
texted to it. The account is made only once that code is right.

`/sign-in` and `/sign-up` redirect to `/login` and `/signup`. Paths are in `src/lib/auth/routes.ts`.

## How it works

- **Codes, not links.** The service confirms an email, and authorizes a password reset, with a
  six-digit code sent by email. A code works only in the browser where it was asked for. The pages say
  so, and offer a new code after a 30-second wait; the service applies its own limits on top.
- **A confirmed phone number, when the service requires one.** The screens follow the instance's own setting: with
  Phone number required and verified at sign-up, `/auth/phone` is the last step of every new account, by email, from an
  invitation or with Google; with it off (demo, sandbox) nobody is asked. The number is kept on the person's account in the
  sign-in service, which sends and checks the code. It is not copied to the record: the phone for Selestial's notices
  (`convex/myPhone.ts`) is still given and confirmed separately, because texts need their own permission. Accounts made
  before the setting was turned on have no number and are not asked.
- **Nothing moves on until the session is real.** Every sign-in ends at `/auth/callback`, which waits
  for a confirmed session before sending the person anywhere.
- **Return addresses are checked.** `?next=` is used only when it is a plain path under `/app` or
  `/invite/` (`safeNext`). Anything else, including another site, is dropped.
- **The session is checked on the server.** `src/proxy.ts` sends a signed-out request for `/app` to
  sign-in, and sends a signed-in person away from the sign-in pages. The one route handler under
  `/app` checks the session itself as well. The record checks every read and write again, from the
  token alone, and treats another company's record as not found.
- **No stale pages.** `/app` and the sign-in pages are sent `Cache-Control: private, no-store`.
  Signing out replaces the page and ends the session; the workspace unmounts when the session ends.
- **The record gets the full token.** The app always asks the service for the `convex` token, which
  carries the email and whether it is confirmed. The service's plain session token has no email in
  it, so it is never used (`src/components/app/providers.tsx`).
- **Password reset is neutral.** An email with no account gets the same screen and the same sentence
  as one with an account, and no code ever works for it. Only a real failure of the request is shown
  as a failure. Saving a new password signs out every other session, and the page says so only after
  the service has done it.
- **Password rules are the service's.** The forms read the rules in force and tick them off. A
  password is never trimmed or changed.
- **Sensitive changes ask again.** When the service wants the password again before a change (it
  decides when), Settings asks for it and then carries on with the change.
- **Invitations** are made by the Owner, for one email and one role, and last
  `INVITATION_DAYS` (7) days. The link is `<id>.<signature>`; the signature is made with
  `ACTION_LINK_SECRET` and the link is never stored. Accepting needs a session whose confirmed email
  is the invited one. It is idempotent, cannot grant a different role or company, and a new link
  replaces the old one. The Owner can copy the link, send a new one or withdraw it.
- **Company setup is idempotent.** The setup screen sends one key with its request; sending it twice
  makes one company.
- **Google.** `/login` and `/signup` offer "Continue with Google" when the sign-in instance has Google
  turned on (read from its public settings on the server, so the button never appears when it would
  fail). On `/signup` the button waits for the Terms and Privacy agreement, which is sent with the
  request. Google returns to `/auth/sso-callback`, which finishes the sign-in or sign-up and goes on to
  `/auth/callback`, carrying the same checked `?next=` (an invitation still comes back to its invitation).
  A Google account with no Selestial account that started on `/login` is asked to agree on
  `/auth/continue` before anything is made. A sign-in that still needs a second step after Google goes
  back to `/login`, which carries on with it. Accepting an invitation still needs the confirmed email to
  be the invited one, and Google's email arrives confirmed.
- **Two-step sign-in** is not offered from Settings. Sign-in does handle a second step when the
  service asks for one (a code by email on a new device, an authenticator code, a backup code).

## Emails

| Email | Sent by | Template |
|---|---|---|
| Confirmation code (sign-up, email change, new device) | The sign-in service | `scripts/auth-emails.mjs` |
| Password reset code | The sign-in service | `scripts/auth-emails.mjs` |
| Password changed, sign-in email changed, new device, account locked | The sign-in service | `scripts/auth-emails.mjs` |
| Invitation to a company | The record, through Resend | `convex/lib/email/invitation.ts` |

All use one frame (`convex/lib/email/layout.ts`). `node scripts/auth-emails.mjs --apply --app-origin
<workspace address>` installs the first three rows on the sign-in instance; `--check` compares;
`--preview <directory>` writes them to files. No email states how long a code lasts. The invitation
email states the date its link stops working.

## Settings

| Where | Name | What |
|---|---|---|
| Vercel | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | The sign-in instance. The secret key is server-only. |
| Vercel | `NEXT_PUBLIC_CONVEX_URL` | The record. |
| Vercel | `APP_ORIGIN`, and the other host settings | See `02-hosts.md`. The sign-in pages belong to the workspace host. |
| Convex | `CLERK_JWT_ISSUER_DOMAIN` | The sign-in instance's address, so the record trusts its tokens. |
| Convex | `ACTION_LINK_SECRET` | Signs invitation links (and Dispatch's task links). Without it nobody can be invited. |
| Convex | `APP_ORIGIN` | The workspace's address, for the link in the invitation email. |
| Convex | `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM` | Invitation email. Unset: the invitation is made and the Owner copies the link. |

## Setting up a sign-in instance

`node scripts/auth-doctor.mjs` checks an instance and prints what is missing. `--fix` does the two
things the service's API allows. The rest is in its dashboard.

In the dashboard (cannot be done from here):

1. **User & authentication.** Email: on, required, verified at sign-up by code. Password: on.
   **Phone number: on, required, verified at sign-up by SMS code** (off on the demo and the sandbox).
   **Username: off.** Sign-up asks for name, email, password, phone and agreement to the Terms and Privacy
   Policy only; if the service asks for more, the form says setup is unfinished and creates nothing. **Turn
   Phone on only after a version with `/auth/phone` is live:** an older one refuses every new account.
   **Legal consent (Compliance): on**, with Terms `https://www.selestial.io/terms` and Privacy
   `https://www.selestial.io/privacy`. The form sends the agreement with the account, so the service
   records when it was given. People made with the API need `legal_accepted_at`.
2. **Paths.** Sign-in `/login`, sign-up `/signup`, on the application's own domain.
3. **Production only.** Add the domain and its DNS records, and set the production keys on Vercel.
   Custom email templates and removing the service's branding may need a paid plan.

Google (optional; the pages offer it only once it is on):

- **SSO connections → Google: on**, with "Enable for sign-up and sign-in" on. A development instance can
  use the service's shared credentials. **A production instance needs Selestial's own Google OAuth
  client:** in Google Cloud, create an OAuth client of type "Web application", add the "Authorized
  redirect URI" the dashboard shows for Google, and paste the client ID and secret into "Use custom
  credentials". Publish the Google consent screen (app name Selestial, the Terms and Privacy addresses
  above) so it is not limited to test users. The scopes needed are `openid`, `email` and `profile`.
- **Account linking:** keep the default, which links a Google sign-in to an existing account with the
  same confirmed email, so a person who signed up with a password can also use Google.
- `node scripts/auth-doctor.mjs` reports whether Google is on.

With the API (`--fix`, or by hand):

4. **Organizations: off**, or membership optional. With membership required, every session waits on
   a step Selestial does not use, and the app shows "Sign-in is not finished being set up".
5. **A token template named `convex`** with `aud`, `name`, `email` and `email_verified`.

Then: set the Convex and Vercel settings above, run `auth-emails.mjs --apply`, and run the doctor again.

## State of the two instances (as recorded November 16; not re-verified in the December 6 change)

- **Development** (`first-opossum-325`): ready. Steps 1, 4 and 5 done (phone number and username
  turned off, and legal consent turned on to match production, on November 16), emails installed, and
  the dev Convex deployment trusts it. `tests/e2e/auth.mjs` passes against it.
- **Phone number, December 27, 2026:** required and verified at sign-up on production; still off on development, so
  `tests/e2e/auth.mjs` does not reach `/auth/phone` there until it is turned on.
- **Production** (`clerk.selestial.io`): domain, DNS, SSL and email verified. Step 1 matches the list
  above, legal consent is on, and organizations are off. **Step 5 is not done: there is no `convex`
  token template**, so a signed-in person is refused by the record. Create it in the dashboard (JWT
  templates, Convex preset, named `convex`, with the claims above, lifetime 60, clock skew 5). The
  production Convex deployment is not deployed yet and does not trust this instance yet.

## Tests

- `src/components/auth/google.test.tsx`: when the Google button shows, that sign-up holds it until the
  agreement is ticked, what is sent to start Google, and what `/auth/continue` asks for (and refuses to).
- `npm test`: redirects, error wording, password rules, the emails, hosts, and the record's
  invitation and setup rules (accept, wrong email, unconfirmed email, expired, revoked, reissued,
  used, no role escalation, other companies, duplicate memberships, idempotent setup, delivery).
- `tests/e2e/auth.mjs`: a real browser against the running app, a development sign-in instance and
  the dev record. Test people use `+clerk_test@example.com` addresses, which receive no email and
  accept the code 424242; the service's testing token gets the scripted browser past its bot check.
  It removes the people it makes. The companies it makes stay in the dev record.

      NODE_USE_ENV_PROXY=1 CLERK_SECRET_KEY=... node tests/e2e/auth.mjs [screenshot directory]

## Two-step sign-in, staff access, and what is still not built

Rechecked against the code on December 6, 2026; the earlier list here was out of date.

**Built since the list was written** (details and evidence in `docs/operations/08-sign-in-security.md`):

- **Selestial staff access, with a second factor.** The staff console and support sessions require a
  second factor that the backend reads from the person's own verified sign-in token, never from what
  the browser says. Without one the staff functions refuse and the console says why.
- **The Owner can require two-step sign-in for the whole team** (Settings, Team security). Members
  without it are refused by the backend on the next call until they add it.
- **Terms and Privacy pages** exist (`/terms`, `/privacy`) and the sign-up form links to both.

**Depends on the sign-in service's plan, not on code.** On December 6, 2026 the production
instance's plan refused authenticator-app second factors and passkeys. Until the plan changes, no staff
member can open the console on production (unless the Owner deliberately turns on the weaker interim mode
described in `docs/operations/08-sign-in-security.md`), and an Owner cannot require two-step for their
team. The refusal paths are verified on a real backend; a sign-in with a real second factor has not been
run yet (no plan offers one). Nothing should tell customers two-step is available in production before
that.

**Not built:**

- Confirmation by link instead of code. `/auth/verify` shows a link's result if the service is ever
  set to send links, but that path has not been run.
- A member whose access is removed while they have the workspace open is moved to their other
  company or to setup by the record's own refusal; there is no dedicated "access removed" screen.
- Single sign-on (SAML/OIDC) per customer: designed for in `docs/foundation/09-organization-model.md`,
  needs the sign-in service's enterprise plan.

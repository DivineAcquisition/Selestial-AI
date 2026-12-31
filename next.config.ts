import type { NextConfig } from "next";

import { fillPublicSettings } from "./scripts/public-env.mjs";
import { assertTurnstileBuild } from "./src/lib/turnstile/config";

/**
 * Public settings saved under a plain name (GOOGLE_CLIENT_ID for NEXT_PUBLIC_GOOGLE_CLIENT_ID, and the others in
 * scripts/public-env.mjs) are used when the NEXT_PUBLIC_ name is missing. Only public values qualify, and only
 * when they look right: anything else is refused here, by name, and never reaches a browser.
 */
const publicSettings = fillPublicSettings(process.env);
for (const name of publicSettings.refused) console.warn(`${name} doesn't look like a public value, so the website doesn't use it.`);

/**
 * Turnstile switched on with settings it can't use (a missing key, an unknown form, test keys on production, a secret
 * in the public setting) stops the build, so it is never promoted. Off, the default, checks nothing else
 * (src/lib/turnstile/config.ts).
 */
assertTurnstileBuild(process.env);

/**
 * The presenter demo's Recording mode previews a page at phone size inside the same site (Content Studio › Recording,
 * src/components/app/presenter/recording.tsx), so a demo build may frame its own pages. Every other build, production
 * included, still refuses to be framed at all.
 */
const presenterDemoSite = process.env.NEXT_PUBLIC_PRESENTER_DEMO?.trim().toLowerCase() === "on" && process.env.NEXT_PUBLIC_SANDBOX?.trim().toLowerCase() !== "on";

const securityHeaders = [
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: presenterDemoSite ? "SAMEORIGIN" : "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

/**
 * The backend's HTTP routes address, from the app's own connection address (<name>.convex.cloud →
 * <name>.convex.site). The production build always sets the deployment's own address (scripts/next-build.mjs).
 */
function convexSite(): string | null {
  const match = /^https:\/\/([a-z0-9-]+)\.convex\.cloud\/?$/i.exec(process.env.NEXT_PUBLIC_CONVEX_URL?.trim() ?? "");
  return match ? `https://${match[1].toLowerCase()}.convex.site` : null;
}

const builtConvexUrl = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();

const nextConfig: NextConfig = {
  // The settings filled from plain names above, built into the code like any NEXT_PUBLIC_ setting.
  // The Convex address is baked from this build: a preview deploy sets it to that branch's own backend
  // (`npx convex deploy --cmd`), so a leftover live URL on Vercel Preview cannot override it at runtime.
  env: {
    ...publicSettings.filled,
    ...(builtConvexUrl ? { NEXT_PUBLIC_CONVEX_URL: builtConvexUrl } : {}),
  },
  // `next build` type-checks the whole project: 5.3 of the production build's 19 minutes on December 14, 2026.
  // It skips that step only when scripts/build.mjs says the same commit's types are checked elsewhere
  // (SELESTIAL_BUILD_TYPECHECK=skip): the production build, which publishes nothing and pushes no backend until
  // the release gate has seen CI's type checks pass on this exact commit; CI's own build job, which runs beside
  // CI's type-check job; and previews, whose pull request CI checks. `next dev` and a
  // plain `next build` check types as before. docs/foundation/10-delivery-pipeline.md.
  typescript: { ignoreBuildErrors: process.env.SELESTIAL_BUILD_TYPECHECK === "skip" },
  // Google's return after an Owner allows access lands on Selestial's own domain, which Google can verify, and
  // is passed straight through to the backend that handles it (convex/lib/google/oauth.ts, redirectUri). The
  // backend's answer, a redirect into the app, comes back to the browser unchanged. Nothing is read or kept here.
  // QuickBooks' and HighLevel's returns are passed through the same way. HighLevel uses /oauth/crm/callback
  // as the canonical path; /oauth/highlevel/callback is kept for compatibility.
  async rewrites() {
    const site = convexSite();
    return site
      ? {
          beforeFiles: [
            { source: "/oauth/google/callback", destination: `${site}/oauth/google/callback` },
            { source: "/oauth/quickbooks/callback", destination: `${site}/oauth/quickbooks/callback` },
            // HighLevel's install return and its signed events (convex/lib/highlevel/client.ts, HL_CALLBACK_PATH).
            // HighLevel wants both on a verified domain and refuses any address containing "highlevel".
            { source: "/oauth/crm/callback", destination: `${site}/oauth/crm/callback` },
            { source: "/webhooks/crm", destination: `${site}/webhooks/crm` },
            { source: "/oauth/highlevel/callback", destination: `${site}/oauth/highlevel/callback` },
          ],
          afterFiles: [],
          fallback: [],
        }
      : [];
  },
  // Selestial's own sales pages moved from the staff console to HQ (docs/hq/00-architecture.md). Bookmarks and links
  // in old emails land on the same page there; src/lib/hosts.ts then sends them to HQ's own host. Temporary (307), like
  // the host redirects, so a mistake is never remembered by a browser. A query string is passed on.
  async redirects() {
    return [
      { source: "/staff/growth/:path*", destination: "/sales/:path*", permanent: false },
      { source: "/staff/acquisition/settings", destination: "/sales/settings/booking", permanent: false },
      { source: "/staff/acquisition", destination: "/sales", permanent: false },
      { source: "/staff/tracking", destination: "/sales/tracking", permanent: false },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // A link is a credential: its address is never sent on to another site. The cleaner pages may ask for
      // the phone's position, for check-in. It is allowed on all of them because the offer page leads to the
      // job page without a fresh page load, and a page keeps the policy it was loaded with.
      {
        source: "/c/:path*",
        headers: [
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self), payment=()" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      // The workspace may ask for the microphone, for a note spoken during a walkthrough
      // (src/components/app/sales/walkthrough-panel.tsx). Only this site's own pages, never a frame, and the browser still
      // asks each person. It is on all of the workspace because a page keeps the policy it was loaded with.
      { source: "/app/:path*", headers: [{ key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(), payment=()" }] },
      // OAuth returns carry a one-time code in their address: never cached, indexed or sent on.
      {
        source: "/oauth/:provider(google|quickbooks|highlevel|crm)/callback",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // The pay page runs Stripe's payment form, which may offer Apple Pay or Google Pay from Stripe's frame.
      // Listed after the rule above so its Permissions-Policy is the one that applies there.
      {
        source: "/c/pay/:path*",
        headers: [{ key: "Permissions-Policy", value: 'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com")' }],
      },
      // The private card page runs the same form.
      {
        source: "/c/protect/:path*",
        headers: [{ key: "Permissions-Policy", value: 'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com")' }],
      },
      // Booking pages: a private booking link is a credential, so it is never passed on, cached or indexed.
      // They run Stripe's payment form like the pay page.
      {
        source: "/b/:path*",
        headers: [
          { key: "Permissions-Policy", value: 'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com")' },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      // The embeddable entry (a ZIP box) may sit inside a company's own website. It holds no session and
      // sends the visitor to the full page in a new tab, so framing it exposes nothing.
      {
        source: "/b/:handle/:slug/embed",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }],
      },
      // The booked-call demo video: cid in the query is a contact id, so the page is never cached, indexed or sent on.
      {
        source: "/demo",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      // Public application pages: what any visitor sees. Starting one hands the applicant to their private
      // link under /c, so nothing here is a credential; they are still kept out of search results and referrers.
      {
        source: "/apply/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // The embeddable card for a role may sit inside a company's own website. It holds no applicant data and
      // opens the full application page in a new tab, so framing it exposes nothing.
      {
        source: "/apply/:handle/:role/embed",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }],
      },
      // A company's texting sign-up may be embedded on its own website (?embed=1). It holds no session.
      {
        source: "/b/:handle/texts",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }],
      },
    ];
  },
};

export default nextConfig;

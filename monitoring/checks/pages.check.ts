import { HeartbeatMonitor, RetryStrategyBuilder, UrlAssertionBuilder, UrlMonitor } from "checkly/constructs";

import { alertChannels } from "./alerts";

/** Each must answer 200. A page that fails is asked again half a minute later from the other coast before anyone is told. */
const PAGES = [
  ["marketing-site", "Marketing site", "https://www.selestial.io/"],
  ["sign-in", "Sign-in page", "https://app.selestial.io/login"],
  ["sign-up", "Sign-up page", "https://app.selestial.io/signup"],
  // The backend answers 503 when one of its own checks has stopped (docs/operations/06-heartbeat.md).
  ["backend", "Backend health", "https://stoic-gazelle-731.convex.site/health"],
  ["backend-domain", "Backend health, api.selestial.io", "https://api.selestial.io/health"],
  ["customer-links", "Booking and application pages", "https://link.selestial.io/b/no-such-company/no-such-form"],
  ["status-page", "Status page", "https://status.selestial.io/"],
] as const;

for (const [id, name, url] of PAGES) {
  new UrlMonitor(`page-${id}`, {
    name,
    degradedResponseTime: 5_000,
    maxResponseTime: 10_000,
    retryStrategy: RetryStrategyBuilder.singleRetry({ baseBackoffSeconds: 30, sameRegion: false }),
    alertChannels,
    request: { url, followRedirects: false, assertions: [UrlAssertionBuilder.statusCode().equals(200)] },
  });
}

/**
 * Vercel's look at the backend checks in here every five minutes (src/app/api/watch). Off until its address is in Vercel as
 * UPTIME_HEARTBEAT_URL: on before that, it would report an outage that isn't one.
 */
new HeartbeatMonitor("vercel-watch", {
  name: "Vercel's look at the backend",
  activated: false,
  period: 5,
  periodUnit: "minutes",
  grace: 10,
  graceUnit: "minutes",
  alertChannels,
});

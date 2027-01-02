/**
 * The product's way to error tracking. Without NEXT_PUBLIC_SENTRY_DSN (Vercel, production only) nothing is loaded and
 * nothing is sent. docs/operations/14-error-tracking.md.
 */
const DSN = process.env.NEXT_PUBLIC_SENTRY_DSN ?? "";
type Monitor = typeof import("./browser");

let monitor: Promise<Monitor | null> | null = null;

/** `area` only on a page opened by a private link (./links.ts), where less is sent. */
export function startMonitor(area?: string) {
  if (!DSN || typeof window === "undefined") return;
  // A blocker may refuse it. The product goes on without it, and its own reports (../app/report-failure.ts) still go.
  monitor ??= import("./browser").then(
    (loaded) => {
      loaded.start(DSN, process.env.NEXT_PUBLIC_RELEASE, area);
      return loaded;
    },
    () => null,
  );
}

/** A failure a screen caught: where it was, and which kind. Never who it happened to. */
export function captureFailure(error: unknown, tags: { area: string; kind: string; route: string }) {
  void monitor?.then((loaded) => loaded?.capture(error, tags));
}

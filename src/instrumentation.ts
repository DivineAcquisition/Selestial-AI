import type { Instrumentation } from "next";
import { failureReference } from "./lib/app/failure-reference";
import { linkArea } from "./lib/monitor/links";

/**
 * Use the existing server log sink. Do not log exceptions, request bodies, headers or actual URLs. Error tracking, where
 * it is switched on, also gets the error with its words cleaned (./lib/monitor/scrub.ts), and only for the workspace (/app)
 * and the quote, pay, sign and portal links.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  const route = context.routePath.replace(/^\/\(product\)/, "");
  const area = /^\/(app|staff|work|api|b|c|apply|auth|invite|partners)(?:\/|$)/.exec(route)?.[1] ?? "site";
  console.error(JSON.stringify({
    event: "selestial.request_failed",
    area,
    operation: context.routeType,
    reference: failureReference(error),
  }));
  const watched = area === "app" ? area : linkArea(route);
  if (process.env.NEXT_PUBLIC_SENTRY_DSN && process.env.NEXT_RUNTIME === "nodejs" && watched) {
    const { captureServerFailure } = await import("./lib/monitor/server");
    // Tracking that fails must not become a second failure: the line above is already in the log.
    await captureServerFailure(error, { area: watched, kind: "server", route, reference: failureReference(error) ?? "none" }).catch(() => undefined);
  }
};

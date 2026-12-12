import type { Instrumentation } from "next";
import { failureReference } from "./lib/app/failure-reference";

/** Use the existing server log sink. Do not record exceptions, request bodies, headers or actual URLs. */
export const onRequestError: Instrumentation.onRequestError = (error, _request, context) => {
  const route = context.routePath.replace(/^\/\(product\)/, "");
  const area = /^\/(app|staff|work|api|b|c|apply|auth|invite|partners)(?:\/|$)/.exec(route)?.[1] ?? "site";
  console.error(JSON.stringify({
    event: "selestial.request_failed",
    area,
    operation: context.routeType,
    reference: failureReference(error),
  }));
};

/**
 * Error tracking for pages drawn on the server. Only what ../../instrumentation.ts hands over is sent: no automatic
 * watching, so no request, header, cookie or query is ever looked at. docs/operations/14-error-tracking.md.
 */
import { createStackParser, createTransport, type BaseTransportOptions } from "@sentry/core";
import { nodeStackLineParser, ServerRuntimeClient } from "@sentry/core/server";

import { COLLECT_NOTHING, plainEvent } from "./scrub";

let client: ServerRuntimeClient | null = null;

export async function captureServerFailure(error: unknown, tags: Record<string, string>) {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  client ??= new ServerRuntimeClient({
    dsn,
    platform: "node",
    environment: "production",
    release: process.env.NEXT_PUBLIC_RELEASE,
    integrations: [],
    dataCollection: COLLECT_NOTHING,
    stackParser: createStackParser(nodeStackLineParser()),
    beforeSend: plainEvent,
    transport: (options: BaseTransportOptions) =>
      createTransport(options, async ({ body }) => {
        const answer = await fetch(options.url, { method: "POST", body: body as BodyInit, signal: AbortSignal.timeout(3_000) });
        return { statusCode: answer.status };
      }),
  });
  client.captureException(error, { captureContext: { tags } });
  // The server may stop as soon as the page is answered.
  await client.flush(3_000);
}

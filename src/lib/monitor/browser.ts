/**
 * Sentry in the browser, for the workspace (/app) and four pages opened by link (./links.ts). Loaded after the page, and
 * only where NEXT_PUBLIC_SENTRY_DSN is set (./index.ts). docs/operations/14-error-tracking.md says what is sent and what is not.
 */
import { addEventProcessor, captureException, init, makeFetchTransport, replayIntegration } from "@sentry/browser";

import { COLLECT_NOTHING, plainBreadcrumb, plainEvent, plainNote, plainRecording } from "./scrub";

/** As small as Sentry's own way of sending it: a page's recording is a megabyte or two of text. */
async function packed(recording: string): Promise<Uint8Array> {
  const [cut, bytes] = [recording.indexOf("\n") + 1, new TextEncoder()];
  if (typeof CompressionStream === "undefined") return bytes.encode(recording);
  const small = new Uint8Array(await new Response(new Blob([recording.slice(cut)]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const head = bytes.encode(recording.slice(0, cut));
  const whole = new Uint8Array(head.length + small.length);
  whole.set(head);
  whole.set(small, head.length);
  return whole;
}

/** Everything Sentry sends passes here last. The pieces of a recording are only readable here, so they are cleaned here. */
const transport: typeof makeFetchTransport = (options) => {
  const { send, flush } = makeFetchTransport(options);
  return {
    flush,
    send: async (envelope) => {
      const items: unknown[] = [];
      for (const [head, body] of envelope[1] as [{ type?: string }, unknown][]) {
        const plain = head.type === "replay_recording" ? plainRecording(body as string | Uint8Array) : undefined;
        if (plain === undefined) items.push([head, body]);
        else if (plain !== null) {
          const bytes = await packed(plain);
          items.push([{ ...head, length: bytes.length }, bytes]);
        }
      }
      return send([envelope[0], items] as unknown as typeof envelope);
    },
  };
};

const replay = () =>
  replayIntegration({
    maskAllText: true,
    maskAllInputs: true,
    blockAllMedia: true,
    block: ['[style*="url("]', "iframe", "canvas"],
    // Presses are in the recording itself. These notes would add the words on what was pressed.
    beforeAddRecordingEvent: () => null,
    networkCaptureBodies: false,
    // Left readable, so that `transport` can clean it.
    useCompression: false,
  });

export function start(dsn: string, release: string | undefined, area?: string) {
  init({
    dsn,
    release,
    environment: "production",
    // Also on what nobody caught, so that ./scrub.ts knows it came from a page opened by link.
    initialScope: area ? { tags: { area } } : undefined,
    transport,
    dataCollection: COLLECT_NOTHING,
    // A browser's own harmless notice, and what a person's extensions throw.
    ignoreErrors: [/ResizeObserver loop/],
    denyUrls: [/^(chrome|moz|safari-web)-extension:/],
    // An error with `data` is a refusal written for the person ("You can't do that"), not a fault.
    beforeSend: (event, hint) => ((hint.originalException as { data?: unknown } | null | undefined)?.data !== undefined ? null : plainEvent(event)),
    beforeBreadcrumb: plainBreadcrumb,
    // Nothing is recorded until something breaks: then the minute before it, and what follows.
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1,
    // Sentry counts every visit unless told not to. Only failures are wanted.
    integrations: (usual) => [
      ...usual.filter((each) => each.name !== "BrowserSession"),
      // A customer's page is never recorded, even with its words hidden.
      ...(area ? [] : [replay()]),
    ],
  });
  addEventProcessor((event) => ((event.type as string | undefined) === "replay_event" ? plainNote(event) : event));
}

export function capture(error: unknown, tags: Record<string, string>) {
  captureException(error, { tags });
}

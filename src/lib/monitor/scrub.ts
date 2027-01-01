/**
 * What error tracking may send outside Selestial, and nothing else (docs/operations/14-error-tracking.md). An error's
 * words and a page's address can hold a person's details or a one-time link, so both are cleaned here before they leave
 * the browser or the server. Pure: no network, no Sentry.
 */
import type { Breadcrumb, DataCollection, ErrorEvent, Event, ReplayEvent } from "@sentry/core";

import { routePattern } from "../../../convex/lib/failures";
import { LINK_AREA } from "./links";

/** An address as its page: ids, tokens, and everything after "?" or "#" gone. */
export function plainAddress(url: string): string {
  try {
    const at = new URL(url);
    return /^https?:$/.test(at.protocol) ? `${at.origin}${routePattern(at.pathname)}` : `${at.protocol}removed`;
  } catch {
    return routePattern(url);
  }
}

/** A long name from the code ("removeEventListener"), not an id or a token: no digit, and made of words, not of scattered capitals. */
function isWords(run: string): boolean {
  const words = run.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) ?? [];
  return !/\d/.test(run) && words.join("").length >= words.length * 3.5;
}

/** An error's words without who they are about: addresses, emails, phone numbers, ids, and anything quoted. */
export function plainWords(text: string): string {
  return text
    .slice(0, 1000)
    .replace(/https?:\/\/[^\s"')]+/g, plainAddress)
    .replace(/[^\s@<>"'(),;:[\]]+@[^\s@<>"'(),;:[\]]+/g, "[email]")
    .replace(/"[^"\n]*"|“[^”\n]*”|`[^`\n]*`/g, "[quoted]")
    // Before numbers: one found inside an id would leave the rest of the id readable.
    .replace(/[A-Za-z0-9_-]{16,}/g, (run) => (isWords(run) ? run : "[id]"))
    .replace(/\+?\d[\d\s().-]{6,}\d/g, "[number]");
}

/**
 * An error on a page opened by link, where its words could be a customer's name, address or the link itself: which call
 * failed, or React's own number for the fault, and nothing else. The type and the place in the code still say what broke.
 */
export function linkWords(text: string): string {
  return /^(\[CONVEX [QMA]\([\w/.:-]+\)\]|Minified React error #\d+)/.exec(text)?.[0] ?? "[left out]";
}

/** Convex's number for the failed call, to find it in Convex's own logs. It says nothing by itself. */
export const requestOf = (text: string): string | null => /\[Request ID: ([0-9a-f]{8,32})\]/.exec(text)?.[1] ?? null;

/** Scripts only: the page a frame ran on is an address too. */
const plainFile = (file: string) => (/\/(_next\/static|\.next\/server)\//.test(file) ? file.split(/[?#]/)[0]! : plainAddress(file));

/** Sentry's own collecting, all of it off. What is sent is built below. */
export const COLLECT_NOTHING = { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, databaseQueryData: false, queues: false, hostName: false, stackFrameVariables: false, frameContextLines: 0 } satisfies DataCollection;

const KEPT_CONTEXTS = ["browser", "os", "device", "replay", "trace"] as const;

/** An event built from a short list of what is wanted, so a field Sentry adds later isn't sent by surprise. */
export function plainEvent(event: ErrorEvent): ErrorEvent {
  const words = String(event.tags?.area ?? "").startsWith(LINK_AREA) ? linkWords : plainWords;
  const request = event.exception?.values?.map((row) => requestOf(row.value ?? "")).find(Boolean);
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    environment: event.environment,
    release: event.release,
    tags: { ...event.tags, ...(request ? { convex_request: request } : {}) },
    fingerprint: event.fingerprint,
    sdk: event.sdk,
    debug_meta: event.debug_meta,
    ...(event.message ? { message: words(event.message) } : {}),
    ...(event.request?.url ? { request: { url: plainAddress(event.request.url) } } : {}),
    contexts: Object.fromEntries(KEPT_CONTEXTS.flatMap((key) => (event.contexts?.[key] ? [[key, event.contexts[key]]] : []))),
    breadcrumbs: event.breadcrumbs,
    exception: {
      values: event.exception?.values?.map((row) => ({
        type: row.type,
        value: row.value === undefined ? undefined : words(row.value.replace(/\[Request ID: [^\]]*\]\s*/g, "")),
        mechanism: row.mechanism && { type: row.mechanism.type, handled: row.mechanism.handled },
        stacktrace: row.stacktrace && { frames: row.stacktrace.frames?.map(({ filename, function: name, lineno, colno, in_app, debug_id }) => ({ filename: filename && plainFile(filename), function: name, lineno, colno, in_app, debug_id })) },
      })),
    },
  };
}

/** What a person did before it: the pages they went through and the calls made, never what was pressed or written. */
export function plainBreadcrumb({ category, type, timestamp, level, data }: Breadcrumb): Breadcrumb | null {
  if (category === "navigation") return { category, type, timestamp, level, data: { from: plainAddress(String(data?.from ?? "")), to: plainAddress(String(data?.to ?? "")) } };
  if (category === "fetch" || category === "xhr") return { category, type, timestamp, level, data: { method: data?.method, url: plainAddress(String(data?.url ?? "")), status_code: data?.status_code } };
  return null;
}

/** The note that goes with a recording. Errors are cleaned by `plainEvent`. */
export function plainNote(event: Event): Event {
  const pages = (event as ReplayEvent).urls;
  return { ...event, user: undefined, extra: undefined, ...(event.request ? { request: event.request.url ? { url: plainAddress(event.request.url) } : undefined } : {}), ...(pages ? { urls: pages.map(plainAddress) } : {}) } as Event;
}

/** What the look of a page needs. */
const LOOK = /^(class|_cssText|rr_\w+)$/;
/** One of the app's own words ("open", "text-button") or a small number, never an id, an address or a name. */
const PLAIN_VALUE = /^([a-z][a-z-]{0,23}|-?[\d.]{1,6}(px|%)?)?$/;

/** An element's attributes: how it looks, and plain values. Sentry's own list of what to mask misses some links. */
function plainAttributes(attributes: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(attributes).flatMap(([name, value]) => {
      if (LOOK.test(name) || value === null || typeof value === "boolean" || typeof value === "number") return [[name, value]];
      if (name === "style") return [[name, JSON.parse(JSON.stringify(value).replace(/url\([^)]*\)/g, "none"))]];
      return typeof value === "string" && PLAIN_VALUE.test(value) ? [[name, value]] : [];
    }),
  );
}
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A piece of a recording, just before it is sent. Sentry masks the words and pictures in it, and writes down the page's
 * whole address and some of its links, which for an invitation are its secret. Anything that isn't a recording we can read isn't sent.
 */
export function plainRecording(payload: string | Uint8Array): string | null {
  const text = typeof payload === "string" ? payload : new TextDecoder().decode(payload);
  const cut = text.indexOf("\n");
  try {
    const rows = JSON.parse(text.slice(cut + 1), (key, value: unknown) => {
      if (key === "attributes" && isRecord(value)) return plainAttributes(value);
      return key === "href" && typeof value === "string" ? plainAddress(value) : value;
    }) as unknown[];
    return `${text.slice(0, cut + 1)}${JSON.stringify(rows)}`;
  } catch {
    return null;
  }
}

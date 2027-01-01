"use client";

/**
 * The public booking page. Before a visitor starts, it draws the published page; the ZIP code starts a
 * session through Selestial's server and the private token comes back once. The token is kept only in
 * this browser, under this company and experience, and in a link's fragment, never in a query string.
 */
import { ConvexProvider, ConvexReactClient, useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";

import { convexUrl } from "@/lib/app/config";
import { phoneWords } from "@/lib/app/client-words";

import { api } from "../../../convex/_generated/api";
import { bookingPostalCode } from "../../../convex/lib/booking/area";
import { noteBookingFailure, noteBookingReturn, signBookingAgreement, startBooking, type Attribution, type Wanted } from "../../app/b/actions";
import { BookingSurface, useSessionActions } from "./renderer";
import { useSlow } from "./summary";

let client: ConvexReactClient | null = null;

export function BookingProviders({ children }: { children: ReactNode }) {
  // The page's code is running: from here a lost piece is the error page's to handle (./recovery.tsx).
  useEffect(() => {
    document.documentElement.dataset.bkReady = "1";
  }, []);
  const url = convexUrl();
  if (!url) return <Unavailable title="Online booking isn't set up yet" body="Please contact the company directly." />;
  client ??= new ConvexReactClient(url);
  return <ConvexProvider client={client}>{children}</ConvexProvider>;
}

export function Unavailable({ title, body }: { title: string; body: string }) {
  return (
    <main className="grid min-h-screen place-items-center bg-white px-4 text-center">
      <div className="max-w-md space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">{title}</h1>
        <p className="text-sm text-zinc-600">{body}</p>
      </div>
    </main>
  );
}

const storageKey = (handle: string, slug: string) => `selestial.booking.v1.${handle}.${slug}`;
const RESUME_KEY = "selestial.booking.resume";
const WEEK = 7 * 24 * 60 * 60 * 1000;

// ── Where this browser keeps a private token: one small store everything subscribes to. ─────────

const listeners = new Set<() => void>();
function notify() {
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  window.addEventListener("hashchange", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
    window.removeEventListener("hashchange", listener);
  };
}

function hashToken(): string | null {
  return window.location.hash.startsWith("#bk_") ? window.location.hash.slice(1) : null;
}

// A blocked storage write must not send the visitor back to the ZIP form in a loop.
const tabTokens = new Map<string, { token: string | null; at: number }>();

function readToken(key: string, store: "local" | "session" = "local"): string | null {
  const fallback = tabTokens.get(key);
  if (fallback) return Date.now() - fallback.at > WEEK ? null : fallback.token;
  try {
    const raw = (store === "local" ? window.localStorage : window.sessionStorage).getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { token?: string; at?: number };
    if (!saved.token || !saved.at || Date.now() - saved.at > WEEK) return null;
    return saved.token;
  } catch {
    return null;
  }
}

/** True when the browser really kept it, so the page can be left and found again. */
function writeToken(key: string, token: string | null, store: "local" | "session" = "local"): boolean {
  let kept = true;
  try {
    const s = store === "local" ? window.localStorage : window.sessionStorage;
    if (token) s.setItem(key, JSON.stringify({ token, at: Date.now() }));
    else s.removeItem(key);
    tabTokens.delete(key);
  } catch {
    tabTokens.set(key, { token, at: Date.now() });
    kept = false;
    // This browser keeps nothing. The token stays in this tab's own address, after the "#": a browser never sends that
    // part anywhere, and reloading or pressing Back finds the booking again.
    const { pathname, search } = window.location;
    window.history.replaceState(null, "", `${pathname}${search}${token ? `#${token}` : ""}`);
  }
  notify();
  return kept;
}

const neverChanges = () => () => undefined;
let storageWorks: boolean | null = null;
/** Whether this browser keeps anything at all (private windows and strict settings may not). Asked once. */
function keepsAnything(): boolean {
  if (storageWorks === null) {
    try {
      window.localStorage.setItem("selestial.booking.check", "1");
      window.localStorage.removeItem("selestial.booking.check");
      storageWorks = true;
    } catch {
      storageWorks = false;
    }
  }
  return storageWorks;
}
const usePersistent = () => useSyncExternalStore(neverChanges, keepsAnything, () => true);

/** The token for this page: from a link's fragment, or saved in this browser. Undefined while rendering on the server. */
function useToken(key: string, store: "local" | "session"): string | null | undefined {
  const token = useSyncExternalStore(
    subscribe,
    () => hashToken() ?? readToken(key, store),
    () => undefined,
  );
  // A token that arrived in the fragment is kept in this browser, and the fragment is cleared from the address bar.
  useEffect(() => {
    const fromHash = hashToken();
    if (!fromHash || tabTokens.get(key)?.token === fromHash) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    writeToken(key, fromHash, store);
  }, [key, store, token]);
  return token;
}

/** Where the visitor came from: campaign words and the referring site only. Anything else in the address is dropped. */
function attributionNow(): Attribution {
  const params = new URLSearchParams(window.location.search);
  return {
    source: params.get("utm_source") ?? params.get("source") ?? "",
    medium: params.get("utm_medium") ?? "",
    campaign: params.get("utm_campaign") ?? params.get("campaign") ?? "",
    referrer: document.referrer,
    landing: window.location.pathname,
    ...(params.get("utm_content") ? { content: params.get("utm_content")!.slice(0, 80) } : {}),
    // Which ad click brought the visitor, never the click id itself.
    ...(clickKind(params) ? { clickKind: clickKind(params)! } : {}),
    // The ad platform's own campaign number, when the ad's link carries it. It names a campaign, never a person.
    ...(/^\d{10,25}$/.test(params.get("utm_id") ?? "") ? { platformId: params.get("utm_id")! } : {}),
  };
}

function clickKind(params: URLSearchParams): Attribution["clickKind"] | null {
  for (const kind of ["gclid", "gbraid", "wbraid", "fbclid"] as const) if (params.get(kind)) return kind;
  return null;
}

/** The service, size or schedule a link names, and a referral code. Anything else in an address (a price, a name) is never read. */
export function wantedNow(search = window.location.search): Wanted | null {
  const params = new URLSearchParams(search);
  const read = (name: string) => (/^[\w-]{1,80}$/.test(params.get(name) ?? "") ? params.get(name)! : undefined);
  const wanted = { service: read("service"), size: read("size"), every: read("every"), ref: read("ref") };
  return wanted.service || wanted.size || wanted.ref ? wanted : null;
}

export function LiveBooking({ handle, slug }: { handle: string; slug: string }) {
  const page = useQuery(api.bookingPublic.page, { handle, slug });
  const key = storageKey(handle, slug);
  const token = useToken(key, "local");
  const view = useQuery(api.bookingSessions.view, token ? { token } : "skip");
  // A link that has ended is forgotten, so the visitor can start again.
  useEffect(() => {
    if (view?.ended) writeToken(key, null);
  }, [view, key]);

  // Back through a campaign link with a booking already open: noted beside where the booking first came from, once per visit.
  const noted = useRef(false);
  useEffect(() => {
    if (noted.current || !token || !view || view.ended) return;
    noted.current = true;
    const back = attributionNow();
    if (back.source || back.campaign || back.platformId) void noteBookingReturn({ token, attribution: back });
  }, [token, view]);

  const server = useMemo(
    () => ({
      start: async (postalCode: string) => {
        const wanted = wantedNow();
        const r = await startBooking({ handle, slug, postalCode, attribution: attributionNow(), ...(wanted ? { wanted } : {}) });
        if (r.ok) {
          writeToken(key, r.token);
          return { ok: true as const };
        }
        return r;
      },
      sign: signBookingAgreement,
      failed: (token: string, kind: string) => void noteBookingFailure({ token, kind }).catch(() => undefined),
    }),
    [handle, slug, key],
  );
  const actions = useSessionActions(token ?? null, server);

  const persistent = usePersistent();
  if (page === undefined || token === undefined || (token && view === undefined)) return <Loading />;
  if (page === null) return <Unavailable title="This booking page isn't available" body="It may have moved or closed. Please contact the company directly." />;
  const live = view && !view.ended ? view : null;
  // A link that names another ZIP code than the booking open in this browser: that one is asked about first.
  const asked = live?.status === "active" ? zipInAddress() : null;
  if (!live && backFromPayment()) return <Returned company={page.company} />;
  return <BookingSurface key={token ?? "new"} persistent={persistent} startOver={() => { forgetPayment(); writeToken(key, null); window.scrollTo(0, 0); }} startAt={asked && asked !== live?.postalCode ? "location" : undefined} def={live?.definition ?? page.definition} company={live?.company ?? page.company} heroUrl={live?.heroUrl ?? page.heroUrl} token={live ? token : null} view={live} actions={actions} className="min-h-screen" />;
}

/** A link from an email: the token is in the fragment, which never reaches a server or a referrer. */
export function ResumeBooking() {
  const token = useToken(RESUME_KEY, "session");
  const view = useQuery(api.bookingSessions.view, token ? { token } : "skip");
  const server = useMemo(() => ({ start: async () => ({ ok: false as const, why: "Open the company's booking page to start a new booking." }), sign: signBookingAgreement, failed: (token: string, kind: string) => void noteBookingFailure({ token, kind }).catch(() => undefined) }), []);
  const actions = useSessionActions(token ?? null, server);
  const persistent = usePersistent();
  if (token === undefined || (token && view === undefined)) return <Loading />;
  if (!token || !view || view.ended) return <Unavailable title="This booking link has ended" body={view?.ended && view.company ? `Please contact ${view.company} for a new link.` : "Please contact the company for a new link."} />;
  return <BookingSurface persistent={persistent} def={view.definition} company={view.company} heroUrl={view.heroUrl} token={token} view={view} actions={actions} className="min-h-screen" />;
}

/** The ZIP code a link or the website's ZIP box filled in, or null. */
export function zipInAddress(): string | null {
  return bookingPostalCode(new URLSearchParams(window.location.search).get("zip") ?? "");
}

/** Whether this address is where a payment page sends people back to. It says nothing about whether they paid. */
function backFromPayment(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.has("square") || params.has("redirect_status");
}

/** Another visit is another booking: the address stops saying that somebody is just back from paying for the last one. */
function forgetPayment() {
  const url = new URL(window.location.href);
  for (const name of ["square", "payment", "redirect_status", "payment_intent", "payment_intent_client_secret"]) url.searchParams.delete(name);
  window.history.replaceState(null, "", url);
}

/**
 * Back from the payment page in a browser that kept nothing, or in another one: the booking can't be shown without its
 * private link, and it must not look as if nothing happened. Nobody is invited to pay again.
 */
function Returned({ company }: { company: { name: string; phone: string | null; email: string | null } }) {
  const contact = company.phone ? `call ${phoneWords(company.phone)}` : company.email ? `email ${company.email}` : `contact ${company.name}`;
  return (
    <main className="grid min-h-screen place-items-center bg-white px-4 text-center">
      <div className="max-w-md space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Your booking is open in another tab</h1>
        <p className="text-sm leading-6 text-zinc-600">
          For your privacy, this page can&apos;t open your booking without its private link. Go back to the tab where you started: it updates on its own once your payment is confirmed.
        </p>
        <p className="text-sm leading-6 text-zinc-600">Closed that tab? If you paid, {company.name} has your payment. Please don&apos;t pay again: {contact}, and they can finish your booking with you.</p>
        <button type="button" onClick={() => window.location.replace(window.location.pathname)} className="text-sm font-medium text-zinc-900 underline underline-offset-4">
          Start a different booking
        </button>
      </div>
    </main>
  );
}

// Plain HTML, so it works when React never started (./reload.ts hears the press). A link would drop a private token from the end of the address.
const RELOAD = '<button type="button" data-bk-reload class="rounded-lg bg-zinc-900 px-5 py-3 text-sm font-medium text-white">Reload the page</button>';

function Loading() {
  const slow = useSlow(true);
  if (slow) {
    return (
      <main className="grid min-h-screen place-items-center bg-white px-4 text-center">
        <div className="max-w-md space-y-4">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">This is taking longer than usual</h1>
          <p role="status" className="text-sm text-zinc-600">Check your connection. Anything you already entered is saved.</p>
          <button type="button" onClick={() => window.location.reload()} className="rounded-lg bg-zinc-900 px-5 py-3 text-sm font-medium text-white">
            Reload the page
          </button>
        </div>
      </main>
    );
  }
  return (
    <main className="min-h-screen bg-white" aria-busy="true">
      <div className="h-[92px] border-b border-zinc-100" />
      <div className="mx-auto mt-12 max-w-xl space-y-4 px-4">
        <div className="mx-auto h-8 w-2/3 animate-pulse rounded bg-zinc-100 motion-reduce:animate-none" />
        <div className="mx-auto h-4 w-1/2 animate-pulse rounded bg-zinc-100 motion-reduce:animate-none" />
        <div className="h-48 animate-pulse rounded-2xl bg-zinc-100 motion-reduce:animate-none" />
      </div>
      <p className="sr-only">Loading the booking page…</p>
      {/* When the connection drops while the page's own code is loading, nothing above ever runs. This shows itself without any. */}
      <div className="bk-still-loading mx-auto mt-10 max-w-md space-y-3 px-4 text-center">
        <p className="text-sm text-zinc-600">Still loading? Check your connection. Anything you already entered is saved.</p>
        <div dangerouslySetInnerHTML={{ __html: RELOAD }} />
      </div>
    </main>
  );
}

"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

import { useConsent } from "@/components/consent/store";
import { rememberCampaign } from "@/lib/attribution/browser";
import { allowed } from "@/lib/consent/model";
import { pageForTools, trackingAllowedOn } from "@/lib/consent/pages";
import type { TrackingTool } from "@/lib/consent/tools";
import { trackPixel } from "@/lib/meta/pixel";
import { internalBuild } from "@/lib/app/internal-build";

type Win = Window & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void; fbq?: ((...args: unknown[]) => void) & { queue?: unknown[]; loaded?: boolean; version?: string; push?: unknown; callMethod?: unknown }; _fbq?: unknown; va?: (...args: unknown[]) => void; vaq?: unknown[] };

const loaded = new Set<string>();

/**
 * Each route change is one page view: the count moves only when the path changes, so a re-render, a consent
 * change or Strict Mode's second effect on the same path never repeats it, and coming back to a page counts again.
 */
let lastPath: string | null = null;
let views = 0;
function viewKey(pathname: string): string {
  if (pathname !== lastPath) {
    lastPath = pathname;
    views += 1;
  }
  return `${views}:${pathname}`;
}

function addScript(key: string, src: string) {
  if (loaded.has(key) || document.querySelector(`script[data-tool="${key}"]`)) return;
  const script = document.createElement("script");
  script.async = true;
  script.src = src;
  script.dataset.tool = key;
  document.head.appendChild(script);
  loaded.add(key);
}

function gtag(win: Win, ...args: unknown[]) {
  win.dataLayer = win.dataLayer ?? [];
  win.dataLayer.push(args);
}

/**
 * Loads the optional tools, and only after the visitor's current choice allows their category, only
 * on pages where tracking may run (src/lib/consent/pages.ts), and only for tools that are set up.
 * Before any of that, no script tag exists, so nothing can set a cookie or send a request.
 * Pages are reported by path only: no query string, no fragment.
 */
export function Trackers({ tools, offer }: { tools: TrackingTool[]; /** The product this page offers, for ViewContent. */ offer?: "recruiter" | "platform" }) {
  const snap = useConsent();
  const pathname = usePathname();
  const search = useSearchParams().toString();

  // The demo and the sandbox (src/lib/app/internal-build.ts) never load a tracker or count a conversion: their
  // visits are Selestial's own people, not customers, and would pollute production's ads and analytics.
  const internal = internalBuild() !== null;

  useEffect(() => {
    if (internal || !snap.ready || !trackingAllowedOn(pathname, search)) return;
    const win = window as Win;
    const now = Date.now();
    const page = pageForTools(window.location.origin, pathname);
    for (const tool of tools) {
      if (!tool.id || !allowed(tool.category, snap.choice, snap.gpc, now)) continue;
      if (tool.key === "vercel-analytics") {
        win.vaq = win.vaq ?? [];
        win.va = win.va ?? ((...args: unknown[]) => void win.vaq!.push(args));
        addScript(tool.key, "/_vercel/insights/script.js");
      }
      if (tool.key === "ga4" || tool.key === "google-ads") {
        addScript("gtag", `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tool.id)}`);
        win.gtag = win.gtag ?? ((...args: unknown[]) => gtag(win, ...args));
        if (!loaded.has(`config:${tool.id}`)) {
          gtag(win, "js", new Date());
          // Only what each tool needs. No user ids, no ad personalisation signals from analytics.
          gtag(win, "config", tool.id, { page_location: page, page_path: pathname, send_page_view: true, allow_google_signals: false, allow_ad_personalization_signals: tool.key === "google-ads" });
          loaded.add(`config:${tool.id}`);
        }
      }
      if (tool.key === "meta-pixel" && !win.fbq) {
        const fbq = ((...args: unknown[]) => {
          if (fbq.callMethod) (fbq.callMethod as (...a: unknown[]) => void)(...args);
          else fbq.queue!.push(args);
        }) as NonNullable<Win["fbq"]>;
        fbq.push = fbq;
        fbq.loaded = true;
        fbq.version = "2.0";
        fbq.queue = [];
        win.fbq = fbq;
        win._fbq = fbq;
        addScript(tool.key, "https://connect.facebook.net/en_US/fbevents.js");
        // Manual-only mode: no automatic button-click or page-metadata collection, so the Pixel can't pick up
        // what someone types into a form. Automatic advanced matching is switched off in Events Manager too
        // (docs/marketing/meta-conversions.md).
        fbq("set", "autoConfig", false, tool.id);
        fbq("init", tool.id);
      }
      if (tool.key === "meta-pixel") {
        // One PageView per page: a client-side route change to a new path counts, a re-render or a query change doesn't.
        const key = viewKey(pathname);
        trackPixel("PageView", { once: key });
        if (offer) trackPixel("ViewContent", { once: `${key}:${offer}`, data: { content_type: "product", content_ids: [offer], content_name: offer } });
      }
    }
  }, [internal, snap, pathname, search, tools, offer]);

  // Campaign attribution (src/lib/attribution/browser.ts): kept only while the visitor's choice allows it.
  useEffect(() => {
    if (internal || !snap.ready) return;
    const now = Date.now();
    const analytics = allowed("analytics", snap.choice, snap.gpc, now);
    const advertising = allowed("advertising", snap.choice, snap.gpc, now);
    rememberCampaign({ pathname, search, analytics, advertising, trackable: trackingAllowedOn(pathname, search) });
  }, [internal, snap, pathname, search]);

  return null;
}

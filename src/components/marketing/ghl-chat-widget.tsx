"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { useBannerShowing } from "@/components/consent/store";
import { GHL_CHAT_RESOURCES_URL, GHL_CHAT_SRC, GHL_CHAT_WIDGET_ID, ghlChatOnPage, ghlChatWidgetEnabled } from "@/lib/marketing/ghl-chat";

/**
 * LeadConnector's chat widget, on the public marketing pages only. The loader reads the widget id from this
 * script tag, so the src and both data attributes stay exactly as GoHighLevel gave them. lazyOnload waits
 * until the browser is idle, so the page's own load is not held up. It also waits for the cookie banner: on a phone the
 * bubble would sit on the banner's buttons, so it loads once the visitor has answered or closed it. Remove it from src/app/layout.tsx, or
 * set NEXT_PUBLIC_GHL_CHAT_WIDGET=off, when the texting numbers are verified.
 */
export function GhlChatWidget() {
  const pathname = usePathname();
  const banner = useBannerShowing();
  const [clear, setClear] = useState(false);
  // A moment for the page's own banner to appear first. Once loaded, the widget stays: it can't be unloaded.
  useEffect(() => {
    if (banner || clear) return;
    const timer = window.setTimeout(() => setClear(true), 1500);
    return () => window.clearTimeout(timer);
  }, [banner, clear]);
  if (!clear || !ghlChatWidgetEnabled() || !ghlChatOnPage(pathname)) return null;
  return <Script id="ghl-chat-widget" src={GHL_CHAT_SRC} strategy="lazyOnload" data-resources-url={GHL_CHAT_RESOURCES_URL} data-widget-id={GHL_CHAT_WIDGET_ID} />;
}

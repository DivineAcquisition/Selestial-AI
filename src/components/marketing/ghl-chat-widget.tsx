"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";

import { GHL_CHAT_RESOURCES_URL, GHL_CHAT_SRC, GHL_CHAT_WIDGET_ID, ghlChatOnPage, ghlChatWidgetEnabled } from "@/lib/marketing/ghl-chat";

/**
 * LeadConnector's chat widget, on the public marketing pages only. The loader reads the widget id from this
 * script tag, so the src and both data attributes stay exactly as GoHighLevel gave them. lazyOnload waits
 * until the browser is idle, so the page's own load is not held up. Remove it from src/app/layout.tsx, or
 * set NEXT_PUBLIC_GHL_CHAT_WIDGET=off, when the texting numbers are verified.
 *
 * Once loaded it puts its own <chat-widget> in the page, which stays when a link opens the next page without loading it
 * again. So where it doesn't belong it is hidden: otherwise it follows somebody from "Start free trial" into their
 * workspace, and covers Selestial's own help button there.
 */
export function GhlChatWidget() {
  const pathname = usePathname();
  if (!ghlChatWidgetEnabled()) return null;
  if (!ghlChatOnPage(pathname)) return <style>{"chat-widget{display:none!important}"}</style>;
  return <Script id="ghl-chat-widget" src={GHL_CHAT_SRC} strategy="lazyOnload" data-resources-url={GHL_CHAT_RESOURCES_URL} data-widget-id={GHL_CHAT_WIDGET_ID} />;
}

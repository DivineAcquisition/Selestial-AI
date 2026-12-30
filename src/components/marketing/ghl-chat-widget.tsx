"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { useConsent } from "@/components/consent/store";
import { GHL_CHAT_RESOURCES_URL, GHL_CHAT_SRC, GHL_CHAT_WIDGET_ID, ghlChatMayLoad, ghlChatWidgetEnabled } from "@/lib/marketing/ghl-chat";

const TAG = "ghl-chat-widget";

/** The loader reads its own script tag, so the src and both data attributes stay exactly as GoHighLevel gave them. */
function addChat() {
  if (document.getElementById(TAG)) return;
  const script = document.createElement("script");
  script.id = TAG;
  script.async = true;
  script.setAttribute("data-resources-url", GHL_CHAT_RESOURCES_URL);
  script.setAttribute("data-widget-id", GHL_CHAT_WIDGET_ID);
  script.src = GHL_CHAT_SRC;
  document.body.appendChild(script);
}

/**
 * LeadConnector's chat widget, on the public marketing pages only, and only after the visitor's own choice allows it
 * (src/lib/consent). Until then there is no script tag, so nothing is requested and nothing is stored. Remove it from
 * src/app/layout.tsx, or set NEXT_PUBLIC_GHL_CHAT_WIDGET=off, when the texting numbers are verified.
 */
export function GhlChatWidget() {
  const pathname = usePathname();
  const snap = useConsent();
  useEffect(() => {
    if (!ghlChatWidgetEnabled() || !snap.ready) return;
    if (ghlChatMayLoad({ pathname, search: window.location.search, choice: snap.choice, gpc: snap.gpc, now: Date.now() })) addChat();
    // It can't be unloaded, so a page where it may not run is opened fresh, without it.
    else if (document.getElementById(TAG)) window.location.reload();
  }, [pathname, snap]);
  return null;
}

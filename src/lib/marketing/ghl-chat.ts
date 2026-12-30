/**
 * The GoHighLevel chat widget on the public marketing pages (src/components/marketing/ghl-chat-widget.tsx).
 * Temporary, until the texting numbers are verified. To take it off: set NEXT_PUBLIC_GHL_CHAT_WIDGET=off and
 * redeploy, or remove the one <GhlChatWidget /> in src/app/layout.tsx.
 *
 * The path is the address the browser shows. The access host shows the campaign at / and booking at
 * /book-a-call; the partners host shows the program at /, /help, /terms and /privacy. Those are included.
 * Never: the signed-in workspace, sign-in, the partner portal, docs, updates, or a customer's own pages.
 *
 * It is an optional tool like the others (src/lib/consent/tools.ts, the Advertising category): it loads only after the
 * visitor allows that category, and only where optional tools may run (src/lib/consent/pages.ts).
 */
import { internalBuild } from "@/lib/app/internal-build";
import { allowed, type Choice } from "@/lib/consent/model";
import { trackingAllowedOn } from "@/lib/consent/pages";

export const GHL_CHAT_SRC = "https://widgets.leadconnectorhq.com/loader.js";
export const GHL_CHAT_RESOURCES_URL = "https://widgets.leadconnectorhq.com/chat-widget/loader.js";
export const GHL_CHAT_WIDGET_ID = "6b354fe2455e0a90c9e8d7cd";

const EXACT = new Set([
  "/",
  "/pricing",
  "/commercial",
  "/residential",
  "/short-term-rentals",
  "/agents",
  "/integrations",
  "/compare",
  "/resources",
  "/book-a-call",
  "/security",
  "/security/subprocessors",
  "/security/report",
  "/security/review",
  "/privacy",
  "/privacy/requests",
  "/terms",
  "/eula",
  "/cookies",
  "/messaging",
  "/sms-opt-in",
  "/sms-opt-in/calls",
  "/demo",
  "/demo/confirmed",
  "/founding",
  "/recruiter",
  "/ai-team",
  "/ai-team/book",
  "/quickbooks/disconnected",
  "/partners",
  "/partners/help",
  "/partners/terms",
  "/partners/privacy",
  // The partners host shows those pages at its root.
  "/help",
]);

const SLUG = /^\/(agents|compare|resources|waitlist)\/[a-z0-9-]{2,60}$/;

/** On unless the build sets NEXT_PUBLIC_GHL_CHAT_WIDGET=off. The presenter demo and the sandbox never load it. */
export function ghlChatWidgetEnabled(env: Record<string, string | undefined> = { NEXT_PUBLIC_GHL_CHAT_WIDGET: process.env.NEXT_PUBLIC_GHL_CHAT_WIDGET, NEXT_PUBLIC_SANDBOX: process.env.NEXT_PUBLIC_SANDBOX, NEXT_PUBLIC_PRESENTER_DEMO: process.env.NEXT_PUBLIC_PRESENTER_DEMO }): boolean {
  if (env.NEXT_PUBLIC_GHL_CHAT_WIDGET?.trim().toLowerCase() === "off") return false;
  return internalBuild(env) === null;
}

/** Whether this browser path is a public marketing page that should show the chat widget. */
export function ghlChatOnPage(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return EXACT.has(path) || SLUG.test(path);
}

/**
 * Whether the chat may load right now: this page shows it, optional tools may run at this address, and the visitor allowed
 * Advertising while the chat was listed there.
 */
export function ghlChatMayLoad(at: { pathname: string; search: string; choice: Choice | null; gpc: boolean; now: number }): boolean {
  return ghlChatOnPage(at.pathname) && trackingAllowedOn(at.pathname, at.search) && allowed("advertising", at.choice, at.gpc, at.now) && at.choice?.c === true;
}

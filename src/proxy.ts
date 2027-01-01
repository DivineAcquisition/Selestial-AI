import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";

import { AFTER_SIGN_IN, AUTH, CONNECT_ASSISTANT, isAuthPath, NEXT_PARAM, safeNext, SIGNED_OUT_ONLY, withNext } from "@/lib/auth/routes";
import { assistantRequestIn, continuePath } from "@/lib/mcp/sign-in-request";
import { protectPrivateLink } from "@/lib/auth/private-links";
import { decide, HQ_PREFIXES, hostMap } from "@/lib/hosts";
import { presenterDemoServes } from "@/lib/app/presenter-demo";
import { movedAddress } from "@/lib/app/chat/moved";
import { internalBuild } from "@/lib/app/internal-build";
import { isProductionDeployment } from "@/lib/seo/crawlers";
import { recordReferral, referralVisit } from "@/lib/seo/referrals";

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/** Pages only a signed-in person sees: the workspace, My Work, the staff console and HQ. */
const signedInPage = (pathname: string) => ["/app", "/work", "/staff", ...HQ_PREFIXES].some((base) => under(pathname, base));

/**
 * The session check, on the server, before any page is sent.
 * - Everything under /app, /work (My Work), /staff and HQ (/sales) needs a signed-in person. Without one, the request goes to sign-in and
 *   remembers where it was headed. Convex checks every read and write again, whatever this allows.
 * - A signed-in person has no use for the sign-in, sign-up or forgot-password pages and is sent on.
 * The cleaner pages under /c are not touched here: a link authorizes one task, never a session.
 */
const withSession = clerkMiddleware(
  async (auth, request) => {
    const { pathname, search, searchParams } = request.nextUrl;
    const { userId } = await auth();
    if (signedInPage(pathname) && !userId) {
      return NextResponse.redirect(new URL(withNext(AUTH.login, `${pathname}${search}`), request.url));
    }
    // Chat's old addresses, and pages whose address changed, are sent on here, before a page is opened.
    const moved = movedAddress(pathname, searchParams);
    if (moved) return NextResponse.redirect(new URL(moved, request.url));
    // Approving an assistant needs the person's own sign-in. Coming back goes through the sign-in service again, so the
    // approval page is always a fresh page load (it must keep its own referrer policy).
    if (under(pathname, CONNECT_ASSISTANT) && !userId) {
      return NextResponse.redirect(new URL(withNext(AUTH.login, continuePath(searchParams)), request.url));
    }
    // The sign-in service sent someone here in the middle of an assistant's request: remember it as any other "next".
    if (SIGNED_OUT_ONLY.includes(pathname) && !searchParams.has(NEXT_PARAM)) {
      const waiting = assistantRequestIn(searchParams.get("redirect_url"));
      if (waiting) return NextResponse.redirect(new URL(userId ? continuePath(waiting) : withNext(pathname, continuePath(waiting)), request.url));
    }
    if (userId && SIGNED_OUT_ONLY.includes(pathname)) {
      return NextResponse.redirect(new URL(safeNext(searchParams.get(NEXT_PARAM)) ?? AFTER_SIGN_IN, request.url));
    }
    return undefined;
  },
  // Named here so a key saved as CLERK_PUBLISHABLE_KEY (filled in by next.config.ts) reaches Clerk too.
  { signInUrl: AUTH.login, signUpUrl: AUTH.signup, publishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY },
);

const NOINDEX = "noindex, nofollow";

/** Selestial Partners' signed-in pages: everything under /partners except the program page and its public documents. */
const PARTNER_PUBLIC = new Set(["/partners", "/partners/terms", "/partners/privacy", "/partners/help", "/partners/join", "/partners/sign-in"]);
function isPartnerPortal(pathname: string): boolean {
  return pathname.startsWith("/partners/") && !PARTNER_PUBLIC.has(pathname.replace(/\/$/, ""));
}
function privatePage(response: Response) {
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("referrer-policy", "same-origin");
  response.headers.set("x-robots-tag", NOINDEX);
}

export default async function proxy(request: NextRequest, event: NextFetchEvent) {
  const response = protectPrivateLink(request.nextUrl, await route(request, event));
  // A preview or development deployment is never indexed, whatever host it answers on (src/lib/seo/crawlers.ts).
  if (!isProductionDeployment(process.env)) response.headers.set("x-robots-tag", NOINDEX);
  // A page load from a search engine or an AI assistant is counted after the response is sent, without delaying it
  // and without changing it (src/lib/seo/referrals.ts).
  const visit = response.status < 300 ? referralVisit({ host: request.headers.get("host") ?? request.nextUrl.host, pathname: request.nextUrl.pathname, search: request.nextUrl.search, method: request.method, headers: request.headers, env: process.env }) : null;
  if (visit) event.waitUntil(recordReferral(visit, request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "unknown"));
  return response;
}

async function route(request: NextRequest, event: NextFetchEvent) {
  // First, which host is this and does the page belong on it (src/lib/hosts.ts). With no host
  // settings, and on any host no setting names, this lets everything through.
  const { pathname } = request.nextUrl;
  // A presenter demo build (src/lib/app/presenter-demo.ts) serves the private workspace and its link pages only,
  // never the public site, and nothing it serves is for search engines. Sign-in is still required for the
  // workspace below, and the backend admits presenters only: this is not the access control, only tidiness.
  // The sandbox build (src/lib/app/internal-build.ts) is served the same way: private pages only, never indexed.
  const demoBuild = internalBuild() !== null;
  if (demoBuild && !presenterDemoServes(pathname)) {
    const redirect = NextResponse.redirect(new URL("/app", request.url), 307);
    redirect.headers.set("x-robots-tag", NOINDEX);
    return redirect;
  }
  const decision = decide({ host: request.headers.get("host") ?? request.nextUrl.host, pathname, search: request.nextUrl.search, method: request.method }, hostMap(process.env));
  if (decision.kind === "redirect") return NextResponse.redirect(decision.to, 307);
  if (decision.kind === "not_found") {
    return new NextResponse(decision.message, { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": NOINDEX } });
  }

  // A page's Markdown copy is at its own address plus ".md" (/using-selestial/approvals.md); one route serves them all.
  const markdown = /^\/(using-selestial|developers)\/([a-z0-9-]+)\.md$/.exec(pathname);
  if (markdown) return NextResponse.rewrite(new URL(`/docs-export/${markdown[1] === "developers" ? "developers" : "product"}/${markdown[2]}`, request.url));

  // Until sign-in is connected there is no session to check, and the pages say so themselves.
  const connected = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);
  // The founding host's root shows the founding page. It holds no session, so Clerk is not consulted.
  if (decision.kind === "rewrite") {
    // The partners host signs people in, so Clerk sees its requests (a sign-in handshake is a redirect, kept as is).
    if (connected && (decision.to === "/partners" || decision.to.startsWith("/partners/"))) {
      const session = await withSession(request, event);
      if (session && session.status >= 300 && session.status < 400) return session;
    }
    const rewritten = NextResponse.rewrite(new URL(decision.to, request.url));
    if (isPartnerPortal(decision.to)) privatePage(rewritten);
    return rewritten;
  }
  const response = (connected ? await withSession(request, event) : null) ?? NextResponse.next();
  // Only the public site is for search engines, and never on the presenter demo.
  if (decision.noindex || demoBuild) response.headers.set("x-robots-tag", NOINDEX);
  // Signed-in pages and sign-in pages are never kept by a shared cache or shown from history after sign-out.
  if (isPartnerPortal(pathname)) privatePage(response);
  // Not cached either, but its form is posted to the sign-in service, which needs to see where it came from.
  if (under(pathname, CONNECT_ASSISTANT)) {
    response.headers.set("cache-control", "private, no-store");
    response.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  }
  if (signedInPage(pathname) || isAuthPath(pathname)) {
    response.headers.set("cache-control", "private, no-store");
    response.headers.set("referrer-policy", "same-origin");
  }
  return response;
}

export const config = {
  matcher: [
    // Skip Next.js internals and static files.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};

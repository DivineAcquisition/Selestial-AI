/**
 * Which host shows what. One Vercel project answers on several hosts, so the app decides what each
 * host serves: the public site, the signed-in workspace, the link pages sent in texts, the Selestial
 * staff console, HQ (Selestial's own sales work), and hosts that are attached but not built yet.
 *
 * Host names come from settings, never from strings in this file. A host that no setting names
 * (localhost, a preview deployment, an old domain) is left alone and can reach every route. With no
 * settings at all, nothing here changes any response.
 *
 * This is routing, not access control. Sign-in and every read and write are checked elsewhere.
 * These are pure functions: no request, no Next.js. src/proxy.ts applies them.
 */
import { isAuthPath } from "./auth/routes";

export const HOST_ROLES = ["public", "app", "link", "admin", "hq", "founding", "docs", "updates", "partners", "status"] as const;
export type HostRole = (typeof HOST_ROLES)[number];

/** The setting that names each host. Each holds an origin, such as https://app.selestial.io. */
export const HOST_SETTINGS: Record<HostRole, string> = {
  public: "NEXT_PUBLIC_SITE_ORIGIN",
  app: "APP_ORIGIN",
  link: "LINK_ORIGIN",
  admin: "ADMIN_ORIGIN",
  /**
   * HQ, https://hq.selestial.io: Selestial running its own business (docs/hq/00-architecture.md). Sales today
   * (/sales) and product news (/releases); its own dashboard and agents later. The admin host runs the platform and holds no sales pages. Set this
   * only once the name answers: from then on every other host sends /sales there.
   */
  hq: "HQ_ORIGIN",
  /**
   * The access host, https://access.selestial.io: the Meta ads landing host, not a copy of the main site. Its root
   * shows the platform campaign page (/ai-team), /book-a-call shows the iClosed calendar (/ai-team/book), and
   * /recruiter the Recruiter-only offer. It also keeps the Founding Access page at /founding. Everything else
   * (legal pages, sign-up, the one pre-call page /demo/confirmed) is sent to the host that serves it.
   */
  founding: "FOUNDING_ORIGIN",
  docs: "DOCS_ORIGIN",
  /**
   * The updates host, https://updates.selestial.io: what changed in Selestial, week by week (/updates). Its root shows
   * every week and /2026-12-28 the week that began that Monday, and it never shows another page of the site. In
   * production it needs no setting: it is "updates." in front of the public site's name (hostMap). The same name also
   * sends Selestial's email, which needs nothing from this.
   */
  updates: "UPDATES_ORIGIN",
  /**
   * The partners host, https://partners.selestial.io: Selestial Partners, the affiliate program. Its root shows the
   * program page (/partners) and each portal page sits at the root (/dashboard is /partners/dashboard). Without
   * the setting every page is still reachable under /partners on any host.
   */
  partners: "PARTNERS_ORIGIN",
  status: "STATUS_ORIGIN",
};

/** Hosts that are attached to the project but have nothing built behind them yet. */
export const UNBUILT_ROLES: readonly HostRole[] = [];

/** What a person sees on a host that is not built. */
const UNBUILT_MESSAGE: Record<string, string> = {
};

/**
 * The documentation (docs/docs-hub/00-architecture.md): Using Selestial, Developers, Walkthroughs, What's new,
 * the Markdown copies and llms-full.txt. Served on the docs host once DOCS_ORIGIN is set, and on any host before.
 * /llms.txt is served on both the public site (about Selestial) and the docs host (its index of guides): see
 * src/app/llms.txt/route.ts.
 */
export const DOCS_PREFIXES = ["/using-selestial", "/developers", "/walkthroughs", "/changelog", "/docs-export"] as const;
export const DOCS_HOME = "/using-selestial";
/** Every published guide in one Markdown file, on the docs host. */
export const LLMS_FULL_PATH = "/llms-full.txt";
/** The llms.txt convention's file: the site's on the public site, the guides' index on the docs host. */
export const LLMS_PATH = "/llms.txt";

export function isDocsPath(pathname: string): boolean {
  return pathname === LLMS_FULL_PATH || DOCS_PREFIXES.some((base) => under(pathname, base));
}

/** The page the founding host shows at its root (the address bar keeps "/"). */
export const FOUNDING_PATH = "/founding";

/** The standalone Recruiter offer, served on the access host. */
export const RECRUITER_OFFER_PATH = "/recruiter";
/** The platform campaign page, shown at the access host's root. */
export const ACCESS_HOME_PATH = "/ai-team";
/** The access host's booking page (iClosed), shown at the access host's /book-a-call. */
export const ACCESS_BOOK_PATH = "/ai-team/book";
/** On the access host, the address people see for the booking page. */
const ACCESS_BOOK_ADDRESS = "/book-a-call";

/** Selestial Partners: every page lives under this path in the app; the partners host shows them at its root. */
export const PARTNERS_PATH = "/partners";
/** Partner link redirects (src/app/r/[code]/route.ts): served on the partners host, at the same address. Once the
 * partners host is set, a link opened on any other host is sent there first, so the visit is recorded on one host. */
export const REFERRAL_LINK_PATH = "/r";

/** /partners/dashboard on the partners host is /dashboard; /partners is /. */
export function partnersAddress(pathname: string): string {
  if (pathname === PARTNERS_PATH) return "/";
  return pathname.startsWith(`${PARTNERS_PATH}/`) ? pathname.slice(PARTNERS_PATH.length) : pathname;
}

/**
 * The other way round: a portal page's own address in the app, from the one the browser shows. On the partners host that is
 * /dashboard, which on the workspace host (where people sign in) names nothing.
 */
export function partnersPage(pathname: string): string {
  if (pathname === PARTNERS_PATH || pathname.startsWith(`${PARTNERS_PATH}/`)) return pathname;
  return pathname === "/" ? PARTNERS_PATH : `${PARTNERS_PATH}${pathname}`;
}

/** The weekly updates: every page lives under this path in the app; the updates host shows them at its root. */
export const UPDATES_PATH = "/updates";

/** The status page (src/app/status): the one thing on the status host, at its root. */
export const STATUS_PATH = "/status";

/** /updates/2026-12-28 on the updates host is /2026-12-28; /updates is /. */
export function updatesAddress(pathname: string): string {
  if (pathname === UPDATES_PATH) return "/";
  return pathname.startsWith(`${UPDATES_PATH}/`) ? pathname.slice(UPDATES_PATH.length) : pathname;
}

/** Where the staff host opens: the staff dashboard. */
export const ADMIN_LANDING = "/staff";

/** The sections HQ serves. A new one (the dashboard, Selestial's own agents) is added here and to src/components/hq/nav.ts. */
export const HQ_PREFIXES = ["/sales", "/releases"] as const;
/** Where HQ opens. */
export const HQ_LANDING = "/sales";

/** The origin configured for each role. A role with no valid setting is absent. */
export type HostMap = Partial<Record<HostRole, string>>;

type Env = Record<string, string | undefined>;

/** "https://App.Selestial.io/" becomes "https://app.selestial.io". Anything that is not a plain origin is rejected. */
export function parseOrigin(value: string | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
  return url.origin;
}

/** The host name of an origin or a Host header, lower case, without a port. */
export function hostName(value: string): string {
  const text = value.trim().toLowerCase();
  const withoutScheme = text.replace(/^[a-z]+:\/\//, "");
  return withoutScheme.split("/")[0].replace(/:\d+$/, "");
}

const withoutWww = (host: string) => host.replace(/^www\./, "");

/**
 * Reads the settings. A setting that is missing or malformed leaves its role out. If two roles name
 * the same host, the first in HOST_ROLES keeps it, so one host never has two meanings.
 */
export function hostMap(env: Env): HostMap {
  const map: HostMap = {};
  const taken = new Set<string>();
  for (const role of HOST_ROLES) {
    // The public site's address may also be saved as SITE_ORIGIN (scripts/public-env.mjs).
    const origin = parseOrigin(env[HOST_SETTINGS[role]] || (role === "public" ? env.SITE_ORIGIN : undefined));
    if (!origin) continue;
    const host = withoutWww(hostName(origin));
    if (taken.has(host)) continue;
    taken.add(host);
    map[role] = origin;
  }
  // The updates page is at its own address whether or not anyone remembered the setting, or wrote it so it can't be read:
  // left unnamed, the host would show a copy of the main site. Production only, so a preview still shows its own page.
  const { protocol, hostname, port } = new URL(map.public ?? "http://localhost");
  if (!map.updates && protocol === "https:" && !port && (!env.VERCEL_ENV || env.VERCEL_ENV === "production")) {
    const host = `updates.${withoutWww(hostname)}`;
    if (!taken.has(host)) map.updates = `https://${host}`;
  }
  return map;
}

/**
 * The role of a host, or null for a host no setting names. The public site answers on its name with
 * and without "www", because the bare domain redirects to it.
 */
export function roleOfHost(host: string, map: HostMap): HostRole | null {
  const name = hostName(host);
  for (const role of HOST_ROLES) {
    const origin = map[role];
    if (!origin) continue;
    const configured = hostName(origin);
    if (name === configured) return role;
    if (role === "public" && withoutWww(name) === withoutWww(configured)) return role;
  }
  return null;
}

/** Which host a path belongs to. "shared" paths are served on every host. */
export type PathRole = "public" | "app" | "link" | "admin" | "hq" | "founding" | "docs" | "updates" | "partners" | "status" | "shared";

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

export function roleOfPath(pathname: string): PathRole {
  const path = pathname === "" ? "/" : pathname;
  // Crawler rules, icons, domain checks and Clerk's own proxy path are needed wherever the app answers.
  if (path === "/robots.txt" || path === "/icon.svg" || path === "/favicon.ico") return "shared";
  if (under(path, "/.well-known") || under(path, "/__clerk")) return "shared";
  // Address search from the server (src/app/api/address/route.ts): the workspace and the link pages both use it.
  if (path === "/api/address") return "shared";
  // Published tutorial videos, posters and captions: the docs host plays the same files the workspace does.
  if (under(path, "/tutorials")) return "shared";
  // OAuth returns (Google, QuickBooks, HighLevel) after an Owner allows access, and HighLevel's signed events, passed
  // straight through to the backend (next.config.ts). /oauth/highlevel/callback is HighLevel's first address, kept.
  if (path === "/oauth/google/callback" || path === "/oauth/quickbooks/callback") return "shared";
  if (path === "/oauth/crm/callback" || path === "/oauth/highlevel/callback" || path === "/webhooks/crm") return "shared";
  // Selestial Partners: the program, the portal and partners' referral links.
  if (under(path, PARTNERS_PATH) || under(path, REFERRAL_LINK_PATH)) return "partners";
  // The access host: the campaign page and its booking page, the Recruiter offer, and Founding Access with its
  // live status (the claim itself continues on the workspace host).
  if (under(path, FOUNDING_PATH) || under(path, "/api/founding") || under(path, "/api/recruiter") || under(path, ACCESS_HOME_PATH) || under(path, RECRUITER_OFFER_PATH)) return "founding";
  if (isDocsPath(path)) return "docs";
  if (under(path, UPDATES_PATH)) return "updates";
  if (path === STATUS_PATH) return "status";
  // Vercel's scheduled look at the backend (src/app/api/watch/route.ts), asked for on whichever host the deployment has.
  if (path === "/api/watch") return "shared";
  // The Selestial staff console. Sign-in stays on the workspace host, which staff share with everyone.
  if (under(path, "/staff")) return "admin";
  // HQ: Selestial's own sales work and product news, for its own staff. Sign-in stays on the workspace host, as for the console.
  if (HQ_PREFIXES.some((base) => under(path, base))) return "hq";
  // Selestial's MCP server (src/app/api/mcp/route.ts): on the workspace host alone, the address its tokens are issued for
  // (convex/mcpAccess.ts mcpAudience). An assistant POSTs here, and a POST to any other host is refused, never replayed.
  if (path === "/api/mcp") return "app";
  // Approving an assistant's access, with the person's own sign-in: a workspace page.
  if (under(path, "/connect-assistant")) return "app";
  // My Work (/work): a cleaner signed in to their own assignments. Signed-in pages live on the workspace host.
  if (under(path, "/app") || under(path, "/work") || isAuthPath(path)) return "app";
  // Link pages need no sign-in: cleaner links (/c), booking (/b), the unsubscribe pages for notices (/n), Growth
  // email (/g) and Prospector email (/p), and the company's application pages (/apply). Every one of these is
  // linked on the link host (convex/lib/dispatch/links.ts, siteOrigin), which serves link pages only, so a path
  // left out here is not found there.
  if (["/c", "/b", "/n", "/g", "/p", "/apply"].some((base) => under(path, base))) return "link";
  return "public";
}

export type Decision =
  | { kind: "next"; noindex: boolean }
  /** Serve another path's page at this address (the access host's root shows /ai-team). */
  | { kind: "rewrite"; to: string; noindex: boolean }
  | { kind: "redirect"; to: string }
  | { kind: "not_found"; message: string };

export type HostRequest = { host: string; pathname: string; search?: string; method?: string };

/**
 * What to do with a request. A page is served on one host only: on any other configured host it
 * redirects to the right one, or is not found.
 */
export function decide(request: HostRequest, map: HostMap): Decision {
  const role = roleOfHost(request.host, map);
  if (role === null) {
    // The documentation has one address: once the docs host is set, a docs page asked for on a host no setting
    // names (beta.selestial.io, a production *.vercel.app address) opens on the docs host. Previews have no
    // DOCS_ORIGIN, so they still serve it themselves.
    const safe = request.method === undefined || request.method === "GET" || request.method === "HEAD";
    if (map.docs && safe && isDocsPath(request.pathname)) return { kind: "redirect", to: `${map.docs}${request.pathname}${request.search ?? ""}` };
    // The same for the weekly updates.
    if (map.updates && safe && roleOfPath(request.pathname) === "updates") return { kind: "redirect", to: `${map.updates}${updatesAddress(request.pathname)}${request.search ?? ""}` };
    // The same for Selestial Partners: its pages and referral links open only on the partners host once it is set.
    if (map.partners && safe && roleOfPath(request.pathname) === "partners") return { kind: "redirect", to: `${map.partners}${partnersAddress(request.pathname)}${request.search ?? ""}` };
    // A host no setting names: local development, previews, beta.selestial.io, the production *.vercel.app address.
    // Everything stays reachable. Once the public site is set, these are copies of it, so they are never indexed.
    return { kind: "next", noindex: Boolean(map.public) };
  }

  const path = roleOfPath(request.pathname);
  // The founding page is a public marketing page, and the documentation is public reading: both indexable on their own host.
  const noindex = role !== "public" && role !== "founding" && role !== "docs" && role !== "updates" && !(role === "partners" && (request.pathname === "/" || request.pathname === ""));
  // The access host never takes a sign-in return: those belong to the workspace host.
  if (role === "founding" && under(request.pathname, "/oauth")) return { kind: "not_found", message: "Not found." };
  // HighLevel's OAuth callback must land on the app host so the redirect_uri in the token exchange matches
  // what HIGHLEVEL_REDIRECT_URI says. Installs that still have www registered are redirected to app.
  const safe = request.method === undefined || request.method === "GET" || request.method === "HEAD";
  if (role === "public" && safe && map.app && request.pathname === "/oauth/crm/callback") {
    return { kind: "redirect", to: `${map.app}${request.pathname}${request.search ?? ""}` };
  }
  if (path === "shared") return { kind: "next", noindex };

  if (UNBUILT_ROLES.includes(role)) return { kind: "not_found", message: UNBUILT_MESSAGE[role] ?? "Not available yet." };

  const send = (to: HostRole, pathname: string): Decision => {
    const origin = map[to];
    // The right host is not set up yet, so there is nowhere to send the person: serve it here.
    if (!origin) return { kind: "next", noindex };
    // Only a plain page load is redirected. A form post to the wrong host is refused, not replayed.
    if (!safe) return { kind: "not_found", message: "Not found." };
    if (to === "founding") {
      // Other hosts lead to the access host only for its campaign pages, at the address it shows them under.
      // Founding Access is reached only at its own address.
      if (under(pathname, FOUNDING_PATH) || under(pathname, "/api/founding") || under(pathname, "/api/recruiter")) return { kind: "not_found", message: "Not found." };
      return { kind: "redirect", to: `${origin}${accessAddress(pathname)}${request.search ?? ""}` };
    }
    if (to === "partners") return { kind: "redirect", to: `${origin}${partnersAddress(pathname)}${request.search ?? ""}` };
    if (to === "status") return { kind: "redirect", to: `${origin}/` };
    if (to === "updates") return { kind: "redirect", to: `${origin}${updatesAddress(pathname)}${request.search ?? ""}` };
    return { kind: "redirect", to: `${origin}${pathname}${request.search ?? ""}` };
  };

  if (role === "partners") {
    const at = request.pathname === "" ? "/" : request.pathname;
    // Referral links are served here at their own address.
    if (under(at, REFERRAL_LINK_PATH)) return { kind: "next", noindex };
    // One address per page: /partners/x asked for on this host is shown at /x.
    if (path === "partners") return safe ? { kind: "redirect", to: `${map.partners}${partnersAddress(at)}${request.search ?? ""}` } : { kind: "not_found", message: "Not found." };
    // Sign-in and the workspace belong to the workspace host.
    if (path === "app" || path === "admin" || path === "hq" || path === "link" || path === "docs" || path === "updates" || path === "founding") return send(path, at);
    // Everything else on this host is a partner page, shown from /partners.
    return { kind: "rewrite", to: at === "/" ? PARTNERS_PATH : `${PARTNERS_PATH}${at}`, noindex };
  }

  if (role === "status") {
    // One page, at the root. Anything else asked for here is that page: someone reaches this host when something is wrong,
    // and sending them on to a host that may be down helps nobody.
    if (request.pathname === "/" || request.pathname === "") return { kind: "rewrite", to: STATUS_PATH, noindex };
    return safe && !request.pathname.includes(".") ? { kind: "redirect", to: `${map.status}/` } : { kind: "not_found", message: "Not found." };
  }

  if (role === "updates") {
    const at = request.pathname === "" ? "/" : request.pathname;
    // One address per page: /updates/2026-12-28 asked for on this host is shown at /2026-12-28.
    if (path === "updates") return safe ? { kind: "redirect", to: `${map.updates}${updatesAddress(at)}${request.search ?? ""}` } : { kind: "not_found", message: "Not found." };
    if (at === "/") return { kind: "rewrite", to: UPDATES_PATH, noindex };
    if (/^\/\d{4}-\d{2}-\d{2}$/.test(at)) return { kind: "rewrite", to: `${UPDATES_PATH}${at}`, noindex };
    // This host has one thing on it. A page of the main site asked for here is the updates instead; its files (the sitemap,
    // a link's picture) are still found where they live.
    if (path === "public" && safe && !at.includes(".") && !at.startsWith("/opengraph-image")) return { kind: "redirect", to: `${map.updates}/` };
    // Guides, sign-in and the workspace each go to their own host, keeping the path and query.
    return send(path, at);
  }

  if (role === "founding") {
    const at = request.pathname === "" ? "/" : request.pathname;
    // One address per page: the campaign page at the root, its calendar at /book-a-call.
    if (at === "/") return { kind: "rewrite", to: ACCESS_HOME_PATH, noindex };
    if (at === ACCESS_BOOK_ADDRESS) return { kind: "rewrite", to: ACCESS_BOOK_PATH, noindex };
    if (at === ACCESS_HOME_PATH || at === ACCESS_BOOK_PATH) return safe ? { kind: "redirect", to: `${map.founding}${accessAddress(at)}${request.search ?? ""}` } : { kind: "next", noindex };
    if (path === "founding") return { kind: "next", noindex };
    // Anything else (legal pages, sign-up, the pre-call page /demo/confirmed) belongs to another host.
    return send(path, request.pathname);
  }

  if (role === "public") {
    if (path === "public") return { kind: "next", noindex };
    return send(path, request.pathname);
  }

  if (role === "docs") {
    if (path === "docs" || request.pathname === LLMS_PATH) return { kind: "next", noindex };
    // The docs host's root opens Using Selestial.
    if (request.pathname === "/" || request.pathname === "") return safe ? { kind: "redirect", to: `${map.docs}${DOCS_HOME}` } : { kind: "not_found", message: "Not found." };
    // Sign-in, the workspace and the public site each go to their own host, keeping the path and query.
    return send(path, request.pathname);
  }

  if (role === "app") {
    if (path === "app") return { kind: "next", noindex };
    // The workspace host has no front page of its own: its root opens the workspace.
    if (request.pathname === "/" || request.pathname === "") return safe ? { kind: "redirect", to: `${map.app}/app` } : { kind: "not_found", message: "Not found." };
    return send(path, request.pathname);
  }

  if (role === "admin") {
    if (path === "admin") return { kind: "next", noindex };
    // The staff host's root opens Operations.
    if (request.pathname === "/" || request.pathname === "") return safe ? { kind: "redirect", to: `${map.admin}${ADMIN_LANDING}` } : { kind: "not_found", message: "Not found." };
    // Sign-in, a company workspace opened in a support session (/app?support=...), and public pages
    // each go to their own host, keeping the path and query.
    return send(path, request.pathname);
  }

  if (role === "hq") {
    if (path === "hq") return { kind: "next", noindex };
    // HQ's root opens its first section.
    if (request.pathname === "/" || request.pathname === "") return safe ? { kind: "redirect", to: `${map.hq}${HQ_LANDING}` } : { kind: "not_found", message: "Not found." };
    // Sign-in, the admin console, a company workspace and public pages each go to their own host.
    return send(path, request.pathname);
  }

  // The link host serves link pages and nothing else: no marketing, no workspace.
  if (path === "link") return { kind: "next", noindex };
  if ((request.pathname === "/" || request.pathname === "") && map.public && safe) return { kind: "redirect", to: `${map.public}/` };
  return { kind: "not_found", message: "Not found." };
}

/** Where the access host shows a page: /ai-team at its root, /ai-team/book at /book-a-call. */
function accessAddress(pathname: string): string {
  if (pathname === ACCESS_HOME_PATH) return "/";
  if (pathname === ACCESS_BOOK_PATH) return ACCESS_BOOK_ADDRESS;
  return pathname;
}

/**
 * Whether search engines may index a host. Only the public site is indexed. Before the public
 * site's host is set, this answers yes for every host, which is how the site behaved before.
 */
export function indexable(host: string, map: HostMap): boolean {
  if (!map.public) return true;
  const role = roleOfHost(host, map);
  return role === "public" || role === "founding" || role === "docs" || role === "updates" || role === "partners";
}

/**
 * A link to the host that serves the page ("/signup?next=...", "/terms"). Founding Access paths, fragments and
 * hosts that are not set stay as written. The access host's campaign pages (/ai-team, /ai-team/book,
 * /recruiter) are given at the address that host shows them under.
 */
export function hrefFor(href: string, map: HostMap): string {
  if (!href.startsWith("/")) return href;
  const pathname = href.split(/[?#]/)[0];
  const path = roleOfPath(pathname);
  if (path === "shared" || under(pathname, FOUNDING_PATH) || under(pathname, "/api/founding") || under(pathname, "/api/recruiter")) return href;
  if (path === "founding") return map.founding ? `${map.founding}${accessAddress(pathname)}${href.slice(pathname.length)}` : href;
  if (path === "updates") return map.updates ? `${map.updates}${updatesAddress(pathname)}${href.slice(pathname.length)}` : href;
  if (path === "partners") return map.partners ? `${map.partners}${partnersAddress(pathname)}${href.slice(pathname.length)}` : href;
  const origin = map[path];
  return origin ? `${origin}${href}` : href;
}

/** The public site's origin for canonical links and the sitemap, when it is set. */
export function publicOrigin(map: HostMap): string | null {
  return map.public ?? null;
}

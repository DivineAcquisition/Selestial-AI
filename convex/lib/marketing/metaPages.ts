/**
 * Meta publishing for Marketing (docs/marketing/02-execution.md): a Facebook Page's feed and its linked Instagram
 * professional account, for posts a person approved. Separate from the read-only ad account reader
 * (lib/marketing/meta.ts, `ads_read` and GET only): the Owner connects publishing on its own, with its own Meta
 * consent screen naming these permissions, and connecting either never grants the other.
 *
 * NOT VERIFIED against the live Graph API in this build: written to Graph v27.0 and tested against a fake. Posting to
 * other businesses' Pages needs Meta App Review for pages_manage_posts (and instagram_content_publish for Instagram)
 * and Business Verification. Until they are granted, connecting fails at Meta and posts are copied out by hand.
 */
import { MetaError, type Fetch, type MetaApp } from "./meta";

/** Asked for at connect, and shown on Meta's own screen. Instagram is optional: a Page alone can be connected. */
export const PUBLISH_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "instagram_basic", "instagram_content_publish"] as const;
export const REQUIRED_PUBLISH_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"] as const;
export const INSTAGRAM_SCOPES = ["instagram_basic", "instagram_content_publish"] as const;

const GRAPH = (app: MetaApp) => `https://graph.facebook.com/${app.version}`;

/** Where Meta sends the browser back after the publishing consent: its own path, never the reporting one. */
export function pagesRedirectUri(): string | null {
  const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
  return site && /^https:\/\/[^\s/]+$/.test(site) ? `${site}/oauth/meta/pages/callback` : null;
}

/** Meta's consent screen for publishing. `auth_type=rerequest` asks again for anything declined before: never silently. */
export function pagesAuthUrl(app: MetaApp, input: { redirectUri: string; state: string }): string {
  const params = new URLSearchParams({ client_id: app.appId, redirect_uri: input.redirectUri, state: input.state, response_type: "code", scope: PUBLISH_SCOPES.join(","), auth_type: "rerequest" });
  return `https://www.facebook.com/${app.version}/dialog/oauth?${params}`;
}

async function proof(app: MetaApp, token: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(app.appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(token)));
  return [...signature].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function redact(text: string): string {
  return text.replace(/(access_token|client_secret|appsecret_proof)=[^&\s"]+/g, "$1=[redacted]").replace(/EAA[\w-]{10,}/g, "[redacted]").slice(0, 300);
}

async function graph<T>(app: MetaApp, method: "GET" | "POST", path: string, params: Record<string, string>, token: string, fetcher: Fetch = fetch): Promise<T> {
  const query = new URLSearchParams(params);
  query.set("access_token", token);
  query.set("appsecret_proof", await proof(app, token));
  let response: Response;
  try {
    response =
      method === "GET"
        ? await fetcher(`${GRAPH(app)}${path}?${query}`, { method, headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000) })
        : await fetcher(`${GRAPH(app)}${path}`, { method, headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" }, body: query.toString(), signal: AbortSignal.timeout(30_000) });
  } catch {
    // The request may or may not have reached Meta: the caller looks for the post before trying again.
    throw new MetaError("server", "Meta could not be reached.");
  }
  const body = (await response.json().catch(() => null)) as { error?: { message?: string; code?: number } } | null;
  if (!response.ok || body?.error) {
    const code = body?.error?.code;
    const message = redact(body?.error?.message ?? `HTTP ${response.status}`);
    if (code === 190 || response.status === 401) throw new MetaError("auth", `Meta no longer accepts this connection: ${message}`);
    if (code === 10 || code === 200 || (code !== undefined && code >= 200 && code < 300) || response.status === 403) throw new MetaError("forbidden", `Meta refused: ${message}`);
    if (code === 4 || code === 17 || code === 32 || code === 613 || response.status === 429) throw new MetaError("rate_limited", "Meta asked Selestial to slow down. It will try again later.");
    if (response.status >= 500) throw new MetaError("server", `Meta had a problem: ${message}`);
    throw new MetaError("invalid", message);
  }
  return body as T;
}

export type Page = { id: string; name: string; instagramId?: string; instagramName?: string };

/** The Pages the person who signed in manages, each with its linked Instagram professional account if it has one. */
export async function managedPages(app: MetaApp, token: string, fetcher?: Fetch): Promise<Page[]> {
  const body = await graph<{ data?: { id?: string; name?: string; instagram_business_account?: { id?: string; username?: string } }[] }>(app, "GET", "/me/accounts", { fields: "id,name,instagram_business_account{id,username}", limit: "50" }, token, fetcher);
  return (body.data ?? []).filter((p) => p.id).map((p) => ({ id: String(p.id), name: (p.name ?? "").slice(0, 120), ...(p.instagram_business_account?.id ? { instagramId: String(p.instagram_business_account.id), instagramName: p.instagram_business_account.username?.slice(0, 80) } : {}) }));
}

/** The Page's own token, asked for at publish time and never stored. */
export async function pageToken(app: MetaApp, userToken: string, pageId: string, fetcher?: Fetch): Promise<string> {
  if (!/^\d+$/.test(pageId)) throw new MetaError("invalid", "That is not a Facebook Page.");
  const body = await graph<{ access_token?: string }>(app, "GET", `/${pageId}`, { fields: "access_token" }, userToken, fetcher);
  if (!body.access_token) throw new MetaError("forbidden", "Meta didn't give Selestial access to post on this Page.");
  return body.access_token;
}

export type Published = { id: string; url: string | null };

/** One post on the Page: a photo post when there is a photo, else a text post (with a link if given). */
export async function publishToPage(app: MetaApp, token: string, pageId: string, post: { message: string; photoUrl?: string; link?: string }, fetcher?: Fetch): Promise<Published> {
  const made = post.photoUrl
    ? await graph<{ id?: string; post_id?: string }>(app, "POST", `/${pageId}/photos`, { url: post.photoUrl, caption: post.message, published: "true" }, token, fetcher)
    : await graph<{ id?: string }>(app, "POST", `/${pageId}/feed`, { message: post.message, ...(post.link ? { link: post.link } : {}) }, token, fetcher);
  const id = ("post_id" in made && made.post_id) || made.id;
  if (!id) throw new MetaError("invalid", "Meta didn't confirm the post.");
  const read = await graph<{ permalink_url?: string }>(app, "GET", `/${id}`, { fields: "permalink_url" }, token, fetcher).catch(() => ({}) as { permalink_url?: string });
  return { id: String(id), url: read.permalink_url ?? null };
}

/** The Page's posts since a moment, to find one whose answer was lost before posting it again. */
export async function pagePostsSince(app: MetaApp, token: string, pageId: string, since: number, fetcher?: Fetch): Promise<{ id: string; message: string; url: string | null }[]> {
  const body = await graph<{ data?: { id?: string; message?: string; permalink_url?: string }[] }>(app, "GET", `/${pageId}/posts`, { fields: "id,message,permalink_url", since: String(Math.floor(since / 1000) - 60), limit: "25" }, token, fetcher);
  return (body.data ?? []).filter((p) => p.id).map((p) => ({ id: String(p.id), message: p.message ?? "", url: p.permalink_url ?? null }));
}

/** One Instagram post: a container with the photo and caption, then publishing it. Instagram needs a photo. */
export async function publishToInstagram(app: MetaApp, token: string, instagramId: string, post: { caption: string; photoUrl: string }, fetcher?: Fetch): Promise<Published> {
  if (!/^\d+$/.test(instagramId)) throw new MetaError("invalid", "That is not an Instagram account.");
  const container = await graph<{ id?: string }>(app, "POST", `/${instagramId}/media`, { image_url: post.photoUrl, caption: post.caption.slice(0, 2200) }, token, fetcher);
  if (!container.id) throw new MetaError("invalid", "Instagram didn't accept the photo.");
  const media = await graph<{ id?: string }>(app, "POST", `/${instagramId}/media_publish`, { creation_id: container.id }, token, fetcher);
  if (!media.id) throw new MetaError("invalid", "Instagram didn't confirm the post.");
  const read = await graph<{ permalink?: string }>(app, "GET", `/${media.id}`, { fields: "permalink" }, token, fetcher).catch(() => ({}) as { permalink?: string });
  return { id: String(media.id), url: read.permalink ?? null };
}

/** The account's recent posts, to find one whose answer was lost before posting it again. */
export async function instagramPostsSince(app: MetaApp, token: string, instagramId: string, since: number, fetcher?: Fetch): Promise<{ id: string; caption: string; url: string | null }[]> {
  const body = await graph<{ data?: { id?: string; caption?: string; permalink?: string; timestamp?: string }[] }>(app, "GET", `/${instagramId}/media`, { fields: "id,caption,permalink,timestamp", limit: "25" }, token, fetcher);
  return (body.data ?? []).filter((p) => p.id && Date.parse(p.timestamp ?? "") >= since - 60_000).map((p) => ({ id: String(p.id), caption: p.caption ?? "", url: p.permalink ?? null }));
}

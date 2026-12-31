/**
 * A page that moved sends people on with everything their link named. A redirect that drops the query turns "Open the visit"
 * into a page about nothing in particular (December 31, 2026: every visit link in an alert email did).
 */
import { redirect } from "next/navigation";

export type PageQuery = Promise<Record<string, string | string[] | undefined>>;

/** `to` with the link's own query added. What `to` already says wins, and its #part stays last. Pure. */
export function forwardTo(to: string, query: Record<string, string | string[] | undefined>): string {
  const [rest, part] = to.split("#");
  const [path, own] = rest.split("?");
  const params = new URLSearchParams(own);
  const named = new Set(params.keys());
  for (const [key, value] of Object.entries(query)) {
    if (named.has(key)) continue;
    for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(key, one);
  }
  const text = params.toString();
  return `${path}${text ? `?${text}` : ""}${part ? `#${part}` : ""}`;
}

export async function forward(to: string, query: PageQuery): Promise<never> {
  redirect(forwardTo(to, await query));
}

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

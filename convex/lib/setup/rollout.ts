/**
 * Who gets the rebuilt setup results: the live team panel, results by what to do next, Home's setup section and the
 * strip on agent pages (convex/setupStatus.ts). Read on the server from the deployment, so it changes without a release:
 *
 *   SETUP_WORKSPACE   unset or "all": every company · "off": none · company ids, separated by commas: only those
 *
 * Off falls back to the earlier results panel and Home card, over the same records. It is a display choice only: what
 * was chosen, bought and prepared is the same either way, and nothing is made again when it changes. Pure.
 */
export function workspaceOn(companyId: string, env: Record<string, string | undefined> = process.env): boolean {
  const value = env.SETUP_WORKSPACE?.trim() ?? "";
  if (!value || value.toLowerCase() === "all") return true;
  if (value.toLowerCase() === "off") return false;
  return value.split(",").some((id) => id.trim() === companyId);
}

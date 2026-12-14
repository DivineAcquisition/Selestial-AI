/**
 * Reading robots.txt the way a crawler does (RFC 9309, with Google's "*" and "$"): the groups that name the crawler's
 * product token, or "*" when none does, then the longest matching rule, Allow winning a tie. Pure: the website's tests
 * read its own rules with it, and the staff audit reads the live file with it.
 */
export type RobotsGroup = { agents: string[]; allow: string[]; disallow: string[] };

/** Groups from a robots.txt file. Consecutive User-agent lines share one group; unknown lines are ignored. */
export function parseRobotsTxt(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let collectingAgents = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const match = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2].trim();
    if (key === "user-agent") {
      if (!current || !collectingAgents) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      collectingAgents = true;
      continue;
    }
    collectingAgents = false;
    if (!current) continue;
    if (key === "allow") current.allow.push(value);
    else if (key === "disallow") current.disallow.push(value);
  }
  return groups;
}

function matches(pattern: string, path: string): boolean {
  if (pattern === "") return false;
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`).test(path);
}

/** Whether a crawler with this product token may fetch the path (path plus query, starting with "/"). */
export function allowsPath(groups: readonly RobotsGroup[], token: string, path: string): boolean {
  const name = token.toLowerCase();
  let chosen = groups.filter((group) => group.agents.includes(name));
  if (chosen.length === 0) chosen = groups.filter((group) => group.agents.includes("*"));
  let best: { length: number; allow: boolean } | null = null;
  for (const group of chosen) {
    for (const [patterns, allow] of [
      [group.allow, true],
      [group.disallow, false],
    ] as const) {
      for (const pattern of patterns) {
        if (!matches(pattern, path)) continue;
        if (!best || pattern.length > best.length || (pattern.length === best.length && allow)) best = { length: pattern.length, allow };
      }
    }
  }
  return best ? best.allow : true;
}

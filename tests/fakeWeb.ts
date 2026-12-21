/** A small public web for the company research tests: made-up sites on .example domains, with DNS, robots.txt and a log of every request. */
export type Site = Record<string, string | { status?: number; html?: string; location?: string; type?: string } | "hang">;

export function fakeWeb(pages: Site, options: { robots?: Record<string, string | number>; addresses?: Record<string, string> } = {}) {
  const requests: string[] = [];
  const hosts = new Set(Object.keys(pages).map((url) => new URL(url).hostname));
  const go = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.hostname === "cloudflare-dns.com") {
      const name = url.searchParams.get("name")!;
      const known = hosts.has(name) && url.searchParams.get("type") === "A";
      return Response.json({ Answer: known ? [{ type: 1, data: options.addresses?.[name] ?? "93.184.215.14" }] : [] });
    }
    requests.push(url.toString());
    if (init?.method && init.method !== "GET") throw new Error("research only reads");
    if (url.pathname === "/robots.txt") {
      const rules = options.robots?.[url.hostname] ?? 404;
      return typeof rules === "number" ? new Response("", { status: rules }) : new Response(rules, { status: 200 });
    }
    const page = pages[url.toString()];
    if (page === undefined) return new Response("", { status: 404 });
    if (page === "hang") return new Promise<Response>(() => {});
    const row = typeof page === "string" ? { html: page } : page;
    return new Response(row.html ?? "", { status: row.status ?? 200, headers: { "content-type": row.type ?? "text/html", ...(row.location ? { location: row.location } : {}) } });
  };
  return { go: go as unknown as typeof fetch, requests, read: () => requests.filter((url) => !url.endsWith("/robots.txt")) };
}

export const page = (title: string, body: string, head = "") => `<!doctype html><html><head><title>${title}</title>${head}</head><body>${body}</body></html>`;

/** Harbor Pine Cleaning's site: made up, like everything in these tests. */
export const HARBOR_PINE: Site = {
  "https://harborpine.example/": page("Home | Harbor Pine Cleaning", `<nav><a href="/services">Services</a> <a href="/careers">Join our team</a> <a href="https://elsewhere.example/">Partner</a></nav><h1>Harbor Pine Cleaning</h1><p>Serving Columbus and nearby.</p>`),
  "https://harborpine.example/services": page("Services | Harbor Pine Cleaning", "<p>We offer office cleaning and residential cleaning.</p><p>Same-day Airbnb turnovers are available.</p>"),
  "https://harborpine.example/careers": page("Careers | Harbor Pine Cleaning", "<h2>Now hiring</h2><p>Evening shifts cleaning small offices, 6 PM to 10 PM.</p>"),
};

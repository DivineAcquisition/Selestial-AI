/**
 * Stand-ins for Google Ads and Meta's Marketing API, for tests and the launch demonstration (docs/marketing/07-launch.md).
 * They keep real state: an object exists only after it was asked for, a status is what was last set, and reading back
 * answers from that state. So a check that passes here passed against what was actually sent. Nothing reaches the network,
 * no ad is made and nothing is spent. Everything they answer is SIMULATED; neither has been compared with the live service.
 */
type Json = Record<string, unknown>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export type Failure = "timeout_after" | "timeout_before" | "down" | "refuse" | "forbidden";
/** What goes wrong next: the first request matching `on` fails this way, `times` times. */
type Trouble = { on: RegExp; how: Failure; times: number; message?: string };

export type FakeAds = ReturnType<typeof fakeAds>;
export function fakeAds() {
  const calls: { platform: "google" | "meta"; method: string; path: string; body: Json; at: number }[] = [];
  const trouble: Trouble[] = [];
  /** Runs right before a request is answered: how a test presses Stop while one is on its way. */
  const hooks: { on: RegExp; run: () => Promise<unknown> }[] = [];
  let next = 900000;
  const id = () => String((next += 1));

  const google = {
    accounts: new Map<string, { name: string; currency: string; zone: string; status: string; manager: boolean; test: boolean; billing: string[] }>([
      ["1234567890", { name: "Maple Ads", currency: "USD", zone: "America/New_York", status: "ENABLED", manager: false, test: true, billing: ["APPROVED"] }],
      ["2223334444", { name: "Maple Old Ads", currency: "USD", zone: "America/New_York", status: "ENABLED", manager: false, test: true, billing: ["APPROVED"] }],
    ]),
    /** Google's places: name, kind and full name. "Springfield" is two cities, "Baltimore County" is not a city. */
    places: [
      ...["21201", "21202", "21204", "21209", "21210", "21211", "21212", "21218", "21230", "21231", "21286", "78701", "78702"].map((z) => ({ id: `90${z}`, name: z, type: "Postal Code", full: `${z},Maryland,United States` })),
      { id: "1018511", name: "Towson", type: "City", full: "Towson,Maryland,United States" },
      { id: "1018423", name: "Baltimore", type: "City", full: "Baltimore,Maryland,United States" },
      { id: "9058000", name: "Baltimore County", type: "County", full: "Baltimore County,Maryland,United States" },
      { id: "1016000", name: "Springfield", type: "City", full: "Springfield,Illinois,United States" },
      { id: "1016001", name: "Springfield", type: "City", full: "Springfield,Massachusetts,United States" },
    ],
    campaigns: new Map<string, { account: string; resource: string; create: Json; status: string; budget: Json; criteria: Json[]; keywords: Json[]; ad: Json; approval: string; review: string; primary: string }>(),
    daily: [] as { campaign: string; day: string; micros: number; impressions: number; clicks: number; conversions: number }[],
  };
  const meta = {
    account: { name: "Maple Meta", currency: "USD", zone: "America/New_York", status: 1, funding: "77" as string | null, min: 100 },
    page: "55500",
    places: [...google.places.filter((p) => p.type === "Postal Code").map((p) => ({ key: `US:${p.name}`, name: p.name, type: "zip", region: "Maryland", country_code: "US" })), { key: "2430536", name: "Towson", type: "city", region: "Maryland", country_code: "US" }, { key: "2430000", name: "Baltimore", type: "city", region: "Maryland", country_code: "US" }],
    /** Meta remembers a create by the key sent with it: the same key again answers with the first one. */
    keys: new Map<string, string>(),
    objects: new Map<string, { kind: "campaigns" | "adsets" | "adcreatives" | "ads"; id: string; fields: Json }>(),
    forms: [{ id: "88010", name: "Walkthrough request" , status: "ACTIVE" }, { id: "88020", name: "Old form", status: "ARCHIVED" }].map((f) => ({ ...f, locale: "en_US", questions: [{ key: "full_name", label: "Full name", type: "FULL_NAME" }, { key: "email", label: "Email", type: "EMAIL" }, { key: "phone_number", label: "Phone", type: "PHONE" }, { key: "how_big_is_your_office?", label: "How big is your office?", type: "CUSTOM" }] })),
    subscribed: false,
    leads: new Map<string, Json>(),
    /** What Meta says about an ad once its campaign is on. */
    review: "PENDING_REVIEW",
    feedback: null as string | null,
    daily: [] as { campaign: string; day: string; spend: string; impressions: number; clicks: number; leads: number }[],
    revoked: false,
    /** Permissions the person left off on Meta's own page. */
    withheld: [] as string[],
  };
  const madeOf = (kind: "campaigns" | "adsets" | "adcreatives" | "ads") => [...meta.objects.values()].filter((o) => o.kind === kind);
  const effective = (ad: Json) => {
    const set = meta.objects.get(String(ad.adset_id))!.fields;
    const campaign = meta.objects.get(String(set.campaign_id))!.fields;
    if (campaign.status === "ARCHIVED") return "ARCHIVED";
    if (campaign.status === "PAUSED") return meta.review === "DISAPPROVED" ? "DISAPPROVED" : "CAMPAIGN_PAUSED";
    if (set.status === "PAUSED") return "ADSET_PAUSED";
    return ad.status === "PAUSED" ? "PAUSED" : meta.review;
  };

  function googleAnswer(path: string, body: Json): unknown {
    const account = /customers\/(\d+)/.exec(path)?.[1] ?? "";
    if (path.endsWith("geoTargetConstants:suggest")) {
      const names = (body.locationNames as { names: string[] }).names;
      return { geoTargetConstantSuggestions: names.flatMap((n) => google.places.filter((p) => p.name.toLowerCase().startsWith(n.toLowerCase())).map((p) => ({ searchTerm: n, geoTargetConstant: { resourceName: `geoTargetConstants/${p.id}`, name: p.name, canonicalName: p.full, targetType: p.type, status: "ENABLED" } }))) };
    }
    if (path.endsWith("googleAds:mutate")) {
      const ops = body.mutateOperations as Record<string, { create: Json }>[];
      const pick = (kind: string) => ops.filter((o) => o[kind]).map((o) => o[kind].create);
      const resource = `customers/${account}/campaigns/${id()}`;
      const create = pick("campaignOperation")[0];
      google.campaigns.set(resource, { account, resource, create, status: String(create.status), budget: { ...pick("campaignBudgetOperation")[0], resourceName: `customers/${account}/campaignBudgets/${id()}` }, criteria: pick("campaignCriterionOperation"), keywords: pick("adGroupCriterionOperation"), ad: pick("adGroupAdOperation")[0], approval: "UNKNOWN", review: "REVIEW_IN_PROGRESS", primary: "PAUSED" });
      return { mutateOperationResponses: [{ campaignResult: { resourceName: resource } }] };
    }
    if (path.endsWith("campaigns:mutate")) {
      const op = (body.operations as Json[])[0];
      if (typeof op.remove === "string") google.campaigns.get(op.remove)!.status = "REMOVED";
      else {
        const update = op.update as { resourceName: string; status: string };
        const row = google.campaigns.get(update.resourceName)!;
        row.status = update.status;
        row.primary = update.status === "PAUSED" ? "PAUSED" : row.approval === "APPROVED" ? "ELIGIBLE" : "PENDING";
      }
      return { results: [{}] };
    }
    if (path.endsWith("campaignBudgets:mutate")) {
      const update = ((body.operations as Json[])[0] as { update: { resourceName: string; amountMicros: string } }).update;
      for (const c of google.campaigns.values()) if (c.budget.resourceName === update.resourceName) c.budget.amountMicros = update.amountMicros;
      return { results: [{}] };
    }
    if (!path.endsWith("googleAds:search")) return null;
    const query = String(body.query);
    if (/FROM customer\b/.test(query)) {
      const a = google.accounts.get(account)!;
      return { results: [{ customer: { id: account, descriptiveName: a.name, currencyCode: a.currency, timeZone: a.zone, status: a.status, manager: a.manager, testAccount: a.test } }] };
    }
    if (/FROM billing_setup/.test(query)) return { results: google.accounts.get(account)!.billing.map((status) => ({ billingSetup: { status } })) };
    if (/segments\.date BETWEEN/.test(query)) {
      const wanted = /IN \(([^)]*)\)/.exec(query)![1].split(", ");
      return { results: google.daily.filter((d) => wanted.includes(d.campaign)).map((d) => ({ campaign: { id: d.campaign }, segments: { date: d.day }, metrics: { costMicros: String(d.micros), impressions: String(d.impressions), clicks: String(d.clicks), conversions: d.conversions } })) };
    }
    const byName = /campaign\.name = '([^']*)'/.exec(query)?.[1];
    const byResource = /campaign\.resource_name = '([^']*)'/.exec(query)?.[1];
    const row = byName ? [...google.campaigns.values()].find((c) => c.create.name === byName && c.status !== "REMOVED" && c.account === account) : byResource ? google.campaigns.get(byResource) : undefined;
    if (!row) return { results: [] };
    if (/FROM campaign_criterion/.test(query)) return { results: row.criteria.filter((c) => !/negative = FALSE/.test(query) || !c.negative).map((c) => ({ campaignCriterion: { type: c.location ? "LOCATION" : "KEYWORD", negative: c.negative === true, ...(c.keyword ? { keyword: c.keyword } : {}), ...(c.location ? { location: c.location } : {}) } })) };
    if (/FROM ad_group_criterion/.test(query)) return { results: row.keywords.map((k) => ({ adGroupCriterion: { criterionId: "1", keyword: k.keyword } })) };
    if (/FROM ad_group_ad/.test(query)) {
      const ad = row.ad.ad as { finalUrls: string[]; responsiveSearchAd: Json };
      return { results: [{ adGroupAd: { status: "ENABLED", policySummary: { approvalStatus: row.approval, reviewStatus: row.review }, ad: { id: "1", ...ad } } }] };
    }
    if (/FROM ad_group\b/.test(query)) return { results: [{ adGroup: { id: "1" } }] };
    if (/FROM campaign\b/.test(query))
      return { results: [{ campaign: { resourceName: row.resource, status: row.status, primaryStatus: row.primary, primaryStatusReasons: [], servingStatus: "SERVING", startDateTime: row.create.startDateTime ?? "2026-01-01 00:00:00", endDateTime: row.create.endDateTime ?? "2037-12-30 23:59:59", networkSettings: row.create.networkSettings, geoTargetTypeSetting: row.create.geoTargetTypeSetting }, campaignBudget: row.budget }] };
    return { results: [] };
  }

  function metaAnswer(method: string, path: string, p: Json, key: string | null): unknown {
    if (meta.revoked) return { __error: { code: 190, message: "The session has been invalidated." } };
    const get = (key: string) => (typeof p[key] === "string" ? (p[key] as string) : "");
    if (path === "/search") return { data: meta.places.filter((x) => x.name.toLowerCase().startsWith(get("q").toLowerCase()) && JSON.parse(get("location_types")).includes(x.type)) };
    if (path === "/oauth/access_token") return { access_token: "user-token", expires_in: 5_000_000 };
    if (path === "/me") return { id: "1", name: "Dana Meta" };
    if (path === "/me/permissions") return { data: ["ads_management", "pages_show_list", "pages_read_engagement", "pages_manage_ads", "pages_manage_metadata", "leads_retrieval"].map((permission) => ({ permission, status: meta.withheld.includes(permission) ? "declined" : "granted" })) };
    if (path === "/me/adaccounts") return { data: [{ account_id: "700800900", name: meta.account.name, currency: meta.account.currency, timezone_name: meta.account.zone, account_status: meta.account.status }] };
    if (path === "/me/accounts") return { data: [{ id: meta.page, name: "Maple Cleaning", tasks: ["ADVERTISE", "MANAGE"], instagram_business_account: { id: "77700", username: "maple" } }] };
    if (path === `/${meta.page}` && method === "GET") return { id: meta.page, access_token: "page-token", tasks: ["ADVERTISE", "MANAGE"] };
    if (path === `/${meta.page}/leadgen_forms`) return { data: meta.forms };
    if (path === `/${meta.page}/subscribed_apps`) {
      if (method === "POST") meta.subscribed = true;
      return method === "POST" ? { success: true } : { data: meta.subscribed ? [{ id: "1234567890", subscribed_fields: ["leadgen"] }] : [] };
    }
    const child = /^\/(\d+)\/(adsets|ads)$/.exec(path);
    if (child && meta.objects.has(child[1])) {
      const sets = madeOf("adsets").filter((o) => o.fields.campaign_id === child[1]);
      const rows = child[2] === "adsets" ? sets : madeOf("ads").filter((o) => sets.some((set) => set.id === o.fields.adset_id));
      return { data: rows.map((o) => ({ id: o.id, status: o.fields.status, effective_status: o.kind === "ads" ? effective(o.fields) : o.fields.status, daily_budget: o.fields.daily_budget, end_time: o.fields.end_time })) };
    }
    const test = /^\/(\d+)\/test_leads$/.exec(path);
    if (test && method === "GET") return { data: [...meta.leads.values()].filter((l) => l.form_id === test[1] && String(l.id).startsWith("44")).map((l) => ({ id: l.id })) };
    if (test) {
      const leadId = `44${id()}`;
      meta.leads.set(leadId, { id: leadId, created_time: "2027-01-04T15:00:00+0000", form_id: test[1], field_data: [{ name: "full_name", values: ["<test lead: dummy data for full_name>"] }] });
      return { id: leadId };
    }
    const act = /^\/act_(\d+)(?:\/(\w+))?$/.exec(path);
    if (act && !act[2]) return { name: meta.account.name, currency: meta.account.currency, timezone_name: meta.account.zone, account_status: meta.account.status, ...(meta.account.funding ? { funding_source: meta.account.funding } : {}), min_daily_budget: meta.account.min };
    if (act?.[2]) {
      const kind = act[2] as "campaigns" | "adsets" | "adcreatives" | "ads";
      if (method === "GET") return { data: madeOf(kind).map((o) => ({ id: o.id, name: o.fields.name })) };
      if (key && meta.keys.has(key)) return { id: meta.keys.get(key) };
      const made = id();
      if (key) meta.keys.set(key, made);
      meta.objects.set(made, { kind, id: made, fields: { ...p } });
      return { id: made };
    }
    const leadsOf = /^\/(\d+)\/leads$/.exec(path);
    if (leadsOf) return { data: [...meta.leads.values()].filter((l) => l.ad_id === leadsOf[1]) };
    const insights = /^\/(\d+)\/insights$/.exec(path);
    if (insights) return { data: meta.daily.filter((d) => d.campaign === insights[1]).map((d) => ({ campaign_id: d.campaign, date_start: d.day, spend: d.spend, impressions: String(d.impressions), inline_link_clicks: String(d.clicks), actions: d.leads ? [{ action_type: "lead", value: String(d.leads) }] : [] })) };
    const one = /^\/(\d+)$/.exec(path)?.[1];
    if (one && meta.leads.has(one)) return meta.leads.get(one);
    const object = one ? meta.objects.get(one) : undefined;
    if (!object) return { __error: { code: 100, message: "Object does not exist" } };
    if (method === "POST") {
      Object.assign(object.fields, p);
      return { success: true };
    }
    const f = object.fields;
    if (object.kind === "campaigns") return { id: object.id, status: f.status, effective_status: f.status, objective: f.objective };
    if (object.kind === "adsets") return { id: object.id, campaign_id: f.campaign_id, status: f.status, daily_budget: f.daily_budget, lifetime_budget: f.lifetime_budget, start_time: f.start_time, end_time: f.end_time, targeting: JSON.parse(String(f.targeting)) };
    if (object.kind === "ads") return { id: object.id, adset_id: f.adset_id, status: f.status, effective_status: effective(f), creative: { id: JSON.parse(String(f.creative)).creative_id }, ...(meta.feedback ? { ad_review_feedback: { global: { POLICY: meta.feedback } } } : {}) };
    return { id: object.id, object_story_spec: JSON.parse(String(f.object_story_spec)) };
  }

  const fetcher = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = (init.method ?? "GET").toUpperCase();
    if (url.hostname === "oauth2.googleapis.com") return json(200, { access_token: "google-access", token_type: "Bearer", expires_in: 3600 });
    const isGoogle = url.hostname === "googleads.googleapis.com";
    if (!isGoogle && url.hostname !== "graph.facebook.com") throw new TypeError(`fakeAds doesn't answer ${url.hostname}`);
    const path = url.pathname.replace(/^\/v\d+(?:\.\d+)?/, "");
    const text = typeof init.body === "string" ? init.body : "";
    const body: Json = isGoogle ? (text ? (JSON.parse(text) as Json) : {}) : Object.fromEntries(new URLSearchParams(method === "GET" ? url.search : text));
    delete body.access_token;
    delete body.appsecret_proof;
    const said = `${method} ${path}${isGoogle && typeof body.query === "string" ? ` ${body.query}` : ""} ${isGoogle ? JSON.stringify(body.operations ?? "") : (body.status ?? "")}`;
    calls.push({ platform: isGoogle ? "google" : "meta", method, path, body, at: Date.now() });
    const hook = hooks.findIndex((h) => h.on.test(said));
    if (hook >= 0) await hooks.splice(hook, 1)[0].run();
    const wrong = trouble.find((t) => t.times > 0 && t.on.test(said));
    if (wrong) {
      wrong.times -= 1;
      if (wrong.how === "timeout_before") throw new TypeError("connection reset");
      if (wrong.how === "down") return json(503, { error: { message: "Service unavailable", code: 2 } });
      if (wrong.how === "refuse") return json(400, { error: { message: wrong.message ?? "Invalid request", code: 100 } });
      if (wrong.how === "forbidden") return json(403, { error: { message: wrong.message ?? "Permission denied", code: 200 } });
    }
    const answer = isGoogle ? googleAnswer(path, body) : metaAnswer(method, path, body, new Headers(init.headers).get("x-client-idempotent-key"));
    // It reached the platform and was done; only the answer is lost.
    if (wrong?.how === "timeout_after") throw new TypeError("connection reset");
    const error = (answer as { __error?: Json } | null)?.__error;
    return error ? json(400, { error }) : answer === null ? json(404, { error: { message: `not faked: ${said}`, code: 100 } }) : json(200, answer);
  }) as typeof fetch;

  const writes = () => calls.filter((c) => (c.platform === "google" ? /:mutate$/.test(c.path) : c.method === "POST" && !/\/(subscribed_apps|test_leads)$/.test(c.path)));
  return { fetch: fetcher, calls, trouble, hooks, google, meta, madeOf, writes, fail: (on: RegExp, how: Failure, times = 1, message?: string) => void trouble.push({ on, how, times, ...(message ? { message } : {}) }), during: (on: RegExp, run: () => Promise<unknown>) => void hooks.push({ on, run }) };
}

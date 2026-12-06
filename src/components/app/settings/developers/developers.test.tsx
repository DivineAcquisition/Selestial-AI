/**
 * Settings › Developer access, as an Owner and as everyone else sees it, and the public developer documentation:
 * the screens say what the API is before access, show each connection's access in words, never hold a secret
 * anywhere but the one-time box, and the documentation lists every route, error and event the API has.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";

import type { Id } from "../../../../../convex/_generated/dataModel";
import { ERRORS, EVENT_TYPES, ROUTES, SCOPES } from "../../../../../convex/lib/developer/contract";

let data: Record<string, unknown> = {};
const asked: string[] = [];

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref);
    if (args !== "skip") asked.push(name);
    return args === "skip" ? undefined : data[name];
  },
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/settings/developers", useRouter: () => ({ replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { DeveloperOverview } = await import("./overview");
const { DeveloperKeys } = await import("./keys");
const { DeveloperWebhooks } = await import("./webhooks");
const { DeveloperUsage } = await import("./usage");
const { SecretReveal, KEY_NOTES } = await import("./shared");
const { DeveloperDocs, DOCS_SECTIONS } = await import("@/components/developers/docs");

const companyId = "company1" as Id<"companies">;
const scopes = SCOPES.map((scope) => ({ scope, words: `words for ${scope}`, inPlan: scope.startsWith("inquiries") || scope === "consent:write" }));

function overview(over: Record<string, unknown> = {}) {
  return {
    access: { status: "granted", requestedAt: 1, useCase: "Our website form", decidedAt: 2, reason: "Pilot", supportRequestId: null, supportReference: "SR-1001" },
    apiBase: "https://api.example.test/v1",
    plan: "operate",
    planCovers: { inquiries: true, applications: false },
    locked: false,
    signingReady: true,
    limits: { requestsPerMinute: 120, writesPerMinute: 30, liveWritesPerDay: 500, testWritesPerDay: 300, connections: 10, keysPerConnection: 5, endpointsPerConnection: 5 },
    connections: [
      {
        id: "conn1",
        name: "Website quote form",
        kind: "direct",
        partner: null,
        status: "active",
        scopes: ["inquiries:write", "inquiries:read"],
        scopeWords: scopes.slice(0, 2),
        authorizedAt: Date.UTC(2026, 11, 1),
        authorizedBy: "Dana Owner",
        revokedAt: null,
        lastUsedAt: null,
        activeKeys: { live: 1, test: 1 },
        endpoints: 1,
        problem: null,
      },
      {
        id: "conn2",
        name: "Bright Web Co",
        kind: "partner",
        partner: { name: "Bright Web Co", code: "P-7K2M9Q", website: null },
        status: "active",
        scopes: ["applications:write"],
        scopeWords: [scopes[2]],
        authorizedAt: Date.UTC(2026, 11, 2),
        authorizedBy: "Dana Owner",
        revokedAt: null,
        lastUsedAt: Date.UTC(2026, 11, 5, 15),
        activeKeys: { live: 1, test: 0 },
        endpoints: 0,
        problem: "Selestial has paused this partner's access. Nothing it sends is accepted.",
      },
    ],
    today: { requests: 12, accepted: 9, refused: 3 },
    failedDeliveries: 1,
    scopes,
    events: EVENT_TYPES.map((type) => ({ type, words: `event ${type}`, scope: type.startsWith("inquiry") ? "inquiries:read" : "applications:read" })),
    ...over,
  };
}

function page(role: Role, node: React.ReactNode) {
  return renderToStaticMarkup(<CompanyProvider company={{ companyId, name: "Elm Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
}

beforeEach(() => {
  data = {};
  asked.length = 0;
});

describe("Settings › Developer access", () => {
  it("is the Owner's alone: nobody else's screen asks for anything", () => {
    for (const role of ["manager", "office"] as const) {
      for (const Screen of [DeveloperOverview, DeveloperKeys, DeveloperWebhooks, DeveloperUsage]) {
        expect(page(role, <Screen />)).toContain("Developer access is for the Owner");
      }
    }
    expect(asked).toEqual([]);
  });

  it("explains the invitation and offers the request before access, and says when a request is waiting", () => {
    data["developer:overview"] = overview({ access: null, connections: [] });
    const before = page("owner", <DeveloperOverview />);
    expect(before).toContain("Developer access is by invitation");
    expect(before).toContain("Request developer access");
    expect(before).toContain("What would you like to connect?");
    expect(before).toContain("What the API never does");
    expect(before).toContain('href="/developers#plan-boundaries"');
    data["developer:overview"] = overview({ access: { ...overview().access, status: "requested" }, connections: [] });
    const waiting = page("owner", <DeveloperOverview />);
    expect(waiting).toContain("Your request is with Selestial.");
    expect(waiting).toContain("SR-1001");
    expect(waiting).not.toContain("Request developer access");
    data["developer:overview"] = overview({ access: { ...overview().access, status: "suspended", reason: "Unusual traffic." }, connections: [] });
    expect(page("owner", <DeveloperOverview />)).toContain("Unusual traffic.");
  });

  it("shows each connection's access in words, its problem, when it was last used, and how to revoke it", () => {
    data["developer:overview"] = overview();
    const html = page("owner", <DeveloperOverview />);
    expect(html).toContain("What this connection can access");
    expect(html).toContain("words for inquiries:write");
    expect(html).toContain("Last used: </span><span class=\"text-strong\">Not used yet");
    expect(html).toContain("Selestial has paused this partner&#x27;s access.");
    expect(html).toContain("Integration partner · P-7K2M9Q");
    expect(html).toContain("Revoke access");
    expect(html).toContain("Add a connection");
    expect(html).toContain("Connect a partner");
    // Limits are marked as proposals; API usage is apart from AI and messaging.
    expect(html).toContain("proposed");
    expect(html).toContain("Counted apart from AI, email and texting usage");
  });

  it("lists keys by their hint only, and offers rotation and revocation", () => {
    data["developer:overview"] = overview();
    data["developer:keys"] = [
      { id: "k1", connectionId: "conn1", connectionName: "Website quote form", mode: "live", hint: "sel_live_abcdefghijkl_…WXYZ", label: "Website server", scopes: ["inquiries:write", "inquiries:read"], effectiveScopes: ["inquiries:write"], createdAt: 1, createdBy: "Dana Owner", expiresAt: null, lastUsedAt: null, state: "active", revokedAt: null, rotatedFrom: null, replacedBy: null },
      { id: "k2", connectionId: "conn1", connectionName: "Website quote form", mode: "test", hint: "sel_test_mnopqrstuvwx_…ABCD", label: "Old", scopes: ["inquiries:write"], effectiveScopes: [], createdAt: 1, createdBy: null, expiresAt: null, lastUsedAt: null, state: "revoked", revokedAt: 5, rotatedFrom: null, replacedBy: null },
    ];
    const html = page("owner", <DeveloperKeys />);
    expect(html).toContain("sel_live_abcdefghijkl_…WXYZ");
    expect(html).toContain("Rotate");
    expect(html).toContain("Revoke");
    expect(html).toContain("inquiries:read not allowed by its connection or plan now");
    expect(html).toContain("Revoked and expired keys (1)");
    expect(html).toContain("never from a web page");
  });

  it("shows a webhook endpoint's state and secret hint, never its secret", () => {
    data["developer:overview"] = overview();
    data["developer:webhooks"] = [
      {
        id: "e1",
        connectionId: "conn1",
        connectionName: "Website quote form",
        connectionActive: true,
        url: "https://hooks.example.com/selestial",
        description: null,
        events: ["inquiry.created"],
        mode: "live",
        status: "disabled",
        disabledReason: "failures",
        secretHint: "whsec_…a1b2",
        rotating: null,
        createdAt: 1,
        lastSuccessAt: null,
        lastFailureAt: 2,
        failedInRow: 5,
        deliveries: [],
      },
    ];
    const html = page("owner", <DeveloperWebhooks />);
    expect(html).toContain("whsec_…a1b2");
    expect(html).toContain("Turned off after deliveries kept failing");
    expect(html).toContain("Send test event");
    expect(html).toContain("Turn on");
    expect(html).toContain("not always in order");
  });

  it("refuses to add endpoints while signing isn't set up, and says so", () => {
    data["developer:overview"] = overview({ signingReady: false });
    data["developer:webhooks"] = [];
    const html = page("owner", <DeveloperWebhooks />);
    expect(html).toContain("Webhook signing isn’t set up on Selestial’s side yet");
    expect(html).toMatch(/disabled="">[\s\S]{0,400}Add an endpoint/);
  });

  it("shows the week, each request's outcome and id, and the records", () => {
    data["developer:overview"] = overview();
    data["developer:usage"] = {
      limits: { requestsPerMinute: 120, writesPerMinute: 30, liveWritesPerDay: 500, testWritesPerDay: 300 },
      days: Array.from({ length: 7 }, (_, index) => ({ day: `2026-12-0${index + 1}`, requests: index, accepted: index, refused: 0 })),
      requests: [{ id: "r1", requestId: "req_abc", at: 1, connection: "Website quote form", key: "sel_live_abcdefghijkl_…WXYZ", mode: "live", what: "Submitted an inquiry", route: "POST /v1/inquiries", status: 403, outcome: "Refused: the plan doesn't include this", code: "plan_not_included", recordId: null }],
      records: [{ id: "inq_1", type: "inquiry", mode: "test", status: "received", connection: "Website quote form", externalId: "web-1", createdAt: 1, opportunityId: null, applicationId: null }],
    };
    const html = page("owner", <DeveloperUsage />);
    expect(html).toContain("req_abc");
    expect(html).toContain("plan_not_included");
    expect(html).toContain("Requests per day, the last 7 days");
    expect(html).toContain("inq_1");
    expect(html).toContain("proposed starting values");
  });
});

describe("a new secret", () => {
  it("is never named in an accessible label or title", () => {
    const secret = "sel_live_abcdefghijkl_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmn";
    const html = renderToStaticMarkup(<SecretReveal open onClose={() => undefined} title="Your new API key" what="API key" value={secret} notes={KEY_NOTES} />);
    // A closed Base UI dialog renders nothing on the server: what matters is that no label or title carries it.
    expect(html).not.toMatch(new RegExp(`(aria-label|title)="[^"]*${secret.slice(-12)}`));
  });
});

describe("the developer documentation", () => {
  const html = renderToStaticMarkup(<DeveloperDocs />);

  it("lists every endpoint, scope, error code and event the API has", () => {
    for (const route of ROUTES) expect(html, route.path).toContain(route.path);
    for (const scope of SCOPES) expect(html, scope).toContain(scope);
    for (const code of Object.keys(ERRORS)) expect(html, code).toContain(code);
    for (const type of EVENT_TYPES) expect(html, type).toContain(type);
    for (const section of DOCS_SECTIONS) expect(html, section.id).toContain(`id="${section.id}"`);
  });

  it("says keys belong on a server, that there is no sandbox, that limits are proposals, and how delivery behaves", () => {
    expect(html).toContain("Keys are server-side credentials");
    expect(html).toContain("There is no separate sandbox");
    expect(html).toContain("Proposed starting limits");
    expect(html).toContain("At least once.");
    expect(html).toContain("Out of order.");
    expect(html).toContain("/developers/openapi.json");
  });

  it("holds nothing internal and no real-looking key or secret", () => {
    expect(html).not.toMatch(/convex|apiRecords|salesOpportunities|internalMutation|companyId/i);
    // No API host is published: the Owner's screen shows the address, and the examples read it from a variable.
    expect(html).not.toMatch(/api\.selestial\.io/);
    expect(html).toContain("SELESTIAL_API_URL");
    expect(html).not.toMatch(/sel_(live|test)_[a-z0-9]{12}_[A-Za-z0-9]{40}/);
    expect(html).not.toMatch(/whsec_[A-Za-z0-9]{20,}/);
  });
});

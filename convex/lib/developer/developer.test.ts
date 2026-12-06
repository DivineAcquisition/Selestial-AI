/**
 * The API's contract, its OpenAPI document and the documentation's examples, checked against each other without a
 * deployment: every route, field and error the documentation names is the one the server uses, every example body
 * passes the server's own validators, and the webhook verification code the documentation shows really accepts a
 * signed delivery and refuses a changed, late or forged one.
 */
import crypto from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  APPLICATION_FIELDS,
  CONSENT_FIELDS,
  ERRORS,
  EVENT_INFO,
  EVENT_TYPES,
  INQUIRY_FIELDS,
  KEY_PATTERN,
  matchRoute,
  parseKey,
  RETRY_SCHEDULE_MINUTES,
  ROUTES,
  SCOPES,
  validateApplication,
  validateInquiry,
  validateList,
} from "./contract";
import { APPLICATION_BODY, EXAMPLES, WEBHOOK_VERIFY_SNIPPET, WEBSITE_INQUIRY_BODY } from "./examples";
import { hashSecret, newKey, newWebhookSecret, publicId } from "./keys";
import { openApiDocument } from "./openapi";
import { destinationProblem, nextAttemptAt, signatureHeader } from "./webhooks";

const NOW = Date.UTC(2026, 11, 6, 15, 30);
const ROLE = "role_3f9a0c1d2e4b5a6c7d8e";

/** The example bodies with their placeholders filled in, as a developer would. */
function filledInquiry() {
  return { ...WEBSITE_INQUIRY_BODY, consent: WEBSITE_INQUIRY_BODY.consent.map((entry) => ({ ...entry, captured_at: new Date(NOW - 60_000).toISOString() })) };
}

/** The documented verification function, run exactly as written with Node's crypto module. */
function documentedVerifier(): (rawBody: string, header: string, secret: string, tolerance?: number) => boolean {
  const source = WEBHOOK_VERIFY_SNIPPET().replace('import crypto from "node:crypto";', "").replace("export function", "function");
  return new Function("crypto", "Buffer", `${source}\nreturn verifySelestialWebhook;`)(crypto, Buffer);
}

describe("keys", () => {
  it("have a recognizable prefix, are stored only as a hash, and parse back", () => {
    const made = newKey("live");
    expect(made.key).toMatch(KEY_PATTERN);
    expect(parseKey(made.key)).toEqual({ mode: "live", keyId: made.keyId, secret: made.key.split("_")[3] });
    expect(made.secretHash).toBe(hashSecret(made.key.split("_")[3]));
    expect(made.secretHash).not.toContain(made.key.split("_")[3]);
    expect(made.key.endsWith(made.last4)).toBe(true);
    expect(parseKey(`${made.key}x`)).toBeNull();
    expect(parseKey(made.key.replace("live", "prod"))).toBeNull();
    expect(new Set(Array.from({ length: 50 }, () => newKey("test").keyId)).size).toBe(50);
    expect(newWebhookSecret()).toMatch(/^whsec_[A-Za-z0-9]{40}$/);
    expect(publicId("inq")).toMatch(/^inq_[a-z0-9]{20}$/);
  });
});

describe("the contract", () => {
  it("routes each path and method, and tells a wrong method from a missing path", () => {
    expect(matchRoute("GET", "/v1/inquiries/inq_abc")).toMatchObject({ route: { operation: "inquiries.get" }, id: "inq_abc" });
    expect(matchRoute("POST", "/v1/inquiries/")).toMatchObject({ route: { operation: "inquiries.create" } });
    expect(matchRoute("DELETE", "/v1/inquiries")).toEqual({ error: "method_not_allowed" });
    expect(matchRoute("GET", "/v1/bookings")).toEqual({ error: "route_not_found" });
    expect(matchRoute("GET", "/v1/inquiries/../connection")).toEqual({ error: "route_not_found" });
    // Every write needs a write scope; every read needs a read scope, except the connection itself.
    for (const route of ROUTES) {
      if (route.write) expect(route.scopes.every((scope) => scope.endsWith(":write"))).toBe(true);
      if (route.operation === "connection.get") expect(route.scopes).toEqual([]);
    }
  });

  it("accepts the documented examples and refuses consent without evidence", () => {
    expect(validateInquiry(filledInquiry(), NOW)).toMatchObject({ ok: true, value: { external_id: "web-form-10482", consent: [{ channel: "sms" }] } });
    expect(validateApplication({ ...APPLICATION_BODY, role_id: ROLE }, NOW)).toMatchObject({ ok: true });
    // The placeholders themselves are refused: a copied example can't be sent unfilled.
    expect(validateInquiry(WEBSITE_INQUIRY_BODY, NOW)).toMatchObject({ ok: false, param: "consent[0].captured_at" });
    expect(validateApplication(APPLICATION_BODY, NOW)).toMatchObject({ ok: false, param: "role_id" });
    for (const consent of [true, "yes", { channel: "sms" }, [{ channel: "sms" }], [true]]) expect(validateInquiry({ ...filledInquiry(), consent }, NOW)).toMatchObject({ ok: false, code: "validation_failed" });
    expect(validateInquiry({ ...filledInquiry(), companyId: "abc" }, NOW)).toMatchObject({ ok: false, param: "companyId", message: "The company is set by your API key. It cannot be chosen in a request." });
    expect(validateInquiry({ ...filledInquiry(), contact: { name: "A", email: "a@example.com", tenant_id: "x" } }, NOW)).toMatchObject({ ok: false, param: "contact.tenant_id" });
    expect(validateList(new URLSearchParams("limit=0"), "inq")).toMatchObject({ ok: false, code: "invalid_query" });
    expect(validateList(new URLSearchParams("limit=100&starting_after=inq_aaaaaaaaaaaaaaaaaaaa"), "inq")).toMatchObject({ ok: true, value: { limit: 100 } });
  });
});

describe("the OpenAPI document", () => {
  // The OpenAPI document is plain JSON, walked by key here.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const doc = openApiDocument() as any;

  it("describes every route, scope, field, error and event the server has, and nothing else", () => {
    for (const route of ROUTES) {
      const operation = doc.paths[route.path]?.[route.method.toLowerCase()];
      expect(operation, route.operation).toBeTruthy();
      expect(operation["x-selestial-scopes"]).toEqual(route.scopes);
    }
    // The OpenAPI document is plain JSON, walked by key here.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(Object.values(doc.paths).flatMap((methods: any) => Object.keys(methods))).toHaveLength(ROUTES.length);
    expect(Object.keys(doc["x-selestial-scopes"])).toEqual([...SCOPES]);
    expect(Object.keys(doc.components.schemas.InquiryCreate.properties)).toEqual([...INQUIRY_FIELDS]);
    expect(Object.keys(doc.components.schemas.ApplicationCreate.properties)).toEqual([...APPLICATION_FIELDS]);
    expect(Object.keys(doc.components.schemas.Consent.properties)).toEqual([...CONSENT_FIELDS]);
    // The OpenAPI document is plain JSON, walked by key here.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const [name, schema] of Object.entries(doc.components.schemas) as [string, any][]) {
      for (const [field, value] of Object.entries(schema.properties ?? {})) expect(value, `${name}.${field}`).toBeTruthy();
    }
    expect(doc.components.schemas.Error.properties.error.properties.code.enum).toEqual(Object.keys(ERRORS));
    expect(Object.keys(doc.webhooks)).toEqual([...EVENT_TYPES]);
    for (const type of EVENT_TYPES) expect(doc.webhooks[type].post.description).toContain(EVENT_INFO[type].scope);
    // Nothing internal: no table, function or deployment name.
    expect(JSON.stringify(doc)).not.toMatch(/convex|salesOpportunities|apiRecords|internalMutation|companyId/i);
  });

  it("names no host, and joins its server and paths without repeating /v1", () => {
    // The API address isn't published: each Owner sees theirs in Settings, and the examples read it from a variable.
    expect(doc.servers).toEqual([expect.objectContaining({ url: "{origin}" })]);
    expect(doc.servers[0].variables.origin.default).not.toMatch(/\/v1|selestial/);
    for (const path of Object.keys(doc.paths)) expect(path.startsWith("/v1/")).toBe(true);
    expect(JSON.stringify(doc)).not.toMatch(/selestial\.io/);
    expect(JSON.stringify(EXAMPLES)).not.toMatch(/https:\/\/api\.|selestial\.io/);
    expect(openApiDocument("https://api.example.test").servers).toEqual([{ url: "https://api.example.test", description: "Version 1" }]);
  });

  it("has a response shape for each documented example", () => {
    const inquiryResponse = JSON.parse(EXAMPLES[0].response.split("\n\n")[1]);
    const submitted = doc.components.schemas.InquirySubmitted.allOf;
    const allowed = [...Object.keys(doc.components.schemas.Inquiry.properties), ...Object.keys(submitted[1].properties)];
    for (const key of Object.keys(inquiryResponse)) expect(allowed).toContain(key);
    const webhook = JSON.parse(EXAMPLES[3].response.split("\n\n")[1]);
    expect(Object.keys(webhook).sort()).toEqual([...doc.components.schemas.WebhookEvent.required].sort());
    // The examples hold placeholders, never anything shaped like a real key or secret.
    const text = JSON.stringify(EXAMPLES);
    expect(text).not.toMatch(/sel_(live|test)_[a-z0-9]{12}_[A-Za-z0-9]{40}/);
    expect(text).not.toMatch(/whsec_[A-Za-z0-9]{20,}/);
  });
});

describe("webhook signatures, as the documentation verifies them", () => {
  const verify = documentedVerifier();
  const secret = newWebhookSecret();
  const body = JSON.stringify({ id: "evt_2b4d6f8h0j2l4n6p8r0t", type: "inquiry.created", data: { status: "received" } });

  it("accept a genuine delivery and refuse a changed, late or forged one", async () => {
    const now = Math.floor(Date.now() / 1000);
    const header = await signatureHeader([secret], now, body);
    expect(verify(body, header, secret)).toBe(true);
    expect(verify(`${body} `, header, secret)).toBe(false);
    expect(verify(body.replace("received", "booked"), header, secret)).toBe(false);
    expect(verify(body, header, newWebhookSecret())).toBe(false);
    expect(verify(body, await signatureHeader([secret], now - 3600, body), secret)).toBe(false);
    expect(verify(body, "", secret)).toBe(false);
    expect(verify(body, `t=${now},v1=${"0".repeat(64)}`, secret)).toBe(false);
  });

  it("accept either secret while one is being replaced", async () => {
    const next = newWebhookSecret();
    const header = await signatureHeader([next, secret], Math.floor(Date.now() / 1000), body);
    expect(header.match(/v1=/g)).toHaveLength(2);
    expect(verify(body, header, secret)).toBe(true);
    expect(verify(body, header, next)).toBe(true);
  });
});

describe("webhook destinations and retries", () => {
  it("only public https host names", () => {
    expect(destinationProblem("https://hooks.example.com/selestial")).toBeNull();
    for (const url of ["http://hooks.example.com/", "https://10.0.0.1/", "https://[::1]/", "https://169.254.169.254/latest", "https://localhost/", "https://intranet/", "https://box.internal/", "https://a.b.local/", "https://hooks.example.com:8080/", "https://u:p@hooks.example.com/", "https://api.selestial.io/x", "https://x.convex.cloud/", "https://hooks.example.com/#x", "ftp://hooks.example.com/"]) {
      expect(destinationProblem(url), url).not.toBeNull();
    }
  });

  it("back off on the documented schedule, then stop", () => {
    let at = 0;
    for (let attempts = 1; attempts <= RETRY_SCHEDULE_MINUTES.length; attempts += 1) {
      const next = nextAttemptAt(attempts, at)!;
      expect(next - at).toBe(RETRY_SCHEDULE_MINUTES[attempts - 1] * 60_000);
      at = next;
    }
    expect(nextAttemptAt(RETRY_SCHEDULE_MINUTES.length + 1, at)).toBeNull();
  });
});

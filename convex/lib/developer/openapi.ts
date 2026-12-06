/**
 * The OpenAPI 3.1 description of the Selestial API, version 1, built from the contract (contract.ts) rather than
 * written beside it: routes, scopes, fields, limits, statuses, error codes and webhook events all come from the
 * same constants the server uses. The public documentation serves it (src/app/developers/openapi.json) and
 * renders its reference from it; convex/lib/developer/openapi.test.ts checks it against the validators.
 *
 * It describes only what the API supports. Internal names, tables and functions never appear in it.
 */
import {
  API_VERSION,
  APPLICANT_FIELDS,
  APPLICATION_FIELDS,
  APPLICATION_STATUS_INFO,
  APPLICATION_STATUSES,
  ATTRIBUTION_FIELDS,
  CONSENT_CHANNELS,
  CONSENT_FIELDS,
  CONSENT_MAX_AGE_DAYS,
  CONTACT_FIELDS,
  DETAIL_FIELDS,
  ERRORS,
  ERROR_TYPES,
  EVENT_INFO,
  EVENT_TYPES,
  FIELD_LIMITS,
  IDEMPOTENCY_HOURS,
  INQUIRY_FIELDS,
  INQUIRY_STATUS_INFO,
  INQUIRY_STATUSES,
  MAX_BODY_BYTES,
  ROUTES,
  SCOPE_INFO,
  SCOPES,
  SERVICE_TYPES,
  SIGNATURE_TOLERANCE_SECONDS,
  WEBHOOK_SCHEMA_VERSION,
  type Route,
} from "./contract";
import { API_BASE_ENV } from "./examples";

type Schema = Record<string, unknown>;

const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
const str = (description: string, extra: Schema = {}): Schema => ({ type: "string", description, ...extra });

/** Every field the API accepts, described. A field without words here fails the test, so none goes undocumented. */
export const FIELD_DOCS = {
  inquiry: {
    external_id: str("Your own id for this submission, such as your form entry's id. The same external_id from the same connection is the same inquiry: sending it again returns the first one, marked duplicate.", { maxLength: FIELD_LIMITS.externalId, pattern: "^[A-Za-z0-9._:\\-]+$" }),
    service_type: str("The kind of cleaning asked about.", { enum: [...SERVICE_TYPES] }),
    contact: ref("Contact"),
    message: str("What the person wrote, as they wrote it.", { maxLength: FIELD_LIMITS.message }),
    timing: str("When they would like the work done, in their words.", { maxLength: FIELD_LIMITS.timing }),
    postal_code: str("The postal code of the place to be cleaned.", { maxLength: FIELD_LIMITS.postalCode }),
    details: ref("InquiryDetails"),
    attribution: ref("Attribution"),
    consent: { type: "array", maxItems: CONSENT_CHANNELS.length, items: ref("Consent"), description: "What the person agreed to on your form, one record per channel. Needs the consent:write scope. Omit it when they agreed to nothing: contact details alone never give permission." },
  },
  contact: {
    name: str("The person's name.", { maxLength: FIELD_LIMITS.name }),
    email: str("Their email address. An email or a phone number is required.", { format: "email", maxLength: FIELD_LIMITS.email }),
    phone: str("Their phone number as they wrote it, with 7 to 15 digits.", { maxLength: FIELD_LIMITS.phone }),
  },
  details: {
    bedrooms: { type: "integer", minimum: 0, maximum: 50, description: "Bedrooms, as the person stated." },
    bathrooms: { type: "number", minimum: 0, maximum: 50, multipleOf: 0.5, description: "Bathrooms, as the person stated; halves allowed." },
  },
  attribution: {
    campaign: str("The campaign that brought the person, if you track one.", { maxLength: FIELD_LIMITS.campaign }),
    medium: str("The channel that brought the person, such as website or ads.", { maxLength: FIELD_LIMITS.medium }),
    referrer: str("The page the person came from.", { format: "uri", maxLength: FIELD_LIMITS.url }),
  },
  application: {
    external_id: str("Your own id for this application. The same external_id from the same connection is the same application.", { maxLength: FIELD_LIMITS.externalId, pattern: "^[A-Za-z0-9._:\\-]+$" }),
    role_id: str("The role applied for: an id from GET /v1/roles.", { pattern: "^role_[a-f0-9]{20}$" }),
    applicant: ref("Applicant"),
    consent: { type: "array", maxItems: 1, items: ref("Consent"), description: "Permission to text the applicant, if they gave it on your form (channel sms only). Applying already lets the company email them about this application. Needs the consent:write scope." },
  },
  applicant: {
    name: str("The applicant's name.", { maxLength: FIELD_LIMITS.name }),
    email: str("The applicant's email address.", { format: "email", maxLength: FIELD_LIMITS.email }),
    phone: str("The applicant's phone number, with 7 to 15 digits.", { maxLength: FIELD_LIMITS.phone }),
  },
  consent: {
    channel: str("The channel the person agreed to be contacted on.", { enum: [...CONSENT_CHANNELS] }),
    disclosure_text: str("The exact words shown beside the checkbox or button they used.", { minLength: FIELD_LIMITS.disclosureMin, maxLength: FIELD_LIMITS.disclosure }),
    captured_at: str(`When they agreed, as an ISO 8601 time with a time zone. Not in the future, and not more than ${CONSENT_MAX_AGE_DAYS} days ago.`, { format: "date-time" }),
    page_url: str("The page on which they agreed.", { format: "uri", maxLength: FIELD_LIMITS.url }),
  },
} as const;

const REQUIRED = {
  inquiry: ["service_type", "contact", "message"],
  contact: ["name"],
  application: ["role_id", "applicant"],
  applicant: ["name", "email"],
  consent: [...CONSENT_FIELDS],
} as const;

function object(fields: readonly string[], docs: Record<string, Schema>, required: readonly string[], description: string): Schema {
  return { type: "object", description, additionalProperties: false, required: [...required], properties: Object.fromEntries(fields.map((field) => [field, docs[field]])) };
}

function recordSchema(kind: "inquiry" | "application"): Schema {
  const statuses = kind === "inquiry" ? INQUIRY_STATUSES : APPLICATION_STATUSES;
  const info: Record<string, string> = kind === "inquiry" ? INQUIRY_STATUS_INFO : APPLICATION_STATUS_INFO;
  return {
    type: "object",
    required: ["object", "id", "external_id", "status", "status_changed_at", "created_at", "livemode"],
    properties: {
      object: { const: kind },
      id: str(`Selestial's id for this ${kind}.`, { pattern: `^${kind === "inquiry" ? "inq" : "app"}_[a-z0-9]{20}$` }),
      external_id: { type: ["string", "null"], description: "The external_id you sent, if any." },
      ...(kind === "application" ? { role_id: str("The role applied for.") } : {}),
      status: str(statuses.map((status) => `${status}: ${info[status]}`).join(" "), { enum: [...statuses] }),
      status_changed_at: str("When the status last changed.", { format: "date-time" }),
      created_at: str("When Selestial accepted it.", { format: "date-time" }),
      livemode: { type: "boolean", description: "False for a record sent with a test key." },
    },
  };
}

function submittedSchema(kind: "Inquiry" | "Application"): Schema {
  return {
    allOf: [
      ref(kind),
      {
        type: "object",
        required: ["duplicate", "consent"],
        properties: {
          duplicate: { type: "boolean", description: "True when this external_id was already accepted from this connection; the answer describes that first record." },
          consent: { type: "array", items: { type: "object", required: ["channel", "recorded"], properties: { channel: { enum: [...CONSENT_CHANNELS] }, recorded: { type: "boolean", description: "False when nothing was recorded: for example the person had already opted out, which always stands, or the key is a test key." } } } },
        },
      },
    ],
  };
}

const ERROR_CODES = Object.keys(ERRORS);

function errorResponses(route: Route): Record<string, Schema> {
  const statuses = new Set<number>([401, 403, 429, 500]);
  if (route.write) [400, 409, 413, 415, 422].forEach((status) => statuses.add(status));
  if (route.path.includes("{id}")) statuses.add(404);
  if (route.method === "GET" && !route.path.includes("{id}") && route.operation.endsWith(".list")) statuses.add(400);
  const out: Record<string, Schema> = {};
  for (const status of [...statuses].sort()) {
    const codes = ERROR_CODES.filter((code) => ERRORS[code as keyof typeof ERRORS].status === status);
    out[String(status)] = { description: codes.join(", "), headers: { "Selestial-Request-Id": { $ref: "#/components/headers/RequestId" } }, content: { "application/json": { schema: ref("Error") } } };
  }
  return out;
}

function operationOf(route: Route): Schema {
  const listParams = [
    { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: FIELD_LIMITS.pageSize, default: 20 }, description: "How many records to return." },
    { name: "starting_after", in: "query", schema: { type: "string" }, description: "The next_starting_after value of the previous page." },
    { name: "external_id", in: "query", schema: { type: "string" }, description: "Only the record with this external_id." },
  ];
  const ok: Record<string, Schema> = {
    "connection.get": ref("Connection"),
    "inquiries.create": ref("InquirySubmitted"),
    "inquiries.list": { allOf: [ref("ListEnvelope"), { properties: { data: { type: "array", items: ref("Inquiry") } } }] },
    "inquiries.get": ref("Inquiry"),
    "applications.create": ref("ApplicationSubmitted"),
    "applications.list": { allOf: [ref("ListEnvelope"), { properties: { data: { type: "array", items: ref("Application") } } }] },
    "applications.get": ref("Application"),
    "roles.list": { allOf: [ref("ListEnvelope"), { properties: { data: { type: "array", items: ref("Role") } } }] },
  };
  return {
    operationId: route.operation.replace(/\.(\w)/, (_, letter: string) => letter.toUpperCase()),
    summary: route.summary,
    description: route.scopes.length ? `Needs ${route.scopes.length > 1 ? "one of the scopes" : "the scope"} ${route.scopes.join(" or ")}.` : "Any active key.",
    "x-selestial-scopes": [...route.scopes],
    parameters: [
      ...(route.path.includes("{id}") ? [{ name: "id", in: "path", required: true, schema: { type: "string" } }] : []),
      ...(route.operation.endsWith(".list") && route.operation !== "roles.list" ? listParams : []),
      ...(route.write ? [{ $ref: "#/components/parameters/IdempotencyKey" }] : []),
    ],
    ...(route.write
      ? { requestBody: { required: true, content: { "application/json": { schema: ref(route.operation === "inquiries.create" ? "InquiryCreate" : "ApplicationCreate") } } } }
      : {}),
    responses: {
      [route.write ? "202" : "200"]: {
        description: route.write ? "Accepted. Selestial's own process takes it from here." : "OK",
        headers: { "Selestial-Request-Id": { $ref: "#/components/headers/RequestId" }, "RateLimit-Limit": { $ref: "#/components/headers/RateLimitLimit" }, "RateLimit-Remaining": { $ref: "#/components/headers/RateLimitRemaining" }, "RateLimit-Reset": { $ref: "#/components/headers/RateLimitReset" } },
        content: { "application/json": { schema: ok[route.operation] } },
      },
      ...errorResponses(route),
    },
  };
}

/**
 * The document. Every path starts with /v1, so the server is the API's origin alone. The public copy names no
 * host: the origin is a variable each developer sets from the API address in Settings › Developer access.
 */
export function openApiDocument(origin?: string): Schema {
  const paths: Record<string, Record<string, Schema>> = {};
  for (const route of ROUTES) {
    paths[route.path] ??= {};
    paths[route.path][route.method.toLowerCase()] = operationOf(route);
  }
  const webhookPayload = (type: string, description: string): Schema => ({
    post: {
      summary: type,
      description,
      parameters: [
        { name: "Selestial-Signature", in: "header", required: true, schema: { type: "string" }, description: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with the endpoint's signing secret>. Two v1 values during a secret rotation. Refuse a timestamp more than ${SIGNATURE_TOLERANCE_SECONDS} seconds from your clock.` },
        { name: "Selestial-Event-Id", in: "header", required: true, schema: { type: "string" }, description: "The event's id; the same on every retry and replay." },
        { name: "Selestial-Delivery-Id", in: "header", required: true, schema: { type: "string" }, description: "This delivery attempt's id." },
      ],
      requestBody: { content: { "application/json": { schema: ref("WebhookEvent") } } },
      responses: { "2XX": { description: "Received. Answer within 10 seconds; anything else is retried." } },
    },
  });
  return {
    openapi: "3.1.0",
    info: {
      title: "Selestial API",
      version: API_VERSION,
      description: `Send inquiries and job applications to a Selestial company, and read the status of what you sent. Available by invitation. Every request uses an API key the company's Owner made, sent from a server, never from a browser. Request bodies are JSON, at most ${MAX_BODY_BYTES / 1024} KB. Every POST needs an Idempotency-Key; answers are kept for ${IDEMPOTENCY_HOURS} hours.`,
    },
    servers: origin
      ? [{ url: origin, description: "Version 1" }]
      : [
          {
            url: "{origin}",
            description: `Version 1. Your API address is shown in Settings › Developer access and ends in /v1; the origin is that address without /v1. The documentation's examples read the whole address from ${API_BASE_ENV}.`,
            variables: { origin: { default: "https://your-api-address.example", description: "The origin of your API address, without /v1." } },
          },
        ],
    security: [{ apiKey: [] }],
    paths,
    webhooks: Object.fromEntries(EVENT_TYPES.map((type) => [type, webhookPayload(type, `${EVENT_INFO[type].developer} Needs the ${EVENT_INFO[type].scope} scope on the connection.`)])),
    components: {
      securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: "Authorization: Bearer sel_live_… or sel_test_…. A server-side credential: never put it in browser code, a URL or a log." } },
      parameters: {
        IdempotencyKey: { name: "Idempotency-Key", in: "header", required: true, schema: { type: "string", minLength: 1, maxLength: 255 }, description: `A unique value for this submission, reused for every retry of it. A retry within ${IDEMPOTENCY_HOURS} hours gets the first answer, with Idempotent-Replayed: true.` },
      },
      headers: {
        RequestId: { schema: { type: "string" }, description: "Quote this id when you contact Selestial about a request." },
        RateLimitLimit: { schema: { type: "integer" }, description: "Requests allowed in the current window." },
        RateLimitRemaining: { schema: { type: "integer" }, description: "Requests left in the current window." },
        RateLimitReset: { schema: { type: "integer" }, description: "Seconds until the window resets." },
      },
      schemas: {
        InquiryCreate: object(INQUIRY_FIELDS, FIELD_DOCS.inquiry, REQUIRED.inquiry, "A new inquiry. The company is the one your key belongs to: a company id in the body is refused."),
        Contact: object(CONTACT_FIELDS, FIELD_DOCS.contact, REQUIRED.contact, "The person asking. An email or a phone number is required."),
        InquiryDetails: object(DETAIL_FIELDS, FIELD_DOCS.details, [], "Facts the person stated about the place."),
        Attribution: object(ATTRIBUTION_FIELDS, FIELD_DOCS.attribution, [], "Where the person came from."),
        ApplicationCreate: object(APPLICATION_FIELDS, FIELD_DOCS.application, REQUIRED.application, "A new job application."),
        Applicant: object(APPLICANT_FIELDS, FIELD_DOCS.applicant, REQUIRED.applicant, "The applicant."),
        Consent: object(CONSENT_FIELDS, FIELD_DOCS.consent, REQUIRED.consent, "Evidence of what the person agreed to on your form. A bare true is refused. It never overrides an earlier opt-out."),
        Inquiry: recordSchema("inquiry"),
        Application: recordSchema("application"),
        InquirySubmitted: submittedSchema("Inquiry"),
        ApplicationSubmitted: submittedSchema("Application"),
        Role: { type: "object", required: ["object", "id", "title", "status"], properties: { object: { const: "role" }, id: str("The role's id, for role_id."), title: str("The role's title."), location: { type: ["string", "null"] }, engagement: { enum: ["contractor", "employee"] }, status: { const: "open" } } },
        ListEnvelope: { type: "object", required: ["object", "data", "has_more", "next_starting_after"], properties: { object: { const: "list" }, data: { type: "array" }, has_more: { type: "boolean" }, next_starting_after: { type: ["string", "null"], description: "Pass as starting_after for the next page." } } },
        Connection: {
          type: "object",
          properties: {
            object: { const: "connection" },
            name: str("The connection's name in the company's settings."),
            kind: { enum: ["direct", "partner"] },
            partner: { type: ["object", "null"], properties: { name: { type: "string" } } },
            company: { type: "object", properties: { name: { type: "string" } } },
            livemode: { type: "boolean" },
            key: { type: "object", properties: { id: str("The key's public id; never its secret."), label: { type: "string" }, expires_at: { type: ["string", "null"], format: "date-time" } } },
            scopes: { type: "array", items: { enum: [...SCOPES] }, description: "What this key may do now: its own scopes, within the connection's, within the company's plan." },
            scopes_outside_plan: { type: "array", items: { enum: [...SCOPES] } },
            scope_descriptions: { type: "object", additionalProperties: { type: "string" } },
            plan_covers: { type: "object", properties: { inquiries: { type: "boolean" }, applications: { type: "boolean" } } },
            limits: { type: "object", additionalProperties: { type: "integer" } },
          },
        },
        Error: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["type", "code", "message", "request_id"],
              properties: {
                type: { enum: [...ERROR_TYPES] },
                code: { enum: ERROR_CODES, description: ERROR_CODES.map((code) => `${code}: ${ERRORS[code as keyof typeof ERRORS].message}`).join(" ") },
                message: str("What went wrong and what to do, for a person to read. May change; match on code."),
                param: str("The field or parameter at fault, when there is one."),
                request_id: str("The request's id."),
              },
            },
          },
        },
        WebhookEvent: {
          type: "object",
          required: ["id", "type", "schema_version", "created_at", "livemode", "data"],
          properties: {
            id: str("The event's id. Retries and replays carry the same id: use it to ignore repeats."),
            type: { enum: [...EVENT_TYPES, "endpoint.test"] },
            schema_version: { const: WEBHOOK_SCHEMA_VERSION },
            created_at: str("When the event happened. Events may arrive out of order: compare this, not arrival time.", { format: "date-time" }),
            livemode: { type: "boolean" },
            data: { type: "object", description: "The record's id, external_id, status and previous_status. Never names, contact details, messages or notes." },
          },
        },
      },
    },
    "x-selestial-scopes": Object.fromEntries(SCOPES.map((scope) => [scope, SCOPE_INFO[scope].developer])),
  };
}

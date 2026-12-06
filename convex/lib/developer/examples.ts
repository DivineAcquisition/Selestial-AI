/**
 * The developer documentation's worked examples (src/app/developers). They are data here so the documentation
 * shows exactly these words and convex/developer.test.ts runs them: each request body is checked by the API's own
 * validators and sent to the API in the pilot test, and the webhook verification code is executed against a
 * real signed delivery. Placeholders are in angle brackets; no example holds a real key, secret or address.
 */

/**
 * The API's address is not printed in the documentation. Each company's Owner sees it in Settings › Developer
 * access ("API address"), and the examples read it from an environment variable on the developer's server, so
 * they can be copied as they are. Until a public API host is settled, that address is the deployment's own.
 */
export const API_BASE_ENV = "SELESTIAL_API_URL";
/** How prose names the base address. */
export const API_BASE_PLACEHOLDER = "<your API address>";
/** The base address in shell examples, quoted so a copied command runs as it is. */
const SHELL_BASE = `$${API_BASE_ENV}`;

export const WEBSITE_INQUIRY_BODY = {
  external_id: "web-form-10482",
  service_type: "residential",
  contact: { name: "Jordan Rivera", email: "jordan@example.com", phone: "+1 512 555 0142" },
  message: "Looking for a deep clean of a 3 bedroom house before we move in next month.",
  timing: "Any weekday morning in the next two weeks",
  postal_code: "78704",
  details: { bedrooms: 3, bathrooms: 2 },
  attribution: { campaign: "spring-move-in", medium: "website", referrer: "https://www.example.com/pricing" },
  consent: [
    {
      channel: "sms",
      disclosure_text: "I agree to receive text messages from Example Cleaning about my request. Message and data rates may apply. Reply STOP to opt out.",
      captured_at: "<the time the person ticked the box, e.g. 2026-12-06T15:04:05Z>",
      page_url: "https://www.example.com/get-a-quote",
    },
  ],
} as const;

export const APPLICATION_BODY = {
  external_id: "careers-7731",
  role_id: "<an id from GET /v1/roles, e.g. role_3f9a0c…>",
  applicant: { name: "Sam Okafor", email: "sam.okafor@example.com", phone: "+1 512 555 0199" },
} as const;

/** The examples as the documentation shows them: a title, what it shows, and code in each language. */
export const EXAMPLES = [
  {
    id: "website-inquiry",
    title: "Send an inquiry from your website's quote form",
    intro: "Your server receives the form, then sends it to Selestial. The API key stays on your server; never put it in the page's JavaScript.",
    code: [
      {
        language: "bash",
        label: "curl",
        text: `curl "${SHELL_BASE}/inquiries" \\
  -H "Authorization: Bearer <your sel_live_ key>" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: <a unique id for this submission, e.g. web-form-10482>" \\
  -d '${JSON.stringify(WEBSITE_INQUIRY_BODY, null, 2).replace(/'/g, "'\\''")}'`,
      },
      {
        language: "javascript",
        label: "Node.js",
        text: `// On your server (Node 18 or later). SELESTIAL_API_KEY and ${API_BASE_ENV} are environment variables, never in browser code.
const response = await fetch(\`\${process.env.${API_BASE_ENV}}/inquiries\`, {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.SELESTIAL_API_KEY}\`,
    "Content-Type": "application/json",
    // The same key for every retry of this one submission.
    "Idempotency-Key": submission.id,
  },
  body: JSON.stringify({
    external_id: submission.id,
    service_type: "residential",
    contact: { name: submission.name, email: submission.email, phone: submission.phone },
    message: submission.message,
  }),
});
const inquiry = await response.json();
if (response.status === 202) {
  // Accepted: Selestial will work on it. Keep inquiry.id to check its status later.
} else {
  console.error(inquiry.error.code, inquiry.error.message, inquiry.error.request_id);
}`,
      },
    ],
    response: `HTTP/1.1 202 Accepted
Selestial-Request-Id: req_8k2m4n6p8r0t2v4x6z8b

{
  "object": "inquiry",
  "id": "inq_4f7h9k2m4n6p8r0t2v4x",
  "external_id": "web-form-10482",
  "status": "received",
  "status_changed_at": "2026-12-06T15:04:06.120Z",
  "created_at": "2026-12-06T15:04:06.120Z",
  "livemode": true,
  "duplicate": false,
  "consent": [{ "channel": "sms", "recorded": true }]
}`,
  },
  {
    id: "applicant",
    title: "Send a job application from your careers page",
    intro: "List the open roles, then send the applicant with the role's id. Applying lets the company email the applicant about this application; texts need the applicant's own consent.",
    code: [
      {
        language: "bash",
        label: "curl",
        text: `# 1. The roles you can apply to
curl "${SHELL_BASE}/roles" \\
  -H "Authorization: Bearer <your sel_live_ key>"

# 2. The application
curl "${SHELL_BASE}/applications" \\
  -H "Authorization: Bearer <your sel_live_ key>" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: <a unique id for this application, e.g. careers-7731>" \\
  -d '${JSON.stringify(APPLICATION_BODY, null, 2)}'`,
      },
    ],
    response: `HTTP/1.1 202 Accepted

{
  "object": "application",
  "id": "app_9a1c3e5g7i9k1m3o5q7s",
  "external_id": "careers-7731",
  "role_id": "role_3f9a0c1d2e4b5a6c7d8e",
  "status": "received",
  "status_changed_at": "2026-12-06T15:10:00.000Z",
  "created_at": "2026-12-06T15:10:00.000Z",
  "livemode": true,
  "duplicate": false,
  "consent": []
}`,
  },
  {
    id: "status",
    title: "Check a status",
    intro: "Read one record by the id the API gave you, or find it by your own external_id. A connection sees only what it sent.",
    code: [
      {
        language: "bash",
        label: "curl",
        text: `curl "${SHELL_BASE}/inquiries/<inq_ id>" \\
  -H "Authorization: Bearer <your sel_live_ key>"

curl "${SHELL_BASE}/inquiries?external_id=web-form-10482" \\
  -H "Authorization: Bearer <your sel_live_ key>"`,
      },
    ],
    response: `HTTP/1.1 200 OK

{
  "object": "inquiry",
  "id": "inq_4f7h9k2m4n6p8r0t2v4x",
  "external_id": "web-form-10482",
  "status": "in_progress",
  "status_changed_at": "2026-12-06T15:20:41.000Z",
  "created_at": "2026-12-06T15:04:06.120Z",
  "livemode": true
}`,
  },
  {
    id: "webhook",
    title: "Receive and verify a webhook",
    intro: "Check the signature over the exact bytes you received before you trust anything in the body, then answer 2xx quickly. The same event can arrive more than once and out of order: use its id to ignore repeats.",
    code: [
      {
        language: "javascript",
        label: "Node.js",
        text: WEBHOOK_VERIFY_SNIPPET(),
      },
    ],
    response: `POST /your/webhook/path
Content-Type: application/json
Selestial-Event-Id: evt_2b4d6f8h0j2l4n6p8r0t
Selestial-Signature: t=1765033446,v1=5f1c…

{
  "id": "evt_2b4d6f8h0j2l4n6p8r0t",
  "type": "inquiry.status_changed",
  "schema_version": "2026-12-01",
  "created_at": "2026-12-06T15:20:41.000Z",
  "livemode": true,
  "data": {
    "object": "inquiry",
    "id": "inq_4f7h9k2m4n6p8r0t2v4x",
    "external_id": "web-form-10482",
    "status": "in_progress",
    "previous_status": "received"
  }
}`,
  },
] as const;

/**
 * The verification code the documentation shows. The tests take this exact text, run it with Node's crypto module
 * and check it accepts a real delivery and refuses a changed one.
 */
export function WEBHOOK_VERIFY_SNIPPET(): string {
  return `import crypto from "node:crypto";

// secret: the endpoint's signing secret (whsec_…), kept on your server.
// rawBody: the request body exactly as received, before any JSON parsing.
export function verifySelestialWebhook(rawBody, signatureHeader, secret, toleranceSeconds = 300) {
  const parts = String(signatureHeader || "").split(",").map((part) => part.trim().split("="));
  const timestamp = Number(parts.find(([name]) => name === "t")?.[1]);
  if (!Number.isFinite(timestamp)) return false;
  // Refuse old deliveries, so a captured request can't be replayed later.
  if (Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds) return false;
  const expected = crypto.createHmac("sha256", secret).update(\`\${timestamp}.\${rawBody}\`).digest("hex");
  // During a secret rotation there are two v1 signatures: either may match.
  return parts.some(([name, value]) =>
    name === "v1" &&
    value?.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(value), Buffer.from(expected)),
  );
}

// Express example: keep the raw body for this route.
// app.post("/selestial/webhooks", express.raw({ type: "application/json" }), (req, res) => {
//   const body = req.body.toString("utf8");
//   if (!verifySelestialWebhook(body, req.get("Selestial-Signature"), process.env.SELESTIAL_WEBHOOK_SECRET)) {
//     return res.status(400).send("bad signature");
//   }
//   const event = JSON.parse(body);
//   if (alreadyHandled(event.id)) return res.sendStatus(200); // repeats are normal
//   queueForProcessing(event);                                // do slow work later
//   res.sendStatus(200);
// });`;
}

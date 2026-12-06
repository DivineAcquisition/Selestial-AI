import { CodeBlock, CodeTabs } from "@/components/developers/code";
import { AlertTriangle, BookOpen, CheckCircle2, Info, Lock, ShieldCheck } from "@/components/icons";
import { marketingPageGutter, marketingShell } from "@/lib/marketing/ui";
import { cn } from "@/lib/utils";

import {
  API_VERSION,
  APPLICATION_STATUS_INFO,
  CONSENT_MAX_AGE_DAYS,
  DEFAULT_LIMITS,
  DELIVERY_TIMEOUT_SECONDS,
  DISABLE_AFTER_FAILED_DELIVERIES,
  ERRORS,
  EVENT_INFO,
  EVENT_TYPES,
  FIELD_LIMITS,
  IDEMPOTENCY_HOURS,
  INQUIRY_STATUS_INFO,
  MAX_BODY_BYTES,
  MAX_DELIVERY_ATTEMPTS,
  RETRY_SCHEDULE_MINUTES,
  ROUTES,
  SCOPE_INFO,
  SCOPES,
  SIGNATURE_TOLERANCE_SECONDS,
  WEBHOOK_SCHEMA_VERSION,
} from "../../../convex/lib/developer/contract";
import { API_BASE_ENV, EXAMPLES } from "../../../convex/lib/developer/examples";
import { openApiDocument } from "../../../convex/lib/developer/openapi";

/**
 * The public Selestial API documentation (/developers). Every route, field, scope, error, limit and event below is
 * read from the same contract and OpenAPI document the API itself uses (convex/lib/developer), and the worked
 * examples are the ones the test suite sends to the API; so the page cannot describe something the API doesn't do.
 * It is for developers. Owners' how-to guides are in Help & Support inside the app.
 */

export const DOCS_SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "getting-started", label: "Getting started" },
  { id: "access", label: "Invitation and access" },
  { id: "customers-and-partners", label: "Customers and partners" },
  { id: "authentication", label: "Authentication" },
  { id: "scopes", label: "Scopes" },
  { id: "plan-boundaries", label: "Plans and boundaries" },
  { id: "endpoints", label: "Endpoints" },
  { id: "statuses", label: "Statuses" },
  { id: "consent", label: "Consent" },
  { id: "examples", label: "Examples" },
  { id: "errors", label: "Errors" },
  { id: "rate-limits", label: "Rate limits" },
  { id: "idempotency", label: "Idempotency and retries" },
  { id: "conventions", label: "Pagination, time and async" },
  { id: "webhooks", label: "Webhooks" },
  { id: "signatures", label: "Verifying signatures" },
  { id: "delivery", label: "Retries, replay and order" },
  { id: "testing", label: "Testing" },
  { id: "versioning", label: "Versioning and changelog" },
  { id: "troubleshooting", label: "Troubleshooting" },
] as const;

type Schema = { type?: string | string[]; description?: string; properties?: Record<string, Schema>; required?: string[]; items?: Schema; $ref?: string; enum?: readonly unknown[]; const?: unknown; maxLength?: number; minLength?: number; maxItems?: number; minimum?: number; maximum?: number; pattern?: string; format?: string; allOf?: Schema[] };

const doc = openApiDocument() as unknown as { paths: Record<string, Record<string, { summary: string; description: string; parameters?: { name: string; in: string; required?: boolean; description?: string; $ref?: string }[]; responses: Record<string, { description: string }> }>>; components: { schemas: Record<string, Schema> } };

function resolve(schema: Schema): Schema {
  if (schema.$ref) return doc.components.schemas[schema.$ref.split("/").pop()!];
  return schema;
}

function typeWords(schema: Schema): string {
  const resolved = resolve(schema);
  if (resolved.enum) return `one of ${resolved.enum.map((value) => `"${value}"`).join(", ")}`;
  if (resolved.const !== undefined) return `"${resolved.const}"`;
  if (resolved.type === "array") return `array of ${resolved.items ? (resolve(resolved.items).properties ? "objects" : typeWords(resolved.items)) : "values"}`;
  const type = Array.isArray(resolved.type) ? resolved.type.join(" or ") : (resolved.type ?? "object");
  return resolved.format === "date-time" ? `${type} (ISO 8601 time)` : resolved.format === "uri" ? `${type} (URL)` : resolved.format === "email" ? `${type} (email)` : type;
}

function limitWords(schema: Schema): string | null {
  const parts = [];
  if (schema.minLength !== undefined) parts.push(`at least ${schema.minLength} characters`);
  if (schema.maxLength !== undefined) parts.push(`at most ${schema.maxLength} characters`);
  if (schema.maxItems !== undefined) parts.push(`at most ${schema.maxItems} items`);
  if (schema.minimum !== undefined && schema.maximum !== undefined) parts.push(`${schema.minimum} to ${schema.maximum}`);
  if (schema.pattern) parts.push(`matches ${schema.pattern}`);
  return parts.length ? parts.join(", ") : null;
}

type Row = { name: string; type: string; required: boolean; description: string; limits: string | null };

/** Every field of a schema, nested objects flattened as parent.child. */
function rowsOf(name: string, prefix = ""): Row[] {
  const schema = doc.components.schemas[name];
  const rows: Row[] = [];
  const walk = (object: Schema, path: string) => {
    for (const [field, raw] of Object.entries(object.properties ?? {})) {
      const value = resolve(raw);
      const full = `${path}${field}`;
      rows.push({ name: full, type: typeWords(raw), required: (object.required ?? []).includes(field), description: raw.description ?? value.description ?? "", limits: limitWords(raw.$ref ? value : raw) });
      if (value.properties) walk(value, `${full}.`);
      if (value.type === "array" && value.items && resolve(value.items).properties) walk(resolve(value.items), `${full}[].`);
    }
  };
  walk(schema, prefix);
  return rows;
}

function FieldTable({ schema, caption }: { schema: string; caption: string }) {
  const rows = rowsOf(schema);
  return (
    <div className="overflow-x-auto rounded-xl border border-[#e4e7ef]">
      <table className="w-full min-w-[36rem] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-[#f8f9fc] text-xs text-[#667085]">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">Field</th>
            <th scope="col" className="px-3 py-2 font-medium">Type</th>
            <th scope="col" className="px-3 py-2 font-medium">Description</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#e4e7ef]">
          {rows.map((row) => (
            <tr key={row.name} className="align-top">
              <th scope="row" className="px-3 py-2 text-left font-normal">
                <code className="font-mono text-[13px] text-[#211a35]">{row.name}</code>
                {row.required ? <span className="ml-1.5 rounded bg-[#eee8ff] px-1.5 py-0.5 text-[11px] font-medium text-[#5126c7]">required</span> : null}
              </th>
              <td className="px-3 py-2 text-[#475467]">{row.type}</td>
              <td className="px-3 py-2 text-[#344054]">
                {row.description}
                {row.limits ? <span className="block text-xs text-[#667085]">{row.limits}</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24 border-t border-[#e4e7ef] pt-10 first:border-t-0 first:pt-0">
      <h2 id={`${id}-title`} className="font-heading text-2xl tracking-tight text-[#211a35]">
        <a href={`#${id}`} className="rounded hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
          {title}
        </a>
      </h2>
      <div className="mt-4 grid gap-4 text-[15px] leading-relaxed text-[#344054]">{children}</div>
    </section>
  );
}

function Note({ tone = "info", title, children }: { tone?: "info" | "warning" | "good"; title: string; children: React.ReactNode }) {
  const Icon = tone === "warning" ? AlertTriangle : tone === "good" ? CheckCircle2 : Info;
  return (
    <div className={cn("flex items-start gap-3 rounded-xl border p-4 text-sm", tone === "warning" ? "border-[#f5c46b] bg-[#fff8eb]" : tone === "good" ? "border-[#a6e3c0] bg-[#f0fbf5]" : "border-[#d9ccff] bg-[#f6f2ff]")}>
      <Icon aria-hidden className={cn("mt-0.5 size-5 shrink-0", tone === "warning" ? "text-[#a15c00]" : tone === "good" ? "text-[#137a43]" : "text-[#5126c7]")} />
      <div className="grid gap-1">
        <p className="font-semibold text-[#211a35]">{title}</p>
        <div className="text-[#344054]">{children}</div>
      </div>
    </div>
  );
}

const Code = ({ children }: { children: React.ReactNode }) => <code className="rounded bg-[#f1edfd] px-1.5 py-0.5 font-mono text-[13px] text-[#3c1f99]">{children}</code>;

function DefinitionTable({ caption, head, rows }: { caption: string; head: readonly [string, string]; rows: readonly (readonly [React.ReactNode, React.ReactNode])[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-[#e4e7ef]">
      <table className="w-full min-w-[30rem] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-[#f8f9fc] text-xs text-[#667085]">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">{head[0]}</th>
            <th scope="col" className="px-3 py-2 font-medium">{head[1]}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#e4e7ef]">
          {rows.map(([name, words], index) => (
            <tr key={index} className="align-top">
              <th scope="row" className="px-3 py-2 text-left font-normal whitespace-nowrap">{name}</th>
              <td className="px-3 py-2 text-[#344054]">{words}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const METHOD_STYLE: Record<string, string> = { GET: "bg-[#e6f4ff] text-[#0b5394]", POST: "bg-[#eee8ff] text-[#5126c7]" };

function Endpoints() {
  return (
    <div className="grid gap-6">
      {ROUTES.map((route) => {
        const operation = doc.paths[route.path][route.method.toLowerCase()];
        const body = route.operation === "inquiries.create" ? "InquiryCreate" : route.operation === "applications.create" ? "ApplicationCreate" : null;
        const answer = route.operation === "inquiries.create" ? "InquirySubmitted" : route.operation === "applications.create" ? "ApplicationSubmitted" : route.operation.endsWith(".list") ? "a list of records" : route.operation === "roles.list" ? "a list of roles" : route.operation === "connection.get" ? "the connection" : route.operation.startsWith("inquiries") ? "Inquiry" : "Application";
        const statuses = Object.keys(operation.responses).filter((status) => status !== "200" && status !== "202");
        return (
          <article key={route.operation} id={`op-${route.operation.replace(".", "-")}`} aria-labelledby={`op-${route.operation}-title`} className="scroll-mt-24 grid gap-3 rounded-2xl border border-[#e4e7ef] bg-white p-4 sm:p-5">
            <h3 id={`op-${route.operation}-title`} className="flex flex-wrap items-center gap-2 font-mono text-[15px] text-[#211a35]">
              <span className={cn("rounded-md px-2 py-0.5 text-xs font-semibold", METHOD_STYLE[route.method])}>{route.method}</span>
              {route.path}
            </h3>
            <p className="text-[#344054]">{route.summary}</p>
            <p className="text-sm text-[#667085]">
              <span className="font-medium text-[#211a35]">Scope: </span>
              {route.scopes.length ? route.scopes.map((scope, index) => (
                <span key={scope}>
                  {index ? " or " : ""}
                  <Code>{scope}</Code>
                </span>
              )) : "any active key"}
              {route.write ? (
                <>
                  {" · "}
                  <span className="font-medium text-[#211a35]">Header: </span>
                  <Code>Idempotency-Key</Code> required
                </>
              ) : null}
            </p>
            {route.operation.endsWith(".list") ? (
              <p className="text-sm text-[#667085]">
                Query: <Code>limit</Code> (1 to {FIELD_LIMITS.pageSize}, default 20), <Code>starting_after</Code>, <Code>external_id</Code>.
              </p>
            ) : null}
            {body ? <FieldTable schema={body} caption={`Fields of ${route.method} ${route.path}`} /> : null}
            <p className="text-sm text-[#667085]">
              Answers <span className="font-medium text-[#211a35]">{route.write ? "202 Accepted" : "200 OK"}</span> with {answer}. Errors: {statuses.join(", ")}.
            </p>
          </article>
        );
      })}
    </div>
  );
}

function ago(minutes: number) {
  return minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${minutes / 60} h` : `${minutes / 1440} day`;
}

export function DeveloperDocs() {
  return (
    <div className={cn(marketingShell, marketingPageGutter, "py-12 sm:py-16")}>
      <header className="max-w-3xl">
        <p className="text-[11px] font-semibold tracking-[0.2em] text-[#6838ef] uppercase">Developers · API {API_VERSION}</p>
        <h1 className="mt-3 font-heading text-[2.25rem] leading-[1.08] tracking-tight text-[#211a35] sm:text-5xl">Selestial API</h1>
        <p className="mt-4 text-base leading-relaxed text-[#475467] sm:text-lg">
          Send new inquiries and job applications from a website, careers page or partner integration to a cleaning company&rsquo;s AI team, read the status of what you sent, and receive signed webhooks when it changes.
        </p>
        <div className="mt-5 flex flex-wrap gap-2 text-sm">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#d9ccff] bg-[#f6f2ff] px-3 py-1 font-medium text-[#5126c7]">
            <Lock aria-hidden className="size-4" /> Invite-only pilot
          </span>
          <a href="/developers/openapi.json" className="inline-flex items-center gap-1.5 rounded-full border border-[#e4e7ef] bg-white px-3 py-1 font-medium text-[#211a35] hover:border-[#b39eff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            <BookOpen aria-hidden className="size-4 text-[#6838ef]" /> OpenAPI 3.1 document
          </a>
        </div>
      </header>

      <div className="mt-10 grid gap-10 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label="On this page" className="lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto">
          <details className="rounded-xl border border-[#e4e7ef] bg-white p-3 lg:hidden">
            <summary className="cursor-pointer text-sm font-semibold text-[#211a35]">On this page</summary>
            <TocList />
          </details>
          <div className="hidden lg:block">
            <p className="mb-2 text-xs font-semibold tracking-wide text-[#667085] uppercase">On this page</p>
            <TocList />
          </div>
        </nav>

        <div className="grid min-w-0 gap-10">
          <Section id="overview" title="Overview">
            <p>
              The API is narrow on purpose. It accepts work into a company&rsquo;s existing process and reports back coarse statuses. Everything it accepts goes through the same intake as the company&rsquo;s own forms: duplicate matching, human review, approvals, paused agents, plan limits, contact permission and sending hours.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Note tone="good" title="What it does">
                <ul className="list-disc pl-4">
                  <li>Submit a sales inquiry</li>
                  <li>Submit a job application for an open role</li>
                  <li>Read the status of records your connection sent</li>
                  <li>Send webhooks when those records are accepted or change status</li>
                </ul>
              </Note>
              <Note tone="warning" title="What it never does">
                <ul className="list-disc pl-4">
                  <li>Book, quote, reschedule or cancel work</li>
                  <li>Take payments or issue refunds</li>
                  <li>Hire, reject or make an offer</li>
                  <li>Export documents or contact lists</li>
                  <li>Run or instruct an agent</li>
                </ul>
              </Note>
            </div>
            <p>
              Success means <em>accepted</em>: Selestial has the record and the company&rsquo;s process takes it from there. It never means someone was contacted or a booking was made.
            </p>
          </Section>

          <Section id="getting-started" title="Getting started">
            <ol className="grid gap-3">
              {[
                ["The company asks for access.", "The company's Owner requests developer access in Settings › Developer access. Selestial reviews each request."],
                ["The Owner makes a connection.", "One connection per thing that will call the API: their website, careers page, or an integration partner. The Owner chooses what each connection can access."],
                ["The Owner creates a key.", "A test key first, then a live key. The whole key is shown once; store it on your server."],
                ["Note the API address.", `Settings › Developer access shows it on the Overview, ending in /v1. The examples here read it from ${API_BASE_ENV} on your server.`],
                ["Check the key.", "GET /v1/connection returns the company, the key's effective scopes and the limits that apply."],
                ["Send a test submission.", "With the test key, POST an inquiry or application. It is validated exactly like a live one and kept as a labelled test record."],
                ["Add a webhook endpoint and go live.", "Verify signatures, then switch to the live key."],
              ].map(([title, body], index) => (
                <li key={title} className="flex gap-3">
                  <span aria-hidden className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-[#eee8ff] text-xs font-semibold text-[#5126c7]">
                    {index + 1}
                  </span>
                  <span>
                    <span className="font-semibold text-[#211a35]">{title}</span> {body}
                  </span>
                </li>
              ))}
            </ol>
            <CodeBlock label="curl" code={`curl "$${API_BASE_ENV}/connection" \\\n  -H "Authorization: Bearer <your sel_test_ key>"`} />
          </Section>

          <Section id="access" title="Invitation and access">
            <p>
              Access is by invitation during the pilot, for selected Selestial customers and integration partners, and is included in paid Selestial plans within the usage limits below. There is no self-serve sign-up and no public key.
            </p>
            <p>
              A request&rsquo;s effective access is the overlap of all of these, checked on every request: the company&rsquo;s developer access is granted; the key and its connection are active and unexpired; the key has the scope; the record belongs to the key&rsquo;s company and was sent by the same connection; the company&rsquo;s paid plan includes the work; and the company&rsquo;s own rules allow it. If any of them changes, for example the plan lapses or the Owner revokes the connection, the next request is refused and queued webhook deliveries stop.
            </p>
          </Section>

          <Section id="customers-and-partners" title="Customers and partners">
            <DefinitionTable
              caption="Connection kinds"
              head={["Kind", "How it works"]}
              rows={[
                [<span key="c" className="font-medium text-[#211a35]">A company&rsquo;s own integration</span>, "The Owner makes a connection, names it (for example “Website quote form”) and creates its keys. Their own developer runs it."],
                [<span key="p" className="font-medium text-[#211a35]">An integration partner</span>, "An agency or software company approved by Selestial. Each company it works with connects it separately, with the partner's code, and chooses its scopes. Every company gives the partner its own keys, which work only for that company. A partner can never reach a company that hasn't authorized it, and the company can revoke it at any time."],
              ]}
            />
            <p>
              There is no OAuth flow or marketplace in version 1: a partner receives each company&rsquo;s key from that company&rsquo;s Owner. A partner managing several companies stores one key per company and must never mix them. The company is always the one the key belongs to; a company or tenant id in a request is refused with <Code>validation_failed</Code>.
            </p>
          </Section>

          <Section id="authentication" title="Authentication">
            <p>
              Send the key in the <Code>Authorization</Code> header as a bearer token. Keys look like <Code>sel_live_&lt;12 characters&gt;_&lt;40 characters&gt;</Code> or <Code>sel_test_…</Code>. Selestial stores only a one-way hash, so a lost key can&rsquo;t be shown again: make a new one.
            </p>
            <Note tone="warning" title="Keys are server-side credentials">
              Never put a key in website JavaScript, a mobile app, a URL or query string, a log, analytics, a spreadsheet or an email. A key in a query parameter is refused. Your website&rsquo;s form should post to your own server, and your server calls Selestial.
            </Note>
            <p>
              Keys can expire (30, 90, 180 or 365 days, or never). Rotating a key gives a new key with the same scopes and keeps the old one working for 24 hours. A revoked, expired or rotated-out key is refused at once with <Code>401</Code>.
            </p>
          </Section>

          <Section id="scopes" title="Scopes">
            <DefinitionTable caption="Scopes" head={["Scope", "Allows"]} rows={SCOPES.map((scope) => [<Code key={scope}>{scope}</Code>, SCOPE_INFO[scope].developer] as const)} />
            <p>A key&rsquo;s scopes are always within its connection&rsquo;s, and the Owner can narrow a connection at any time. <Code>GET /v1/connection</Code> shows what a key can do right now.</p>
          </Section>

          <Section id="plan-boundaries" title="Plans and boundaries">
            <p>
              The API never adds to what a company&rsquo;s plan includes. Inquiries need a plan with the Sales agent; applications need a plan with the Recruiter agent. A Recruiter-only company can accept applications through the API, and an inquiry from it is refused with <Code>plan_not_included</Code>, whatever the key&rsquo;s scopes say.
            </p>
            <p>
              Accepted records follow the company&rsquo;s own process. If an agent is paused, the record waits; if the company requires approval, a person approves; messages go out only with permission and within sending hours. An application starts at the beginning of the company&rsquo;s hiring process: nothing sent through the API makes an offer, rejects anyone or hires anyone.
            </p>
          </Section>

          <Section id="endpoints" title="Endpoints">
            <p>
              Every path starts with <Code>/v1</Code>. The full address is shown to the company&rsquo;s Owner in Settings › Developer access as the API address; the examples read it from <Code>{API_BASE_ENV}</Code>. Bodies are JSON with <Code>Content-Type: application/json</Code>, at most {MAX_BODY_BYTES / 1024} KB. Unknown fields are refused, so a typo can&rsquo;t pass silently.
            </p>
            <Endpoints />
          </Section>

          <Section id="statuses" title="Statuses">
            <p>Statuses are deliberately coarse. No prices, notes, messages, reasons or hiring decisions are ever shared.</p>
            <DefinitionTable caption="Inquiry statuses" head={["Inquiry status", "Means"]} rows={Object.entries(INQUIRY_STATUS_INFO).map(([status, words]) => [<Code key={status}>{status}</Code>, words] as const)} />
            <DefinitionTable caption="Application statuses" head={["Application status", "Means"]} rows={Object.entries(APPLICATION_STATUS_INFO).map(([status, words]) => [<Code key={status}>{status}</Code>, words] as const)} />
          </Section>

          <Section id="consent" title="Consent">
            <p>
              Contact details are not permission. Selestial records permission to text or email only from evidence that the person gave it on your form, and only with the <Code>consent:write</Code> scope. A bare <Code>consent: true</Code> is refused.
            </p>
            <FieldTable schema="Consent" caption="Consent evidence fields" />
            <ul className="grid list-disc gap-1 pl-5">
              <li>Send consent only when the person actively agreed (an unticked box they ticked, for example), with the exact words they saw.</li>
              <li>The time must be within the last {CONSENT_MAX_AGE_DAYS} days and not in the future.</li>
              <li>It never overrides an opt-out or earlier withdrawal: the answer then says <Code>{'"recorded": false'}</Code>.</li>
              <li>Applying for a job lets the company email the applicant about that application. Texting the applicant needs their own SMS consent.</li>
            </ul>
          </Section>

          <Section id="examples" title="Examples">
            <p>Placeholders are in angle brackets. Every example request is checked by the API&rsquo;s own validators in Selestial&rsquo;s test suite.</p>
            {EXAMPLES.map((example) => (
              <article key={example.id} id={`example-${example.id}`} aria-labelledby={`example-${example.id}-title`} className="scroll-mt-24 grid gap-3">
                <h3 id={`example-${example.id}-title`} className="font-heading text-lg tracking-tight text-[#211a35]">
                  {example.title}
                </h3>
                <p>{example.intro}</p>
                <CodeTabs samples={example.code.map((sample) => ({ label: sample.label, text: sample.text }))} />
                <CodeBlock label={example.id === "webhook" ? "What your server receives" : "Response"} code={example.response} />
              </article>
            ))}
          </Section>

          <Section id="errors" title="Errors">
            <p>
              Errors have one shape. Match on <Code>code</Code>; <Code>message</Code> is for people and may change. Every answer carries a <Code>Selestial-Request-Id</Code> header and errors repeat it as <Code>request_id</Code>: quote it when you contact Selestial.
            </p>
            <CodeBlock label="Error body" code={JSON.stringify({ error: { type: "permission", code: "insufficient_scope", message: ERRORS.insufficient_scope.message, request_id: "req_8k2m4n6p8r0t2v4x6z8b" } }, null, 2)} />
            <div className="overflow-x-auto rounded-xl border border-[#e4e7ef]">
              <table className="w-full min-w-[36rem] text-left text-sm">
                <caption className="sr-only">Error codes</caption>
                <thead className="bg-[#f8f9fc] text-xs text-[#667085]">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">HTTP</th>
                    <th scope="col" className="px-3 py-2 font-medium">code</th>
                    <th scope="col" className="px-3 py-2 font-medium">Meaning</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e4e7ef]">
                  {Object.entries(ERRORS).map(([code, info]) => (
                    <tr key={code} className="align-top">
                      <td className="px-3 py-2 font-mono text-[#475467] tabular-nums">{info.status}</td>
                      <th scope="row" className="px-3 py-2 text-left font-normal">
                        <Code>{code}</Code>
                      </th>
                      <td className="px-3 py-2 text-[#344054]">{info.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>

          <Section id="rate-limits" title="Rate limits">
            <Note title="Proposed starting limits">
              These are the pilot&rsquo;s conservative starting values, not commitments. Selestial may adjust them for a company; <Code>GET /v1/connection</Code> always shows the limits that apply. API usage is counted separately from AI, email and text usage and is not charged on its own.
            </Note>
            <DefinitionTable
              caption="Rate limits"
              head={["Limit", "Value"]}
              rows={[
                ["Requests per key", `${DEFAULT_LIMITS.requestsPerMinute} a minute`],
                ["Submissions (POST) per connection", `${DEFAULT_LIMITS.writesPerMinute} a minute`],
                ["Accepted live submissions per company", `${DEFAULT_LIMITS.liveWritesPerDay} a day (UTC)`],
                ["Accepted test submissions per company", `${DEFAULT_LIMITS.testWritesPerDay} a day (UTC)`],
              ]}
            />
            <p>
              Answers carry <Code>RateLimit-Limit</Code>, <Code>RateLimit-Remaining</Code> and <Code>RateLimit-Reset</Code>. Over a limit you get <Code>429 rate_limited</Code> with <Code>Retry-After</Code> in seconds; wait that long, then retry with the same Idempotency-Key.
            </p>
          </Section>

          <Section id="idempotency" title="Idempotency and retries">
            <p>
              Every POST needs an <Code>Idempotency-Key</Code> header: one unique value per submission, reused for every retry of it. A retry within {IDEMPOTENCY_HOURS} hours returns the first answer with <Code>Idempotent-Replayed: true</Code> and creates nothing new. The same key with a different body is refused with <Code>409 idempotency_key_reused</Code>.
            </p>
            <p>
              Send <Code>external_id</Code> too. The same external_id from the same connection is the same record, even after the idempotency window: the answer describes the first record with <Code>{'"duplicate": true'}</Code>. Selestial also matches the person against the company&rsquo;s existing customers and inquiries, as it does for the company&rsquo;s own forms.
            </p>
            <p>Retry on network errors, <Code>429</Code>, <Code>500</Code> and <Code>503</Code>, with backoff. Don&rsquo;t retry other <Code>4xx</Code> answers unchanged.</p>
          </Section>

          <Section id="conventions" title="Pagination, time and async">
            <ul className="grid list-disc gap-1 pl-5">
              <li>
                Lists return <Code>{'{ "object": "list", "data": [...], "has_more": true, "next_starting_after": "inq_…" }'}</Code>, newest first. Pass <Code>next_starting_after</Code> as <Code>starting_after</Code> for the next page.
              </li>
              <li>Times are ISO 8601 in UTC, such as <Code>2026-12-06T15:04:06.120Z</Code>. Times you send must include a time zone.</li>
              <li>Reads return only records sent by the same connection. A record sent by another connection or company answers <Code>404 not_found</Code>.</li>
              <li>Submissions are asynchronous. <Code>202</Code> means accepted; statuses change as the company works, which you can read or receive by webhook.</li>
            </ul>
          </Section>

          <Section id="webhooks" title="Webhooks">
            <p>
              The Owner adds endpoints in Settings › Developer access › Webhooks and chooses events. Each endpoint gets its own signing secret, shown once. Endpoints must be <Code>https</Code> on a public host name: IP addresses, private networks, non-standard ports and credentials in the URL are refused, and redirects are never followed.
            </p>
            <DefinitionTable caption="Webhook events" head={["Event", "Sent when"]} rows={EVENT_TYPES.map((type) => [<Code key={type}>{type}</Code>, `${EVENT_INFO[type].developer} The connection needs ${EVENT_INFO[type].scope}.`] as const)} />
            <p>
              Payloads are minimal: the record&rsquo;s id, external_id, status and previous status. Never names, contact details, messages or notes. <Code>schema_version</Code> is <Code>{WEBHOOK_SCHEMA_VERSION}</Code>. Headers: <Code>Selestial-Signature</Code>, <Code>Selestial-Event-Id</Code> and <Code>Selestial-Delivery-Id</Code>. A test event from the app has type <Code>endpoint.test</Code> and names no real record.
            </p>
            <p>Before each attempt Selestial checks again that the company&rsquo;s access, the connection, its scope and the plan still allow the event. If not, the delivery is cancelled and nothing is sent.</p>
          </Section>

          <Section id="signatures" title="Verifying signatures">
            <p>
              <Code>Selestial-Signature</Code> is <Code>t=&lt;unix seconds&gt;,v1=&lt;hex&gt;</Code>, where <Code>v1</Code> is HMAC-SHA256 of <Code>&lt;t&gt;.&lt;raw body&gt;</Code> with the endpoint&rsquo;s secret. Verify over the exact bytes you received, before parsing, compare in constant time, and refuse timestamps more than {SIGNATURE_TOLERANCE_SECONDS} seconds from your clock. During a secret rotation there are two <Code>v1</Code> values for 24 hours; either may match.
            </p>
            <p>
              The verification code in the <a href="#example-webhook" className="font-medium text-[#5126c7] underline-offset-4 hover:underline">webhook example</a> is run against real signed deliveries in Selestial&rsquo;s tests.
            </p>
          </Section>

          <Section id="delivery" title="Retries, replay and order">
            <ul className="grid list-disc gap-1 pl-5">
              <li>
                <span className="font-medium text-[#211a35]">At least once.</span> The same event can arrive more than once. Keep the event ids you handled and ignore repeats.
              </li>
              <li>
                <span className="font-medium text-[#211a35]">Out of order.</span> Events can arrive in any order. Compare <Code>created_at</Code>, or read the record&rsquo;s current status, instead of trusting arrival order.
              </li>
              <li>
                <span className="font-medium text-[#211a35]">Answer fast.</span> Reply 2xx within {DELIVERY_TIMEOUT_SECONDS} seconds and do slow work afterwards. Anything else, including a redirect, is a failure.
              </li>
              <li>
                <span className="font-medium text-[#211a35]">Retries.</span> A failed delivery is tried {MAX_DELIVERY_ATTEMPTS} times in all, waiting {RETRY_SCHEDULE_MINUTES.map(ago).join(", ")} between attempts. An endpoint whose last {DISABLE_AFTER_FAILED_DELIVERIES} deliveries all failed is turned off; the Owner sees why in Settings and can turn it back on.
              </li>
              <li>
                <span className="font-medium text-[#211a35]">Replay.</span> The Owner can send any finished delivery again from the delivery history. A replay is the same event, with the same id and body, newly signed.
              </li>
              <li>
                <span className="font-medium text-[#211a35]">Failures never undo records.</span> An endpoint that fails changes nothing in Selestial: the inquiry or application stays accepted.
              </li>
            </ul>
          </Section>

          <Section id="testing" title="Testing">
            <Note title="There is no separate sandbox">
              Test keys (<Code>sel_test_…</Code>) call the same API with the same validation, scopes, plan checks and limits, against the company&rsquo;s real account. What they send is kept only as a labelled test record (<Code>{'"livemode": false'}</Code>): no customer, applicant or opportunity is made, no agent works on it, no one is contacted, nothing is booked or charged, and consent is never recorded. Test records stay at their first status.
            </Note>
            <p>
              Test records are visible only to test keys, and live records only to live keys. Test-mode webhook endpoints receive events for test records, and the Owner can send a labelled test event to any endpoint. There is no live API console on this site; use your own tools with a test key.
            </p>
          </Section>

          <Section id="versioning" title="Versioning and changelog">
            <p>
              The version is in the path. Within <Code>/v1</Code> changes are additive only: new endpoints, new optional fields, new error codes and new event types. Ignore fields you don&rsquo;t know. A change that would break an integration would come as a new version, listed here in advance.
            </p>
            <DefinitionTable
              caption="Changelog"
              head={["Date", "Change"]}
              rows={[
                [
                  "December 6, 2026",
                  <>
                    Version 1 pilot: inquiries, applications, status reads, open roles, the connection endpoint, and webhooks for {EVENT_TYPES.length} events (schema <Code>{WEBHOOK_SCHEMA_VERSION}</Code>). Invitation only.
                  </>,
                ],
              ]}
            />
            <p className="text-sm text-[#667085]">Planned, not available yet: a consent flow that lets partners connect companies without handling each company&rsquo;s key (OAuth), and managing webhooks through the API.</p>
          </Section>

          <Section id="troubleshooting" title="Troubleshooting">
            <DefinitionTable
              caption="Common problems"
              head={["You see", "Check"]}
              rows={[
                [<Code key="1">401 missing_credentials</Code>, "The header is Authorization: Bearer <key>, sent from your server. Keys in a query string are refused."],
                [<Code key="2">401 key_expired / key_revoked</Code>, "Ask the Owner for a new key in Settings › Developer access › API keys."],
                [<Code key="3">403 insufficient_scope</Code>, "GET /v1/connection lists the key's scopes. The Owner can give the connection and key more."],
                [<Code key="4">403 plan_not_included</Code>, "The company's plan doesn't include this agent. The API can't add it."],
                [<Code key="5">403 access_not_granted</Code>, "Developer access is pending, paused or ended for the company. The Owner sees why in Settings."],
                [<Code key="6">422 validation_failed</Code>, "error.param names the field. Unknown fields, including any company id, are refused."],
                [<Code key="7">409 idempotency_key_reused</Code>, "Use a new Idempotency-Key for a new submission; reuse it only for retries of the same body."],
                ["Webhook signature fails", "Verify the raw body before any JSON parsing or re-serialization, use the endpoint's own secret, and check your server's clock."],
                ["Webhooks stopped", "The endpoint may have been turned off after repeated failures, or access changed. The Owner can see each delivery and turn it back on."],
              ]}
            />
            <p className="flex items-start gap-2 text-sm text-[#667085]">
              <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-[#6838ef]" />
              Found a security problem? Report it at <a href="/security/report" className="font-medium text-[#5126c7] underline-offset-4 hover:underline">selestial.io/security/report</a>. Never send a key or secret to anyone, including Selestial.
            </p>
          </Section>
        </div>
      </div>
    </div>
  );
}

function TocList() {
  return (
    <ul className="mt-2 grid gap-0.5 text-sm lg:mt-0">
      {DOCS_SECTIONS.map((section) => (
        <li key={section.id}>
          <a href={`#${section.id}`} className="block rounded-md px-2 py-1 text-[#475467] hover:bg-[#f6f2ff] hover:text-[#5126c7] focus-visible:outline-2 focus-visible:outline-[#6838ef]">
            {section.label}
          </a>
        </li>
      ))}
    </ul>
  );
}

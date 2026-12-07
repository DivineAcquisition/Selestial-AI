/**
 * Reading Jobber's records through its GraphQL API, for keeping Jobber in sync (convex/jobberSync.ts).
 *
 * Every query is here, so checking them against the schema Jobber actually serves (jobberSchema:inspect)
 * means checking one file. Field names marked "to verify" in docs/integrations/jobber/phase-1.md come from
 * secondary sources; a field Jobber rejects comes back as a GraphQL error, which stops that record type's
 * step with the error shown, and never stops the others.
 *
 * GraphQL answers 200 with `errors` when something went wrong, so errors are read on every answer. Jobber
 * limits by query cost: THROTTLED waits for the bucket to refill, using the restore rate Jobber reports.
 */
import type { Infer } from "convex/values";

import { answer, ConnectorError, timed, type Fetcher } from "../connectors/common";
import { JOBBER_API_VERSION } from "../connectors/jobber";
import type { recordInputValidator, RecordKind } from "./schema";

export type RecordInput = Infer<typeof recordInputValidator>;
const GRAPHQL = "https://api.getjobber.com/api/graphql";
const SYSTEM = "Jobber";
/** Small pages keep each query's cost well inside Jobber's bucket. */
export const PAGE_SIZE = 25;
/**
 * A client's properties come with the client, a page of this many (the most a Jobber connection's cost counts). A
 * client with more has the rest read page by page (CLIENT_PROPERTIES_QUERY), so none is left out.
 */
export const PROPERTY_PAGE = 100;

const ADDRESS = "street1 street2 city province postalCode";
const PROPERTIES = `clientProperties(first: ${PROPERTY_PAGE}, after: $propertiesAfter) { nodes { id address { ${ADDRESS} } } pageInfo { hasNextPage endCursor } }`;
const FIELDS: Record<RecordKind, string> = {
  user: "id name { full } email { raw } phone { raw }",
  client: `id firstName lastName companyName isCompany isLead isArchived createdAt updatedAt emails { address primary } phones { number primary } billingAddress { ${ADDRESS} } clientProperties(first: ${PROPERTY_PAGE}) { nodes { id address { ${ADDRESS} } } pageInfo { hasNextPage endCursor } }`,
  property: `id address { ${ADDRESS} } client { id }`,
  request: "id title requestStatus createdAt updatedAt client { id } property { id }",
  quote: "id quoteNumber title quoteStatus createdAt updatedAt client { id } property { id } amounts { total }",
  job: "id jobNumber title jobStatus jobType startAt endAt completedAt createdAt updatedAt client { id } property { id } quote { id } total",
  visit: "id title startAt endAt allDay completedAt visitStatus createdAt updatedAt job { id } client { id } property { id } assignedUsers { nodes { id } }",
  invoice: "id invoiceNumber subject invoiceStatus issuedDate dueDate createdAt updatedAt client { id } amounts { total invoiceBalance }",
};
/** Jobber's root fields for a list and for one record. Properties are read with their clients. */
const ROOT: Record<RecordKind, { list: string | null; one: string }> = {
  user: { list: "users", one: "user" },
  client: { list: "clients", one: "client" },
  property: { list: null, one: "property" },
  request: { list: "requests", one: "request" },
  quote: { list: "quotes", one: "quote" },
  job: { list: "jobs", one: "job" },
  visit: { list: "visits", one: "visit" },
  invoice: { list: "invoices", one: "invoice" },
};

export const listable = (kind: RecordKind) => ROOT[kind].list !== null;

export function listQuery(kind: RecordKind): string {
  const root = ROOT[kind].list;
  if (!root) throw new Error(`${kind} is read with its parent`);
  // Visits are limited to a window, so a long-running company's whole history is not read.
  if (kind === "visit")
    return `query SelestialSyncVisit($after: String, $from: ISO8601DateTime!, $to: ISO8601DateTime!) { visits(first: ${PAGE_SIZE}, after: $after, filter: { startAt: { after: $from, before: $to } }) { nodes { ${FIELDS.visit} } pageInfo { hasNextPage endCursor } } }`;
  const name = kind[0].toUpperCase() + kind.slice(1);
  return `query SelestialSync${name}($after: String) { ${root}(first: ${PAGE_SIZE}, after: $after) { nodes { ${FIELDS[kind]} } pageInfo { hasNextPage endCursor } } }`;
}

export function oneQuery(kind: RecordKind): string {
  const name = kind[0].toUpperCase() + kind.slice(1);
  return `query SelestialOne${name}($id: EncodedId!) { ${ROOT[kind].one}(id: $id) { ${FIELDS[kind]} } }`;
}

/** The next page of one client's properties, after those that came with the client. */
export const CLIENT_PROPERTIES_QUERY = `query SelestialClientProperties($id: EncodedId!, $propertiesAfter: String) { client(id: $id) { ${PROPERTIES} } }`;

/** Where a client's properties continue, or null when Jobber returned them all. */
export function morePropertiesAfter(properties: unknown): string | null {
  const info = properties && typeof properties === "object" ? ((properties as Node).pageInfo as Node | undefined) : undefined;
  return info?.hasNextPage === true ? (str(info.endCursor) ?? null) : null;
}

/** One page of a client's properties as records. */
export function propertyRecords(clientId: string, properties: unknown): RecordInput[] {
  const nodes = properties && typeof properties === "object" ? (((properties as Node).nodes as Node[] | undefined) ?? []) : [];
  return nodes.flatMap((p) => {
    const id = str(p.id);
    return id ? [clean({ kind: "property" as const, jobberId: id, parent: { clientId }, address: addressOf(p.address) })] : [];
  });
}

export const ACCOUNT_QUERY = "query SelestialAccountIdentity { account { id name } }";
export const DISCONNECT_MUTATION = "mutation SelestialDisconnect { appDisconnect { userErrors { message } } }";

type GraphqlError = { message?: string; path?: unknown[]; extensions?: { code?: string } };
type Cost = { requestedQueryCost?: number; throttleStatus?: { currentlyAvailable?: number; restoreRate?: number } };
export type Wait = (ms: number) => Promise<void>;

/**
 * One GraphQL call. Returns the data and any errors that came with it (a partial answer), throws when there
 * is no usable data. THROTTLED is waited out, three times at most.
 */
export async function graphql<T>(fetcher: Fetcher, token: string, query: string, variables: Record<string, unknown>, wait: Wait): Promise<{ data: T; errors: string[] }> {
  for (let attempt = 0; ; attempt += 1) {
    const response = await timed(
      fetcher,
      GRAPHQL,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json", "X-JOBBER-GRAPHQL-VERSION": JOBBER_API_VERSION },
        body: JSON.stringify({ query, variables }),
      },
      SYSTEM,
    );
    const json = (await answer(response, SYSTEM)) as { data?: T | null; errors?: GraphqlError[]; extensions?: { cost?: Cost } };
    const errors = json.errors ?? [];
    if (errors.some((e) => e.extensions?.code === "THROTTLED")) {
      if (attempt >= 3) throw new ConnectorError("limit", "Jobber asked Selestial to slow down. The sync will continue shortly.");
      await wait(throttleDelay(json.extensions?.cost, attempt));
      continue;
    }
    const words = errors.map((e) => (e.message ?? "unknown error").slice(0, 300));
    if (!json.data) throw new ConnectorError("failed", `Jobber didn't answer the query${words.length ? `: ${words[0]}` : "."}`);
    return { data: json.data, errors: words };
  }
}

/** How long until Jobber's bucket holds what the query costs, from what it reported; a fixed backoff otherwise. */
export function throttleDelay(cost: Cost | undefined, attempt: number): number {
  const need = cost?.requestedQueryCost;
  const have = cost?.throttleStatus?.currentlyAvailable;
  const rate = cost?.throttleStatus?.restoreRate;
  if (typeof need === "number" && typeof have === "number" && typeof rate === "number" && rate > 0)
    return Math.min(30_000, Math.max(500, Math.ceil(((need - have) / rate) * 1000) + 250));
  return 3000 * (attempt + 1);
}

// ── Turning Jobber's nodes into records ──────────────────────────────────────────────────────────

type Node = Record<string, unknown>;
const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const idOf = (value: unknown): string | undefined => (value && typeof value === "object" ? str((value as Node).id) : undefined);
const time = (value: unknown): number | undefined => {
  const text = str(value);
  if (!text) return undefined;
  const at = Date.parse(text);
  return Number.isFinite(at) ? at : undefined;
};
const cents = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) : undefined);
const primary = (list: unknown, field: string): string | undefined => {
  if (!Array.isArray(list)) return undefined;
  const rows = list as Node[];
  return str((rows.find((row) => row.primary === true) ?? rows[0])?.[field]);
};
const addressOf = (value: unknown) => {
  if (!value || typeof value !== "object") return undefined;
  const a = value as Node;
  const out = { line1: str(a.street1), line2: str(a.street2), city: str(a.city), region: str(a.province), postalCode: str(a.postalCode) };
  return Object.values(out).some(Boolean) ? out : undefined;
};
const clean = <T extends Record<string, unknown>>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
const stamps = (n: Node) => ({ jobberCreatedAt: time(n.createdAt), jobberUpdatedAt: time(n.updatedAt) });

/** A node as records: a client brings its properties with it. Returns nothing for a node with no id. */
export function toRecords(kind: RecordKind, node: Node | null | undefined): RecordInput[] {
  const jobberId = str(node?.id);
  if (!node || !jobberId) return [];
  switch (kind) {
    case "user":
      return [clean({ kind, jobberId, parent: {}, name: str((node.name as Node | undefined)?.full), email: str((node.email as Node | undefined)?.raw), phone: str((node.phone as Node | undefined)?.raw) })];
    case "client": {
      const person = [str(node.firstName), str(node.lastName)].filter(Boolean).join(" ");
      const client = clean({
        kind,
        jobberId,
        parent: {},
        name: person || str(node.companyName),
        companyName: str(node.companyName),
        isCompany: node.isCompany === true,
        email: primary(node.emails, "address"),
        phone: primary(node.phones, "number"),
        address: addressOf(node.billingAddress),
        lead: node.isLead === true,
        archived: node.isArchived === true,
        ...stamps(node),
      });
      // The first page of its properties; the rest, if Jobber has more, are read after (morePropertiesAfter).
      return [client, ...propertyRecords(jobberId, node.clientProperties)];
    }
    case "property":
      return [clean({ kind, jobberId, parent: clean({ clientId: idOf(node.client) }), address: addressOf(node.address) })];
    case "request":
      return [clean({ kind, jobberId, parent: clean({ clientId: idOf(node.client), propertyId: idOf(node.property) }), title: str(node.title), status: str(node.requestStatus), ...stamps(node) })];
    case "quote":
      return [clean({ kind, jobberId, number: node.quoteNumber == null ? undefined : String(node.quoteNumber), parent: clean({ clientId: idOf(node.client), propertyId: idOf(node.property) }), title: str(node.title), status: str(node.quoteStatus), amountCents: cents((node.amounts as Node | undefined)?.total), ...stamps(node) })];
    case "job": {
      const startsAt = time(node.startAt);
      return [
        clean({
          kind,
          jobberId,
          number: node.jobNumber == null ? undefined : String(node.jobNumber),
          parent: clean({ clientId: idOf(node.client), propertyId: idOf(node.property), quoteId: idOf(node.quote) }),
          title: str(node.title),
          status: str(node.jobStatus),
          recurring: str(node.jobType)?.toUpperCase() === "RECURRING",
          startsAt,
          endsAt: time(node.endAt),
          completedAt: time(node.completedAt),
          amountCents: cents(node.total),
          ...stamps(node),
        }),
      ];
    }
    case "visit": {
      const startsAt = time(node.startAt);
      return [
        clean({
          kind,
          jobberId,
          parent: clean({ clientId: idOf(node.client), propertyId: idOf(node.property), jobId: idOf(node.job) }),
          title: str(node.title),
          status: str(node.visitStatus),
          startsAt,
          endsAt: time(node.endAt),
          startText: str(node.startAt),
          allDay: node.allDay === true,
          unscheduled: startsAt === undefined,
          completedAt: time(node.completedAt),
          assignedUserIds: (((node.assignedUsers as Node | undefined)?.nodes as Node[] | undefined) ?? []).map((u) => str(u.id)).filter((id): id is string => Boolean(id)),
          ...stamps(node),
        }),
      ];
    }
    case "invoice": {
      const amounts = node.amounts as Node | undefined;
      return [
        clean({
          kind,
          jobberId,
          number: node.invoiceNumber == null ? undefined : String(node.invoiceNumber),
          parent: clean({ clientId: idOf(node.client) }),
          title: str(node.subject),
          status: str(node.invoiceStatus),
          startsAt: time(node.issuedDate),
          endsAt: time(node.dueDate),
          amountCents: cents(amounts?.total),
          balanceCents: cents(amounts?.invoiceBalance),
          ...stamps(node),
        }),
      ];
    }
  }
}

/**
 * Whether a record falls inside what the Owner chose to bring in: everything upcoming, and the last 12
 * months of the rest. Open quotes and requests are kept whatever their age, so Sales sees them; invoices
 * and closed work older than the window are left out.
 */
export function inWindow(record: RecordInput, since: number): boolean {
  if (record.kind === "user" || record.kind === "client" || record.kind === "property") return true;
  const latest = Math.max(record.jobberUpdatedAt ?? 0, record.startsAt ?? 0, record.jobberCreatedAt ?? 0);
  if (latest >= since) return true;
  if (record.kind === "visit" && record.unscheduled) return true;
  const status = (record.status ?? "").toLowerCase();
  if ((record.kind === "quote" || record.kind === "request") && !/archived|converted|approved|declined|closed/.test(status)) return true;
  return false;
}

// ── Changes written to Jobber (convex/jobberActions.ts) ─────────────────────────────────────────────

/**
 * What became of one change sent to Jobber. `unknown`: no answer, or a server error after the request may have
 * been applied, so whether it happened is found out by reading the record back, never by sending it again.
 * `denied`: Jobber says this connection may not make the change (a write permission that wasn't granted).
 */
export type MutationOutcome =
  | { outcome: "unknown"; why: string }
  | { outcome: "auth"; why: string }
  | { outcome: "denied"; why: string }
  | { outcome: "answer"; data: Record<string, unknown> | null; errors: string[] };

const DENIED = /ACCESS_DENIED|FORBIDDEN|UNAUTHORIZED|permission|scope|not authori[sz]ed/i;

/** Sends one change, once. A THROTTLED answer was not applied, so it is waited out and sent again (at most three times). */
export async function mutate(fetcher: Fetcher, token: string, query: string, variables: Record<string, unknown>, wait: Wait): Promise<MutationOutcome> {
  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    try {
      response = await timed(
        fetcher,
        GRAPHQL,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json", "X-JOBBER-GRAPHQL-VERSION": JOBBER_API_VERSION },
          body: JSON.stringify({ query, variables }),
        },
        SYSTEM,
      );
    } catch {
      return { outcome: "unknown", why: "Jobber didn't answer in time." };
    }
    if (response.status === 401) return { outcome: "auth", why: "Jobber's sign-in for Selestial ended. Reconnect Jobber." };
    if (response.status === 403) return { outcome: "denied", why: "Jobber didn't allow Selestial to make this change." };
    if (response.status >= 500) return { outcome: "unknown", why: `Jobber answered with an error (${response.status}) after receiving the change.` };
    let json: { data?: Record<string, unknown> | null; errors?: GraphqlError[]; extensions?: { cost?: Cost } };
    try {
      json = (await response.json()) as typeof json;
    } catch {
      return { outcome: "unknown", why: "Jobber's answer couldn't be read." };
    }
    const errors = json.errors ?? [];
    if (errors.some((e) => e.extensions?.code === "THROTTLED")) {
      if (attempt >= 3) return { outcome: "answer", data: null, errors: ["Jobber asked Selestial to slow down."] };
      await wait(throttleDelay(json.extensions?.cost, attempt));
      continue;
    }
    const denied = errors.find((e) => DENIED.test(`${e.extensions?.code ?? ""} ${e.message ?? ""}`));
    if (denied) return { outcome: "denied", why: `Jobber didn't allow Selestial to make this change${denied.message ? `: ${denied.message.slice(0, 200)}` : "."}` };
    return { outcome: "answer", data: json.data ?? null, errors: errors.map((e) => (e.message ?? "unknown error").slice(0, 300)) };
  }
}

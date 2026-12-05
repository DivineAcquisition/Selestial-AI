/**
 * Reading Jobber's GraphQL schema to check what its API really allows (docs/integrations/jobber/phase-1.md).
 * Jobber's documentation can't be read from here, so the capability matrix is checked against the schema the
 * connected account is actually served, at the API version Selestial sends. Only the shape of the API is
 * read: no client, job or other business record.
 */
import { answer, ConnectorError, timed, type Fetcher } from "./common";
import { JOBBER_API_VERSION } from "./jobber";

const GRAPHQL = "https://api.getjobber.com/api/graphql";

const TYPE_REF = "kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } }";
export const SCHEMA_QUERY = `query SelestialSchema {
  __schema {
    queryType { name }
    mutationType { name }
    types {
      kind name
      fields(includeDeprecated: true) { name isDeprecated args { name type { ${TYPE_REF} } } type { ${TYPE_REF} } }
      inputFields { name type { ${TYPE_REF} } }
      enumValues(includeDeprecated: true) { name isDeprecated }
    }
  }
}`;

type TypeRef = { kind: string; name: string | null; ofType?: TypeRef | null };
type Field = { name: string; isDeprecated?: boolean; args?: { name: string; type: TypeRef }[]; type: TypeRef };
type SchemaType = {
  kind: string;
  name: string;
  fields?: Field[] | null;
  inputFields?: { name: string; type: TypeRef }[] | null;
  enumValues?: { name: string; isDeprecated?: boolean }[] | null;
};
export type RawSchema = { queryType: { name: string } | null; mutationType: { name: string } | null; types: SchemaType[] };

/** `[Visit!]!` from the nested type reference GraphQL introspection returns. */
export function typeName(ref: TypeRef | null | undefined): string {
  if (!ref) return "?";
  if (ref.kind === "NON_NULL") return `${typeName(ref.ofType)}!`;
  if (ref.kind === "LIST") return `[${typeName(ref.ofType)}]`;
  return ref.name ?? "?";
}

const baseName = (ref: TypeRef | null | undefined): string | null => (!ref ? null : ref.name ?? baseName(ref.ofType));

/** The records the capability matrix asks about. Their fields are listed in full; other types by name only. */
export const RECORD_TYPES = [
  "Account", "Client", "Property", "Request", "Quote", "QuoteLineItem", "Job", "Visit", "User",
  "ProductOrService", "Invoice", "Payment", "PaymentRecord", "Note", "ClientNote", "JobNote", "QuoteNote",
  "CustomFieldConfiguration", "Assessment", "Recurrence", "WebHookEvent",
] as const;

const fieldLine = (f: Field) =>
  `${f.name}${f.args?.length ? `(${f.args.map((a) => `${a.name}: ${typeName(a.type)}`).join(", ")})` : ""}: ${typeName(f.type)}${f.isDeprecated ? " (deprecated)" : ""}`;

export type SchemaSummary = {
  version: string;
  queries: string[];
  mutations: string[];
  /** The input types the mutations take, with their fields, so each write's constraints can be read. */
  mutationInputs: Record<string, string[]>;
  records: Record<string, string[]>;
  enums: Record<string, string[]>;
  webhookTopics: string[];
  typeNames: string[];
};

export function summarize(schema: RawSchema, version = JOBBER_API_VERSION): SchemaSummary {
  const byName = new Map(schema.types.map((t) => [t.name, t]));
  const fieldsOf = (name: string | undefined) => (name ? byName.get(name)?.fields ?? [] : []);
  const mutationFields = fieldsOf(schema.mutationType?.name);

  const mutationInputs: Record<string, string[]> = {};
  const seen = new Set<string>();
  const addInput = (name: string | null, depth: number) => {
    if (!name || seen.has(name) || depth > 2) return;
    const type = byName.get(name);
    if (type?.kind !== "INPUT_OBJECT") return;
    seen.add(name);
    mutationInputs[name] = (type.inputFields ?? []).map((f) => `${f.name}: ${typeName(f.type)}`);
    for (const f of type.inputFields ?? []) addInput(baseName(f.type), depth + 1);
  };
  for (const m of mutationFields) for (const a of m.args ?? []) addInput(baseName(a.type), 0);

  const records: Record<string, string[]> = {};
  for (const name of RECORD_TYPES) {
    const type = byName.get(name);
    if (type?.fields) records[name] = type.fields.map(fieldLine);
  }

  const enums: Record<string, string[]> = {};
  for (const t of schema.types) {
    if (t.kind !== "ENUM" || t.name.startsWith("__")) continue;
    enums[t.name] = (t.enumValues ?? []).map((e) => `${e.name}${e.isDeprecated ? " (deprecated)" : ""}`);
  }
  const topicEnum = Object.keys(enums).find((n) => /^web_?hook_?topic/i.test(n.replace(/Enum$/, "")) || n === "WebHookTopicEnum");

  return {
    version,
    queries: fieldsOf(schema.queryType?.name).map(fieldLine),
    mutations: mutationFields.map(fieldLine),
    mutationInputs,
    records,
    enums,
    webhookTopics: topicEnum ? enums[topicEnum] : [],
    typeNames: schema.types.map((t) => t.name).filter((n) => !n.startsWith("__")).sort(),
  };
}

/** Asks Jobber for its schema with an access token the caller already holds. The token is never returned. */
export async function readSchema(fetcher: Fetcher, accessToken: string): Promise<RawSchema> {
  const response = await timed(
    fetcher,
    GRAPHQL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-JOBBER-GRAPHQL-VERSION": JOBBER_API_VERSION,
      },
      body: JSON.stringify({ query: SCHEMA_QUERY }),
    },
    "Jobber",
  );
  const json = (await answer(response, "Jobber")) as { data?: { __schema?: RawSchema }; errors?: { message?: string }[] };
  if (json.errors?.length || !json.data?.__schema)
    throw new ConnectorError("failed", `Jobber didn't return its schema${json.errors?.[0]?.message ? `: ${json.errors[0].message.slice(0, 200)}` : "."}`);
  return json.data.__schema;
}

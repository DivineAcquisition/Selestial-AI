/**
 * @vitest-environment edge-runtime
 *
 * Reading Jobber's schema for the capability matrix, against a stand-in Jobber: nothing reaches the network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { setSchemaFetchForTests } from "./jobberSchema";
import { summarize, typeName, type RawSchema } from "./lib/connectors/jobberSchema";
import { unseal } from "./lib/recruiter/secrets";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 11)));
const ENV = {
  JOBBER_CLIENT_ID: "jobber-client-test",
  JOBBER_CLIENT_SECRET: "jobber-secret-not-real",
  MAILBOX_TOKEN_KEY: KEY,
  CONVEX_SITE_URL: "https://deployment.convex.site.test",
  APP_ORIGIN: "https://app.selestial.test",
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const named = (name: string) => ({ kind: "OBJECT", name });
const nonNull = (ofType: object) => ({ kind: "NON_NULL", name: null, ofType });
const list = (ofType: object) => ({ kind: "LIST", name: null, ofType });

/** A small made-up schema in the shape GraphQL introspection returns. */
const SCHEMA: RawSchema = {
  queryType: { name: "Query" },
  mutationType: { name: "Mutation" },
  types: [
    { kind: "OBJECT", name: "Query", fields: [{ name: "visits", args: [{ name: "first", type: { kind: "SCALAR", name: "Int" } }], type: nonNull(named("VisitConnection")) }] },
    {
      kind: "OBJECT",
      name: "Mutation",
      fields: [
        { name: "visitEditSchedule", args: [{ name: "input", type: nonNull({ kind: "INPUT_OBJECT", name: "VisitEditScheduleInput" }) }], type: named("VisitEditPayload") },
        { name: "oldThing", isDeprecated: true, args: [], type: named("VisitEditPayload") },
      ],
    },
    { kind: "INPUT_OBJECT", name: "VisitEditScheduleInput", inputFields: [{ name: "visitId", type: nonNull({ kind: "SCALAR", name: "EncodedId" }) }, { name: "window", type: { kind: "INPUT_OBJECT", name: "WindowInput" } }] },
    { kind: "INPUT_OBJECT", name: "WindowInput", inputFields: [{ name: "startAt", type: { kind: "SCALAR", name: "ISO8601DateTime" } }] },
    { kind: "OBJECT", name: "Visit", fields: [{ name: "id", type: nonNull({ kind: "SCALAR", name: "EncodedId" }) }, { name: "assignedUsers", type: list(nonNull(named("User"))) }] },
    { kind: "ENUM", name: "WebHookTopicEnum", enumValues: [{ name: "VISIT_COMPLETE" }, { name: "APP_DISCONNECT" }] },
    { kind: "ENUM", name: "__TypeKind", enumValues: [{ name: "OBJECT" }] },
  ],
};

describe("summarizing a schema", () => {
  it("writes type references the way GraphQL does", () => {
    expect(typeName(nonNull(list(nonNull(named("Visit")))) as never)).toBe("[Visit!]!");
  });

  it("lists mutations with their inputs, the record types, and the webhook topics", () => {
    const summary = summarize(SCHEMA, "2025-04-16");
    expect(summary.mutations).toEqual(["visitEditSchedule(input: VisitEditScheduleInput!): VisitEditPayload", "oldThing: VisitEditPayload (deprecated)"]);
    expect(summary.mutationInputs).toEqual({ VisitEditScheduleInput: ["visitId: EncodedId!", "window: WindowInput"], WindowInput: ["startAt: ISO8601DateTime"] });
    expect(summary.records.Visit).toEqual(["id: EncodedId!", "assignedUsers: [User!]"]);
    expect(summary.webhookTopics).toEqual(["VISIT_COMPLETE", "APP_DISCONNECT"]);
    expect(summary.enums.__TypeKind).toBeUndefined();
  });
});

describe("inspecting a connected company's Jobber schema", () => {
  let t: T;
  beforeEach(() => {
    vi.useFakeTimers();
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(() => {
    setSchemaFetchForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  /** A stand-in Jobber that hands out numbered tokens and answers the schema query. */
  function fakeJobber(schema: "ok" | "error" = "ok") {
    const bodies: string[] = [];
    let issued = 0;
    setSchemaFetchForTests(async (url, init) => {
      const body = typeof init?.body === "string" ? init.body : "";
      bodies.push(body);
      if (url === "https://api.getjobber.com/api/oauth/token") {
        issued += 1;
        return json({ access_token: `access-${issued}`, refresh_token: `refresh-${issued}` });
      }
      if (url === "https://api.getjobber.com/api/graphql") {
        const query = (JSON.parse(body) as { query: string }).query;
        if (query.includes("SelestialSchema")) return schema === "ok" ? json({ data: { __schema: SCHEMA } }) : json({ errors: [{ message: "Not allowed" }] });
        if (query.includes("SelestialAccount")) return json({ data: { account: { name: "Test Cleaning Co" } } });
        return json({ data: { visits: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } }, clients: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } });
      }
      return json({ error: "not faked" }, 404);
    });
    return bodies;
  }

  async function connected() {
    const owner = await company(t, "owner", "Alpha");
    const { url } = await owner.as.mutation(api.connectors.startJobber, { companyId: owner.companyId });
    await t.fetch(`/oauth/jobber/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=auth-code`, { method: "GET" });
    for (let i = 0; i < 4; i += 1) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
    return owner;
  }

  it("returns the schema summary, keeps the rotated refresh token, and never returns a token", async () => {
    fakeJobber();
    const { companyId } = await connected();
    const result = await t.action(internal.jobberSchema.inspect, { companyId });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.webhookTopics).toContain("APP_DISCONNECT");
    expect(JSON.stringify(result)).not.toMatch(/access-\d|refresh-\d/);
    const stored = await t.run(async (ctx) => {
      const connection = await ctx.db.query("connectorConnections").first();
      const credential = await ctx.db.query("connectorCredentials").first();
      return connection && credential ? unseal(credential.sealed, connection._id) : null;
    });
    // Connect issued refresh-1, the read refreshed to refresh-2, the inspection to refresh-3.
    expect(stored).toBe("refresh-3");
  });

  it("refuses while a read is running, so the same refresh token is never spent twice", async () => {
    fakeJobber();
    const { companyId } = await connected();
    await t.run(async (ctx) => {
      const read = await ctx.db.query("connectorReads").first();
      if (read) await ctx.db.patch(read._id, { status: "reading", startedAt: Date.now() });
    });
    const result = await t.action(internal.jobberSchema.inspect, { companyId });
    expect(result).toEqual({ ok: false, problem: "A Jobber read is running for this company. Try again when it has finished." });
  });

  it("says so when Jobber refuses the schema, and when nothing is connected", async () => {
    fakeJobber("error");
    const { companyId } = await connected();
    expect(await t.action(internal.jobberSchema.inspect, { companyId })).toEqual({ ok: false, problem: "Jobber didn't return its schema: Not allowed" });
    const other = await company(t, "owner-b", "Beta");
    expect(await t.action(internal.jobberSchema.inspect, { companyId: other.companyId })).toEqual({ ok: false, problem: "This company has no working Jobber connection." });
  });
});

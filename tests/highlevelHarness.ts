/**
 * A fake HighLevel for the shared connection's tests (convex/highlevel.ts). Nothing reaches HighLevel: tokens, the
 * API and the webhook signing key are all stand-ins. The shapes follow HighLevel's API v2 specs (checked December 3,
 * 2026); a live sub-account has not been used.
 */
import { api } from "../convex/_generated/api";
import { highLevelKeyOverride, mockHighLevel, HighLevelError, type HighLevelApi, type HighLevelAppointment, type HighLevelBooking, type HighLevelDeal, type HighLevelMessage, type HighLevelNote, type HighLevelOpportunity, type HighLevelSentence, type HighLevelTokens, type HighLevelWrite } from "../convex/lib/highlevel/client";
import type { HistoryChoice } from "../convex/lib/highlevel/schema";
import { DAY, flush, type qualitySetup } from "./qualityHarness";

export const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

export const HIGHLEVEL_SCOPES = ["conversations.readonly", "conversations/message.readonly", "conversations/message.write", "contacts.readonly", "contacts.write", "locations.readonly"];

/** The environment a HighLevel test needs, with a throwaway signing key. Returns what to undo. */
export async function highLevelEnv(): Promise<{ pair: CryptoKeyPair; undo: () => void }> {
  process.env.MAILBOX_TOKEN_KEY = btoa("k".repeat(32));
  process.env.CONVEX_SITE_URL = "https://example.convex.site";
  process.env.HIGHLEVEL_CLIENT_ID = "client-fake";
  process.env.HIGHLEVEL_CLIENT_SECRET = "secret-fake";
  process.env.HIGHLEVEL_INSTALL_URL = "https://marketplace.gohighlevel.com/v2/oauth/chooselocation?response_type=code&client_id=client-fake";
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  highLevelKeyOverride.spkiBase64 = toBase64(new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)));
  return {
    pair,
    undo: () => {
      mockHighLevel.api = null;
      mockHighLevel.tokens = null;
      mockHighLevel.installed = null;
      highLevelKeyOverride.spkiBase64 = null;
      for (const key of ["HIGHLEVEL_CLIENT_ID", "HIGHLEVEL_CLIENT_SECRET", "HIGHLEVEL_INSTALL_URL", "MAILBOX_TOKEN_KEY", "CONVEX_SITE_URL"]) delete process.env[key];
    },
  };
}

export type FakeHighLevel = ReturnType<typeof fakeHighLevel>;

/** HighLevel's side: the location's messages (exported oldest first, 100 a page), transcriptions, contacts, tokens. */
export function fakeHighLevel(options: { locationId?: string; locationName?: string; scopes?: string[] } = {}) {
  const state = {
    locationId: options.locationId ?? "LOC1",
    locationName: options.locationName ?? "Sparkle Cleaning",
    messages: [] as HighLevelMessage[],
    transcriptions: new Map<string, HighLevelSentence[]>(),
    contacts: new Map<string, { phones: string[]; emails: string[]; name?: string; tags?: string[] }>(),
    asked: [] as string[],
    refreshes: 0,
    /** An agency install ("agency-code"): the sub-accounts it covers, their names, and the sub-account tokens made. */
    agencyLocations: [options.locationId ?? "LOC1"] as string[],
    agencyNames: { [options.locationId ?? "LOC1"]: options.locationName ?? "Sparkle Cleaning" } as Record<string, string>,
    listApproved: true,
    minted: [] as string[],
    agencyRefreshes: 0,
    down: false,
    refuse: false,
    /** The token works, but HighLevel won't open the location by its id. */
    hideLocation: false,
    pageSize: 100,
    /** Texts sent through it. Nothing leaves the test. */
    sent: [] as { contactId: string; body: string; messageId: string }[],
    /** The number each of those texts went to, and from when Selestial named one. */
    sentNumbers: [] as { to?: string; from?: string }[],
    /** Contacts HighLevel finds by number, and those added to it. */
    known: new Map<string, string>(),
    added: [] as { phone: string; name?: string }[],
    numbers: [] as { number: string; name?: string; main: boolean }[],
    /** Emails sent through it. Nothing leaves the test. */
    emails: [] as { contactId: string; subject: string; html: string; text: string; emailTo: string; replyMessageId?: string; messageId: string }[],
    /** The next sends' answers, in order; otherwise each send is accepted. */
    sendAnswers: [] as ("uncertain" | "refused" | "rate_limited" | "unauthorized")[],
    /** A conversation's messages, newest first, as GET /conversations/{id}/messages gives them. */
    conversation: [] as HighLevelMessage[],
    locationPhone: "+15125559000" as string | undefined,
    pipelines: [{ id: "PL1", name: "Cleaning leads", stages: [{ id: "S-new", name: "New lead" }, { id: "S-qual", name: "Qualifying" }, { id: "S-quote", name: "Quote sent" }] }],
    calendars: [{ id: "CAL1", name: "Selestial visits" }],
    /** Records written to it. Nothing leaves the test. */
    notes: [] as { contactId: string; body: string }[],
    tags: new Map<string, Set<string>>(),
    opportunities: new Map<string, HighLevelOpportunity & { contactId: string }>(),
    appointments: new Map<string, HighLevelAppointment & { contactId: string; startMs: number }>(),
    /** The next writes' answers, in order; an "uncertain" one still happens. */
    writeAnswers: [] as ("uncertain" | "refused" | "rate_limited" | "unauthorized")[],
    writes: 0,
    /** What the contact's card holds, as the record reads give it (convex/highlevelRecords.ts). */
    cardNotes: new Map<string, HighLevelNote[]>(),
    deals: new Map<string, HighLevelDeal[]>(),
    bookings: new Map<string, HighLevelBooking[]>(),
    /** Record reads HighLevel won't allow this install. */
    notPermitted: new Set<"notes" | "opportunities" | "appointments">(),
    /** Requests of any kind, for counting. */
    requests: 0,
    /** Older messages of one conversation, by its id, for a refresh. */
    conversationsById: new Map<string, HighLevelMessage[]>(),
    limited: 0,
  };
  const answer = <T,>(make: () => T): { result: HighLevelWrite | null; made: T | null } => {
    const a = state.writeAnswers.shift();
    state.writes += 1;
    if (a && a !== "uncertain") return { result: { ok: false, kind: a, words: `fake: ${a}` }, made: null };
    const made = make();
    return { result: a ? { ok: false, kind: a, words: "fake: uncertain" } : null, made };
  };
  const allowed = (what: "notes" | "opportunities" | "appointments") => {
    if (state.notPermitted.has(what)) throw new HighLevelError("not_permitted", `This HighLevel install doesn't allow Selestial to use ${what}.`);
  };
  const guard = () => {
    state.requests += 1;
    if (state.limited > 0) {
      state.limited -= 1;
      throw new HighLevelError("rate_limited", "HighLevel is limiting requests right now.");
    }
    if (state.refuse) throw new HighLevelError("unauthorized", "HighLevel refused Selestial's access.");
    if (state.down) throw new HighLevelError("unavailable", "HighLevel could not be reached.");
  };
  const fake: HighLevelApi = {
    async exportMessages(locationId, { channel, from, to, cursor }) {
      guard();
      const all = state.messages.filter((m) => (m.locationId ?? state.locationId) === locationId && (channel === "email" ? m.kind === "email" : m.kind !== "email") && m.occurredAt >= from && m.occurredAt <= to).sort((a, b) => a.occurredAt - b.occurredAt);
      const offset = cursor ? Number(cursor) : 0;
      const page = all.slice(offset, offset + state.pageSize);
      return { messages: page, next: offset + state.pageSize < all.length ? String(offset + state.pageSize) : null };
    },
    async conversations() {
      guard();
      return [];
    },
    async messages(conversationId) {
      guard();
      return { messages: state.conversationsById.get(conversationId) ?? state.conversation, next: null };
    },
    async findContact(_location, phone) {
      guard();
      return state.known.get(phone) ?? null;
    },
    async addContact(_location, contact) {
      guard();
      state.added.push(contact);
      state.known.set(contact.phone, `NEW-${state.added.length}`);
      return `NEW-${state.added.length}`;
    },
    async phoneNumbers() {
      guard();
      return state.numbers;
    },
    async sendText(contactId, body, to, from) {
      guard();
      const answer = state.sendAnswers.shift();
      // An uncertain answer still sends: HighLevel took it, but its answer never came back.
      const messageId = `sent-${state.sent.length + 1}`;
      if (!answer || answer === "uncertain") {
        state.sent.push({ contactId, body, messageId });
        state.sentNumbers.push({ to, from });
      }
      if (answer) return { ok: false, kind: answer, words: `fake: ${answer}` };
      return { ok: true, messageId, conversationId: "CV1" };
    },
    async sendEmail(contactId, email) {
      guard();
      const answer = state.sendAnswers.shift();
      const messageId = `email-${state.emails.length + 1}`;
      if (!answer || answer === "uncertain") state.emails.push({ contactId, ...email, messageId });
      if (answer) return { ok: false, kind: answer, words: `fake: ${answer}` };
      return { ok: true, messageId, conversationId: "CV-mail" };
    },
    async transcription(_location, messageId) {
      guard();
      state.asked.push(messageId);
      return state.transcriptions.get(messageId) ?? [];
    },
    async contact(contactId) {
      guard();
      return state.contacts.get(contactId) ?? null;
    },
    async notes(contactId) {
      guard();
      allowed("notes");
      return [...(state.cardNotes.get(contactId) ?? [])].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    },
    async opportunitiesOf(_location, contactId) {
      guard();
      allowed("opportunities");
      return state.deals.get(contactId) ?? [];
    },
    async appointmentsOf(contactId) {
      guard();
      allowed("appointments");
      return state.bookings.get(contactId) ?? [];
    },
    async pipelines() {
      guard();
      return state.pipelines;
    },
    async calendars() {
      guard();
      return state.calendars;
    },
    async addNote(contactId, body) {
      guard();
      const { result } = answer(() => state.notes.push({ contactId, body }));
      return result ?? { ok: true, id: `note-${state.notes.length}` };
    },
    async addTags(contactId, tags) {
      guard();
      const { result } = answer(() => {
        const set = state.tags.get(contactId) ?? new Set<string>();
        for (const tag of tags) set.add(tag);
        state.tags.set(contactId, set);
      });
      return result ?? { ok: true, id: null };
    },
    async findOpportunities(_location, contactId, pipelineId) {
      guard();
      return [...state.opportunities].filter(([, o]) => o.contactId === contactId && o.pipelineId === pipelineId).map(([id, o]) => ({ id, name: o.name }));
    },
    async createOpportunity(fields) {
      guard();
      const id = `opp-${state.opportunities.size + 1}`;
      const { result } = answer(() => state.opportunities.set(id, { pipelineId: fields.pipelineId, pipelineStageId: fields.pipelineStageId, name: fields.name, status: fields.status, monetaryValue: fields.monetaryValue, contactId: fields.contactId }));
      return result ?? { ok: true, id };
    },
    async updateOpportunity(id, fields) {
      guard();
      const prior = state.opportunities.get(id);
      if (!prior) return { ok: false, kind: "not_found", words: "fake: gone" };
      const { result } = answer(() => state.opportunities.set(id, { ...prior, ...fields }));
      return result ?? { ok: true, id };
    },
    async findAppointments(_location, calendarId, from, to) {
      guard();
      return [...state.appointments].filter(([, a]) => a.calendarId === calendarId && a.startMs >= from && a.startMs <= to).map(([id, a]) => ({ id, contactId: a.contactId, description: a.description }));
    },
    async createAppointment(fields) {
      guard();
      const id = `appt-${state.appointments.size + 1}`;
      const { result } = answer(() => state.appointments.set(id, { ...fields, startMs: Date.parse(fields.startTime) }));
      return result ?? { ok: true, id };
    },
    async updateAppointment(id, fields) {
      guard();
      const prior = state.appointments.get(id);
      if (!prior) return { ok: false, kind: "not_found", words: "fake: gone" };
      const { result } = answer(() => state.appointments.set(id, { ...prior, ...fields, startMs: Date.parse(fields.startTime) }));
      return result ?? { ok: true, id };
    },
    async location(locationId) {
      guard();
      if (locationId !== state.locationId && state.agencyLocations.includes(locationId)) return { id: locationId, name: state.agencyNames[locationId] ?? locationId };
      return locationId === state.locationId && !state.hideLocation ? { id: locationId, name: state.locationName, ...(state.locationPhone ? { phone: state.locationPhone } : {}) } : null;
    },
  };
  mockHighLevel.api = fake;
  mockHighLevel.tokens = (grant, value, userType): HighLevelTokens => {
    if (state.refuse) throw new HighLevelError("unauthorized", "HighLevel refused the refresh token.");
    if (grant === "location_token") {
      state.minted.push(value);
      if (!state.agencyLocations.includes(value)) throw new HighLevelError("unauthorized", "HighLevel no longer lets Selestial open this sub-account.");
      return { accessToken: `access-location-${value}-${state.minted.length}`, refreshToken: "", expiresAt: Date.now() + DAY, locationId: value, companyId: "AGENCY1", userType: "Location", scope: options.scopes ?? HIGHLEVEL_SCOPES };
    }
    if (grant === "refresh_token") state.refreshes += 1;
    const agency = value === "agency-code" || (grant === "refresh_token" && userType === "Company");
    if (agency) state.agencyRefreshes += grant === "refresh_token" ? 1 : 0;
    return {
      accessToken: `access-${grant}-${state.refreshes}`,
      refreshToken: `refresh-${state.refreshes}`,
      expiresAt: Date.now() + DAY,
      locationId: agency ? null : state.locationId,
      companyId: "AGENCY1",
      userType: agency ? "Company" : "Location",
      scope: [...(options.scopes ?? HIGHLEVEL_SCOPES), ...(agency ? ["oauth.readonly", "oauth.write"] : [])],
      ...(agency && state.listApproved ? { approvedLocations: [...state.agencyLocations] } : {}),
    };
  };
  mockHighLevel.installed = () => state.agencyLocations.map((id) => ({ id, name: state.agencyNames[id] }));
  return state;
}

export async function signed(pair: CryptoKeyPair, body: string): Promise<RequestInit> {
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(body)));
  return { method: "POST", headers: { "content-type": "application/json", "x-ghl-signature": toBase64(sig) }, body };
}

/** All these need of a company's setup, so any harness's company can connect HighLevel. */
type Setup = Pick<Awaited<ReturnType<typeof qualitySetup>>, "t" | "as" | "companyId">;

/** The Owner installs the app: start, HighLevel's page, back to the callback with a code. Not yet activated. */
export async function install(s: Setup, code = "the-code") {
  const { url } = await s.as.mutation(api.highlevel.start, { companyId: s.companyId });
  const state = new URL(url).searchParams.get("state")!;
  const back = await s.t.fetch(`/oauth/crm/callback?code=${code}&state=${encodeURIComponent(state)}`, { method: "GET" });
  await flush(s.t);
  return { url, back, state };
}

/** Installs, saves the setup and activates it, as the Owner does in Settings › Connected apps › HighLevel. */
export async function connectAndActivate(s: Setup, setup: { history?: HistoryChoice; records?: boolean; agents?: ("sales" | "dispatch" | "customer-care" | "quality" | "retention" | "recruiter")[] } = {}) {
  const installed = await install(s);
  await s.as.mutation(api.highlevel.saveSetup, { companyId: s.companyId, opportunities: false, appointments: false, history: setup.history ?? "none", records: setup.records ?? false, agents: setup.agents ?? ["sales", "dispatch", "customer-care", "quality", "retention", "recruiter"] });
  await s.as.mutation(api.highlevel.activate, { companyId: s.companyId });
  await flush(s.t);
  return installed;
}

/** A webhook body as HighLevel sends it (InboundMessage / OutboundMessage). */
export const hlEvent = (fields: Record<string, unknown>) => JSON.stringify({ type: "InboundMessage", locationId: "LOC1", messageType: "SMS", messageTypeString: "TYPE_SMS", direction: "inbound", contactId: "CT1", conversationId: "CV1", dateAdded: new Date().toISOString(), webhookId: `wh-${Math.random().toString(36).slice(2)}`, ...fields });

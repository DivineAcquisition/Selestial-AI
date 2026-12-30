/**
 * Chat's tools for the people and places on record: clients, their properties, leads, cleaners, tasks and care requests.
 * Each does what its screen does, through that screen's own function (screens.ts, convex/chatScreens.ts), as the member
 * chatting. They keep records and reach nobody outside, so they run when the person asks for them.
 */
import type { Doc, Id, TableNames } from "../../_generated/dataModel";
import { CONTACT_ROLES, PROPERTY_KINDS } from "../clients/schema";
import { CHANNELS } from "../compliance/schema";
import { AGENT_STAGES, LOST_REASONS, SERVICE_KINDS } from "../sales/agentSchema";
import { FACT_LABELS, requirementsFor } from "../sales/facts";
import { publishedCatalog } from "../services/store";
import { WORK_KINDS } from "../statuses";
import { atLocalMinute, startOfDate } from "../time";
import { type Field, stableHash } from "./fields";
import { localDay, localInstant } from "./localDay";
import { opportunityLink } from "./pipelineTools";
import { attempt, perform, refused, whyNot, type ScreenArgs } from "./screens";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

export const ID = (description: string, optional = false): Field => ({ type: "string", description, max: 64, ...(optional ? { optional: true } : {}) });
export const text = (description: string, max = 300): Field => ({ type: "string", description, max, optional: true });
export const choice = (description: string, values: readonly string[], optional = false): Field => ({ type: "string", description, enum: values, ...(optional ? { optional: true } : {}) });

/** This company's record by id, or null. */
export async function rowOf<T extends TableNames>(ctx: ToolCtx, table: T, value: unknown): Promise<Doc<T> | null> {
  const id = typeof value === "string" ? ctx.db.normalizeId(table, value) : null;
  const row = id ? ((await ctx.db.get(id)) as (Doc<T> & { companyId?: Id<"companies"> }) | null) : null;
  return row && row.companyId === ctx.company._id ? row : null;
}

/** One key for one action, however often it is retried. */
export const onceKey = (ctx: ToolCtx) => `chat-${stableHash(ctx.idempotencyKey)}`;

const clientLink = (id: string, name: string) => ({ href: `/app/clients/${id}`, label: `Open ${name}` });

const ADDRESS: Field = {
  type: "object",
  optional: true,
  description: "The property's full address, as the person gave it.",
  properties: { line1: { type: "string", max: 200 }, line2: { type: "string", max: 200, optional: true }, city: { type: "string", max: 100 }, region: { type: "string", max: 60, description: "State or region." }, postalCode: { type: "string", max: 12 } },
};
type Address = { line1: string; line2?: string; city: string; region: string; postalCode: string };

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export const HOURS: Field = {
  type: "array",
  optional: true,
  maxItems: 21,
  description: "Weekly hours on the company's clock, one entry per stretch.",
  items: { type: "object", properties: { day: { type: "string", enum: DAYS }, from: { type: "string", max: 5, description: "HH:MM, 24-hour." }, to: { type: "string", max: 5, description: "HH:MM, 24-hour; 24:00 is midnight." } } },
};

/** Weekly hours as they are stored, or what is wrong with them. */
export function weekOf(value: unknown): { ok: true; windows: { weekday: number; startMinute: number; endMinute: number }[] } | { ok: false; why: string } {
  const windows = [];
  for (const row of (value as { day: (typeof DAYS)[number]; from: string; to: string }[] | undefined) ?? []) {
    const [from, to] = [row.from, row.to].map((clock) => {
      const match = /^(\d{1,2}):(\d{2})$/.exec(clock);
      const minute = match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
      return match && Number(match[2]) < 60 && minute <= 1440 ? minute : null;
    });
    if (from === null || to === null || from >= to) return { ok: false, why: `"${row.from} to ${row.to}" isn't a stretch of the day. Give a start before its end, as HH:MM.` };
    windows.push({ weekday: DAYS.indexOf(row.day), startMinute: from, endMinute: to });
  }
  return { ok: true, windows };
}

/** Runs several changes to one record in order. What was done is said, and so is what was not. */
async function each(steps: { words: string; run: () => Promise<string | null | void> }[], answer: (done: string[]) => Extract<Outcome, { status: "done" | "proposed" }>): Promise<Outcome> {
  if (!steps.length) return refused("Say what to change.");
  const done: string[] = [];
  const notDone: { what: string; why: string }[] = [];
  for (const step of steps) {
    try {
      const why = await step.run();
      if (why) notDone.push({ what: step.words, why });
      else done.push(step.words);
    } catch (error) {
      notDone.push({ what: step.words, why: whyNot(error) });
    }
  }
  if (!done.length) return refused(notDone.map((row) => row.why).join(" "));
  const out = answer(done);
  return { ...out, data: { ...out.data, done, ...(notDone.length ? { notDone } : {}) } };
}

/** A lead's answers as Sales keeps them: numbers as numbers, choices as the choice's own value. */
async function factsFrom(ctx: ToolCtx, opportunity: Doc<"salesOpportunities">, given: { key: string; value: string }[], serviceKey?: string) {
  const agent = (opportunity as unknown as { agent?: { kind?: (typeof SERVICE_KINDS)[number] } }).agent;
  const key = serviceKey ?? opportunity.serviceKey;
  const spec = (await publishedCatalog(ctx, ctx.company._id)).find((item) => item.service.key === key)?.version.spec ?? null;
  const asked = requirementsFor(spec, agent?.kind ?? "residential");
  const facts: { key: string; value: string | number | boolean }[] = [];
  for (const row of given) {
    const requirement = asked.find((item) => item.key === row.key);
    if (!requirement && !(row.key in FACT_LABELS) && !/^(answer|addOn|space):/.test(row.key)) return { ok: false as const, why: `"${row.key}" isn't one of the details Sales keeps. It asks for: ${asked.map((item) => `${item.key} (${item.label})`).join(", ")}.` };
    const number = requirement?.type === "number" || ["area", "bedrooms", "bathrooms", "halfBaths", "units", "beds"].includes(row.key) || /^(addOn|space):/.test(row.key);
    if (number) {
      const value = Number(row.value.replace(/,/g, ""));
      if (!Number.isFinite(value) || value < 0) return { ok: false as const, why: `${requirement?.label ?? row.key} needs a number.` };
      facts.push({ key: row.key, value });
    } else if (requirement?.type === "yes_no") facts.push({ key: row.key, value: /^(y|yes|true)$/i.test(row.value) });
    else if (requirement?.options) {
      const option = requirement.options.find((item) => [item.value, item.label].some((word) => word.toLowerCase() === row.value.toLowerCase()));
      if (!option) return { ok: false as const, why: `${requirement.label} is one of: ${requirement.options.map((item) => item.label).join(", ")}.` };
      facts.push({ key: row.key, value: option.value });
    } else facts.push({ key: row.key, value: row.value });
  }
  return { ok: true as const, facts };
}

export const RECORD_TOOLS: ChatTool[] = [
  {
    name: "add_client",
    label: "Adding the client",
    description:
      "Add a client to the company's records, with their contact details and first property when given. It messages nobody. Someone who looks like a client already on file is returned instead of added twice: ask the person whether it is the same one, and pass addAnyway only when they say it isn't. For someone asking for work who hasn't booked yet, use add_lead.",
    kind: "write",
    minimumRole: "office",
    input: {
      type: "object",
      properties: {
        name: { type: "string", max: 160 },
        type: choice("A person, or a business.", ["person", "business"]),
        kind: choice("What kind of cleaning they need.", WORK_KINDS),
        relationship: choice("prospect until they book; active is the default.", ["prospect", "active"], true),
        contactName: text("The contact person, when it isn't the client's own name.", 160),
        email: text("Their email.", 200),
        phone: text("Their phone.", 40),
        address: ADDRESS,
        propertyKind: choice("The property's kind. The client's kind when left out.", PROPERTY_KINDS, true),
        propertyLabel: text("What the property is called.", 120),
        addAnyway: { type: "boolean", optional: true, description: "Only after the person said it isn't the client already on file." },
      },
    },
    run: (ctx, args) =>
      attempt(async () => {
        const a = args as { name: string; type: "person" | "business"; kind: (typeof WORK_KINDS)[number]; relationship?: "prospect" | "active"; contactName?: string; email?: string; phone?: string; address?: Address; propertyKind?: (typeof PROPERTY_KINDS)[number]; propertyLabel?: string; addAnyway?: boolean };
        const made = await perform(ctx, "clients.create", {
          type: a.type,
          name: a.name,
          kind: a.kind,
          relationship: a.relationship,
          ...(a.contactName || a.email || a.phone ? { contact: { name: a.contactName ?? a.name, ...(a.email ? { email: a.email } : {}), ...(a.phone ? { phone: a.phone } : {}) } } : {}),
          ...(a.address ? { property: { address: a.address, kind: a.propertyKind ?? a.kind, ...(a.propertyLabel ? { label: a.propertyLabel } : {}) } } : {}),
          addAnyway: a.addAnyway,
        });
        if (!made.created) return refused("Someone like this is already on file. Ask whether it is the same client before adding another.", { alreadyOnFile: made.duplicates.map((row) => ({ customerId: row.customerId, name: row.name, why: row.reason, status: row.status })) });
        const property = await ctx.db.query("properties").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", made.customerId)).first();
        return { status: "done", summary: `Added ${a.name}`, data: { customerId: made.customerId, propertyId: property?._id ?? null, ...(property ? {} : { stillMissing: "No property yet. A visit needs one: save_property adds it." }) }, link: clientLink(made.customerId, a.name) };
      }),
  },
  {
    name: "update_client",
    label: "Updating the client",
    description: "Change a client's record: name, type, kind, preferences, one of their contacts (a contactId from get_record changes that one; none adds one), or bring back an archived client (Managers and Owners). Give only what changes. It messages nobody.",
    kind: "write",
    minimumRole: "office",
    input: {
      type: "object",
      properties: {
        customerId: ID("The client's id."),
        name: text("New name.", 160),
        type: choice("A person, or a business.", ["person", "business"], true),
        kind: choice("What kind of cleaning they need.", WORK_KINDS, true),
        preferences: text("How they like to be served, whole: it replaces what is on file.", 2000),
        contact: { type: "object", optional: true, properties: { contactId: ID("The contact to change.", true), name: text("Name.", 160), title: text("Title.", 80), email: text("Email.", 200), phone: text("Phone.", 40), roles: { type: "array", optional: true, maxItems: 4, items: { type: "string", enum: CONTACT_ROLES } } } },
        restore: { type: "boolean", optional: true, description: "Bring back an archived client." },
      },
    },
    run: async (ctx, args) => {
      const customer = await rowOf(ctx, "customers", args.customerId);
      if (!customer) return refused("No such client in this company.");
      const contact = args.contact as { contactId?: string; name?: string; title?: string; email?: string; phone?: string; roles?: (typeof CONTACT_ROLES)[number][] } | undefined;
      const current = contact?.contactId ? await rowOf(ctx, "clientContacts", contact.contactId) : null;
      if (contact?.contactId && current?.customerId !== customer._id) return refused("That contact isn't one of this client's.");
      const fields = { name: args.name as string | undefined, type: args.type as "person" | "business" | undefined, kind: args.kind as (typeof WORK_KINDS)[number] | undefined, preferences: args.preferences as string | undefined };
      const steps = [];
      if (args.restore) steps.push({ words: "brought back from the archive", run: async () => void (await perform(ctx, "clients.restore", { customerId: customer._id })) });
      if (Object.values(fields).some((value) => value !== undefined))
        steps.push({ words: Object.entries(fields).filter(([, value]) => value !== undefined).map(([key]) => key).join(", "), run: async () => void (await perform(ctx, "clients.update", { customerId: customer._id, expectedRevision: (await ctx.db.get(customer._id))?.revision ?? 0, ...fields })) });
      if (contact) {
        steps.push({
          words: current ? `contact ${current.name}` : "a new contact",
          run: async () => {
            if (!current && !contact.name) return "Give the new contact's name.";
            await perform(ctx, "clients.saveContact", { customerId: customer._id, ...(current ? { contactId: current._id } : {}), name: contact.name ?? current!.name, title: contact.title ?? current?.title, email: contact.email ?? current?.email, phone: contact.phone ?? current?.phone, roles: contact.roles ?? current?.roles ?? [], propertyIds: current?.propertyIds ?? [] });
          },
        });
      }
      return each(steps, (done) => ({ status: "done", summary: `Updated ${customer.name}: ${done.join("; ")}`, data: { customerId: customer._id }, link: clientLink(customer._id, customer.name) }));
    },
  },
  {
    name: "save_property",
    label: "Saving the property",
    description: "Add a property to a client, or change what is on file about one (its kind, label, rooms, size, pets, parking, notes). Give only what changes. An existing property's address, and access codes, are changed on its own page. It messages nobody.",
    kind: "write",
    minimumRole: "office",
    input: {
      type: "object",
      properties: {
        customerId: ID("The client's id."),
        propertyId: ID("The property to change. Leave out to add one.", true),
        address: ADDRESS,
        kind: choice("Its kind.", PROPERTY_KINDS, true),
        label: text("What it is called.", 120),
        bedrooms: { type: "number", optional: true, min: 0, max: 100, integer: true },
        bathrooms: { type: "number", optional: true, min: 0, max: 100, integer: true },
        halfBaths: { type: "number", optional: true, min: 0, max: 100, integer: true },
        squareFeet: { type: "number", optional: true, min: 0, max: 10_000_000, integer: true },
        pets: text("Pets.", 300),
        parking: text("Parking, for the crew.", 500),
        crewNotes: text("How it is cleaned, for the crew. Never an access code.", 2000),
        clientNotes: text("What the client asked for.", 2000),
      },
    },
    run: (ctx, args) =>
      attempt(async () => {
        const customer = await rowOf(ctx, "customers", args.customerId);
        if (!customer) return refused("No such client in this company.");
        const property = args.propertyId ? await rowOf(ctx, "properties", args.propertyId) : null;
        if (args.propertyId && property?.customerId !== customer._id) return refused("That property isn't one of this client's.");
        if (property && args.address) return refused("Moving a property to another address also moves its booked visits, so it is done on the property's page. To add a second place, leave out propertyId.", { page: `/app/clients/${customer._id}/properties/${property._id}` });
        const detail = (["bedrooms", "bathrooms", "halfBaths", "squareFeet", "pets"] as const).filter((key) => args[key] !== undefined).map((key) => [key, args[key]]);
        const saved = await perform(ctx, "clientProperties.save", {
          customerId: customer._id,
          ...(property ? { propertyId: property._id, expectedRevision: property.revision ?? 0 } : { address: args.address as Address | undefined }),
          kind: (args.kind ?? property?.kind ?? customer.kind) as (typeof PROPERTY_KINDS)[number],
          label: (args.label as string | undefined) ?? property?.label,
          details: { ...(property?.details ?? {}), ...Object.fromEntries(detail) },
          parking: (args.parking as string | undefined) ?? property?.parking,
          crewNotes: (args.crewNotes as string | undefined) ?? property?.crewNotes,
          clientNotes: (args.clientNotes as string | undefined) ?? property?.clientNotes,
        });
        return { status: "done", summary: property ? `Updated ${property.label ?? property.address.line1}` : `Added a property for ${customer.name}`, data: { customerId: customer._id, propertyId: saved.propertyId }, link: { href: `/app/clients/${customer._id}/properties/${saved.propertyId}`, label: "Open the property" } };
      }),
  },
  {
    name: "add_lead",
    label: "Adding the lead",
    description:
      "Add someone asking for work as a lead in Sales, so it can be qualified, quoted and booked. Sales may only write to them when you record how they agreed to be contacted: ask the person, and never assume it. customerId links someone already a client.",
    kind: "write",
    minimumRole: "office",
    specialist: "sales",
    input: {
      type: "object",
      properties: {
        name: { type: "string", max: 160 },
        email: text("Their email.", 200),
        phone: text("Their phone.", 40),
        customerId: ID("The client this is, when already on file.", true),
        kind: choice("What kind of work.", SERVICE_KINDS),
        serviceKey: text("A published service's key from list_services, when known.", 60),
        inquiry: { type: "string", max: 2000, description: "What they asked for, in their words or the person's." },
        channel: choice("How to reach them.", CHANNELS),
        agreedHow: choice("How they said they may be contacted there. Leave out when nobody said.", ["verbal", "paper_form", "staff"], true),
        agreedNote: text("When and what they agreed to, as the person told you.", 300),
      },
    },
    run: (ctx, args) =>
      attempt(async () => {
        const customer = args.customerId ? await rowOf(ctx, "customers", args.customerId) : null;
        if (args.customerId && !customer) return refused("No such client in this company.");
        if (args.agreedHow && !args.agreedNote) return refused("Say when and what they agreed to, so the permission on record can be checked.");
        const made = await perform(ctx, "salesInquiries.create", {
          name: args.name as string,
          email: args.email as string | undefined,
          phone: args.phone as string | undefined,
          ...(customer ? { customerId: customer._id } : {}),
          kind: args.kind as (typeof SERVICE_KINDS)[number],
          serviceKey: args.serviceKey as string | undefined,
          inquiry: args.inquiry as string,
          channel: args.channel as (typeof CHANNELS)[number],
          ...(args.agreedHow ? { consent: { source: args.agreedHow as "verbal" | "paper_form" | "staff", note: args.agreedNote as string } } : {}),
          clientKey: onceKey(ctx),
        });
        const { opportunityId } = made;
        return { status: "done", summary: `Added ${String(args.name)} as a lead`, data: { opportunityId, ...(args.agreedHow ? {} : { note: "No permission to message them is on record, so Sales won't write first. Ask whether they agreed." }) }, link: opportunityId ? opportunityLink(opportunityId, String(args.name)) : { href: "/app/agents/sales", label: "Open Sales" } };
      }),
  },
  {
    name: "update_lead",
    label: "Updating the lead",
    description:
      "Change one sales opportunity the way its page does: the service, the details a quote needs (facts by key, as read_sales_opportunity lists what is missing), the address or property, the time the customer chose, its stage, or who has the conversation (take_over: the person writes; hand_back: Sales carries on). Use it to fill what stops a quote or a booking, with what the person or customer said. Closing it needs lostReason; deferring needs deferUntil.",
    kind: "write",
    minimumRole: "office",
    specialist: "sales",
    input: {
      type: "object",
      properties: {
        opportunityId: ID("The opportunity's id."),
        serviceKey: text("A published service's key from list_services.", 60),
        kind: choice("What kind of work.", SERVICE_KINDS, true),
        channel: choice("How to reach them.", CHANNELS, true),
        timing: text("When they would like it, in words.", 300),
        facts: { type: "array", optional: true, maxItems: 20, items: { type: "object", properties: { key: { type: "string", max: 80, description: "Such as bedrooms, bathrooms, area, schedule, access, or answer:<question id>." }, value: { type: "string", max: 300 } } } },
        address: ADDRESS,
        propertyId: ID("One of the client's properties already on file.", true),
        startsAt: text("The visit time the customer chose, YYYY-MM-DDTHH:MM on the company's clock.", 16),
        stage: choice("Move it to this stage. won follows a confirmed booking.", AGENT_STAGES, true),
        lostReason: choice("Why it was lost.", LOST_REASONS, true),
        deferUntil: text("YYYY-MM-DD to check back.", 10),
        note: text("A note kept with the move.", 500),
        conversation: choice("Who writes to them now.", ["take_over", "hand_back"], true),
      },
    },
    run: (ctx, args) =>
      attempt(async () => {
        const row = await rowOf(ctx, "salesOpportunities", args.opportunityId);
        if (!row) return refused("No such opportunity in this company.");
        const opportunityId = row._id;
        const tz = ctx.company.timezone;
        const facts = args.facts ? await factsFrom(ctx, row, args.facts as { key: string; value: string }[], args.serviceKey as string | undefined) : null;
        if (facts && !facts.ok) return refused(facts.why);
        const property = args.propertyId ? await rowOf(ctx, "properties", args.propertyId) : null;
        if (args.propertyId && !property) return refused("No such property in this company.");
        if (args.stage === "closed_lost" && !args.lostReason) return refused(`Ask why it was lost: ${LOST_REASONS.join(", ")}.`);
        if (args.stage === "deferred" && !args.deferUntil) return refused("Ask which day to check back with them.");
        const startsAt = args.startsAt ? localInstant(args.startsAt as string, tz) : null;
        const deferredUntil = args.deferUntil ? atLocalMinute(localDay(args.deferUntil as string, tz), 9 * 60, tz) : undefined;
        const steps = [];
        if (args.conversation === "take_over") steps.push({ words: "you have the conversation", run: async () => void (await perform(ctx, "salesInquiries.takeOver", { opportunityId })) });
        if (facts || args.serviceKey || args.kind || args.channel || args.timing)
          steps.push({ words: "details", run: async () => void (await perform(ctx, "salesInquiries.setDetails", { opportunityId, serviceKey: args.serviceKey as string | undefined, kind: args.kind as (typeof SERVICE_KINDS)[number] | undefined, channel: args.channel as (typeof CHANNELS)[number] | undefined, timingText: args.timing as string | undefined, ...(facts ? { facts: facts.facts } : {}) })) });
        if (property || args.address) steps.push({ words: "the address", run: async () => void (await perform(ctx, "salesInquiries.setProperty", { opportunityId, ...(property ? { propertyId: property._id } : { address: args.address as Address }) })) });
        if (startsAt !== null) steps.push({ words: "the visit time", run: async () => void (await perform(ctx, "salesInquiries.setSlot", { opportunityId, startsAt })) });
        if (args.stage)
          steps.push({
            words: `moved to ${String(args.stage).replace(/_/g, " ")}`,
            run: async () => {
              const moved = await perform(ctx, "salesInquiries.move", { opportunityId, to: args.stage as (typeof AGENT_STAGES)[number], reason: args.lostReason as (typeof LOST_REASONS)[number] | undefined, note: args.note as string | undefined, deferredUntil });
              return moved.ok ? null : moved.blockers.join(" ");
            },
          });
        if (args.conversation === "hand_back") steps.push({ words: "Sales has the conversation again", run: async () => void (await perform(ctx, "salesInquiries.handBack", { opportunityId })) });
        const name = (row.customerId ? await ctx.db.get(row.customerId) : null)?.name ?? "the lead";
        return await each(steps, (done) => ({ status: "done", summary: `Updated ${name}: ${done.join("; ")}`, data: { opportunityId, next: "read_sales_opportunity shows what is still missing." }, link: opportunityLink(opportunityId, name) }));
      }),
  },
  {
    name: "add_cleaner",
    label: "Adding the cleaner",
    description: "Add a cleaner who already works with the company, with the hours they said they can work. Managers and Owners. They start in onboarding with the company's usual checklist, and take visits once what it requires is accepted. It messages nobody. Someone hired through Recruiter is added there.",
    kind: "write",
    minimumRole: "manager",
    input: {
      type: "object",
      properties: {
        name: { type: "string", max: 160 },
        engagement: choice("Ask; never assume.", ["employee", "contractor"]),
        email: text("Their email.", 200),
        phone: text("Their phone.", 40),
        skills: { type: "array", optional: true, maxItems: 20, items: { type: "string", max: 60 } },
        zips: { type: "array", optional: true, maxItems: 100, items: { type: "string", max: 12 }, description: "Postal codes they work in." },
        hours: HOURS,
        differentPersonBecause: text("Only when the person said they aren't the similar person already on record: why.", 300),
      },
    },
    run: (ctx, args) =>
      attempt(async () => {
        const week = weekOf(args.hours);
        if (!week.ok) return refused(week.why);
        const { cleanerId } = await perform(ctx, "workforce.add", {
          person: { name: args.name as string, engagement: args.engagement as "employee" | "contractor", email: args.email as string | undefined, phone: args.phone as string | undefined, skills: args.skills as string[] | undefined, serviceAreas: args.zips as string[] | undefined } as ScreenArgs<"workforce.add">["person"],
          ...(week.windows.length ? { windows: week.windows } : {}),
          notDuplicateBecause: args.differentPersonBecause as string | undefined,
        });
        return { status: "done", summary: `Added ${String(args.name)}, in onboarding`, data: { cleanerId, next: "cleaner_readiness_blockers says what is still needed before they can take visits." }, link: { href: `/app/cleaners/${cleanerId}`, label: `Open ${String(args.name)}` } };
      }),
  },
  {
    name: "set_cleaner_availability",
    label: "Updating their availability",
    description: "Set when a cleaner can work: their weekly hours (hours replaces the whole week, so include the days that stay the same), time away to add, or time away to remove (timeOffId from get_record). Managers and Owners. Visits already accepted don't change: say so if one falls in the time away.",
    kind: "write",
    minimumRole: "manager",
    input: {
      type: "object",
      properties: {
        cleanerId: ID("The cleaner's id."),
        hours: HOURS,
        awayFrom: text("First day away, YYYY-MM-DD, or a time, YYYY-MM-DDTHH:MM.", 16),
        awayUntil: text("Last day away included, YYYY-MM-DD, or a time.", 16),
        awayNote: text("Why, if they said.", 300),
        removeTimeOffId: ID("Time away to take off.", true),
      },
    },
    run: (ctx, args) =>
      attempt(async () => {
        const cleaner = await rowOf(ctx, "cleaners", args.cleanerId);
        if (!cleaner) return refused("No such cleaner in this company.");
        const tz = ctx.company.timezone;
        const steps = [];
        if (args.hours) {
          const week = weekOf(args.hours);
          if (!week.ok) return refused(week.why);
          steps.push({ words: "weekly hours", run: async () => void (await perform(ctx, "availability.setWeek", { cleanerId: cleaner._id, windows: week.windows })) });
        }
        let booked: string[] = [];
        if (args.awayFrom) {
          const from = args.awayFrom as string;
          const until = (args.awayUntil as string | undefined) ?? from;
          const startsAt = from.length === 10 ? localDay(from, tz) : localInstant(from, tz);
          // The last day away is a whole day.
          const endsAt = until.length === 10 ? startOfDate(new Date(Date.UTC(Number(until.slice(0, 4)), Number(until.slice(5, 7)) - 1, Number(until.slice(8, 10)) + 1)).toISOString().slice(0, 10), tz) : localInstant(until, tz);
          const theirs = await ctx.db.query("assignments").withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", ctx.company._id).eq("cleanerId", cleaner._id).eq("status", "accepted").gt("jobStartsAt", startsAt - 24 * 60 * 60_000).lt("jobStartsAt", endsAt)).take(100);
          for (const assignment of theirs) {
            const job = await ctx.db.get(assignment.jobId);
            if (job?.status === "scheduled" && job.startsAt < endsAt && job.endsAt > startsAt) booked = [...booked, job._id];
          }
          steps.push({ words: "time away", run: async () => void (await perform(ctx, "availability.addTimeOff", { cleanerId: cleaner._id, startsAt, endsAt, note: args.awayNote as string | undefined })) });
        }
        if (args.removeTimeOffId) {
          const away = await rowOf(ctx, "timeOff", args.removeTimeOffId);
          if (away?.cleanerId !== cleaner._id) return refused("That time away isn't one of theirs.");
          steps.push({ words: "time away removed", run: async () => void (await perform(ctx, "availability.removeTimeOff", { timeOffId: away!._id })) });
        }
        return await each(steps, (done) => ({ status: "done", summary: `Updated ${cleaner.name}: ${done.join("; ")}`, data: { cleanerId: cleaner._id, ...(booked.length ? { stillOnVisits: booked, note: "They are still on these visits. Ask whether to take them off: change_visit_crew does it." } : {}) }, link: { href: `/app/cleaners/${cleaner._id}`, label: `Open ${cleaner.name}` } }));
      }),
  },
  {
    name: "update_task",
    label: "Updating the task",
    description: "Finish a task (done, with what came of it), cancel it (with why), or set its next step and day. It changes the task only: it doesn't do the work the task is about.",
    kind: "write",
    minimumRole: "office",
    input: { type: "object", properties: { taskId: ID("The task's id."), change: choice("What to do with it.", ["done", "cancel", "next_step"]), words: { type: "string", max: 1000, description: "What came of it, why it is cancelled, or the next step." }, due: text("For next_step: YYYY-MM-DD or YYYY-MM-DDTHH:MM.", 16) } },
    run: (ctx, args) =>
      attempt(async () => {
        const task = await rowOf(ctx, "tasks", args.taskId);
        if (!task) return refused("No such task in this company.");
        const words = args.words as string;
        if (args.change === "done") await perform(ctx, "tasks.complete", { taskId: task._id, outcome: words });
        else if (args.change === "cancel") await perform(ctx, "tasks.cancel", { taskId: task._id, reason: words });
        else {
          if (!args.due) return refused("Give the day the next step is due.");
          await perform(ctx, "tasks.setNextAction", { taskId: task._id, nextAction: words, dueAt: localInstant(args.due as string, ctx.company.timezone) });
        }
        return { status: "done", summary: `${args.change === "done" ? "Finished" : args.change === "cancel" ? "Cancelled" : "Updated"} "${task.title}"`, data: { taskId: task._id }, record: { kind: "task", id: task._id } };
      }),
  },
  {
    name: "update_care_request",
    label: "Updating the request",
    description: "Change where a client's care request stands: resolved (what was done), closed (why), reopened (why), a note for the team, or who answers it (take_over: the person; hand_back: Care). Ids come from list_care_requests. It messages nobody: a reply to the client goes through send_customer_message.",
    kind: "write",
    minimumRole: "office",
    specialist: "customer-care",
    input: { type: "object", properties: { requestId: ID("The request's id."), change: choice("What to do with it.", ["resolve", "close", "reopen", "note", "take_over", "hand_back"]), words: text("What was done, why, or the note. Required except for take_over and hand_back.", 1000) } },
    run: (ctx, args) =>
      attempt(async () => {
        const request = await rowOf(ctx, "careRequests", args.requestId);
        if (!request) return refused("No such request in this company.");
        const requestId = request._id;
        const words = args.words as string | undefined;
        if (!words && args.change !== "take_over" && args.change !== "hand_back") return refused("Say what was done, or why, in a sentence: it is kept with the request.");
        if (args.change === "resolve") await perform(ctx, "clientCare.resolve", { requestId, note: words! });
        else if (args.change === "close") await perform(ctx, "clientCare.close", { requestId, reason: words! });
        else if (args.change === "reopen") await perform(ctx, "clientCare.reopen", { requestId, reason: words! });
        else if (args.change === "note") await perform(ctx, "clientCare.note", { requestId, body: words! });
        else if (args.change === "take_over") await perform(ctx, "clientCare.takeOver", { requestId });
        else await perform(ctx, "clientCare.handBack", { requestId });
        const said = { resolve: "Marked it resolved", close: "Closed it", reopen: "Reopened it", note: "Added the note", take_over: "You have it now", hand_back: "Care has it again" }[args.change as "resolve"];
        return { status: "done", summary: said, data: { requestId }, link: { href: "/app/agents/customer-care/requests", label: "Open Care's requests" } };
      }),
  },
];

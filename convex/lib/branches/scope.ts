/**
 * The company's records as someone limited to some branches or sites has them (docs/commercial/06-branches.md).
 *
 * The company builders (convex/lib/builders.ts) give a limited person's functions this database instead of the whole one, so
 * the limit holds in every function that exists and every one added later, whatever screen or script calls it. A person with
 * no limit never passes through here.
 *
 *   A read     leaves out what isn't theirs, as if it were not there. What rules.ts can't place is left out too.
 *   A write    reads everything, because a check for a double booking or a repeat must see the whole company. It is refused
 *              when anything it was asked about isn't theirs, and when it would change another branch or the whole company.
 *
 * The Owner's "show one branch" is the same filter without the limit: it leaves out only what belongs to another branch.
 */
import type { Doc, Id, TableNames } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { notFound, userError } from "../errors";
import { addressBook } from "./address";
import { BY, COMPANY_WHEN_UNLINKED, CUSTOM, HIDDEN, HIDDEN_WHOLE, OWN, READABLE, WHOLE, WITHIN } from "./rules";

type Db = QueryCtx["db"];
type AnyDoc = Record<string, unknown> & { _id: string; companyId?: string };
export type MemberScope = NonNullable<Doc<"members">["scope"]>;

export const OUTSIDE_WORDS = "That belongs to a branch or site your access doesn't include. Ask the Owner if you need it.";
export const WHOLE_WORDS = "This is for the whole company, and your access is for some of its branches or sites. Ask the Owner or a Manager for the whole company.";

type Kind = "by" | "within" | "own" | "custom" | "readable" | "whole" | "hidden" | "hidden_whole" | "open";
const KINDS = new Map<string, Kind>([
  ...Object.keys(BY).map((table) => [table, "by"] as const),
  ...Object.keys(WITHIN).map((table) => [table, "within"] as const),
  ...Object.keys(OWN).map((table) => [table, "own"] as const),
  ...CUSTOM.map((table) => [table, "custom"] as const),
  ...READABLE.map((table) => [table, "readable"] as const),
  ...WHOLE.map((table) => [table, "whole"] as const),
  ...HIDDEN.map((table) => [table, "hidden"] as const),
  ...HIDDEN_WHOLE.map((table) => [table, "hidden_whole"] as const),
]);
export const kindOf = (table: string): Kind | undefined => KINDS.get(table);
/** Every table that can place a record: the ones worth following a link to. */
const PLACED = [...KINDS].filter(([, kind]) => kind === "by" || kind === "within" || kind === "custom" || kind === "own").map(([table]) => table);
const REST = [...KINDS].filter(([, kind]) => kind !== "by" && kind !== "within" && kind !== "custom" && kind !== "own").map(([table]) => table);

// ── Which table an id is from ──────────────────────────────────────────────────────────────────────

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
/** The test backend's ids: a long number, then the table's name. */
const TEST_ID = /^(?=.{28,})\d+[a-zA-Z]\w*$/;
/** The table number an id starts with. Only a hint for where to look first: normalizeId always confirms it. */
function tableHint(id: string): string {
  if (TEST_ID.test(id)) return id.replace(/^\d+/, "");
  let bits = 0;
  let held = 0;
  let number = 0;
  let shift = 0;
  for (const char of id) {
    held = (held << 5) | ALPHABET.indexOf(char);
    bits += 5;
    if (bits < 8) continue;
    bits -= 8;
    const byte = (held >> bits) & 0xff;
    held &= (1 << bits) - 1;
    number += (byte & 0x7f) * 2 ** shift;
    shift += 7;
    if (!(byte & 0x80)) return String(number);
    if (shift > 28) break;
  }
  return id.slice(0, 4);
}
const LOOKS_LIKE_ID = { test: (value: string) => /^[0-9a-hjkmnp-tv-z]{28,40}$/.test(value) || TEST_ID.test(value) };
/** Table numbers don't change while a deployment runs, so what was found once is tried first. */
const seen = new Map<string, string>();

export function tableOfId(db: Pick<Db, "normalizeId">, id: unknown): string | null {
  if (typeof id !== "string" || !LOOKS_LIKE_ID.test(id)) return null;
  const hint = tableHint(id);
  const known = seen.get(hint);
  if (known && db.normalizeId(known as TableNames, id)) return known;
  for (const table of [...PLACED, ...REST, "companies"])
    if (db.normalizeId(table as TableNames, id)) {
      seen.set(hint, table);
      return table;
    }
  return null;
}

/** Every string inside a value that could be an id, however deep. Bounded, so a large argument can't be used to slow it. */
export function idsWithin(value: unknown, out: string[] = [], depth = 0): string[] {
  if (out.length >= 2_000 || depth > 8) return out;
  if (typeof value === "string") {
    if (LOOKS_LIKE_ID.test(value)) out.push(value);
  } else if (Array.isArray(value)) for (const row of value) idsWithin(row, out, depth + 1);
  else if (value && typeof value === "object" && !(value instanceof ArrayBuffer)) for (const row of Object.values(value)) idsWithin(row, out, depth + 1);
  return out;
}

// ── What someone reaches ───────────────────────────────────────────────────────────────────────────

/** Stands for the main branch in a company that has made no branches yet. */
const MAIN = "main";

export class Reach {
  private readonly answers = new Map<string, Promise<boolean>>();
  private readonly docs = new Map<string, Promise<AnyDoc | null>>();
  private main: Promise<string> | null = null;
  private people: Promise<Set<string>> | null = null;
  private book: Promise<Map<string, string[]>> | null = null;

  constructor(
    readonly db: Db,
    readonly companyId: Id<"companies">,
    readonly memberId: Id<"members">,
    readonly branches: ReadonlySet<string>,
    readonly sites: ReadonlySet<string>,
    /** "limit": a person's access. "view": a person with wider access looking at one branch. */
    readonly mode: "limit" | "view",
  ) {}

  private load(id: string): Promise<AnyDoc | null> {
    let found = this.docs.get(id);
    if (!found) {
      found = this.db.get(id as Id<"customers">) as unknown as Promise<AnyDoc | null>;
      this.docs.set(id, found);
    }
    return found;
  }

  /** The branch that records with none of their own belong to. */
  mainBranch(): Promise<string> {
    this.main ??= this.db
      .query("branches")
      .withIndex("by_company", (q) => q.eq("companyId", this.companyId))
      .take(100)
      .then((rows) => rows.find((row) => row.main)?._id ?? MAIN);
    return this.main;
  }

  private async branchOfSite(site: Doc<"properties">): Promise<string> {
    if (site.branchId) return site.branchId;
    const customer = (await this.load(site.customerId)) as unknown as Doc<"customers"> | null;
    return customer?.branchId ?? (await this.mainBranch());
  }

  private async site(site: Doc<"properties">): Promise<boolean> {
    return this.sites.has(site._id) || this.branches.has(await this.branchOfSite(site));
  }

  /** A client is in its own branch and in every branch it has a site in. */
  private async customer(customer: Doc<"customers">): Promise<boolean> {
    if (customer.branchId && this.branches.has(customer.branchId)) return true;
    const sites = await this.db
      .query("properties")
      .withIndex("by_company_customer", (q) => q.eq("companyId", this.companyId).eq("customerId", customer._id))
      .take(300);
    for (const site of sites) if (await this.site(site)) return true;
    return !customer.branchId && sites.length === 0 && this.branches.has(await this.mainBranch());
  }

  /** The branches whose cleaners someone sees: their own, and the ones their sites are in. */
  private cleanerBranches(): Promise<Set<string>> {
    this.people ??= (async () => {
      const out = new Set(this.branches);
      for (const id of this.sites) {
        const site = (await this.load(id)) as unknown as Doc<"properties"> | null;
        if (site?.companyId === this.companyId) out.add(await this.branchOfSite(site));
      }
      return out;
    })();
    return this.people;
  }

  private async cleaner(cleaner: Doc<"cleaners">): Promise<boolean> {
    const mine = await this.cleanerBranches();
    return (cleaner.branchIds?.length ? cleaner.branchIds : [await this.mainBranch()]).some((id) => mine.has(id));
  }

  private async custom(table: (typeof CUSTOM)[number], doc: AnyDoc): Promise<boolean | null> {
    if (table === "properties") return this.site(doc as unknown as Doc<"properties">);
    if (table === "customers") return this.customer(doc as unknown as Doc<"customers">);
    if (table === "cleaners") return this.cleaner(doc as unknown as Doc<"cleaners">);
    if (table === "agreements") {
      const links = await this.db
        .query("agreementLinks")
        .withIndex("by_company_agreement", (q) => q.eq("companyId", this.companyId).eq("agreementId", doc._id as Id<"agreements">))
        .take(50);
      return this.any(links.map((link) => link.recordId));
    }
    if (table === "crews") {
      const crew = doc as unknown as Doc<"crews">;
      if (crew.jobId) return this.any([crew.jobId]);
      const members = await this.db
        .query("crewMemberships")
        .withIndex("by_company_crew", (q) => q.eq("companyId", this.companyId).eq("crewId", crew._id))
        .take(100);
      return this.any(members.map((row) => row.cleanerId));
    }
    // A text conversation belongs to whoever has the number: a client, a client's contact or a cleaner.
    this.book ??= addressBook(this.db, this.companyId);
    return this.any((await this.book).get((doc as unknown as Doc<"smsConversations">).address) ?? []);
  }

  /** Whether any of these records is theirs. Null when none of them says where it belongs. */
  private async any(ids: readonly unknown[]): Promise<boolean | null> {
    let placed = false;
    for (const id of ids) {
      const table = tableOfId(this.db, id);
      if (!table || !PLACED.includes(table)) continue;
      const doc = await this.load(id as string);
      if (!doc || doc.companyId !== this.companyId) continue;
      placed = true;
      if (await this.sees(table, doc)) return true;
    }
    return placed ? false : null;
  }

  sees(table: string, doc: AnyDoc): Promise<boolean> {
    const known = this.answers.get(doc._id);
    if (known) return known;
    const answer = this.work(table, doc);
    this.answers.set(doc._id, answer);
    return answer;
  }

  private async work(table: string, doc: AnyDoc): Promise<boolean> {
    const kind = KINDS.get(table);
    const limit = this.mode === "limit";
    // Not one company's record at all (the staff's, the platform's): the function itself decides, as before.
    if (!("companyId" in doc) && kind === undefined) return true;
    // Another company's: the function's own check answers "Not found.".
    if (doc.companyId !== this.companyId) return true;
    if (table === "branches") return !limit || this.branches.has(doc._id);
    switch (kind) {
      case "readable":
      case "whole":
        return true;
      case "own":
        return !limit || doc[OWN[table as keyof typeof OWN]] === this.memberId;
      case "by": {
        for (const field of BY[table as keyof typeof BY] as readonly string[]) {
          const answer = doc[field] ? await this.any([doc[field]]) : null;
          if (answer !== null) return answer;
        }
        // Their own calendar entry, whatever it is about.
        if (table === "calendarEvents" && (doc.memberIds as string[]).includes(this.memberId)) return true;
        return !limit || COMPANY_WHEN_UNLINKED.has(table);
      }
      case "within":
        return (await this.any((WITHIN[table as keyof typeof WITHIN] as readonly string[]).flatMap((field) => idsWithin(doc[field])))) ?? !limit;
      case "custom":
        return (await this.custom(table as (typeof CUSTOM)[number], doc)) ?? !limit;
      default:
        return !limit;
    }
  }

  /** Refuses when a function was asked about anything that isn't theirs, however deep in its arguments the id is. */
  async checkArgs(args: unknown): Promise<void> {
    for (const id of idsWithin(args)) {
      const table = tableOfId(this.db, id);
      if (!table || table === "companies") continue;
      const doc = await this.load(id);
      if (doc?.companyId === this.companyId && !(await this.sees(table, doc))) notFound();
    }
  }
}

// ── The databases ──────────────────────────────────────────────────────────────────────────────────

/** The most records one filtered read looks through to fill a page: past it, the answer is what was found. */
const MOST = 8_000;

function wrapChain<T extends object>(target: T, table: string, reach: Reach): T {
  const theirs = (doc: unknown) => reach.sees(table, doc as AnyDoc);
  async function* walk() {
    let read = 0;
    for await (const doc of target as unknown as AsyncIterable<unknown>) {
      if (await theirs(doc)) yield doc;
      if (++read >= MOST) return;
    }
  }
  const take = async (count: number) => {
    const out: unknown[] = [];
    if (count <= 0) return out;
    for await (const doc of walk()) {
      out.push(doc);
      if (out.length >= count) break;
    }
    return out;
  };
  const keep = async (rows: unknown[]) => {
    const out: unknown[] = [];
    for (const row of rows) if (await theirs(row)) out.push(row);
    return out;
  };
  return new Proxy(target, {
    get(inner, prop) {
      if (prop === Symbol.asyncIterator) return walk;
      const value = Reflect.get(inner, prop, inner);
      if (typeof value !== "function") return value;
      if (prop === "take") return take;
      if (prop === "first") return async () => (await take(1))[0] ?? null;
      if (prop === "collect") return async () => keep((await (inner as { collect: () => Promise<unknown[]> }).collect()) ?? []);
      if (prop === "unique")
        return async () => {
          const doc = await (inner as { unique: () => Promise<unknown> }).unique();
          return doc && (await theirs(doc)) ? doc : null;
        };
      if (prop === "paginate")
        return async (options: unknown) => {
          const page = await (inner as { paginate: (o: unknown) => Promise<{ page: unknown[] }> }).paginate(options);
          return { ...page, page: await keep(page.page) };
        };
      return (...args: unknown[]) => {
        const out = (value as (...a: unknown[]) => unknown).apply(inner, args);
        // A new way to end a query, which this file doesn't know yet, must not give more than the ways it does.
        if (out && typeof (out as Promise<unknown>).then === "function") throw new Error(`A limited read can't use .${String(prop)}() (convex/lib/branches/scope.ts).`);
        return out && typeof out === "object" ? wrapChain(out as object, table, reach) : out;
      };
    },
  });
}

/** What a limited person's read sees. */
export function readingDb<D extends Db>(db: D, reach: Reach): D {
  return new Proxy(db, {
    get(inner, prop) {
      const value = Reflect.get(inner, prop, inner);
      if (prop === "get")
        return async (...args: unknown[]) => {
          const doc = (await (value as (...a: unknown[]) => Promise<unknown>).apply(inner, args)) as AnyDoc | null;
          if (!doc) return doc;
          // db.get(id) or db.get(table, id).
          const table = args.length > 1 ? (args[0] as string) : tableOfId(inner, args[0]);
          return (await reach.sees(table ?? "", doc)) ? doc : null;
        };
      if (prop === "query") return (table: string) => (KINDS.has(table) ? wrapChain((value as (t: string) => object).call(inner, table), table, reach) : (value as (t: string) => object).call(inner, table));
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(inner) : value;
    },
  });
}

/** What a limited person's change may write. It reads the whole company, so every check in it stays true. */
export function writingDb(db: MutationCtx["db"], reach: Reach): MutationCtx["db"] {
  const first = [...reach.branches][0] as Id<"branches"> | undefined;
  const checkWrite = async (id: string, table: string | null) => {
    const kind = table ? KINDS.get(table) : undefined;
    if (table === "companies" || kind === "whole" || kind === "hidden_whole") throw userError(WHOLE_WORDS, "not_allowed");
    // What the company keeps for itself (its log, its totals) is written by the way and is no one's branch.
    if (kind !== "by" && kind !== "custom") return;
    const doc = (await reach.db.get(id as Id<"customers">)) as unknown as AnyDoc | null;
    if (doc && !(await reach.sees(table!, doc))) throw userError(OUTSIDE_WORDS, "not_allowed");
  };
  return new Proxy(db, {
    get(inner, prop) {
      const value = Reflect.get(inner, prop, inner);
      if (prop === "insert")
        return async (table: string, doc: Record<string, unknown>) => {
          const kind = KINDS.get(table);
          if (kind === "whole" || kind === "hidden_whole") throw userError(WHOLE_WORDS, "not_allowed");
          let row = doc;
          // What a limited person adds is in their branch, or they would lose sight of it at once.
          if ((table === "customers" || table === "cleaners" || table === "properties") && !row.branchId && !row.branchIds) {
            const theirs = table === "properties" && (await reach.db.get(row.customerId as Id<"customers">).then((client) => client?.branchId && reach.branches.has(client.branchId)));
            if (!first) throw userError("Your access is for certain sites, so the Owner or a Manager adds this.", "not_allowed");
            if (!theirs) row = table === "cleaners" ? { ...row, branchIds: [first] } : { ...row, branchId: first };
          }
          return (value as (t: string, d: unknown) => unknown).call(inner, table, row);
        };
      if (prop === "patch" || prop === "replace" || prop === "delete")
        return async (...args: unknown[]) => {
          const named = args.length === (prop === "delete" ? 2 : 3);
          const id = (named ? args[1] : args[0]) as string;
          await checkWrite(id, named ? (args[0] as string) : tableOfId(inner, id));
          return (value as (...a: unknown[]) => unknown).apply(inner, args);
        };
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(inner) : value;
    },
  });
}

/** For a person with no limit who is looking at one branch: what they add goes there. Everything else is as it was. */
export async function placingDb(db: MutationCtx["db"], companyId: Id<"companies">, viewBranchId: Id<"branches">): Promise<MutationCtx["db"]> {
  const branch = await db.get(viewBranchId);
  if (!branch || branch.companyId !== companyId || branch.status !== "active") return db;
  return new Proxy(db, {
    get(inner, prop) {
      const value = Reflect.get(inner, prop, inner);
      if (prop !== "insert") return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(inner) : value;
      return (table: string, doc: Record<string, unknown>) => {
        const placed = table === "cleaners" && !doc.branchIds ? { ...doc, branchIds: [branch._id] } : (table === "customers" || table === "properties") && !doc.branchId ? { ...doc, branchId: branch._id } : doc;
        return (value as (t: string, d: unknown) => unknown).call(inner, table, placed);
      };
    },
  });
}

/** Someone's limit, or null when they have none. An empty limit reaches nothing. */
export function reachOf(db: Db, member: Doc<"members">): Reach | null {
  return member.scope ? new Reach(db, member.companyId, member._id, new Set(member.scope.branchIds), new Set(member.scope.propertyIds), "limit") : null;
}

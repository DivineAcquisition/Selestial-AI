/**
 * What a presenter reset removes when it empties a retired demo company (convex/presenter.ts purge), and in what order.
 *
 * Most of a company's rows sit in tables with an index that starts with companyId, and are removed table by table.
 * A few company-owned tables have no such index: their rows hang off a parent row (a portal link's codes, a
 * connection's credentials, a migration's rows). Before this plan they were left behind as orphans that named a
 * deleted company (docs/presenter/00-architecture.md, "Not covered"). Now each is removed with its parent, through
 * the index on its reference to the parent, before the parent itself is deleted.
 *
 * Tables that hold a companyId but have neither (short-lived sign-in handshakes, staff records) are listed in
 * LEFT_IN_PLACE with the reason; convex/presenterPurge.test.ts fails when a new company table fits none of the three.
 */

type Validator = { kind: string; tableName?: string; fields?: Record<string, Validator>; value?: Validator; isOptional?: string };
type Index = { indexDescriptor: string; fields: string[] };
export type SchemaTable = { validator: Validator; " indexes": () => Index[] };

export type ChildTable = { table: string; index: string; field: string };

/**
 * Company-owned tables a demo company can never write to, or whose rows expire by themselves, so nothing of a
 * retired run is ever read from them. Each says why.
 */
export const LEFT_IN_PLACE: Readonly<Record<string, string>> = {
  oauthStates: "A sign-in handshake with an outside provider. The demo reaches no provider (the network firewall), and every state expires within minutes.",
  googleOAuthStates: "As oauthStates: Google is never reached from the demo.",
  quickbooksStates: "As oauthStates: QuickBooks is never reached from the demo.",
  connectorStates: "As oauthStates: connectors are never reached from the demo.",
  squareOAuthStates: "As oauthStates: Square is never reached from the demo.",
  highlevelLocationChoices: "A HighLevel install hand-off, which needs HighLevel to call in. Never happens on the demo; each choice expires.",
  billingWebhooks: "Written only when Stripe calls in. Billing on the demo is simulated, so Stripe never calls it.",
  lockdownCompanies: "Staff-only incident records. No presenter function writes them.",
  aiBudgetPeriods: "The ledger of paid AI calls. The demo's answers are prepared ones and it reaches no provider, so nothing is ever set aside.",
  aiSpendAttempts: "As aiBudgetPeriods: no paid AI call is ever sent from the demo.",
  aiBudgetDenials: "As aiBudgetPeriods: nothing asks, so nothing is refused.",
  aiBudgetIncidents: "As aiBudgetPeriods: notices to Selestial staff about paid AI, which the demo never uses.",
  supportNotes: "Written by Selestial staff on a support request. No presenter function writes them.",
};

/** The id-referenced table of an index's first field, or null when it is not a reference. */
function parentOf(table: SchemaTable, index: Index): string | null {
  const field = table.validator.fields?.[index.fields[0]];
  return field?.kind === "id" && field.tableName ? field.tableName : null;
}

export function hasCompanyIdField(table: SchemaTable): boolean {
  return Boolean(table.validator.fields?.companyId);
}

/**
 * For each parent table, the child tables removed with each of its rows. A child is a company-owned table (it has a
 * companyId field) without a companyId index, reached through an index whose first field references a table that
 * is itself emptied by companyId. `extra` adds children declared elsewhere (the company deletion plan's, such as a
 * connection's sealed secrets, which hold no companyId at all).
 */
export function childTables(tables: Record<string, SchemaTable>, companyTables: readonly string[], extra: readonly (ChildTable & { parent: string })[] = []): Record<string, ChildTable[]> {
  const emptied = new Set(companyTables);
  const out: Record<string, ChildTable[]> = {};
  const add = (parent: string, child: ChildTable) => {
    const list = (out[parent] ??= []);
    if (!list.some((row) => row.table === child.table)) list.push(child);
  };
  for (const [name, table] of Object.entries(tables)) {
    if (emptied.has(name) || name in LEFT_IN_PLACE || !hasCompanyIdField(table)) continue;
    for (const index of table[" indexes"]()) {
      const parent = parentOf(table, index);
      if (parent && emptied.has(parent)) {
        add(parent, { table: name, index: index.indexDescriptor, field: index.fields[0] });
        break;
      }
    }
  }
  for (const row of extra) if (emptied.has(row.parent)) add(row.parent, { table: row.table, index: row.index, field: row.field });
  return out;
}

/** Company-owned tables that the purge would leave behind: neither emptied, nor a child, nor explained. */
export function uncoveredTables(tables: Record<string, SchemaTable>, companyTables: readonly string[], children: Record<string, ChildTable[]>): string[] {
  const emptied = new Set(companyTables);
  const asChild = new Set(Object.values(children).flatMap((list) => list.map((row) => row.table)));
  return Object.entries(tables)
    .filter(([name, table]) => name !== "companies" && name !== "presenterRuns" && hasCompanyIdField(table) && !emptied.has(name) && !asChild.has(name) && !(name in LEFT_IN_PLACE))
    .map(([name]) => name)
    .sort();
}

/**
 * A cleaner's earnings statement, opened from their private link (convex/lib/finance/statementLinks.ts).
 * It shows that cleaner's own completed jobs for the last 90 days: how each job's pay was worked out,
 * the hours, adjustments and their reasons, tips, and what has been approved and paid. Nothing about
 * other cleaners, and nothing about customers beyond the service, day and town of each job.
 *
 * The calculation is shared with the signed-in cleaner's My Work (convex/lib/finance/statement.ts).
 */
import { statementQuery } from "./lib/builders";
import { cleanerStatement } from "./lib/finance/statement";
import { STATEMENT_DAYS } from "./lib/finance/statementLinks";
import { localDateKey } from "./lib/finance/settings";

const DAY = 86_400_000;

export const view = statementQuery({
  args: {},
  handler: async (ctx) => {
    if (!ctx.statement) return null;
    const { cleaner, company, link } = ctx.statement;
    const now = Date.now();
    const statement = await cleanerStatement(ctx, company, cleaner, now - STATEMENT_DAYS * DAY, now);
    const { jobs, payments, totals, ...head } = statement;
    return { ...head, validUntil: localDateKey(link.expiresAt, company.timezone), jobs, payments, totals };
  },
});

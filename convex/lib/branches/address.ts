/** Whose text number is whose, read once for a request, for placing conversations in a branch (./scope.ts). */
import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { normalAddress } from "../compliance/recipients";
import { CLEANER_STATUSES } from "../statuses";

/** The newest clients, contacts and cleaners looked through. A number past them is a stranger's, so it stays with the company. */
const MOST = 2_000;

export async function addressBook(db: QueryCtx["db"], companyId: Id<"companies">): Promise<Map<string, string[]>> {
  const book = new Map<string, string[]>();
  const add = (phone: string | undefined, id: string) => {
    const key = normalAddress("sms", phone);
    if (key) book.set(key, [...(book.get(key) ?? []), id]);
  };
  for (const status of ["active", "archived"] as const)
    for (const row of await db
      .query("customers")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .order("desc")
      .take(MOST))
      add(row.phone, row._id);
  for (const row of await db
    .query("clientContacts")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId))
    .take(MOST))
    if (row.status === "active") add(row.phone, row.customerId);
  for (const status of CLEANER_STATUSES)
    for (const row of await db
      .query("cleaners")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .take(MOST))
      add(row.phone, row._id);
  return book;
}

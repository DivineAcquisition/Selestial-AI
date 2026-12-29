/**
 * What a list or a card says about an agreement besides its own row: what it costs, how many answers are missing, and whose turn
 * it is for the person asking. Shared by the Agreements pages and a client's papers, so both say the same.
 */
import type { Doc } from "../../_generated/dataModel";
import type { Role } from "../roles";
import { can, mayDraft, mayRead } from "./access";
import { DOC_TYPE_BY_KEY } from "./catalog";
import { missingRequired } from "./compose";
import { standingOf } from "./standing";
import { kitOf } from "./store";

type Request = Doc<"agreementSignatureRequests">;

/** How many answers it still needs. Only something being written or read has any: an uploaded one has its own words. */
export function missingFor(row: Doc<"agreements">): number {
  if (row.workflow !== "draft" && row.workflow !== "needs_review") return 0;
  const type = DOC_TYPE_BY_KEY.get(row.docType);
  if (!type || row.origin === "upload") return 0;
  return missingRequired(type, row.terms, kitOf(row)).filter((key) => !row.skipped.includes(key)).length;
}

/** Whose turn it is on one row, for the person asking. `request` is the signature request now open on it, if there is one. */
export const standingFor = (role: Role, row: Doc<"agreements">, today: string, request: Pick<Request, "signers"> | undefined) =>
  standingOf(row, { today, answers: missingFor(row), signers: request?.signers, may: (capability) => (capability === "draft" ? mayDraft(role, row.access) : can(role, capability) && mayRead(role, row.access) && (row.access !== "restricted" || role === "owner")) });

/** What it costs and how often, as the answers have it. Null where nobody has said. */
export function money(row: Pick<Doc<"agreements">, "terms">) {
  const { pricePerVisitCents, monthlyTotalCents, fixedMonthlyFee, frequency } = row.terms;
  return {
    visitCents: typeof pricePerVisitCents === "number" ? pricePerVisitCents : null,
    monthCents: typeof monthlyTotalCents === "number" && monthlyTotalCents > 0 ? monthlyTotalCents : null,
    fixedFee: typeof fixedMonthlyFee === "string" ? fixedMonthlyFee : null,
    frequency: typeof frequency === "string" ? frequency : null,
  };
}

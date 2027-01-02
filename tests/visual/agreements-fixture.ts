/**
 * The Agreements pages, as the test backend answered them (tests/fixtures/agreementScreens.json, written by
 * convex/agreementScreens.test.ts with AGREEMENT_SCREENS_OUT). `who` picks whose agreement is open, `?role=office` answers as
 * someone who can write one and not approve it, `?agreements=none` is a company that has none yet.
 */
import records from "../fixtures/agreementScreens.json";

type Args = Record<string, string & number & boolean>;
// The records are read by name, in the shapes the pages ask for; the pages' own types are checked where they ask.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const all = records as any;
export const agreementIds = all.ids as Record<string, string>;
export const agreementTemplates = all.templates as { homes: string; evenings: string };
const named = (id: string) => Object.keys(agreementIds).find((name) => agreementIds[name] === id) ?? "";

/** The same question gets the same answer, as a live query does: a page that reads it doesn't draw itself again for nothing. */
const kept = <T>(ask: (args: Args) => T) => {
  const seen = new Map<string, T>();
  return (args: Args) => {
    const key = JSON.stringify(args);
    if (!seen.has(key)) seen.set(key, ask(args));
    return seen.get(key)!;
  };
};

const NONE = { total: 0, archived: 0, you: { count: 0, items: [] }, them: { count: 0, items: [] }, signed: { count: 0, items: [] } };

export function agreementAnswers(role: string, params: URLSearchParams): Record<string, unknown> {
  const as = role === "office" ? { ...all, ...all.office, detail: { ...all.detail, ...all.office.detail } } : all;
  const none = params.get("agreements") === "none";
  const clear = params.get("agreements") === "clear";
  const lists = { rows: [], total: 0, offset: 0, limit: 20, nextOffset: null, capped: false };
  return {
    "companyAgreements:catalog": none ? { ...as.catalog, templates: [] } : as.catalog,
    "companyAgreements:overview": none ? { ...as.overview, ...NONE } : clear ? { ...as.overview, you: NONE.you } : as.overview,
    "companyAgreements:list": kept((args) => {
      if (none) return lists;
      const found = args.archived ? all.lists.archive : all.lists[args.view ?? "all"];
      const words = String(args.search ?? "").toLowerCase();
      const rows = words ? found.rows.filter((row: unknown) => JSON.stringify(row).toLowerCase().includes(words)) : found.rows;
      return { ...found, rows, total: rows.length };
    }),
    "companyAgreements:get": kept((args) => {
      const detail = as.detail[named(args.agreementId)];
      if (!args.version || args.version === detail.currentVersion) return detail;
      return { ...detail, isCurrent: false, version: { ...detail.version, version: args.version, hash: `${detail.version.hash}-earlier`, createdAt: detail.versions.find((row: { version: number }) => row.version === args.version)?.createdAt ?? detail.version.createdAt } };
    }),
    "companyAgreements:activity": (args: Args) => as.activity[named(args.agreementId)] ?? all.activity[named(args.agreementId)],
    "companyAgreements:compare": kept((args) => ({ ...all.compare, from: args.from, to: args.to })),
    "agreementSigning:blockers": (args: Args) => as.blockers[named(args.agreementId)] ?? all.blockers[named(args.agreementId)],
    "agreementTemplates:get": (args: Args) => all.template[args.templateId],
    "customers:list": all.customers,
    "customers:get": all.priyaRecord,
    "cleaners:list": all.cleaners,
    "clientDocuments:documents": all.clientPapers,
    "agreementFiles:status": params.get("file") ? { name: "signed-agreement.pdf", contentType: "application/pdf", size: 184_000, ready: params.get("file") !== "refused", extraction: params.get("file") === "refused" ? { state: "rejected", note: "This looks like a program, not a document." } : { state: "read", note: null }, suggestion: { classification: "agreement", docType: "recurring_residential", supportingKind: null, reasons: ["It names a regular cleaning service and a price for each visit."] } } : null,
  };
}

/** The signing page a client opens from their email. */
export function signingAnswer(params: URLSearchParams) {
  const detail = all.detail.hannah;
  const state = params.get("sign") ?? "open";
  const base = { company: "Harbor Clean Co.", title: detail.title, state, version: detail.version.version, hash: detail.version.hash, markdown: detail.version.markdown, signer: { name: "Hannah Morales" }, others: [{ name: "Rae Owner", signed: true }], consent: "I have read this agreement, I agree to its terms, and I intend my typed name below to be my electronic signature. I agree to sign electronically." };
  return state === "signed" ? { ...base, signature: { typedName: "Hannah Morales", at: Date.UTC(2026, 11, 14, 15, 0) } } : base;
}

/** What each press gets back, where the page needs an answer to go on. Nothing is saved, sent or changed. */
export const agreementCalls: Record<string, unknown> = {
  "agreementFiles:uploadUrl": () => `${window.location.origin}/upload-here`,
  "agreementFiles:register": () => "file_visual",
  "agreementFiles:finalize": () => ({ agreementId: agreementIds.priya }),
  "agreementFiles:downloadUrl": () => ({ url: "about:blank", name: "signed-agreement.pdf", contentType: "application/pdf" }),
  "agreementTemplates:create": () => agreementTemplates.evenings,
  "companyAgreements:create": () => agreementIds.priya,
  "companyAgreements:amend": () => agreementIds.priya,
  "companyAgreements:answer": () => ({ ok: true, reopened: false }),
  "companyAgreements:approveVersion": () => ({ complete: true }),
  "companyAgreements:exportVersion": () => ({ title: all.detail.marcus.title, markdown: all.detail.marcus.version.markdown, footer: "Version 3", version: 3, signatures: [{ name: "Rae Owner", typedName: "Rae Owner", at: Date.UTC(2026, 11, 10, 15, 0) }] }),
  "chat:send": () => ({ conversationId: "conversation_visual" }),
};

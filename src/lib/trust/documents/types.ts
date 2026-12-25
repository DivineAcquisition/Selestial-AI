/**
 * The shape every public document is written in. Text only: no HTML. A paragraph may contain links
 * written as [label](/path) or [label](mailto:address); the page turns those into links and nothing else.
 */
import type { DocumentKind } from "../../../../convex/lib/trust/documents";

export type Block = { p: string } | { list: string[] } | { note: string } | { table: { head: string[]; rows: string[][] } };

export type Section = { id: string; heading: string; blocks: Block[] };

export type DocumentText = {
  /** Matches an id in convex/lib/trust/documents.ts. */
  versionId: string;
  kind: DocumentKind;
  /** One or two sentences under the title. */
  lead: string;
  sections: Section[];
};

/**
 * The operator named in every version before December 22, 2026, and again since December 24. Published texts never
 * change: acceptances point at them.
 */
export const FORMER_ENTITY = "Divine Agency LLC";
/** The operator named in the versions of December 22, 2026 only. */
export const INTERIM_ENTITY = "Selestial LLC";
/** The address, without its suite, in every version up to the first of December 22, 2026. */
export const FORMER_ADDRESS = "7404 Executive Place, Lanham, MD 20706, United States";

/** Facts every document may use. Change them here, not in a document. */
export const FACTS = {
  /** The company that operates Selestial. */
  entity: FORMER_ENTITY,
  address: "7404 Executive Place, Suite 400 #1014, Lanham, MD 20706, United States",
  governingPlace: "the State of Maryland, United States",
  product: "Selestial",
  site: "selestial.io",
  privacyEmail: "privacy@selestial.io",
  securityEmail: "security@selestial.io",
  supportEmail: "support@selestial.io",
} as const;

/** The same document under a new version id, naming the operator of December 22, 2026. Nothing else in it changes. */
export function underNewOperator(previous: DocumentText, versionId: string): DocumentText {
  return { ...(JSON.parse(JSON.stringify(previous).replaceAll(FORMER_ENTITY, INTERIM_ENTITY)) as DocumentText), versionId };
}

/**
 * The same document under a new version id, naming Divine Agency LLC as the company that operates Selestial. Only the name
 * and the word for what it does change.
 */
export function underOperator(previous: DocumentText, versionId: string): DocumentText {
  const text = JSON.stringify(previous)
    .replaceAll(INTERIM_ENTITY, FACTS.entity)
    .replaceAll(`${FACTS.entity}, which runs ${FACTS.product}`, `${FACTS.entity}, which operates ${FACTS.product}`)
    .replaceAll(`It is run by ${FACTS.entity}`, `It is operated by ${FACTS.entity}`)
    .replaceAll(`provided by ${FACTS.entity}`, `provided and operated by ${FACTS.entity}`);
  return { ...(JSON.parse(text) as DocumentText), versionId };
}

/** The same document under a new version id, with the suite in the address. Nothing else in it changes. */
export function withFullAddress(previous: DocumentText, versionId: string): DocumentText {
  return { ...(JSON.parse(JSON.stringify(previous).replaceAll(FORMER_ADDRESS, FACTS.address)) as DocumentText), versionId };
}

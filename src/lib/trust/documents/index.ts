/**
 * The text of every published document version, by version id. A version's text is never edited after
 * it is published: a change is a new file entry under a new id, added to convex/lib/trust/documents.ts.
 */
import { currentVersion, type DocumentKind } from "../../../../convex/lib/trust/documents";
import { COOKIES, COOKIES_2026_11_29, COOKIES_2026_12_25, COOKIES_2026_12_26, COOKIES_2026_12_30 } from "./cookies";
import { EULA, EULA_2026_12_22, EULA_2026_12_22_B, EULA_2026_12_24 } from "./eula";
import { MESSAGING, MESSAGING_2026_12_10, MESSAGING_2026_12_22, MESSAGING_2026_12_24 } from "./messaging";
import { PRIVACY, PRIVACY_2026_11_27, PRIVACY_2026_12_10, PRIVACY_2026_12_22, PRIVACY_2026_12_22_B, PRIVACY_2026_12_24, PRIVACY_2026_12_25, PRIVACY_2026_12_26, PRIVACY_2026_12_27, PRIVACY_2026_12_28, PRIVACY_2026_12_28_B, PRIVACY_2026_12_29, PRIVACY_2026_12_30 } from "./privacy";
import { SECURITY, SECURITY_2026_12_26, SECURITY_2026_12_26_B, SECURITY_2026_12_29 } from "./security";
import { TERMS, TERMS_2026_12_22, TERMS_2026_12_22_B, TERMS_2026_12_24, TERMS_2026_12_28 } from "./terms";
import type { DocumentText } from "./types";

export const DOCUMENT_TEXTS: Record<string, DocumentText> = Object.fromEntries(
  [TERMS, TERMS_2026_12_22, TERMS_2026_12_22_B, TERMS_2026_12_24, TERMS_2026_12_28, PRIVACY, PRIVACY_2026_11_27, PRIVACY_2026_12_10, PRIVACY_2026_12_22, PRIVACY_2026_12_22_B, PRIVACY_2026_12_24, PRIVACY_2026_12_25, PRIVACY_2026_12_26, PRIVACY_2026_12_27, PRIVACY_2026_12_28, PRIVACY_2026_12_28_B, PRIVACY_2026_12_29, PRIVACY_2026_12_30, COOKIES, COOKIES_2026_11_29, COOKIES_2026_12_25, COOKIES_2026_12_26, COOKIES_2026_12_30, MESSAGING, MESSAGING_2026_12_10, MESSAGING_2026_12_22, MESSAGING_2026_12_24, SECURITY, SECURITY_2026_12_26, SECURITY_2026_12_26_B, SECURITY_2026_12_29, EULA, EULA_2026_12_22, EULA_2026_12_22_B, EULA_2026_12_24].map((text) => [text.versionId, text]),
);

/** The text of the version in force for a kind. Throws if a listed version has no text, which is a build mistake. */
export function textFor(kind: DocumentKind): DocumentText {
  const version = currentVersion(kind);
  const text = DOCUMENT_TEXTS[version.id];
  if (!text) throw new Error(`No text for document version ${version.id}.`);
  return text;
}

export type { Block, DocumentText, Section } from "./types";

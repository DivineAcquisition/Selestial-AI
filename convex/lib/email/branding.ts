/**
 * Email branding (Settings › Email & texting › Email branding, docs/email/08-branding.md): how a company's email looks
 * when Selestial sends it. Pure: no Convex and no Node, so the page's preview, the test email and every real send put a
 * company's choices on with the same code.
 *
 * What a company can choose is curated on purpose: its logo, two colors, a light or dark header, one of three layouts and
 * where the logo sits. Nothing it chooses can add markup, styles, scripts or pictures other than its own logo, or change
 * what a message says. Who it is from, its signature and where replies go are the business email settings
 * (convex/managedEmail.ts). The footer is the renderer's own, so nothing here can take the address, the reason or the
 * unsubscribe link out of it.
 */
import { contrastRatio, TOKENS, webAddress, type Look } from "./kit";
import type { CompanyBrand } from "./templates/company";

export const LOGO_SOURCES = ["company", "custom", "none"] as const;
export type LogoSource = (typeof LOGO_SOURCES)[number];
export type Layout = Look["layout"];
export type HeaderStyle = Look["header"];
export type Align = Look["logoAlign"];

/** What the Owner saved. A missing color means the company's own (accent), or the accent (button). */
export type BrandingChoices = {
  logoSource: LogoSource;
  accent?: string;
  button?: string;
  header: HeaderStyle;
  layout: Layout;
  logoAlign: Align;
};

/** Changes nothing: with these, an email is exactly the one a company that never opened this page sends. */
export const DEFAULT_CHOICES: BrandingChoices = { logoSource: "company", header: "light", layout: "classic", logoAlign: "left" };

export const LAYOUT_WORDS: Record<Layout, { label: string; detail: string }> = {
  classic: { label: "Classic", detail: "Your logo above a white card." },
  banner: { label: "Banner", detail: "Your logo in a band across the card." },
  letter: { label: "Letter", detail: "Plain, like a note from your office." },
};

const HEX = /^#[0-9a-f]{6}$/i;

/** White words on the color, and the color on the email's white card and on its page, are all readable (WCAG AA). */
export function readableColor(hex: string): boolean {
  return HEX.test(hex) && contrastRatio(hex, TOKENS.card) >= 4.5 && contrastRatio(hex, TOKENS.page) >= 4.5;
}

/** Why a color can't be used, or null when it can. */
export function colorProblem(value: string, what: string): string | null {
  const hex = value.trim();
  if (!HEX.test(hex)) return `${what} must be a color like #1F6FEB.`;
  if (!readableColor(hex)) return `${what} is too light to read. Choose a darker shade.`;
  return null;
}

/** Every problem with the choices, in the words the page shows. Empty means they can be saved. */
export function problemsOf(choices: BrandingChoices, hasLogo: boolean): string[] {
  return [
    choices.logoSource === "custom" && !hasLogo ? "Upload a logo, or use your company logo." : null,
    choices.accent !== undefined ? colorProblem(choices.accent, "The accent color") : null,
    choices.button !== undefined ? colorProblem(choices.button, "The button color") : null,
  ].filter((problem): problem is string => problem !== null);
}

/**
 * The company's brand with its choices on it. An uploaded logo that can't be shown gives way to the company's own, and
 * without either the name stands in its place, as it always has.
 */
export function withBranding(brand: CompanyBrand, choices: BrandingChoices, uploadedLogo: string | null): CompanyBrand {
  return {
    ...brand,
    logoUrl: choices.logoSource === "none" ? null : choices.logoSource === "custom" ? (webAddress(uploadedLogo) ?? brand.logoUrl) : brand.logoUrl,
    accent: choices.accent ?? brand.accent,
    look: { layout: choices.layout, header: choices.header, logoAlign: choices.logoAlign },
    buttonColor: choices.button ?? null,
    linkColor: choices.accent ?? null,
  };
}

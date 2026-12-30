/**
 * The Email branding form (Settings › Email & texting › Email branding), as plain data: what the page edits, how it
 * becomes what the server saves, and the brand its preview draws. The preview runs the same code as a real send
 * (convex/lib/email/branding.ts, convex/lib/email/templates/company.ts), so what the Owner sees is what people get.
 */
import { DEFAULT_CHOICES, problemsOf, withBranding, type Align, type BrandingChoices, type HeaderStyle, type Layout, type LogoSource } from "../../../convex/lib/email/branding";
import type { CompanyBrand } from "../../../convex/lib/email/templates/company";
import type { Id } from "../../../convex/_generated/dataModel";

/** An empty color means the company's own. */
export type BrandingDraft = { logoSource: LogoSource; logo: Id<"_storage"> | null; accent: string; button: string; header: HeaderStyle; layout: Layout; logoAlign: Align };
export type SavedChoices = BrandingChoices & { logo?: Id<"_storage"> };

export function draftFrom(saved: SavedChoices | null): BrandingDraft {
  const choices: SavedChoices = saved ?? DEFAULT_CHOICES;
  return { logoSource: choices.logoSource, logo: choices.logo ?? null, accent: choices.accent ?? "", button: choices.button ?? "", header: choices.header, layout: choices.layout, logoAlign: choices.logoAlign };
}

/** What the server's `save` takes. */
export function choicesFrom(draft: BrandingDraft): SavedChoices {
  return {
    logoSource: draft.logoSource,
    ...(draft.logoSource === "custom" && draft.logo ? { logo: draft.logo } : {}),
    ...(draft.accent.trim() ? { accent: draft.accent.trim() } : {}),
    ...(draft.button.trim() ? { button: draft.button.trim() } : {}),
    header: draft.header,
    layout: draft.layout,
    logoAlign: draft.logoAlign,
  };
}

/** Why the draft can't be saved, in the words the server would refuse it with. */
export const draftProblems = (draft: BrandingDraft): string[] => problemsOf(choicesFrom(draft), draft.logo !== null);

/** The brand the preview draws: the company's own with this draft on it. A color being typed counts once it is usable. */
export function previewBrand(brand: CompanyBrand, draft: BrandingDraft, uploadedLogo: string | null): CompanyBrand {
  const choices = choicesFrom(draft);
  const unusable = (key: "accent" | "button") => choices[key] !== undefined && problemsOf({ ...DEFAULT_CHOICES, [key]: choices[key] }, true).length > 0;
  if (unusable("accent")) delete choices.accent;
  if (unusable("button")) delete choices.button;
  return withBranding(brand, choices, uploadedLogo);
}

export const DEFAULT_DRAFT: BrandingDraft = draftFrom(null);

/** Nothing chosen: email looks the way it does for a company that never opened the page. */
export const isDefault = (draft: BrandingDraft): boolean => JSON.stringify(choicesFrom(draft)) === JSON.stringify(choicesFrom(DEFAULT_DRAFT));

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { INTEGRATIONS } from "@/lib/app/integrations";

import { brandOf, logoFile } from "./integration-mark";

const read = (file: string) => readFileSync(path.join("src", file), "utf8");
const marks = (file: string) => [...read(file).matchAll(/<IntegrationMark id=(?:"([^"]+)"|\{[^}]*?\? "([^"]+)" : "([^"]+)"\})/g)].flatMap((m) => [m[1], m[2], m[3]].filter(Boolean));

describe("integration logos", () => {
  it("has a file for every integration, and for Google and Meta themselves", () => {
    for (const id of [...INTEGRATIONS.map((row) => row.id).filter((id) => id !== "texting-number"), "google", "meta"]) {
      const file = logoFile(id);
      expect(file, id).not.toBeNull();
      expect(existsSync(path.join("public/integrations", file!)), id).toBe(true);
    }
  });

  it("knows whose words they are, and leaves everyone else's alone", () => {
    expect(["Meta ads to your booking page", "Facebook", "Instagram", "facebook · paid_social"].map(brandOf)).toEqual(["meta", "meta", "meta", "meta"]);
    expect(["Google Search ads", "google · cpc", "Google Local Services Ads"].map(brandOf)).toEqual(["google", "google", "google"]);
    expect(brandOf("Google Business Profile")).toBe("google-business-profile");
    for (const words of ["A friend", "Website form", "Not recorded", "metal shop", "An import"]) expect(brandOf(words), words).toBeNull();
  });

  it("shows Google's or Meta's logo wherever a screen connects to them or runs ads there", () => {
    const places: Record<string, string[]> = {
      "components/app/marketing/meta-card.tsx": ["meta"],
      "components/app/marketing/connections.tsx": ["google-ads"],
      "components/app/marketing/publishing.tsx": ["google-business-profile", "meta"],
      "components/app/marketing/meta-launch.tsx": ["meta"],
      "components/app/marketing/execution.tsx": ["google-ads", "meta"],
      "components/app/marketing/launch-ads/plan.tsx": ["google", "meta"],
      "components/app/marketing/launch-ads/review.tsx": ["google", "meta"],
      "components/app/integrations/confirm-google.tsx": ["google"],
      "components/app/integrations/confirm-inbox.tsx": ["gmail"],
      "components/app/integrations/inboxes.tsx": ["gmail"],
      "components/app/integrations/google-sheets.tsx": ["google-sheets"],
      "components/app/marketing/meta-campaigns.tsx": ["meta"],
      "components/app/marketing/meta-forms.tsx": ["meta"],
      "components/app/marketing/meta-feedback.tsx": ["meta"],
      "components/app/agreements/google-doc.tsx": ["google-drive"],
      "components/app/prospector/visits.tsx": ["google-maps"],
      "components/app/settings/business-email.tsx": ["gmail"],
      "components/app/recruiter/guided-setup.tsx": ["gmail"],
      "components/app/recruiter/home-card.tsx": ["gmail"],
      "components/app/recruiter-setup/brief-preview.tsx": ["gmail"],
      "components/app/screens/recruiter/findings.tsx": ["gmail"],
      "components/app/screens/recruiter/applicant-files.tsx": ["google-drive"],
      "components/app/knowledge/sources.tsx": ["google-drive"],
      "components/app/knowledge/drive.tsx": ["google-drive", "google-sheets"],
    };
    for (const [file, ids] of Object.entries(places)) {
      expect(marks(file), file).toEqual(expect.arrayContaining(ids));
      for (const id of marks(file)) expect(logoFile(id), `${file}: ${id}`).not.toBeNull();
    }
  });
});

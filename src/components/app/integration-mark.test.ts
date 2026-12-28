import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { INTEGRATIONS } from "@/lib/app/integrations";

import { logoFile } from "./integration-mark";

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
      "components/app/knowledge/drive.tsx": ["google-drive", "google-sheets"],
    };
    for (const [file, ids] of Object.entries(places)) {
      expect(marks(file), file).toEqual(expect.arrayContaining(ids));
      for (const id of marks(file)) expect(logoFile(id), `${file}: ${id}`).not.toBeNull();
    }
  });
});

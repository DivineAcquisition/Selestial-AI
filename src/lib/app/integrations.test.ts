/**
 * Integrations and migration sources are two catalogs that never overlap. An integration is something Selestial
 * connects to and keeps working with. A migration source is software a company is leaving: it is named only in
 * the signed-in Company › Move to Selestial flow, with export guides, and is never offered as a connection.
 */
import { describe, expect, it } from "vitest";

import { INTEGRATION_IDS } from "../../../convex/lib/integrations";
import { CHOOSABLE, SOURCE_CARDS } from "../../../convex/lib/migration/sources";
import { INTEGRATIONS } from "./integrations";
import { HERO, INTEGRATIONS as HOME_INTEGRATIONS } from "../marketing/content";

const MOVED_FROM = /jobber|housecall|booking ?koala|launch ?27|zenmaid/i;

describe("integrations and migration sources", () => {
  it("never lists a platform a company moves from as an integration", () => {
    for (const integration of INTEGRATIONS) {
      expect(integration.id, integration.id).not.toMatch(MOVED_FROM);
      expect(`${integration.name} ${integration.brief} ${integration.does} ${integration.note ?? ""}`, integration.id).not.toMatch(MOVED_FROM);
    }
    for (const id of INTEGRATION_IDS) expect(id).not.toMatch(MOVED_FROM);
    for (const source of CHOOSABLE) {
      const name = SOURCE_CARDS[source].name;
      expect(INTEGRATIONS.some((integration) => integration.name.toLowerCase() === name.toLowerCase()), name).toBe(false);
    }
  });

  it("doesn't feature them on the public site either", () => {
    expect(JSON.stringify(HOME_INTEGRATIONS)).not.toMatch(MOVED_FROM);
    expect(HERO.worksWith.ids.join(" ")).not.toMatch(MOVED_FROM);
  });

  it("offers Google Sheets as a one-time, reviewed import, under Settings › Integrations", () => {
    const sheets = INTEGRATIONS.find((integration) => integration.id === "google-sheets")!;
    expect(sheets.brief).toBe("Import business records from a spreadsheet you choose.");
    expect(sheets.status).toMatchObject({ kind: "available", href: "/app/settings/integrations/google-sheets" });
    expect(`${sheets.does} ${sheets.note}`).not.toMatch(/two-way|keeps? (it )?in sync/i);
    expect(sheets.does).toMatch(/one time and reviewed/);
    expect(sheets.note).toMatch(/Live sync and writing back to the sheet aren't part of it/);
  });
});

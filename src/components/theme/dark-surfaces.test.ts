/**
 * The dark theme has no white boxes. A light colour written straight into a class list (`bg-white`, `bg-[#f8f9fc]`)
 * stays light when the theme turns dark, and the theme's own text, now pale, disappears on it: that is how the plan
 * terms and the credit prices became unreadable. In the signed-in workspace and HQ such a class needs a `dark:` partner,
 * or a token that already follows the theme (bg-card, bg-surface-canvas, bg-brand-soft, bg-brand-subtle).
 *
 * MEANT lists the few that are light on purpose, and how many: a mark or a button on a violet panel with its own dark ink,
 * a person's initials, a logo's tile, a picture of a page or an email that customers see.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const components = path.resolve(__dirname, "..");
const MEANT: Record<string, number> = {
  "app/agentic/timeline.tsx": 3,
  "app/billing/continue-after-upgrade.tsx": 1,
  "app/billing/early-offer.tsx": 1,
  "app/billing/paywall-art.tsx": 2,
  "app/booking/builder.tsx": 1,
  "app/booking/step-phone.tsx": 2,
  "app/cleaners/bits.tsx": 6,
  "app/cleaners/track.tsx": 1,
  "app/creative/content-plan.tsx": 1,
  "app/glass.ts": 5,
  "app/integration-mark.tsx": 1,
  "app/marketing/builder.tsx": 1,
  "app/marketing/campaigns.tsx": 2,
  "app/marketing/home.tsx": 2,
  "app/marketing/launch-ads/parts.tsx": 3,
  "app/marketing/look.tsx": 3,
  "app/one-answer.tsx": 2,
  "app/presenter/recording.tsx": 2,
  "app/prospector/look.tsx": 2,
  "app/sales/bid-panel.tsx": 1,
  "app/sales/kit.tsx": 1,
  "app/sales/look.tsx": 1,
  "app/screens/recruiter/applicant-brief.tsx": 1,
  "app/settings/business-email.tsx": 1,
  "app/settings/email-branding.tsx": 1,
  "app/settings/email-previews.tsx": 1,
  "app/subscriptions/waitlist-card.tsx": 3,
  "app/tutorials/player.tsx": 3,
  "hq/releases/edition.tsx": 1,
  "hq/sales/demo-call.tsx": 1,
  "hq/sales/inbox.tsx": 1,
  "ui/selection/cards.tsx": 1,
  "ui/selection/radio.tsx": 1,
  "ui/selection/switch.tsx": 1,
};

const bright = (hex: string) => {
  const full = hex.length < 6 ? [...hex.slice(0, 3)].map((digit) => digit + digit).join("") : hex;
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16) / 255).map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5;
};

/** The light backgrounds in one class list that nothing replaces in the dark theme. A wash under half strength is a tint, not a surface. */
export function lightOnly(classes: string): string[] {
  const all = classes.split(/\s+/);
  return all.filter((name) => {
    const at = name.lastIndexOf("bg-");
    if (at < 0 || name.includes("dark:")) return false;
    const [before, value] = [name.slice(0, at), name.slice(at + 3)];
    const strength = /\/(\d+)$/.exec(value);
    if (strength && Number(strength[1]) < 50) return false;
    const light = /^white(\/|$)/.test(value) || /^(zinc|gray|slate|neutral|stone|red|amber|yellow|green|emerald|blue|sky|violet|orange|rose)-(50|100|200)(\/|$)/.test(value) || (/^\[/.test(value) && [...value.matchAll(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)].some((match) => bright(match[1])));
    return light && !all.some((other) => other.startsWith(`dark:${before}bg-`) || other.startsWith(`${before}dark:bg-`));
  });
}

describe("dark theme surfaces", () => {
  it("knows a light-only background from one that follows the theme", () => {
    expect(lightOnly("rounded-xl bg-white p-4")).toEqual(["bg-white"]);
    expect(lightOnly("bg-[#f8f9fc] text-strong")).toEqual(["bg-[#f8f9fc]"]);
    expect(lightOnly("hover:bg-[#f8f9fc] dark:bg-card")).toEqual(["hover:bg-[#f8f9fc]"]);
    expect(lightOnly("bg-white dark:bg-card bg-white/15 bg-[#6838ef] bg-card")).toEqual([]);
  });

  it("leaves none in the workspace, HQ or the shared controls beyond the ones meant to be light", () => {
    const found: Record<string, number> = {};
    for (const folder of ["app", "hq", "ui", "ai-elements", "agent-elements"]) {
      for (const file of readdirSync(path.join(components, folder), { recursive: true, encoding: "utf8" })) {
        if (!/\.tsx?$/.test(file) || /\.test\./.test(file)) continue;
        const lines = readFileSync(path.join(components, folder, file), "utf8").split("\n").filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line));
        const count = lines.flatMap((line) => line.match(/"[^"]*"|`[^`]*`|'[^']*'/g) ?? []).flatMap((text) => lightOnly(text.slice(1, -1))).length;
        if (count) found[`${folder}/${file.split(path.sep).join("/")}`] = count;
      }
    }
    expect(found).toEqual(MEANT);
  });
});

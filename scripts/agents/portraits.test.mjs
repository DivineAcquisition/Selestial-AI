import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { avatarSvg, bustSvg, PORTRAITS } from "./portraits.mjs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("the agents' portraits", () => {
  it("are the drawings: a change to one is built (node scripts/agents/build.mjs)", () => {
    for (const agent of Object.keys(PORTRAITS).filter((id) => id !== "team-coordinator")) expect(read(`public/agents/bust/${agent}.svg`).trim(), agent).toBe(bustSvg(agent));
  });

  it("have the proportions the panels lay out", () => {
    const panel = read("src/components/app/agent-panel.tsx");
    for (const [agent, { box }] of Object.entries(PORTRAITS)) {
      if (agent === "team-coordinator") continue;
      expect(panel, agent).toMatch(new RegExp(`"?${agent}"?: \\{.*ratio: ${box[2]} / ${box[3]} \\}`));
    }
  });

  it("are shapes all the way through, with no picture inside and no stray numbers", () => {
    for (const agent of Object.keys(PORTRAITS)) for (const svg of [avatarSvg(agent), bustSvg(agent)]) expect(svg, agent).not.toMatch(/<image|NaN|undefined|data:/);
  });
});

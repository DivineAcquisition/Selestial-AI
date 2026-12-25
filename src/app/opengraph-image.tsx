import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ImageResponse } from "next/og";

import { ALL_AGENTS, agentDisplayName } from "@/lib/marketing/catalog";
import { HERO, TAGLINE } from "@/lib/marketing/content";

export const alt = `Selestial: ${TAGLINE}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/**
 * The share card for every page without its own: the wordmark, the tagline and the agents by name, on white with the
 * violet edge the Recruiter card uses. No figure, customer or claim: only what the home page says.
 */
export default async function Image() {
  const logo = await readFile(join(process.cwd(), "public/brand/selestial-logo.png"));
  const src = `data:image/png;base64,${logo.toString("base64")}`;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#ffffff", padding: "64px 72px", borderLeft: "18px solid #6838ef" }}>
        <img src={src} width={293} height={96} alt="" />
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ display: "flex", fontSize: 64, fontWeight: 700, lineHeight: 1.05, letterSpacing: -2, color: "#0f0b1e", maxWidth: 1000 }}>{TAGLINE}</div>
          <div style={{ display: "flex", fontSize: 30, lineHeight: 1.3, color: "#5f5b6b", maxWidth: 1000 }}>{HERO.headline.join(" ")}</div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          {ALL_AGENTS.map((id) => (
            <span key={id} style={{ display: "flex", fontSize: 22, color: "#5126c7", background: "#f1ecfe", borderRadius: 999, padding: "8px 18px" }}>
              {agentDisplayName(id)}
            </span>
          ))}
        </div>
      </div>
    ),
    size,
  );
}

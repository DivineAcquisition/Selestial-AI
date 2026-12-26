/* eslint-disable @next/next/no-img-element -- drawn into a picture by next/og, never sent to a browser */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ImageResponse } from "next/og";

export const SHARE_SIZE = { width: 1200, height: 630 };

/** The portraits as PNG (the share-image renderer doesn't read WebP), with each one's width at 520 tall. */
const LOOK = {
  sales: { from: "#c0abff", to: "#dcc0ff", ink: "#23104f", width: 462 },
  quality: { from: "#93e0ff", to: "#8cc4ff", ink: "#06263f", width: 489 },
  recruiter: { from: "#9ff3c6", to: "#66d3bd", ink: "#063527", width: 487 },
  retention: { from: "#ffb0dd", to: "#cbb4ff", ink: "#370f35", width: 462 },
  dispatch: { from: "#ffd86b", to: "#ffb066", ink: "#2b1900", width: 482 },
} as const;

/** Each file named in full, so the build ships these five and nothing else. */
const PORTRAIT = {
  sales: () => readFile(join(process.cwd(), "public/agents/share/sales.png")),
  quality: () => readFile(join(process.cwd(), "public/agents/share/quality.png")),
  recruiter: () => readFile(join(process.cwd(), "public/agents/share/recruiter.png")),
  retention: () => readFile(join(process.cwd(), "public/agents/share/retention.png")),
  dispatch: () => readFile(join(process.cwd(), "public/agents/share/dispatch.png")),
};
const embed = (file: Buffer) => `data:image/png;base64,${file.toString("base64")}`;

/** A resource's share card: its question on its agent's colors, with the agent. Nothing the page doesn't say. */
export async function shareImage(agent: keyof typeof LOOK, title: string, kicker: string) {
  const [logo, portrait] = await Promise.all([readFile(join(process.cwd(), "public/brand/selestial-logo.png")), PORTRAIT[agent]()]);
  const { from, to, ink, width } = LOOK[agent];
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", justifyContent: "space-between", background: `linear-gradient(155deg, ${from}, ${to})`, color: ink }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "60px 0 60px 68px", width: 710 }}>
          <div style={{ display: "flex", background: "#ffffff", borderRadius: 20, padding: "14px 22px", alignSelf: "flex-start" }}>
            <img src={embed(logo)} width={183} height={60} alt="" />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div style={{ display: "flex", fontSize: 72, fontWeight: 700, lineHeight: 1.02, letterSpacing: -3 }}>{title}</div>
            <div style={{ display: "flex", fontSize: 32, fontWeight: 600 }}>{kicker}</div>
          </div>
        </div>
        <img src={embed(portrait)} width={width} height={520} alt="" style={{ alignSelf: "flex-end" }} />
      </div>
    ),
    SHARE_SIZE,
  );
}

/** Writes the agents' portraits from their drawings (portraits.mjs): `node scripts/agents/build.mjs`. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

import { avatarSvg, bustSvg, PORTRAITS } from "./portraits.mjs";

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "../../public");
/** The agents drawn on share cards, whose renderer needs a PNG. */
const SHARED = ["sales", "quality", "dispatch", "recruiter", "retention"];
const png = { compressionLevel: 9, palette: true, quality: 95 };

for (const dir of ["agents/bust", "agents/share", "email/agents"]) await mkdir(join(PUBLIC, dir), { recursive: true });

for (const agent of Object.keys(PORTRAITS)) {
  const circle = sharp(Buffer.from(avatarSvg(agent, 768)));
  await circle.clone().webp({ quality: 92, alphaQuality: 100, effort: 6 }).toFile(join(PUBLIC, `agents/${agent}.webp`));
  // Team Coordinator isn't released, so it has no panel to stand in.
  if (agent !== "team-coordinator") await writeFile(join(PUBLIC, `agents/bust/${agent}.svg`), `${bustSvg(agent)}\n`);
  if (SHARED.includes(agent)) await sharp(Buffer.from(bustSvg(agent)), { density: 144 }).resize({ height: 520 }).png(png).toFile(join(PUBLIC, `agents/share/${agent}.png`));
  // The faces emails use (convex/lib/email/templates/shared.ts). Prospector sends none.
  if (agent !== "prospector") await circle.clone().resize(96, 96).png({ compressionLevel: 9 }).toFile(join(PUBLIC, `email/agents/${agent}.png`));
}

import { ImageResponse } from "next/og";

import { readableOnWhite } from "@/components/booking/theme";

import { publishedPreview, type BookingRoute } from "../public-preview";

const LOGO_LIMIT = 3 * 1024 * 1024;

/** The logo as the image writer can draw it (PNG or JPEG). Anything else, or a slow answer, uses the first letter instead. */
async function logoData(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000), cache: "no-store" });
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > LOGO_LIMIT) return null;
    const type = bytes.subarray(0, 4).toString("hex") === "89504e47" ? "image/png" : bytes.subarray(0, 3).toString("hex") === "ffd8ff" ? "image/jpeg" : null;
    return type ? `data:${type};base64,${bytes.toString("base64")}` : null;
  } catch {
    return null;
  }
}

const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** The share card of a published booking page without a photo: 1200 × 630 in the company's own name, logo and color. */
export async function GET(_request: Request, route: BookingRoute) {
  const page = await publishedPreview(route);
  if (!page) return new Response(null, { status: 404 });
  const color = readableOnWhite(page.color);
  const logo = await logoData(page.logo);
  return new ImageResponse(
    <div style={{ display: "flex", flexDirection: "column", background: "#fff", width: "100%", height: "100%", padding: 74, borderTop: `22px solid ${color}`, color: "#161622" }}>
      <div style={{ display: "flex", alignItems: "center", fontSize: 42 }}>
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
          <img src={logo} width={112} height={112} style={{ objectFit: "contain", marginRight: 26 }} />
        ) : (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", background: color, color: "#fff", width: 84, height: 84, marginRight: 24, borderRadius: 20 }}>{page.name.slice(0, 1).toUpperCase()}</div>
        )}
        {short(page.name, 40)}
      </div>
      <div style={{ display: "flex", fontSize: 64, lineHeight: 1.1, marginTop: 56 }}>{short(page.heading, 76)}</div>
      <div style={{ display: "flex", fontSize: 36, color, marginTop: "auto" }}>{page.action}</div>
    </div>,
    { width: 1200, height: 630, headers: { "Cache-Control": "public, max-age=300" } },
  );
}

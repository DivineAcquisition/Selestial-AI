import { ImageResponse } from "next/og";
import { readableOnWhite } from "@/components/booking/theme";
import { publishedPreview, type BookingRoute } from "../public-preview";

/** Even a company without an uploaded photo has a share card in its own booking colors. */
export async function GET(_request: Request, route: BookingRoute) {
  const page = await publishedPreview(route);
  if (!page) return new Response(null, { status: 404 });
  const color = readableOnWhite(page.color);
  return new ImageResponse(
    <div style={{ display: "flex", flexDirection: "column", background: "#fff", width: "100%", height: "100%", padding: 74, borderTop: `22px solid ${color}`, color: "#161622" }}>
      <div style={{ display: "flex", alignItems: "center", fontSize: 40 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", background: color, color: "#fff", width: 72, height: 72, marginRight: 22, borderRadius: 18 }}>{page.name.slice(0, 1).toUpperCase()}</div>
        {page.name.slice(0, 42)}
      </div>
      <div style={{ display: "flex", fontSize: 64, lineHeight: 1.1, marginTop: 64 }}>{page.heading.slice(0, 76)}</div>
      <div style={{ display: "flex", fontSize: 34, color, marginTop: "auto" }}>{page.action}</div>
    </div>,
    { width: 1200, height: 630, headers: { "Cache-Control": "public, max-age=60" } },
  );
}

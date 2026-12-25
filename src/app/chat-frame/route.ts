import { crispWebsiteId } from "@/lib/live-chat/config";
import { FRAME_HTML } from "@/lib/live-chat/frame";

/**
 * The page the live chat runs in, inside the workspace's chat panel (docs/support/01-live-chat.md). It holds nothing
 * about anyone: the workspace tells it who is writing. Only this site may frame it (next.config.ts).
 */
export function GET() {
  if (!crispWebsiteId()) return new Response("Not found.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(FRAME_HTML, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

import { loadFreePlaces } from "@/lib/recruiter-offer/free-places";

/** The live count of Recruiter Free places for the landing page's counter. An aggregate only. */
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(await loadFreePlaces(), { headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
}

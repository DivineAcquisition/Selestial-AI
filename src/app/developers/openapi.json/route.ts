import { openApiDocument } from "../../../../convex/lib/developer/openapi";

/**
 * The OpenAPI 3.1 description of the Selestial API, version 1: the same document the developer documentation and
 * the API's tests are built from. It holds no keys, secrets or company data.
 */
export const dynamic = "force-static";

export function GET() {
  return Response.json(openApiDocument(), { headers: { "Cache-Control": "public, max-age=300" } });
}

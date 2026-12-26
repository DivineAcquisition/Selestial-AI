import { NextResponse, type NextRequest } from "next/server";

import { AFTER_SIGN_IN } from "@/lib/auth/routes";
import { authorizeUrl } from "@/lib/mcp/sign-in-request";

/** After signing in: back to the sign-in service with the assistant's request, which then opens the approval page. */
export const dynamic = "force-dynamic";

export function GET(request: NextRequest): NextResponse {
  return NextResponse.redirect(authorizeUrl(request.nextUrl.searchParams) ?? new URL(AFTER_SIGN_IN, request.url), 303);
}

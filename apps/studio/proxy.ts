import { Hosts } from "@xone/contracts/hosts";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Runs before the /api rewrite. Refuses a page on another site a rebound DNS name (`Host`) and cross-site writes
 * (`Origin`); the server also enforces the session policy and cookie Origin checks, so this is defense in depth.
 */
export function proxy(request: NextRequest) {
  const refusal = Hosts.refusal(
    {
      method: request.method,
      host: request.headers.get("host"),
      origin: request.headers.get("origin"),
    },
    Hosts.parse(process.env.XONE_ALLOWED_HOSTS),
  );
  return refusal
    ? NextResponse.json(
        { error: { code: "forbidden", message: refusal } },
        { status: 403 },
      )
    : NextResponse.next();
}

export const config = { matcher: "/api/:path*" };

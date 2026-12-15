import { Hosts } from "@xone/contracts/hosts";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Runs before the /api rewrite. The API has no login, so a page on another site must not reach it through this one:
 * not by a rebound DNS name (`Host`), nor by a cross-site form or fetch (`Origin`).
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

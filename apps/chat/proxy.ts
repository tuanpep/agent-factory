import { Hosts } from "@xone/contracts/hosts";
import { NextResponse, type NextRequest } from "next/server";

import { isAllowed } from "@/lib/api-access";

/** Runs before the /api rewrite, so a refused call never reaches the agent server. */
export function proxy(request: NextRequest) {
  // Read per request, so the deployment sets it at run time. Next rewrites to the server with the server's own host.
  const refusal = Hosts.refusal(
    {
      method: request.method,
      host: request.headers.get("host"),
      origin: request.headers.get("origin"),
    },
    Hosts.parse(process.env.XONE_ALLOWED_HOSTS),
  );
  if (refusal)
    return NextResponse.json(
      { error: { code: "forbidden", message: refusal } },
      { status: 403 },
    );
  return isAllowed(request.method, request.nextUrl.pathname)
    ? NextResponse.next()
    : NextResponse.json(
        { error: { code: "not_found", message: "Not found" } },
        { status: 404 },
      );
}

export const config = { matcher: "/api/:path*" };

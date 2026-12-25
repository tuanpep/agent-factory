import type { MetadataRoute } from "next";

import { env } from "./env";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return env.XONE_LANDING_URL
    ? {
        rules: { userAgent: "*", allow: "/" },
        sitemap: new URL("/sitemap.xml", env.XONE_LANDING_URL).href,
      }
    : { rules: { userAgent: "*", disallow: "/" } };
}

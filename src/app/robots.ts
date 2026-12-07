import type { MetadataRoute } from "next";

/** Private development: nothing is indexed (the pages also send noindex while the preview is private). */
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", disallow: "/" }] };
}

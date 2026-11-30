import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-config";

export const dynamic = "force-static";

const ROUTES = [
  "",
  "/product",
  "/quickstart",
  "/docs",
  "/docs/architecture",
  "/docs/contract",
  "/docs/unknown-reconciliation",
  "/docs/fault-injection",
  "/use-cases",
  "/academia",
  "/roadmap",
  "/contributing",
  "/about",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return ROUTES.map((route) => ({
    url: `${SITE_URL}${route}`,
    lastModified: now,
    changeFrequency: route === "" || route === "/roadmap" ? "weekly" : "monthly",
    priority: route === "" ? 1.0 : route.startsWith("/docs") ? 0.8 : 0.7,
  }));
}

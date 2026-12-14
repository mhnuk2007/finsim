import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-config";

export const dynamic = "force-static";

interface SitemapRouteConfig {
  path: string;
  lastModified: string;
  changeFrequency: NonNullable<MetadataRoute.Sitemap[number]["changeFrequency"]>;
  priority: number;
}

const SITE_ROUTES: readonly SitemapRouteConfig[] = [
  { path: "/", lastModified: "2026-12-14", changeFrequency: "weekly", priority: 1.0 },
  { path: "/product/", lastModified: "2026-12-13", changeFrequency: "monthly", priority: 0.8 },
  { path: "/quickstart/", lastModified: "2026-12-13", changeFrequency: "monthly", priority: 0.8 },
  { path: "/docs/", lastModified: "2026-12-14", changeFrequency: "weekly", priority: 0.9 },
  { path: "/docs/architecture/", lastModified: "2026-12-13", changeFrequency: "monthly", priority: 0.8 },
  { path: "/docs/contract/", lastModified: "2026-12-13", changeFrequency: "monthly", priority: 0.8 },
  {
    path: "/docs/unknown-reconciliation/",
    lastModified: "2026-12-13",
    changeFrequency: "monthly",
    priority: 0.8,
  },
  {
    path: "/docs/fault-injection/",
    lastModified: "2026-12-13",
    changeFrequency: "monthly",
    priority: 0.8,
  },
  { path: "/use-cases/", lastModified: "2026-12-13", changeFrequency: "monthly", priority: 0.7 },
  { path: "/academia/", lastModified: "2026-12-13", changeFrequency: "monthly", priority: 0.7 },
  { path: "/roadmap/", lastModified: "2026-12-14", changeFrequency: "weekly", priority: 0.8 },
  { path: "/contributing/", lastModified: "2026-12-13", changeFrequency: "monthly", priority: 0.6 },
  { path: "/about/", lastModified: "2026-12-13", changeFrequency: "monthly", priority: 0.6 },
];

function resolveSameOriginCockpitUrl(): string | null {
  const siteBase = new URL(`${SITE_URL}/`);
  const configured = process.env.NEXT_PUBLIC_COCKPIT_URL?.trim();
  const target = configured || "/cockpit/";
  try {
    const resolved = new URL(target, siteBase);
    if (resolved.origin !== siteBase.origin) {
      return null;
    }
    const normalizedPath = resolved.pathname.endsWith("/")
      ? resolved.pathname
      : `${resolved.pathname}/`;
    return `${resolved.origin}${normalizedPath}`;
  } catch {
    return null;
  }
}

export default function sitemap(): MetadataRoute.Sitemap {
  const entries: MetadataRoute.Sitemap = SITE_ROUTES.map((route) => ({
    url: route.path === "/" ? `${SITE_URL}/` : `${SITE_URL}${route.path}`,
    lastModified: route.lastModified,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));

  const cockpitUrl = resolveSameOriginCockpitUrl();
  if (cockpitUrl) {
    entries.push({
      url: cockpitUrl,
      lastModified: "2026-12-14",
      changeFrequency: "weekly",
      priority: 0.8,
    });
  }

  return entries;
}

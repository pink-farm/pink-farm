import type { MetadataRoute } from "next";
import { getCachedStoreProducts } from "@/lib/cachedStore";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = "https://pinkfarm.in";
  const now = new Date();
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: baseUrl, lastModified: now, changeFrequency: "daily", priority: 1.0 },
    { url: `${baseUrl}/products`, lastModified: now, changeFrequency: "daily", priority: 0.9 },
    { url: `${baseUrl}/combo`, lastModified: now, changeFrequency: "weekly", priority: 0.85 },
    { url: `${baseUrl}/about`, lastModified: now, changeFrequency: "weekly", priority: 0.8 },
    { url: `${baseUrl}/contact`, lastModified: now, changeFrequency: "monthly", priority: 0.6 },
    { url: `${baseUrl}/faq`, lastModified: now, changeFrequency: "monthly", priority: 0.6 },
    { url: `${baseUrl}/shipping`, lastModified: now, changeFrequency: "monthly", priority: 0.5 },
    { url: `${baseUrl}/privacy`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
    { url: `${baseUrl}/terms`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
  ];

  try {
    const products = await getCachedStoreProducts();
    const productRoutes: MetadataRoute.Sitemap = products
      .filter((p) => p.isAvailable !== false && Boolean(p.slug))
      .map((p) => ({
        url: `${baseUrl}/products/${encodeURIComponent(p.slug)}`,
        lastModified: now,
        changeFrequency: "weekly",
        priority: 0.8,
      }));
    return [...staticRoutes, ...productRoutes];
  } catch {
    return staticRoutes;
  }
}

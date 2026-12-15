const GOOGLE_IMGRES_HOST_RE = /^(?:www\.|images\.)?google\.[a-z.]+$/i;

/**
 * Unwrap indirect image-search URLs (such as Google Images `/imgres?imgurl=...`)
 * into the direct `http://` or `https://` image URL when available.
 */
export function normalizeImageUrl(src) {
  if (typeof src !== "string") return "";
  const trimmed = src.trim();
  if (!trimmed) return "";

  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:")
  ) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return trimmed;
    }

    if (
      GOOGLE_IMGRES_HOST_RE.test(parsed.hostname) &&
      parsed.pathname === "/imgres"
    ) {
      const target = parsed.searchParams.get("imgurl")?.trim();
      if (target) {
        const unwrapped = new URL(target);
        if (unwrapped.protocol === "http:" || unwrapped.protocol === "https:") {
          return unwrapped.toString();
        }
      }
    }

    return trimmed;
  } catch {
    return trimmed;
  }
}

export function isValidImageUrl(src) {
  if (typeof src !== "string") return false;
  const trimmed = normalizeImageUrl(src);
  if (!trimmed) return false;

  if (trimmed.startsWith("//")) return false;
  if (trimmed.startsWith("/")) return true;
  if (trimmed.startsWith("data:image/") || trimmed.startsWith("blob:")) return true;

  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export function getSafeImageSrc(src, fallback = "/images/makhana_sig.jpg") {
  const normalized = normalizeImageUrl(src);
  return isValidImageUrl(normalized) ? normalized : fallback;
}

/**
 * Bypass `/_next/image` optimization for data/blob URIs, dynamic `/api/media/*`
 * routes, and external `http(s)://` URLs so arbitrary admin-entered URLs do not
 * throw `next-image-unconfigured-host` or trigger server-side image fetches.
 */
export function shouldUnoptimizeImage(src) {
  if (typeof src !== "string") return false;
  const trimmed = src.trim();
  if (!trimmed) return false;

  return (
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:") ||
    trimmed.startsWith("/api/media/") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://")
  );
}

import { isIP } from "node:net";

const UNROUTABLE_HOSTS = new Set(["0.0.0.0", "::", "[::]"]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function parseSafeHost(rawHost) {
  if (typeof rawHost !== "string") return null;
  const candidate = rawHost.split(",", 1)[0].trim();
  if (!candidate || candidate.length > 255 || /[\s@/\\?#]/.test(candidate)) return null;
  try {
    const parsed = new URL(`http://${candidate}`);
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || UNROUTABLE_HOSTS.has(hostname) || UNROUTABLE_HOSTS.has(parsed.host.toLowerCase())) {
      return null;
    }
    return {
      host: parsed.host.toLowerCase(),
      hostname,
      hasPort: Boolean(parsed.port),
    };
  } catch {
    return null;
  }
}

function resolveForwardedProtocol(request) {
  const raw = request.headers.get("x-forwarded-proto");
  if (typeof raw === "string") {
    const proto = raw.split(",", 1)[0].trim().toLowerCase();
    if (proto === "https" || proto === "http") return `${proto}:`;
  }
  return null;
}

function resolveOriginProtocol(request, hostInfo) {
  const forwardedProto = resolveForwardedProtocol(request);
  if (forwardedProto) return forwardedProto;
  try {
    const requestUrl = new URL(request.url);
    if (requestUrl.protocol === "https:") return "https:";
    if (
      process.env.NODE_ENV === "production" &&
      hostInfo &&
      !hostInfo.hasPort &&
      !LOCAL_HOSTS.has(hostInfo.hostname) &&
      isIP(hostInfo.hostname) === 0
    ) {
      return "https:";
    }
    if (requestUrl.protocol === "http:") return "http:";
  } catch {
    // Fall through to default
  }
  return process.env.NODE_ENV === "production" ? "https:" : "http:";
}

function parseConfiguredSiteOrigin() {
  const raw = process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || "";
  if (!raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if ((parsed.protocol === "https:" || parsed.protocol === "http:") && !UNROUTABLE_HOSTS.has(parsed.hostname.toLowerCase())) {
      return parsed.origin;
    }
  } catch {
    // Ignore invalid site URL env
  }
  return null;
}

function isAllowedConfiguredHost(hostname, configuredOrigin) {
  if (!configuredOrigin) return true;
  if (LOCAL_HOSTS.has(hostname)) return true;
  try {
    const configuredHost = new URL(configuredOrigin).hostname.toLowerCase();
    const stripWww = (value) => value.replace(/^www\./, "");
    return hostname === configuredHost || stripWww(hostname) === stripWww(configuredHost);
  } catch {
    return false;
  }
}

/**
 * Resolve the public origin for a request, avoiding internal bind hosts such as 0.0.0.0
 * used by Next.js standalone servers behind reverse proxies.
 */
export function resolvePublicOrigin(request) {
  const configuredSiteOrigin = parseConfiguredSiteOrigin();
  const forwardedHost = parseSafeHost(request.headers.get("x-forwarded-host"));
  const hostHeader = parseSafeHost(request.headers.get("host"));
  const chosenHost = forwardedHost || hostHeader;
  if (chosenHost) {
    if (!isAllowedConfiguredHost(chosenHost.hostname, configuredSiteOrigin)) {
      return configuredSiteOrigin;
    }
    const protocol = resolveOriginProtocol(request, chosenHost);
    return `${protocol}//${chosenHost.host}`;
  }

  try {
    const requestUrl = new URL(request.url);
    if (
      (requestUrl.protocol === "https:" || requestUrl.protocol === "http:") &&
      !UNROUTABLE_HOSTS.has(requestUrl.hostname.toLowerCase()) &&
      isAllowedConfiguredHost(requestUrl.hostname.toLowerCase(), configuredSiteOrigin)
    ) {
      return requestUrl.origin;
    }
  } catch {
    // Ignore invalid request.url
  }

  return configuredSiteOrigin;
}

/**
 * Build a safe same-site redirect target for relative application paths.
 * Falls back to a relative path when no routable public origin is known.
 */
export function buildSafeRedirectTarget(request, path) {
  const safePath = typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/\\")
    ? path
    : "/";
  const origin = resolvePublicOrigin(request);
  if (!origin) return { url: safePath, isRelative: true };
  return { url: new URL(safePath, origin).toString(), isRelative: false };
}

/** Reject browser requests initiated by a different origin. Requests without browser-origin metadata remain supported for trusted server clients. */
export function isSameOriginMutation(request) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") return false;

  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    const allowedOrigins = new Set();

    const hostHeader = parseSafeHost(request.headers.get("host"));
    if (hostHeader) {
      allowedOrigins.add(`${resolveOriginProtocol(request, hostHeader)}//${hostHeader.host}`);
    }

    const forwardedHost = parseSafeHost(request.headers.get("x-forwarded-host"));
    if (forwardedHost) {
      allowedOrigins.add(`${resolveOriginProtocol(request, forwardedHost)}//${forwardedHost.host}`);
    }

    try {
      const requestUrl = new URL(request.url);
      if (!UNROUTABLE_HOSTS.has(requestUrl.hostname.toLowerCase())) {
        allowedOrigins.add(requestUrl.origin);
      }
    } catch {
      // Ignore unparseable request.url
    }

    const configuredSiteOrigin = parseConfiguredSiteOrigin();
    if (configuredSiteOrigin) allowedOrigins.add(configuredSiteOrigin);

    return allowedOrigins.has(originUrl.origin);
  } catch {
    return false;
  }
}

export function parseGeocodeCoordinates(latitude, longitude) {
  if (
    typeof latitude !== "string" ||
    typeof longitude !== "string" ||
    latitude.length === 0 ||
    longitude.length === 0 ||
    latitude.length > 32 ||
    longitude.length > 32
  ) return null;

  const parsedLatitude = Number(latitude);
  const parsedLongitude = Number(longitude);
  if (
    !Number.isFinite(parsedLatitude) ||
    parsedLatitude < -90 ||
    parsedLatitude > 90 ||
    !Number.isFinite(parsedLongitude) ||
    parsedLongitude < -180 ||
    parsedLongitude > 180
  ) return null;

  return { latitude: parsedLatitude, longitude: parsedLongitude };
}

export async function readBoundedJson(request, maxBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError("maxBytes must be a positive safe integer.");
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") return { ok: false, status: 415, error: "Content-Type must be application/json." };

  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) return { ok: false, status: 400, error: "Content-Length is invalid." };
    const length = Number(declaredLength);
    if (!Number.isSafeInteger(length)) return { ok: false, status: 400, error: "Content-Length is invalid." };
    if (length > maxBytes) return { ok: false, status: 413, error: "Request body is too large." };
  }

  if (!request.body) return { ok: false, status: 400, error: "A JSON request body is required." };
  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try { await reader.cancel(); } catch {}
        return { ok: false, status: 413, error: "Request body is too large." };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  } catch {
    try { await reader.cancel(); } catch {}
    return { ok: false, status: 400, error: "Request body must contain valid JSON." };
  } finally {
    reader.releaseLock();
  }
}

export function isValidCheckoutQuantity(quantity) {
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= 20;
}

export function getTrustedClientIp(request, trustedVercelProxy) {
  if (!trustedVercelProxy) return null;
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (!forwardedFor) return null;
  const clientIp = forwardedFor.split(",", 1)[0].trim();
  return isIP(clientIp) ? clientIp : null;
}

export { getComboDiscountPercent, comboQuantityQualifies } from "./combo-pricing.mjs";

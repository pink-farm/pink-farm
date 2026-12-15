export function normalizeImageUrl(src: string | null | undefined): string;
export function isValidImageUrl(src: unknown): src is string;
export function getSafeImageSrc(
  src: string | null | undefined,
  fallback?: string,
): string;
export function shouldUnoptimizeImage(src: string | null | undefined): boolean;

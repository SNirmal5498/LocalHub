/**
 * Determines whether a merchant offer is currently active and within its configured validity window.
 */
export function isOfferCurrentlyValid(offer: any, now = new Date()): boolean {
  if (!offer?.isActive) return false;
  if (offer.startDate && new Date(offer.startDate) > now) return false;
  if (offer.endDate && new Date(offer.endDate) < now) return false;
  return true;
}

/**
 * Escapes user-supplied regex metacharacters so partial search patterns are safe in MongoDB queries.
 */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

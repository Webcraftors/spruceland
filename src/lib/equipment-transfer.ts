/** Pure rules for moving a scale between an owner's sites; the backend transfer function stays the authority. */
export interface TransferLocation { id: string; name: string; status: string; city?: string | null }

const CLOSED = new Set(["inactive", "archived"]);

/** Only the owner's open sites other than the current one can receive the equipment. */
export function transferDestinations(locations: TransferLocation[], currentLocationId: string | null | undefined): TransferLocation[] {
  return locations.filter(l => !CLOSED.has(l.status) && l.id !== currentLocationId);
}

/** Returns the problem to show the user, or null when the transfer may be submitted. */
export function transferProblem(input: { destinationId: string; reason: string; currentLocationId: string | null | undefined; locations: TransferLocation[] }): string | null {
  if (!input.destinationId) return "Choose the site the equipment is moving to.";
  if (input.destinationId === input.currentLocationId) return "The equipment is already at that site.";
  if (!transferDestinations(input.locations, input.currentLocationId).some(l => l.id === input.destinationId)) return "That site is not available for this company.";
  if (!input.reason.trim()) return "Give a reason for the move; it is kept in the equipment history.";
  return null;
}

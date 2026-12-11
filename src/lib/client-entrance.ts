import type { PortalOrganization } from "@/lib/portal-access";

/** A dedicated client address is /client/{organization-slug}; the slug is the only company hint it carries. */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const RESERVED = new Set(["app", "stgl"]);
const KEY = "spruceland.client.entrance";

export function normalizeClientSlug(raw: string | null | undefined): string | null {
  const slug = (raw ?? "").trim().toLowerCase();
  return SLUG.test(slug) && !RESERVED.has(slug) ? slug : null;
}

/** On a dedicated address only that company is offered, so no other customer is ever listed. */
export function organizationsForEntrance(list: PortalOrganization[], slug: string | null): PortalOrganization[] {
  return slug ? list.filter(o => o.slug === slug) : list;
}

export function rememberClientEntrance(slug: string | null) {
  try { if (slug) localStorage.setItem(KEY, slug); else localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}

export function readClientEntrance(): string | null {
  try { return normalizeClientSlug(localStorage.getItem(KEY)); } catch { return null; }
}

/** Dedicated company addresses are invitation-only; open account creation stays on the shared address until the public app exists. */
export function entranceAllowsSignup(slug: string | null): boolean {
  return slug === null;
}

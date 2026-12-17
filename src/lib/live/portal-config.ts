import { call, type Row } from "@/lib/live/api";

/**
 * Client portal setup and activation. get_client_portal_configuration / save_client_portal_configuration
 * are installed in the live database (tracker, PORTAL-02) but their signatures are NOT in this repo or
 * the generated types. So, per the repo rule for uncertain contracts:
 *  - reads are shaped defensively (whatever object comes back is shown field by field);
 *  - the save sends back only the keys the database returned (no invented keys), and the parameter
 *    names below are a GUESS that fails loudly ("could not find the function") if wrong — it can't
 *    write anything unexpected. Listed in build-status.md as needing confirmation once the database runs.
 */
export const ACTIVATION_KEYS = ["is_active", "portal_active", "active", "is_enabled", "enabled", "activated"] as const;

export function configObject(value: unknown): Row | null {
  const root = value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;
  if (!root) return null;
  for (const k of ["configuration", "portal_configuration"]) {
    const inner = root[k];
    if (inner && typeof inner === "object" && !Array.isArray(inner)) return inner as Row;
  }
  return root;
}

export function activationKey(config: Row | null): string | null {
  if (!config) return null;
  return ACTIVATION_KEYS.find((k) => typeof config[k] === "boolean") ?? null;
}

const READ_ONLY = /(^id$|_id$|_at$|_by$|^version$|record_version|^slug$)/;
/** Fields a person may edit: scalar values the database returned, minus ids, timestamps and the slug. */
export function editableFields(config: Row | null): { key: string; kind: "boolean" | "number" | "text" }[] {
  if (!config) return [];
  return Object.entries(config)
    .filter(([k, v]) => !READ_ONLY.test(k) && (typeof v === "boolean" || typeof v === "number" || typeof v === "string" || v === null))
    .map(([k, v]) => ({ key: k, kind: typeof v === "boolean" ? "boolean" as const : typeof v === "number" ? "number" as const : "text" as const }));
}

/** Only keys already present are sent back; types are kept. */
export function changedConfig(original: Row, edits: Row): Row {
  const out: Row = { ...original };
  for (const [k, v] of Object.entries(edits)) {
    if (!(k in original)) continue;
    const before = original[k];
    out[k] = typeof before === "number" ? Number(v) : typeof before === "boolean" ? Boolean(v) : v === "" ? null : v;
  }
  return out;
}

export const readPortalConfiguration = (organizationId: string) =>
  call<Row>("get_client_portal_configuration", { p_organization_id: organizationId });
// GUESSED parameter names (see header). Fails loudly if the live signature differs.
export const savePortalConfiguration = (organizationId: string, configuration: Row) =>
  call<Row>("save_client_portal_configuration", { p_organization_id: organizationId, p_configuration: configuration });

export function isSignatureMismatch(error: unknown) {
  return /PGRST202|could not find the function|does not exist|42883|schema cache/i.test(error instanceof Error ? error.message : String(error ?? ""));
}

import type { ClientPortalBranding } from "@/domain/types";

type Row = Record<string, unknown>;
const asRow = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;

/** Only safe web image URLs are persisted into the locally cached session. */
export function safePortalLogoUrl(value: unknown): string | null {
  const raw = text(value);
  if (!raw || /[\\\u0000-\u0020]/.test(raw)) return null;
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.includes("..")) return raw;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.toString() : null;
  } catch { return null; }
}

export function safePortalColor(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const short = /^#([0-9a-f]{3})$/i.exec(raw);
  if (short?.[1]) return `#${short[1].split("").map(char => char + char).join("")}`.toLowerCase();
  return /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : null;
}

function channel(hex: string, offset: number) { return Number.parseInt(hex.slice(offset, offset + 2), 16) / 255; }
function luminance(hex: string) {
  const [r, g, b] = [channel(hex, 1), channel(hex, 3), channel(hex, 5)].map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}
function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

/** Accept the configuration object itself or an access response containing it. */
export function normalizePortalBranding(value: unknown): ClientPortalBranding | null {
  const root = asRow(value);
  const config = { ...root, ...asRow(root["portal_configuration"]), ...asRow(root["configuration"]) };
  const branding = {
    portalName: text(config["portal_name"]) ?? text(config["display_name"]) ?? text(config["brand_name"]),
    logoUrl: safePortalLogoUrl(config["portal_logo_url"] ?? config["logo_public_url"] ?? config["logo_url"]),
    primaryColor: safePortalColor(config["primary_color"] ?? config["brand_primary_color"]),
  };
  return branding.portalName || branding.logoUrl || branding.primaryColor ? branding : null;
}

/** Dynamic values come from administrator-managed configuration, never from a URL query parameter. */
export function clientBrandStyle(branding: ClientPortalBranding | null | undefined): Record<string, string> {
  const color = safePortalColor(branding?.primaryColor);
  if (!color) return {};
  const light = "#ffffff";
  const dark = "#172033";
  return {
    "--primary": color,
    "--ring": color,
    "--primary-foreground": contrast(color, light) >= contrast(color, dark) ? light : dark,
  };
}

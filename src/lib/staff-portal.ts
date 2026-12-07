import type { PortalAccess } from "@/lib/portal-access";
import type { Role, Session } from "@/lib/session";

export type StaffPortal = "stgl" | "super-admin";
export type StaffPortalAccess = StaffPortal | "any";

const STAFF_ROLES: Role[] = ["owner", "head_tech", "technician", "administrator", "crm"];

/** Maps server-verified access to a session, or rejects an account at the wrong entrance. */
export function sessionForStaffPortal(access: PortalAccess, portal: StaffPortalAccess): Session | null {
  const staffRole = STAFF_ROLES.includes(access.staff_role as Role) ? access.staff_role as Role : null;
  if (portal === "super-admin" && !access.platform_admin) return null;
  if (portal === "stgl" && !staffRole) return null;
  if (portal === "any" && !access.platform_admin && !staffRole) return null;

  const role: Role = staffRole ?? "administrator";
  return {
    name: access.full_name || "Team member",
    role,
    location: "Both",
    subcontractor: false,
    platformAdmin: access.platform_admin,
    canInvite: access.organizations.some(o => o.can_invite),
  };
}

export function staffPortalCopy(portal: StaffPortal) {
  return portal === "super-admin"
    ? {
        title: "Super Admin sign-in",
        accountTitle: "Create Super Admin account",
        description: "Restricted to approved Spruceland Super Admin accounts.",
        eyebrow: "Super Administration",
        otherPortal: "stgl" as const,
        otherLabel: "STGL Owner & staff sign-in",
      }
    : {
        title: "STGL Owner & staff sign-in",
        accountTitle: "Create staff account",
        description: "For approved Owners, Administrators and operational staff.",
        eyebrow: "STGL Operations Console",
        otherPortal: "super-admin" as const,
        otherLabel: "Super Admin sign-in",
      };
}

import { describe, expect, it } from "vitest";
import type { PortalAccess } from "@/lib/portal-access";
import { sessionForStaffPortal } from "@/lib/staff-portal";

const access = (platform_admin: boolean, staff_role: string | null): PortalAccess => ({
  user_id: "user-1",
  full_name: "Test User",
  employee_ref: null,
  platform_admin,
  staff_role,
  organizations: [],
});

describe("separate staff portal entrances", () => {
  it("allows only platform administrators at the Super Admin entrance", () => {
    expect(sessionForStaffPortal(access(false, "owner"), "super-admin")).toBeNull();
    expect(sessionForStaffPortal(access(true, null), "super-admin")?.platformAdmin).toBe(true);
  });

  it("allows an Owner or Administrator at the STGL entrance", () => {
    expect(sessionForStaffPortal(access(false, "owner"), "stgl")?.role).toBe("owner");
    expect(sessionForStaffPortal(access(false, "administrator"), "stgl")?.role).toBe("administrator");
  });

  it("rejects a Super Admin without an STGL staff role at the STGL entrance", () => {
    expect(sessionForStaffPortal(access(true, null), "stgl")).toBeNull();
  });

  it("allows one account holding both roles to use either entrance", () => {
    const both = access(true, "owner");
    expect(sessionForStaffPortal(both, "super-admin")?.role).toBe("owner");
    expect(sessionForStaffPortal(both, "stgl")?.role).toBe("owner");
  });

  it("keeps the shared console guard available to either authorized audience", () => {
    expect(sessionForStaffPortal(access(true, null), "any")).not.toBeNull();
    expect(sessionForStaffPortal(access(false, "technician"), "any")).not.toBeNull();
    expect(sessionForStaffPortal(access(false, null), "any")).toBeNull();
  });
});

describe("separate staff addresses", () => {
  it("gives each staff audience its own sign-in address", async () => {
    const { staffEntrancePath } = await import("@/lib/staff-portal");
    expect(staffEntrancePath("super-admin")).toBe("/super-admin");
    expect(staffEntrancePath("stgl")).toBe("/stgl");
  });

  it("opens people and access for Super Admins and operations for STGL staff", async () => {
    const { staffHomePath } = await import("@/lib/staff-portal");
    expect(staffHomePath("super-admin", { canInvite: true })).toBe("/invitations");
    expect(staffHomePath("stgl", { canInvite: true })).toBe("/dashboard");
    expect(staffHomePath("super-admin", { canInvite: false })).toBe("/dashboard");
  });
});

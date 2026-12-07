import { supabase } from "@/integrations/supabase/client";
import type { Session } from "@/lib/session";
import { readPortalAccess } from "@/lib/portal-access";
import { sessionForStaffPortal, type StaffPortalAccess } from "@/lib/staff-portal";

/** Resolves server-verified staff access; each entrance can enforce its own audience. */
export async function resolveStaffSession(portal: StaffPortalAccess = "any"): Promise<Session | null> {
  const access = await readPortalAccess(supabase);
  return access ? sessionForStaffPortal(access, portal) : null;
}

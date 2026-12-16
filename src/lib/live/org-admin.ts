import { call, type Row } from "@/lib/live/api";

/**
 * Organization administration: members, custom roles and sites. Every function here is a thin,
 * typed wrapper around a documented, permission-checking database function (see
 * src/integrations/supabase/types.ts for the generated signatures this was built against). Nothing
 * here guesses at an undocumented contract — if a write isn't backed by a function below, it isn't
 * exposed in the UI yet.
 *
 * Shared by the STGL Team/Permissions pages (scoped to the STGL organization) and the Super Admin
 * Organizations screens (scoped to whichever organization is selected), so permission/role/site
 * management isn't built twice.
 */

// ---- Members -------------------------------------------------------------

export interface ManagedMember extends Row {
  member_id: string;
  full_name: string;
  email: string;
  phone: string;
  employee_ref: string;
  membership_status: string;
  role_ids: string[];
  department_ids: string[];
  location_ids: string[];
  application_ids: string[];
  is_protected: boolean;
  can_manage: boolean;
  joined_at: string;
}

export function getManagedMembers(organizationId: string, opts: { membershipStatus?: string; limit?: number; offset?: number } = {}) {
  return call<ManagedMember[]>("get_managed_members", {
    p_organization_id: organizationId,
    p_membership_status: opts.membershipStatus,
    p_limit: opts.limit ?? 200,
    p_offset: opts.offset ?? 0,
  });
}

export function canManageMembers(organizationId: string) {
  return call<boolean>("can_manage_members", { p_organization_id: organizationId });
}

export function setMemberStatus(args: { organizationId: string; memberId: string; status: string; expectedStatus: string; reason: string }) {
  return call("set_member_status", {
    p_organization_id: args.organizationId,
    p_member_id: args.memberId,
    p_status: args.status,
    p_expected_status: args.expectedStatus,
    p_reason: args.reason,
  });
}

export function setMemberRoles(args: { organizationId: string; memberId: string; roleIds: string[]; expectedRoleIds: string[]; reason: string }) {
  return call("set_member_roles", {
    p_organization_id: args.organizationId,
    p_member_id: args.memberId,
    p_role_ids: args.roleIds,
    p_expected_role_ids: args.expectedRoleIds,
    p_reason: args.reason,
  });
}

export interface AssignableRole extends Row { role_id: string; role_name: string; description: string; permission_count: number }

export function getAssignableMemberRoles(organizationId: string) {
  return call<AssignableRole[]>("get_assignable_member_roles", { p_organization_id: organizationId });
}

// ---- Roles & permissions ---------------------------------------------------

export interface ManagedRole extends Row {
  role_id: string;
  role_name: string;
  description: string;
  is_system_role: boolean;
  is_protected: boolean;
  member_count: number;
  permission_count: number;
  created_at: string;
  updated_at: string;
}

export function getManagedRoles(organizationId: string) {
  return call<ManagedRole[]>("get_managed_roles", { p_organization_id: organizationId });
}

export function canManageRoles(organizationId: string) {
  return call<boolean>("can_manage_roles", { p_organization_id: organizationId });
}

export interface RolePermission extends Row { permission_id: string; permission_code: string; module: string; description: string; is_delegable: boolean }

export function getManagedRolePermissions(organizationId: string, roleId: string) {
  return call<RolePermission[]>("get_managed_role_permissions", { p_organization_id: organizationId, p_role_id: roleId });
}

export function getDelegablePermissions(organizationId: string) {
  return call<RolePermission[]>("get_delegable_permissions", { p_organization_id: organizationId });
}

export function createCustomRole(args: { organizationId: string; name: string; description?: string }) {
  return call("create_custom_role", { p_organization_id: args.organizationId, p_name: args.name, p_description: args.description });
}

export function updateCustomRole(args: { organizationId: string; roleId: string; name: string; description: string }) {
  return call("update_custom_role", { p_organization_id: args.organizationId, p_role_id: args.roleId, p_name: args.name, p_description: args.description });
}

export function deleteCustomRole(args: { organizationId: string; roleId: string; reason: string }) {
  return call("delete_custom_role", { p_organization_id: args.organizationId, p_role_id: args.roleId, p_reason: args.reason });
}

// ---- Locations / sites ------------------------------------------------------

export interface ManagedLocation extends Row {
  id: string;
  name: string;
  location_type: string;
  location_code: string | null;
  status: string;
  city: string | null;
  province: string | null;
  country: string | null;
  parent_location_id: string | null;
}

export function getManagedLocations(organizationId: string, includeInactive = false) {
  return call<ManagedLocation[]>("get_managed_locations", { p_organization_id: organizationId, p_include_inactive: includeInactive });
}

export function getOrganizationLocationTypes(organizationId: string, includeInactive = false) {
  return call<Row[]>("get_organization_location_types", { p_organization_id: organizationId, p_include_inactive: includeInactive });
}

export function createLocation(args: { organizationId: string; name: string; locationType: string; locationCode?: string; address?: string; city?: string; province?: string; country?: string; parentLocationId?: string }) {
  return call("create_location", {
    p_organization_id: args.organizationId, p_name: args.name, p_location_type: args.locationType,
    p_location_code: args.locationCode, p_address: args.address, p_city: args.city,
    p_province: args.province, p_country: args.country, p_parent_location_id: args.parentLocationId,
  });
}

export function updateLocation(args: { organizationId: string; locationId: string; name: string; locationType: string; locationCode: string; address: string; city: string; province: string; country: string; parentLocationId: string }) {
  return call("update_location", {
    p_organization_id: args.organizationId, p_location_id: args.locationId, p_name: args.name,
    p_location_type: args.locationType, p_location_code: args.locationCode, p_address: args.address,
    p_city: args.city, p_province: args.province, p_country: args.country, p_parent_location_id: args.parentLocationId,
  });
}

export function setLocationStatus(args: { organizationId: string; locationId: string; status: string; reason: string }) {
  return call("set_location_status", { p_organization_id: args.organizationId, p_location_id: args.locationId, p_status: args.status, p_reason: args.reason });
}

// ---- Organization lifecycle (Super Admin only — every function below still re-checks the caller server-side) ----

export function createClientOrganization(args: { name: string; slug: string }) {
  return call("create_client_organization", { p_name: args.name, p_slug: args.slug });
}

export function updateOrganization(args: { organizationId: string; name: string }) {
  return call("update_organization", { p_organization_id: args.organizationId, p_name: args.name });
}

export function setOrganizationStatus(args: { organizationId: string; status: string; reason: string }) {
  return call("set_organization_status", { p_organization_id: args.organizationId, p_status: args.status, p_reason: args.reason });
}

export interface OrgApplication extends Row {
  application_id: string;
  application_code: string;
  application_name: string;
  application_type: string;
  application_status: string;
  is_enabled: boolean;
  is_registered: boolean;
  is_protected: boolean;
  assigned_members: number;
}

export function getManagedOrganizationApplications(organizationId: string) {
  return call<OrgApplication[]>("get_managed_organization_applications", { p_organization_id: organizationId });
}

export function setOrganizationApplicationStatus(args: { organizationId: string; applicationId: string; enabled: boolean; expectedEnabled: boolean; reason: string }) {
  return call("set_organization_application_status", {
    p_organization_id: args.organizationId, p_application_id: args.applicationId,
    p_enabled: args.enabled, p_expected_enabled: args.expectedEnabled, p_reason: args.reason,
  });
}

export interface OrgConfigSetting extends Row {
  setting_key: string;
  display_name: string;
  description: string;
  module: string;
  value_type: string;
  default_value: unknown;
  effective_value: unknown;
  is_overridden: boolean;
  organization_editable: boolean;
}

export function getOrganizationConfiguration(organizationId: string) {
  return call<OrgConfigSetting[]>("get_organization_configuration", { p_organization_id: organizationId });
}

export function setOrganizationSetting(args: { organizationId: string; settingKey: string; value: unknown }) {
  return call("set_organization_setting", { p_organization_id: args.organizationId, p_setting_key: args.settingKey, p_value: args.value });
}

export function resetOrganizationSetting(args: { organizationId: string; settingKey: string }) {
  return call("reset_organization_setting", { p_organization_id: args.organizationId, p_setting_key: args.settingKey });
}

export function canManageOrganization(organizationId: string) {
  return call<boolean>("can_manage_organization", { p_organization_id: organizationId });
}

// ---- Client 360 read-only composition (equipment, compliance, breakdowns, jobs, maintenance) ----
// Equipment/compliance/maintenance are owned by the client but serviced by STGL, so each call needs
// both the acting organization (the signed-in staff member's own org) and the owning organization
// (the client being viewed) — exactly the pattern already used on the Equipment & ZMA page.

export function listEquipmentForOwner(actorOrganizationId: string, ownerOrganizationId: string, opts: { limit?: number; offset?: number } = {}) {
  return call<Row[]>("list_equipment", { p_actor_organization_id: actorOrganizationId, p_owner_organization_id: ownerOrganizationId, p_limit: opts.limit ?? 200, p_offset: opts.offset ?? 0 });
}

export function listEquipmentComplianceForOwner(actorOrganizationId: string, ownerOrganizationId: string, dueWithinDays = 60) {
  return call<Row[]>("list_equipment_compliance_status", { p_actor_organization_id: actorOrganizationId, p_owner_organization_id: ownerOrganizationId, p_due_within_days: dueWithinDays });
}

export function listMaintenanceScheduleForOwner(actorOrganizationId: string, ownerOrganizationId: string, opts: { limit?: number } = {}) {
  return call<Row[]>("list_equipment_maintenance_schedule", { p_actor_organization_id: actorOrganizationId, p_owner_organization_id: ownerOrganizationId, p_limit: opts.limit ?? 100 });
}

export function listBreakdownsForOrganization(organizationId: string, opts: { limit?: number; status?: string } = {}) {
  return call<Row[]>("list_breakdowns", { p_organization_id: organizationId, p_status: opts.status ?? null, p_limit: opts.limit ?? 100, p_offset: 0 });
}

export function listJobsForOrganization(organizationId: string, opts: { limit?: number } = {}) {
  return call<Row[]>("list_jobs", { p_organization_id: organizationId, p_view: "all", p_limit: opts.limit ?? 100, p_offset: 0 });
}

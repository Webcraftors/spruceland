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

/** Name and Employee ID are what a client's sign-off is checked against, so people can't set their own (0022). */
export function setMemberIdentity(args: { organizationId: string; memberId: string; fullName: string; employeeRef: string; reason: string }) {
  return call("set_member_identity", {
    p_organization_id: args.organizationId, p_member_id: args.memberId,
    p_full_name: args.fullName, p_employee_ref: args.employeeRef, p_reason: args.reason,
  });
}

// ---- Use limits (0022, platform admins) ---------------------------------------

export interface UsageLimit extends Row { action: string; label: string; max_uses: number; staff_max_uses: number; window_seconds: number }

export function listUsageLimits() { return call<UsageLimit[]>("list_usage_limits", {}); }

export function setUsageLimit(args: { action: string; maxUses: number; staffMaxUses: number; windowSeconds: number; reason: string }) {
  return call("set_usage_limit", { p_action: args.action, p_max_uses: args.maxUses, p_staff_max_uses: args.staffMaxUses, p_window_seconds: args.windowSeconds, p_reason: args.reason });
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

/** Assign permissions to a custom role (live function set_role_permissions). The database only accepts permissions the
 *  caller is themselves allowed to delegate, and refuses system/protected roles. */
export function setRolePermissions(args: { organizationId: string; roleId: string; permissionIds: string[]; expectedPermissionIds: string[]; reason: string }) {
  return call("set_role_permissions", {
    p_organization_id: args.organizationId, p_role_id: args.roleId,
    p_permission_ids: args.permissionIds, p_expected_permission_ids: args.expectedPermissionIds, p_reason: args.reason,
  });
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

// ---- Audit trail (migration 0010; not applied while the database is paused) ----

export interface AuditEntry extends Row {
  id: string;
  created_at: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  organization_id: string | null;
  organization_name: string | null;
  actor_user_id: string | null;
  actor_name: string | null;
  ip_address: string | null;
  old_values: unknown;
  new_values: unknown;
  metadata: unknown;
}

export function listAuditLogs(opts: { organizationId?: string | null; entityType?: string | null; action?: string | null; actorUserId?: string | null; limit?: number; offset?: number } = {}) {
  return call<AuditEntry[]>("list_audit_logs", {
    p_organization_id: opts.organizationId ?? null,
    p_entity_type: opts.entityType ?? null,
    p_action: opts.action ?? null,
    p_actor_user_id: opts.actorUserId ?? null,
    p_limit: opts.limit ?? 200,
    p_offset: opts.offset ?? 0,
  });
}

/** True when the error means the function isn't in the database yet (migration 0010 unapplied). */
export function isMissingFunction(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /PGRST202|does not exist|could not find the function|42883|schema cache/i.test(message);
}

// ---- Departments (reads need migration 0010; writes already exist) ----

export interface ManagedDepartment extends Row {
  id: string;
  name: string;
  description: string | null;
  status: string;
  parent_department_id: string | null;
  parent_name: string | null;
  member_count: number;
}

export function listManagedDepartments(organizationId: string, includeInactive = true) {
  return call<ManagedDepartment[]>("list_managed_departments", { p_organization_id: organizationId, p_include_inactive: includeInactive });
}

export function createDepartment(args: { organizationId: string; name: string; description?: string; parentDepartmentId?: string }) {
  return call("create_department", { p_organization_id: args.organizationId, p_name: args.name, p_description: args.description, p_parent_department_id: args.parentDepartmentId });
}

export function updateDepartment(args: { organizationId: string; departmentId: string; name: string; description: string; parentDepartmentId: string | null }) {
  return call("update_department", { p_organization_id: args.organizationId, p_department_id: args.departmentId, p_name: args.name, p_description: args.description, p_parent_department_id: args.parentDepartmentId });
}

export function setDepartmentStatus(args: { organizationId: string; departmentId: string; status: string; reason: string }) {
  return call("set_department_status", { p_organization_id: args.organizationId, p_department_id: args.departmentId, p_status: args.status, p_reason: args.reason });
}

// ---- Member application and resource assignments ----

export function setMemberApplications(args: { organizationId: string; memberId: string; applicationIds: string[]; expectedApplicationIds: string[]; reason: string }) {
  return call("set_member_applications", { p_organization_id: args.organizationId, p_member_id: args.memberId, p_application_ids: args.applicationIds, p_expected_application_ids: args.expectedApplicationIds, p_reason: args.reason });
}

export function setMemberResourceAssignments(args: { organizationId: string; memberId: string; departmentIds: string[]; expectedDepartmentIds: string[]; locationIds: string[]; expectedLocationIds: string[]; reason: string }) {
  return call("set_member_resource_assignments", {
    p_organization_id: args.organizationId, p_member_id: args.memberId,
    p_department_ids: args.departmentIds, p_expected_department_ids: args.expectedDepartmentIds,
    p_location_ids: args.locationIds, p_expected_location_ids: args.expectedLocationIds, p_reason: args.reason,
  });
}

// ---- Equipment reference data (configuration) ----
// get_equipment_configuration returns an untyped Json document whose key names are not documented
// in this repository, so the reader below discovers sections at runtime instead of assuming them.
// The save_* functions below ARE fully documented, so editing works regardless of the read shape.

export function getEquipmentConfiguration(organizationId: string, includeInactive = true) {
  return call<Record<string, unknown>>("get_equipment_configuration", { p_organization_id: organizationId, p_include_inactive: includeInactive });
}

export function saveEquipmentCategory(args: { organizationId: string; categoryCode: string; displayName: string; description?: string; sortOrder?: number; status?: string }) {
  return call("save_equipment_category", { p_organization_id: args.organizationId, p_category_code: args.categoryCode, p_display_name: args.displayName, p_description: args.description, p_sort_order: args.sortOrder, p_status: args.status });
}

export function saveEquipmentType(args: { organizationId: string; typeCode: string; displayName: string; categoryId: string; description?: string; sortOrder?: number; status?: string }) {
  return call("save_equipment_type", { p_organization_id: args.organizationId, p_type_code: args.typeCode, p_display_name: args.displayName, p_category_id: args.categoryId, p_description: args.description, p_sort_order: args.sortOrder, p_status: args.status });
}

export function saveEquipmentCondition(args: { organizationId: string; conditionCode: string; displayName: string; description?: string; sortOrder?: number; status?: string }) {
  return call("save_equipment_condition", { p_organization_id: args.organizationId, p_condition_code: args.conditionCode, p_display_name: args.displayName, p_description: args.description, p_sort_order: args.sortOrder, p_status: args.status });
}

export function saveLocationTypeConfig(args: { organizationId: string; typeCode: string; displayName: string; description?: string; sortOrder?: number; status?: string }) {
  return call("save_location_type", { p_organization_id: args.organizationId, p_type_code: args.typeCode, p_display_name: args.displayName, p_description: args.description, p_sort_order: args.sortOrder, p_status: args.status });
}

/** manufacturer/model/maintenance-type take a required id. Passing null for a new record is the
 *  conventional upsert reading but is NOT documented anywhere in this repo — a wrong guess fails
 *  loudly on the call rather than writing bad data, and must be confirmed once the database runs. */
export function saveEquipmentManufacturer(args: { organizationId: string; manufacturerId: string | null; manufacturerName: string; description?: string; websiteUrl?: string; status?: string }) {
  return call("save_equipment_manufacturer", { p_organization_id: args.organizationId, p_manufacturer_id: args.manufacturerId, p_manufacturer_name: args.manufacturerName, p_description: args.description, p_website_url: args.websiteUrl, p_status: args.status });
}

export function saveEquipmentModel(args: { organizationId: string; modelId: string | null; modelName: string; manufacturerId: string; equipmentTypeId: string; modelNumber?: string; description?: string; status?: string }) {
  return call("save_equipment_model", { p_organization_id: args.organizationId, p_model_id: args.modelId, p_model_name: args.modelName, p_manufacturer_id: args.manufacturerId, p_equipment_type_id: args.equipmentTypeId, p_model_number: args.modelNumber, p_description: args.description, p_status: args.status });
}

export function saveEquipmentMaintenanceType(args: { organizationId: string; maintenanceTypeId: string | null; typeCode: string; displayName: string; description?: string; defaultIntervalValue?: number; defaultIntervalUnit?: string; sortOrder?: number; status?: string }) {
  return call("save_equipment_maintenance_type", { p_organization_id: args.organizationId, p_maintenance_type_id: args.maintenanceTypeId, p_type_code: args.typeCode, p_display_name: args.displayName, p_description: args.description, p_default_interval_value: args.defaultIntervalValue, p_default_interval_unit: args.defaultIntervalUnit, p_sort_order: args.sortOrder, p_status: args.status });
}

export function canManageEquipmentConfiguration(organizationId: string) {
  return call<boolean>("can_manage_equipment_configuration", { p_organization_id: organizationId });
}

// ---- Notification settings ----

export interface NotificationSetting extends Row {
  event_type: string;
  in_app: boolean;
  email: boolean;
  push: boolean;
  email_recipients: string[];
}

export function listNotificationSettings() {
  return call<NotificationSetting[]>("list_notification_settings");
}

export function saveNotificationSetting(args: { eventType: string; inApp: boolean; email: boolean; push: boolean; emailRecipients: string[] }) {
  return call("save_notification_setting", { p_event_type: args.eventType, p_in_app: args.inApp, p_email: args.email, p_push: args.push, p_email_recipients: args.emailRecipients });
}

// ---- Equipment change requests ----

export function listEquipmentChangeRequests(actorOrganizationId: string, ownerOrganizationId: string, status?: string) {
  return call<Row[]>("list_equipment_change_requests", { p_actor_organization_id: actorOrganizationId, p_owner_organization_id: ownerOrganizationId, p_status: status ?? null, p_limit: 100, p_offset: 0 });
}

export function reviewEquipmentChangeRequest(args: { actorOrganizationId: string; requestId: string; reason: string }) {
  return call("review_equipment_change_request", { p_actor_organization_id: args.actorOrganizationId, p_request_id: args.requestId, p_reason: args.reason });
}

export function resolveEquipmentChangeRequest(args: { actorOrganizationId: string; requestId: string; decision: string; reason: string }) {
  return call("resolve_equipment_change_request", { p_actor_organization_id: args.actorOrganizationId, p_request_id: args.requestId, p_decision: args.decision, p_reason: args.reason });
}

// ---- Knowledge base (migration 0011; not applied while the database is paused) ----

export interface KnowledgeSummary extends Row {
  id: string;
  title: string;
  slug: string;
  category: string;
  summary: string | null;
  status: string;
  revision: number;
  updated_at: string;
  updated_by_name: string | null;
  attachment_count: number;
  open_corrections: number;
}

export interface KnowledgeArticle extends KnowledgeSummary {
  body: string;
  can_manage: boolean;
  attachments: { id: string; object_key: string; file_name: string; mime_type: string | null; size_bytes: number | null; created_at: string }[];
  revisions: { revision: number; note: string | null; edited_at: string; edited_by_name: string | null }[];
  corrections: { id: string; note: string; status: string; created_at: string; submitted_by_name: string | null; resolution_note: string | null }[];
}

export function listKnowledgeArticles(opts: { search?: string; category?: string; status?: string } = {}) {
  return call<KnowledgeSummary[]>("list_knowledge_articles", { p_search: opts.search || null, p_category: opts.category || null, p_status: opts.status || null, p_limit: 100, p_offset: 0 });
}

export function getKnowledgeArticle(articleId: string) {
  return call<KnowledgeArticle>("get_knowledge_article", { p_article_id: articleId });
}

export function saveKnowledgeArticle(args: { articleId?: string | null; title: string; category: string; summary: string; body: string; status: string; note?: string }) {
  return call<KnowledgeArticle>("save_knowledge_article", { p_article_id: args.articleId ?? null, p_title: args.title, p_category: args.category, p_summary: args.summary, p_body: args.body, p_status: args.status, p_note: args.note ?? null });
}

export function setKnowledgeArticleStatus(args: { articleId: string; status: string; reason: string }) {
  return call("set_knowledge_article_status", { p_article_id: args.articleId, p_status: args.status, p_reason: args.reason });
}

export function registerKnowledgeAttachment(args: { articleId: string; objectKey: string; fileName: string; mimeType?: string; sizeBytes?: number }) {
  return call("register_knowledge_attachment", { p_article_id: args.articleId, p_object_key: args.objectKey, p_file_name: args.fileName, p_mime_type: args.mimeType ?? null, p_size_bytes: args.sizeBytes ?? null });
}

export function archiveKnowledgeAttachment(args: { attachmentId: string; reason: string }) {
  return call("archive_knowledge_attachment", { p_attachment_id: args.attachmentId, p_reason: args.reason });
}

export function submitKnowledgeCorrection(args: { articleId: string; note: string }) {
  return call("submit_knowledge_correction", { p_article_id: args.articleId, p_note: args.note });
}

export function resolveKnowledgeCorrection(args: { correctionId: string; decision: "accepted" | "declined"; note?: string }) {
  return call("resolve_knowledge_correction", { p_correction_id: args.correctionId, p_decision: args.decision, p_note: args.note ?? null });
}

export const KNOWLEDGE_BUCKET = "knowledge-attachments";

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

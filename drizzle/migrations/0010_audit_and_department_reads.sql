-- 0010: read access for audit logs and departments.
--
-- Both tables already exist and are already written to by shipped code, but neither had an exposed
-- read function, so the Super Admin audit trail and department management had nothing to call.
-- These are new functions authored here (not guesses at an existing undocumented contract).
--
-- Follows the conventions used by every shipped function in this project: SECURITY DEFINER with
-- search_path='', fully-qualified public.* references, the caller checked with the existing
-- permission helpers, no table grants, and EXECUTE revoked from PUBLIC/anon.
--
-- NOT APPLIED YET: the hosted database is paused (workspace out of Cloud credits). Apply this with
-- the rest of the pending work once it is resumed, then regenerate
-- src/integrations/supabase/types.ts so the frontend gets generated types for both functions.

CREATE OR REPLACE FUNCTION public.list_audit_logs(p_organization_id uuid DEFAULT NULL, p_entity_type text DEFAULT NULL, p_action text DEFAULT NULL, p_actor_user_id uuid DEFAULT NULL, p_from timestamptz DEFAULT NULL, p_to timestamptz DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_admin boolean;
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 v_admin := public.is_platform_admin();
 -- Platform admins read across every organization; everyone else must name one organization they
 -- are allowed to administer. Audit history is never readable by ordinary members.
 IF NOT v_admin THEN
  IF p_organization_id IS NULL THEN RAISE EXCEPTION 'An organization is required' USING ERRCODE='42501'; END IF;
  IF NOT public.can_manage_organization(p_organization_id) THEN RAISE EXCEPTION 'Audit access denied' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',l.id,'created_at',l.created_at,'action',l.action,'entity_type',l.entity_type,'entity_id',l.entity_id,'organization_id',l.organization_id,'organization_name',(SELECT o.name FROM public.organizations o WHERE o.id=l.organization_id),'actor_user_id',l.actor_user_id,'actor_name',(SELECT pr.full_name FROM public.profiles pr WHERE pr.id=l.actor_user_id),'ip_address',l.ip_address::text,'old_values',l.old_values,'new_values',l.new_values,'metadata',l.metadata) ORDER BY l.created_at DESC) FROM (SELECT a.* FROM public.audit_logs a WHERE (v_admin OR a.organization_id=p_organization_id) AND (p_organization_id IS NULL OR a.organization_id=p_organization_id) AND (p_entity_type IS NULL OR a.entity_type=p_entity_type) AND (p_action IS NULL OR a.action=p_action) AND (p_actor_user_id IS NULL OR a.actor_user_id=p_actor_user_id) AND (p_from IS NULL OR a.created_at>=p_from) AND (p_to IS NULL OR a.created_at<=p_to) ORDER BY a.created_at DESC LIMIT LEAST(COALESCE(p_limit,100),500) OFFSET GREATEST(COALESCE(p_offset,0),0)) l),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.list_managed_departments(p_organization_id uuid, p_include_inactive boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 -- Reading an organization's own department structure is open to its members; creating, renaming
 -- and deactivating departments stays with the existing create_department / update_department /
 -- set_department_status functions, which do their own authority checks.
 IF NOT (public.is_platform_admin() OR public.is_org_member(p_organization_id)) THEN RAISE EXCEPTION 'Department access denied' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'description',d.description,'status',d.status,'parent_department_id',d.parent_department_id,'parent_name',(SELECT p.name FROM public.departments p WHERE p.id=d.parent_department_id),'member_count',(SELECT count(*) FROM public.department_members dm WHERE dm.department_id=d.id),'created_at',d.created_at) ORDER BY d.name) FROM public.departments d WHERE d.organization_id=p_organization_id AND (p_include_inactive OR d.status='active')),'[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION public.list_audit_logs(uuid,text,text,uuid,timestamptz,timestamptz,integer,integer),public.list_managed_departments(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.list_audit_logs(uuid,text,text,uuid,timestamptz,timestamptz,integer,integer),public.list_managed_departments(uuid,boolean) TO authenticated,service_role;

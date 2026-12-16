-- 0012: assign permissions to a custom role.
--
-- get_managed_roles, get_managed_role_permissions, get_delegable_permissions and
-- can_delegate_permission already exist, so a role's permission set can be read and the caller's
-- delegation rights can be checked — but no function exposed the write, which left the Permissions
-- screen read-only and meant a Super Admin could create a role but never give it anything.
--
-- Safety properties:
--   * only callers who can manage roles in that organization;
--   * system and protected roles are never re-permissioned here;
--   * every permission added must be one the caller is personally allowed to delegate
--     (can_delegate_permission), so nobody can grant authority they don't hold;
--   * removals are limited to delegable permissions too, so a lesser admin cannot strip a
--     permission they were never entitled to manage;
--   * expected-value check for concurrency, matching set_member_roles / set_member_status;
--   * the change is written to audit_logs with before/after sets.
--
-- NOT APPLIED YET: the hosted database is paused. Apply with 0010 and 0011 once it is resumed,
-- then regenerate src/integrations/supabase/types.ts.

CREATE OR REPLACE FUNCTION public.set_role_permissions(p_organization_id uuid, p_role_id uuid, p_permission_ids uuid[], p_expected_permission_ids uuid[], p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.roles%ROWTYPE; v_current uuid[]; v_target uuid[]; v_add uuid[]; v_remove uuid[]; v_bad uuid;
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 IF NOT public.can_manage_roles(p_organization_id) THEN RAISE EXCEPTION 'Role management access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;

 SELECT * INTO r FROM public.roles WHERE id=p_role_id AND organization_id=p_organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Role not found' USING ERRCODE='42501'; END IF;
 IF r.is_system_role OR r.is_protected THEN RAISE EXCEPTION 'System and protected roles cannot be re-permissioned' USING ERRCODE='22023'; END IF;

 SELECT coalesce(array_agg(rp.permission_id ORDER BY rp.permission_id),'{}') INTO v_current FROM public.role_permissions rp WHERE rp.role_id=p_role_id;
 SELECT coalesce(array_agg(DISTINCT x ORDER BY x),'{}') INTO v_target FROM unnest(coalesce(p_permission_ids,'{}'::uuid[])) AS x;

 -- Concurrency: the caller must have been looking at the set that is actually stored.
 IF v_current IS DISTINCT FROM (SELECT coalesce(array_agg(DISTINCT y ORDER BY y),'{}') FROM unnest(coalesce(p_expected_permission_ids,'{}'::uuid[])) AS y)
  THEN RAISE EXCEPTION 'This role changed while you were editing it. Reload and try again.' USING ERRCODE='40001'; END IF;

 SELECT coalesce(array_agg(a),'{}') INTO v_add FROM (SELECT unnest(v_target) EXCEPT SELECT unnest(v_current)) AS t(a);
 SELECT coalesce(array_agg(b),'{}') INTO v_remove FROM (SELECT unnest(v_current) EXCEPT SELECT unnest(v_target)) AS t(b);

 -- Nobody grants or revokes authority they are not entitled to delegate.
 SELECT p INTO v_bad FROM unnest(v_add || v_remove) AS t(p) WHERE NOT public.can_delegate_permission(p_organization_id,p) LIMIT 1;
 IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'You are not allowed to delegate one of these permissions' USING ERRCODE='42501'; END IF;

 DELETE FROM public.role_permissions WHERE role_id=p_role_id AND permission_id = ANY(v_remove);
 INSERT INTO public.role_permissions(role_id,permission_id) SELECT p_role_id, p FROM unnest(v_add) AS t(p) ON CONFLICT DO NOTHING;

 INSERT INTO public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,old_values,new_values,metadata)
 VALUES(p_organization_id,auth.uid(),'role.permissions_changed','role',p_role_id,jsonb_build_object('permission_ids',to_jsonb(v_current)),jsonb_build_object('permission_ids',to_jsonb(v_target)),jsonb_build_object('reason',p_reason,'added',to_jsonb(v_add),'removed',to_jsonb(v_remove)));

 RETURN jsonb_build_object('role_id',p_role_id,'permission_ids',to_jsonb(v_target),'added',to_jsonb(v_add),'removed',to_jsonb(v_remove));
END $$;

REVOKE ALL ON FUNCTION public.set_role_permissions(uuid,uuid,uuid[],uuid[],text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_role_permissions(uuid,uuid,uuid[],uuid[],text) TO authenticated,service_role;

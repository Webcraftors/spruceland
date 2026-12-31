DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions; CREATE SCHEMA cron; CREATE SCHEMA net; CREATE SCHEMA vault;
CREATE TABLE auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text, phone text, raw_user_meta_data jsonb DEFAULT '{}', raw_app_meta_data jsonb DEFAULT '{}', email_confirmed_at timestamptz, last_sign_in_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), deleted_at timestamptz, banned_until timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claim.role', true),''),'authenticated') $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $$;
CREATE FUNCTION auth.email() RETURNS text LANGUAGE sql STABLE AS $$ SELECT email FROM auth.users WHERE id = auth.uid() $$;
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean DEFAULT false, file_size_limit bigint, allowed_mime_types text[], owner uuid, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, path_tokens text[], created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), last_accessed_at timestamptz);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
CREATE FUNCTION storage.filename(name text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
CREATE FUNCTION storage.extension(name text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT reverse(split_part(reverse(name),'.',1)) $$;
CREATE TABLE cron.job (jobid bigserial primary key, jobname text, schedule text, command text, active boolean default true);
CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO cron.job(jobname,schedule,command) VALUES ($1,$2,$3) RETURNING jobid $$;
CREATE FUNCTION cron.unschedule(job_name text) RETURNS boolean LANGUAGE sql AS $$ DELETE FROM cron.job WHERE jobname=$1 RETURNING true $$;
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 1000) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
GRANT USAGE ON SCHEMA auth, storage TO anon, authenticated, service_role;
-- Minimal stand-in for the core schema that predates the numbered migrations (Stages 1–2 were applied
-- by hand, so organizations/profiles/roles/... are not in drizzle/migrations). Column shapes follow
-- src/integrations/supabase/types.ts; helper functions keep the same names and meaning but simplified
-- bodies. This exists ONLY so new migrations can be exercised on a local Postgres while the hosted
-- database is paused. It is not the real schema and must never be applied anywhere else.
CREATE TABLE public.organizations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, organization_type text NOT NULL, slug text NOT NULL UNIQUE, status text NOT NULL DEFAULT 'active', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.profiles (id uuid PRIMARY KEY, full_name text, email text, phone text, employee_ref text, avatar_url text, client_context jsonb, status text NOT NULL DEFAULT 'active', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id), name text NOT NULL, description text, is_system_role boolean NOT NULL DEFAULT false, is_protected boolean NOT NULL DEFAULT false, leadership_key text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (organization_id, name));
CREATE TABLE public.permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), permission_code text NOT NULL UNIQUE, module text NOT NULL, description text, is_delegable boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.role_permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), role_id uuid NOT NULL REFERENCES public.roles(id), permission_id uuid NOT NULL REFERENCES public.permissions(id), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (role_id, permission_id));
CREATE TABLE public.organization_members (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id), user_id uuid NOT NULL REFERENCES public.profiles(id), membership_status text NOT NULL DEFAULT 'active', joined_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (organization_id, user_id));
CREATE TABLE public.member_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), member_id uuid NOT NULL REFERENCES public.organization_members(id), organization_id uuid NOT NULL REFERENCES public.organizations(id), role_id uuid NOT NULL REFERENCES public.roles(id), assigned_at timestamptz NOT NULL DEFAULT now(), UNIQUE (member_id, role_id));
CREATE TABLE public.platform_admins (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.profiles(id), status text NOT NULL DEFAULT 'active', notes text, granted_by uuid, granted_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, actor_user_id uuid, action text NOT NULL, entity_type text NOT NULL, entity_id uuid, old_values jsonb, new_values jsonb, metadata jsonb NOT NULL DEFAULT '{}', ip_address inet, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.locations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id), name text NOT NULL, location_type text NOT NULL DEFAULT 'store', address text, city text, province text, country text, location_code text, parent_location_id uuid, status text NOT NULL DEFAULT 'active', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());

CREATE FUNCTION public.is_active_user() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.status = 'active') $$;
CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.platform_admins a WHERE a.user_id = auth.uid() AND a.status = 'active') $$;
CREATE FUNCTION public.is_org_member(p_organization_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.organization_id = p_organization_id AND m.user_id = auth.uid() AND m.membership_status = 'active') $$;
CREATE FUNCTION public.has_org_permission(p_organization_id uuid, p_permission_code text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.organization_members m JOIN public.member_roles mr ON mr.member_id = m.id JOIN public.role_permissions rp ON rp.role_id = mr.role_id JOIN public.permissions p ON p.id = rp.permission_id
  WHERE m.organization_id = p_organization_id AND m.user_id = auth.uid() AND m.membership_status = 'active' AND p.permission_code = p_permission_code) $$;
CREATE FUNCTION public.can_manage_roles(p_organization_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.is_platform_admin() OR public.has_org_permission(p_organization_id, 'role.manage') $$;
CREATE FUNCTION public.can_delegate_permission(p_organization_id uuid, p_permission_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.is_platform_admin() $$;
-- Stand-in: the real can_manage_organization is not in the repository; here, Owner role or platform admin.
CREATE FUNCTION public.can_manage_organization(p_organization_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.is_platform_admin() OR EXISTS (SELECT 1 FROM public.organization_members m JOIN public.member_roles mr ON mr.member_id = m.id JOIN public.roles r ON r.id = mr.role_id
  WHERE m.user_id = auth.uid() AND m.organization_id = p_organization_id AND r.name = 'Owner') $$;
CREATE TABLE public.equipment (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, location_id uuid, department_id uuid, equipment_name text, equipment_code text, equipment_type text, serial_number text, asset_tag text, manufacturer text, model text, status text DEFAULT 'active', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE TABLE public.member_locations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), member_id uuid, organization_id uuid, location_id uuid);
CREATE FUNCTION public.has_location_access(a uuid, b uuid) RETURNS boolean LANGUAGE sql AS 'select public.is_org_member(a)';
CREATE FUNCTION public.can_access_equipment(a uuid, b text) RETURNS boolean LANGUAGE sql AS 'select true';
CREATE TABLE public.equipment_maintenance_occurrences (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
-- Stand-ins for live-only functions and tables used by 0022.
CREATE FUNCTION public.can_manage_members(p_organization_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.is_platform_admin() OR EXISTS (SELECT 1 FROM public.organization_members m JOIN public.member_roles mr ON mr.member_id = m.id JOIN public.roles r ON r.id = mr.role_id
  WHERE m.user_id = auth.uid() AND m.membership_status = 'active' AND m.organization_id = p_organization_id AND r.name IN ('Owner','Admin','Client Admin')) $$;
CREATE FUNCTION public.is_protected_membership(p_member_id uuid, p_organization_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.member_roles mr JOIN public.roles r ON r.id = mr.role_id WHERE mr.member_id = p_member_id AND mr.organization_id = p_organization_id AND r.name = 'Owner') $$;
CREATE TABLE public.user_invitations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, invited_by uuid NOT NULL, email text NOT NULL);

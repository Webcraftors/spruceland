-- Test fixtures: one STGL organization, one client, and users for each finance audience.
INSERT INTO public.organizations(id, name, organization_type, slug) VALUES
 ('00000000-0000-0000-0000-00000000a001','Spruceland Technologies Group','stgl','stgl'),
 ('00000000-0000-0000-0000-00000000c001','Yalelo','client','yalelo');
INSERT INTO public.roles(organization_id, name, is_system_role) SELECT '00000000-0000-0000-0000-00000000a001', n, true FROM unnest(ARRAY['Owner','Admin','Manager','Department Head','Technician']) n;
INSERT INTO public.roles(organization_id, name, is_system_role) SELECT '00000000-0000-0000-0000-00000000c001', n, true FROM unnest(ARRAY['Client Admin','Store Manager']) n;
INSERT INTO public.company_branding(organization_id, legal_name, tax_number, address) VALUES ('00000000-0000-0000-0000-00000000a001','Spruceland Technologies Group Ltd','1000000000','Plot 1, Lusaka');
INSERT INTO public.profiles(id, full_name, email) VALUES
 ('00000000-0000-0000-0000-0000000000a1','Olive Owner','owner@example.com'),
 ('00000000-0000-0000-0000-0000000000a2','Adam Admin','admin@example.com'),
 ('00000000-0000-0000-0000-0000000000a3','Ann Accountant','accountant@example.com'),
 ('00000000-0000-0000-0000-0000000000a4','Tom Technician','tech@example.com'),
 ('00000000-0000-0000-0000-0000000000c1','Cara Client','client@example.com'),
 ('00000000-0000-0000-0000-0000000000f1','Sam Superadmin','super@example.com');
INSERT INTO public.platform_admins(user_id) VALUES ('00000000-0000-0000-0000-0000000000f1');
INSERT INTO public.organization_members(organization_id, user_id) VALUES
 ('00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-0000000000a1'),
 ('00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-0000000000a2'),
 ('00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-0000000000a3'),
 ('00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-0000000000a4'),
 ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-0000000000c1');
-- Called by run.sh after migrations (so the Accountant role exists).
CREATE TABLE public._fixture_roles(user_id uuid, org uuid, role text);
INSERT INTO public._fixture_roles VALUES
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000a001','Owner'),
 ('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-00000000a001','Admin'),
 ('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-00000000a001','Manager'),
 ('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-00000000a001','Accountant'),
 ('00000000-0000-0000-0000-0000000000a4','00000000-0000-0000-0000-00000000a001','Technician'),
 ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-00000000c001','Client Admin');

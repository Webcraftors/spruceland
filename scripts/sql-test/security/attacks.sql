-- Each block is an attack from the security review, run as the attacker. It must be refused.
SET client_min_messages = warning;
CREATE SCHEMA t; GRANT USAGE ON SCHEMA t TO authenticated;
CREATE FUNCTION t.be(p uuid) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub', coalesce(p::text,''), false) $$;
-- Runs p_sql and insists it fails with the given code.
CREATE FUNCTION t.refused(p_name text, p_sql text, p_code text DEFAULT '42501') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE <> p_code THEN RAISE EXCEPTION 'FAILED % : expected %, got % %', p_name, p_code, SQLSTATE, SQLERRM; END IF; RETURN; END;
 RAISE EXCEPTION 'FAILED % : the attack succeeded', p_name;
END $$;
CREATE FUNCTION t.ok(p_name text, p_ok boolean) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAILED %', p_name; END IF; END $$;
\set owner '''00000000-0000-0000-0000-0000000000a1'''
\set acct '''00000000-0000-0000-0000-0000000000a3'''
\set tech '''00000000-0000-0000-0000-0000000000a4'''
\set client '''00000000-0000-0000-0000-0000000000c1'''
\set worker '''00000000-0000-0000-0000-0000000000c2'''
\set super '''00000000-0000-0000-0000-0000000000f1'''
\set stgl '''00000000-0000-0000-0000-00000000a001'''
\set yalelo '''00000000-0000-0000-0000-00000000c001'''
\set job '''10000000-0000-0000-0000-000000000001'''
\set card '''20000000-0000-0000-0000-000000000001'''
\o /dev/null

INSERT INTO permissions(permission_code,module) VALUES ('breakdown.view','x'),('breakdown.report','x'),('breakdown.manage','x'),('location.scope.organization','x'),('job.execute','x'),('job.manage','x') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id) SELECT r.id,p.id FROM roles r, permissions p WHERE
 (r.name IN ('Client Admin','Store Manager') AND p.permission_code IN ('breakdown.view','breakdown.report','location.scope.organization')) OR (r.name='Technician' AND p.permission_code='job.execute')
 OR (r.name='Owner' AND (p.permission_code IN ('breakdown.manage','job.manage') OR p.permission_code LIKE 'finance.%')) ON CONFLICT DO NOTHING;
INSERT INTO profiles(id,full_name,email,employee_ref) VALUES (:worker,'Wes Worker','worker@example.com','EMP-2');
INSERT INTO organization_members(organization_id,user_id) VALUES (:yalelo,:worker);
INSERT INTO _fixture_roles VALUES (:worker,:yalelo,'Store Manager');
INSERT INTO member_roles(member_id, organization_id, role_id) SELECT m.id, f.org, r.id FROM _fixture_roles f JOIN organization_members m ON m.user_id=f.user_id AND m.organization_id=f.org JOIN roles r ON r.organization_id=f.org AND r.name=f.role ON CONFLICT DO NOTHING;
CREATE TABLE t.m AS SELECT user_id, organization_id, id FROM organization_members; GRANT SELECT ON t.m TO authenticated;
GRANT USAGE ON SCHEMA public TO authenticated; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO authenticated;
GRANT SELECT, INSERT ON storage.objects TO authenticated;
UPDATE profiles SET employee_ref='EMP-1' WHERE id=:client;
INSERT INTO jobs(id,organization_id,description,status,assigned_technician_id,created_by) VALUES (:job,:yalelo,'fix','closed',:tech,:tech);
INSERT INTO job_cards(id,job_id,organization_id,snapshot,fault_identified,work_carried_out,repair_outcome,signature_method,technician_id,created_by) VALUES (:card,:job,:yalelo,'{}','f','w','fully_resolved','none',:tech,:tech);
INSERT INTO job_events(job_id,action,from_status,to_status,reason,actor_user_id) VALUES (:job,'return','assigned','open','client is always rude',:tech),(:job,'hold','in_progress','on_hold','waiting for a load cell',:tech);

SET ROLE authenticated;
-- Finding 1: signing off as somebody else
SELECT t.be(:client);
SELECT t.refused('rename self', $$UPDATE public.profiles SET full_name='Mary Banda' WHERE id=auth.uid()$$);
SELECT t.refused('change own Employee ID', $$UPDATE public.profiles SET employee_ref='EMP-777' WHERE id=auth.uid()$$);
UPDATE public.profiles SET phone='0970000000' WHERE id=:client;
SELECT t.ok('own phone still editable', (SELECT phone FROM public.profiles WHERE id=:client)='0970000000');
SELECT t.refused('sign as another name', $$SELECT public.approve_repair_card('20000000-0000-0000-0000-000000000001','Mary Banda','EMP-777',true)$$, '22023');
SELECT t.refused('admin renames self', format('SELECT public.set_member_identity(%L,%L,%L,%L,%L)', :yalelo, (SELECT id FROM t.m WHERE user_id=:client), 'Mary Banda','EMP-777','test'));
SELECT t.ok('company admin corrects a colleague', public.set_member_identity(:yalelo,(SELECT id FROM t.m WHERE user_id=:worker),'Wesley Worker','EMP-22','Spelling')->>'full_name'='Wesley Worker');
SELECT t.refused('client admin renames Spruceland staff', format('SELECT public.set_member_identity(%L,%L,%L,%L,%L)', :stgl, (SELECT id FROM t.m WHERE user_id=:tech), 'X Y','E','test'));
SELECT t.be(:worker);
SELECT t.refused('ordinary member renames the admin', format('SELECT public.set_member_identity(%L,%L,%L,%L,%L)', :yalelo, (SELECT id FROM t.m WHERE user_id=:client), 'X Y','E','test'));
RESET ROLE;
INSERT INTO organization_members(organization_id,user_id) VALUES (:stgl,:worker);
SET ROLE authenticated; SELECT t.be(:client);
SELECT t.refused('client admin renames someone who is also Spruceland staff', format('SELECT public.set_member_identity(%L,%L,%L,%L,%L)', :yalelo, (SELECT id FROM t.m WHERE user_id=:worker), 'X Y','E','test'));
SELECT t.be(:super);
SELECT t.ok('Spruceland corrects the company admin', public.set_member_identity(:yalelo,(SELECT id FROM t.m WHERE user_id=:client),'Cara Client','EMP-1','Check')->>'employee_ref'='EMP-1');
RESET ROLE;
DELETE FROM organization_members WHERE organization_id=:stgl AND user_id=:worker;
SELECT t.ok('identity changes are in the audit trail', (SELECT count(*) FROM audit_logs WHERE action='member.identity_changed')=2);
SET ROLE authenticated; SELECT t.be(:client);
SELECT t.ok('honest sign-off still works', public.approve_repair_card(:card,'Cara Client','EMP-1',true) IS NOT NULL);
SELECT t.ok('client does not see the account behind an approval', NOT (public.get_repair_card(:card)->'client_approval' ? 'approved_by_account'));

-- Finding 9: internal reasons
SELECT t.ok('return reason hidden from the client', public.get_job(:job)::text NOT LIKE '%rude%');
SELECT t.ok('hold reason still shown to the client', public.get_job(:job)::text LIKE '%load cell%');
SELECT t.be(:owner);
SELECT t.ok('Spruceland sees the return reason', public.get_job(:job)::text LIKE '%rude%');
SELECT t.ok('Spruceland sees who approved', public.get_repair_card(:card)->'client_approval'->>'approved_by_account'='client@example.com');

-- Finding 2: flooding
SELECT t.be(:client);
SELECT count(public.report_breakdown(:yalelo,NULL,NULL,'ticket '||g)) FROM generate_series(1,10) g;
SELECT t.refused('11th ticket in an hour', $$SELECT public.report_breakdown('00000000-0000-0000-0000-00000000c001',NULL,NULL,'one more')$$, 'PT429');
SELECT t.be(:worker);
SELECT t.ok('a colleague is not held back', public.report_breakdown(:yalelo,NULL,NULL,'scale is mine') IS NOT NULL);
SELECT t.refused('raise own limit', $$SELECT public.set_usage_limit('ticket',9999,9999,3600,'please')$$);
SELECT t.refused('reset own counter', $$SELECT public.usage_take('ticket','x',true)$$);
SELECT t.refused('count against an address', $$SELECT public.use_address_limit('sage_agent','1.1.1.1')$$);
SELECT t.refused('delete counting rows', $$DELETE FROM public.usage_events$$);
SELECT t.be(:super);
SELECT t.ok('Super Admin adjusts a limit', (public.set_usage_limit('ticket',11,60,3600,'Busy store')->>'max_uses')::int=11);
SELECT t.be(:client);
SELECT t.ok('new limit works at once', public.report_breakdown(:yalelo,NULL,NULL,'the 11th') IS NOT NULL);
RESET ROLE; UPDATE usage_events SET used_at=used_at-interval '61 minutes' WHERE subject=:client; SET ROLE authenticated;
SELECT t.ok('limit clears with time', public.report_breakdown(:yalelo,NULL,NULL,'raised later') IS NOT NULL);
SELECT count(public.use_my_limit('invitation')) FROM generate_series(1,20);
SELECT t.ok('21st invitation refused with a wait', (SELECT NOT (r->>'allowed')::boolean AND (r->>'retry_after')::int BETWEEN 1 AND 3600 FROM public.use_my_limit('invitation') r));

-- Escalation notes
RESET ROLE; UPDATE breakdowns SET escalated_at=now(), escalation_reason='client threatening to leave' WHERE fault_description='scale is mine'; SET ROLE authenticated;
SELECT t.ok('escalation note hidden in the list', public.list_breakdowns(:yalelo)::text NOT LIKE '%threatening%');
RESET ROLE; CREATE TABLE t.b AS SELECT id FROM breakdowns WHERE fault_description='scale is mine'; GRANT SELECT ON t.b TO authenticated; SET ROLE authenticated;
SELECT t.ok('escalation note hidden in the record', public.get_breakdown_record((SELECT id FROM t.b))::text NOT LIKE '%threatening%');
SELECT t.be(:owner);
SELECT t.ok('Spruceland sees the escalation note', public.list_breakdowns(:yalelo)::text LIKE '%threatening%' AND public.get_breakdown_record((SELECT id FROM t.b))::text LIKE '%threatening%');

-- Finding 4: people who left
SELECT t.be(:tech); SELECT t.ok('technician reads own card', public.get_job_card(:card) IS NOT NULL);
SELECT t.be(:worker); SELECT public.get_breakdown_email_draft((SELECT id FROM t.b));
RESET ROLE; UPDATE organization_members SET membership_status='suspended' WHERE user_id IN (:tech,:worker); SET ROLE authenticated;
SELECT t.be(:tech); SELECT t.refused('removed technician reads a job card', $$SELECT public.get_job_card('20000000-0000-0000-0000-000000000001')$$);
SELECT t.be(:worker); SELECT t.refused('removed client reads an email draft', $$SELECT public.get_breakdown_email_draft((SELECT id FROM t.b))$$);
RESET ROLE; UPDATE organization_members SET membership_status='active' WHERE user_id IN (:tech,:worker); UPDATE profiles SET status='suspended' WHERE id=:tech; SET ROLE authenticated;
SELECT t.be(:tech); SELECT t.refused('suspended technician reads a job card', $$SELECT public.get_job_card('20000000-0000-0000-0000-000000000001')$$);
RESET ROLE; UPDATE profiles SET status='active' WHERE id=:tech;

-- Findings 10 and 14: files
INSERT INTO knowledge_articles(id,organization_id,title,slug,status) VALUES ('30000000-0000-0000-0000-000000000001',:stgl,'Live','live','published'),('30000000-0000-0000-0000-000000000002',:stgl,'Draft','draft','draft');
SET ROLE authenticated; SELECT t.be(:owner);
SELECT t.refused('attach a file under another article', $$SELECT public.register_knowledge_attachment('30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002/a.pdf','a.pdf')$$, '22023');
INSERT INTO storage.objects(bucket_id,name) VALUES ('knowledge-attachments','30000000-0000-0000-0000-000000000001/a.pdf'),('knowledge-attachments','30000000-0000-0000-0000-000000000002/b.pdf'),
 ('finance-files','00000000-0000-0000-0000-00000000a001/samples/s.pdf');
SELECT public.register_knowledge_attachment('30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001/a.pdf','a.pdf');
SELECT public.register_knowledge_attachment('30000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000002/b.pdf','b.pdf');
SELECT t.ok('manager opens every file', (SELECT count(*) FROM storage.objects)=3);
SELECT t.be(:tech);
SELECT t.ok('technician opens only published files', (SELECT array_agg(name) FROM storage.objects)=ARRAY['30000000-0000-0000-0000-000000000001/a.pdf']);
SELECT t.refused('technician uploads a knowledge file', $$INSERT INTO storage.objects(bucket_id,name) VALUES ('knowledge-attachments','30000000-0000-0000-0000-000000000001/x.pdf')$$);
SELECT t.refused('technician uploads a finance file', $$INSERT INTO storage.objects(bucket_id,name) VALUES ('finance-files','00000000-0000-0000-0000-00000000a001/samples/x.pdf')$$);
SELECT t.refused('receipt in a colleague''s folder', $$INSERT INTO storage.objects(bucket_id,name) VALUES ('expense-receipts','00000000-0000-0000-0000-00000000a001/00000000-0000-0000-0000-0000000000a1/x.jpg')$$);
SELECT t.refused('malformed path', $$INSERT INTO storage.objects(bucket_id,name) VALUES ('finance-files','../../x.pdf')$$);
INSERT INTO storage.objects(bucket_id,name) VALUES ('expense-receipts','00000000-0000-0000-0000-00000000a001/00000000-0000-0000-0000-0000000000a4/x.jpg');
SELECT t.ok('technician sees own receipt', EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='expense-receipts'));
SELECT t.be(:client);
SELECT t.ok('client sees none of these files', NOT EXISTS(SELECT 1 FROM storage.objects));

-- Finding 16: image addresses
SELECT t.refused('script address as a photo', $$UPDATE public.profiles SET avatar_url='javascript:alert(1)' WHERE id=auth.uid()$$, '22023');
SELECT t.refused('protocol-relative address', $$UPDATE public.profiles SET avatar_url='//evil.example/x.png' WHERE id=auth.uid()$$, '22023');
UPDATE public.profiles SET avatar_url='https://cdn.example.com/me.png' WHERE id=:client;
UPDATE public.profiles SET avatar_url=:client||'/11111111-2222-3333-4444-555555555555.jpg' WHERE id=:client; -- how the live app stores its own photos
RESET ROLE;
SELECT t.refused('unsafe product image', $$INSERT INTO public.products(sku,name,image_urls) VALUES ('S','N',ARRAY['https://ok.example/a.png','http://x.example/b.png'])$$, '22023');

-- Finding 6: finance email
INSERT INTO sales_documents(id,organization_id,document_type,status,number,client_organization_id,client_name,client_email,currency,created_by)
 VALUES ('40000000-0000-0000-0000-000000000001',:stgl,'invoice','issued','INV-1',:yalelo,'Yalelo','typed@else.example','ZMW',:owner);
SET ROLE authenticated; SELECT t.be(:owner);
\set args '''00000000-0000-0000-0000-00000000a001'',''40000000-0000-0000-0000-000000000001'''
SELECT t.ok('new addresses are reported, the client''s own people are not', public.list_new_document_recipients(:args,ARRAY['typed@else.example','CLIENT@example.com'])=ARRAY['typed@else.example']);
SELECT t.refused('6 addresses', $$SELECT public.record_document_email('00000000-0000-0000-0000-00000000a001','40000000-0000-0000-0000-000000000001',ARRAY['a@b.co','b@b.co','c@b.co','d@b.co','e@b.co','f@b.co'])$$, '22023');
SELECT t.refused('two addresses hidden in one', $$SELECT public.record_document_email('00000000-0000-0000-0000-00000000a001','40000000-0000-0000-0000-000000000001',ARRAY['a@b.co,c@d.co'])$$, '22023');
SELECT count(public.record_document_email(:args,ARRAY['typed@else.example'])) FROM generate_series(1,50);
SELECT t.ok('address is known after the first send', public.list_new_document_recipients(:args,ARRAY['typed@else.example'])='{}');
SELECT t.refused('51st email in a day', $$SELECT public.record_document_email('00000000-0000-0000-0000-00000000a001','40000000-0000-0000-0000-000000000001',ARRAY['a@b.co'])$$, 'PT429');
SELECT t.be(:tech);
SELECT t.refused('technician checks finance addresses', $$SELECT public.list_new_document_recipients('00000000-0000-0000-0000-00000000a001','40000000-0000-0000-0000-000000000001',ARRAY['a@b.co'])$$);

-- Signed out: nothing new is callable
RESET ROLE;
SELECT t.ok('no new function is open to signed-out visitors', NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN
 ('usage_take','usage_require','use_my_limit','use_address_limit','list_usage_limits','set_usage_limit','set_member_identity','list_new_document_recipients','is_safe_image_address','storage_path_organization')
 AND has_function_privilege('anon', p.oid, 'EXECUTE')));
SELECT t.ok('no table access to the limits', NOT has_table_privilege('authenticated','public.usage_limits','SELECT') AND NOT has_table_privilege('anon','public.usage_events','SELECT'));
\o

-- The threats in docs/backend-implementation/16-help-and-support.md, one block each, run as the attacker.
SET client_min_messages = warning;
CREATE SCHEMA t; GRANT USAGE ON SCHEMA t, public TO authenticated, anon;
CREATE FUNCTION t.be(p uuid) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub', coalesce(p::text,''), false) $$;
CREATE FUNCTION t.err(p_sql text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN EXECUTE p_sql; RETURN 'it worked'; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;
CREATE FUNCTION t.refused(p_name text, p_sql text, p_code text DEFAULT '42501') RETURNS void LANGUAGE plpgsql AS $$
DECLARE e text := t.err(p_sql); BEGIN IF e NOT LIKE p_code || ' %' THEN RAISE EXCEPTION 'FAILED % : expected %, got %', p_name, p_code, e; END IF; END $$;
CREATE FUNCTION t.ok(p_name text, p_ok boolean) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAILED %', p_name; END IF; END $$;
CREATE TABLE t.v(k text PRIMARY KEY, id uuid); GRANT ALL ON t.v TO authenticated;
CREATE FUNCTION t.id(p text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM t.v WHERE k = p $$;
CREATE FUNCTION t.ask(p_org uuid, p_subject text) RETURNS uuid LANGUAGE sql AS $$ SELECT (public.open_support_request(p_org, 'other', p_subject, 'Body of ' || p_subject, '/jobs')->>'id')::uuid $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO authenticated, anon;
\set owner '''00000000-0000-0000-0000-0000000000a1'''
\set admin '''00000000-0000-0000-0000-0000000000a2'''
\set tech '''00000000-0000-0000-0000-0000000000a4'''
\set client '''00000000-0000-0000-0000-0000000000c1'''
\set worker '''00000000-0000-0000-0000-0000000000c2'''
\set super '''00000000-0000-0000-0000-0000000000f1'''
\set stgl '''00000000-0000-0000-0000-00000000a001'''
\set yalelo '''00000000-0000-0000-0000-00000000c001'''
\o /dev/null
INSERT INTO profiles(id,full_name,email) VALUES (:worker,'Wes Worker','worker@example.com');
INSERT INTO organization_members(organization_id,user_id) VALUES (:yalelo,:worker);
INSERT INTO _fixture_roles VALUES (:worker,:yalelo,'Store Manager');
INSERT INTO member_roles(member_id, organization_id, role_id) SELECT m.id, f.org, r.id FROM _fixture_roles f JOIN organization_members m ON m.user_id=f.user_id AND m.organization_id=f.org JOIN roles r ON r.organization_id=f.org AND r.name=f.role ON CONFLICT DO NOTHING;

-- Asking: identity comes from our records, and only from one of the caller's own companies.
SET ROLE authenticated; SELECT t.be(:worker);
INSERT INTO t.v SELECT 'q', t.ask(:yalelo, 'My manager and my shifts');
SELECT t.refused('ask as another company', format('SELECT t.ask(%L, %L)', :stgl, 'Hello there'));
SELECT t.refused('screen that is not a path', format('SELECT public.open_support_request(%L,%L,%L,%L,%L)', :yalelo,'other','Hello there','x','https://evil.example'), '23514');
SELECT t.refused('empty question', format('SELECT public.open_support_request(%L,%L,%L,%L)', :yalelo,'other','Hello there',E' \n '), '22023');
SELECT t.refused('enormous question', format('SELECT public.open_support_request(%L,%L,%L,repeat(%L,4001))', :yalelo,'other','Hello there','x'), '22023');
SELECT t.ok('asker sees own question', (public.get_support_request(t.id('q'))->>'mine')::boolean);

-- Privacy: a company administrator, a technician and a stranger all get the answer a made-up id gets.
SELECT t.be(:client);
SELECT t.ok('own manager gets the same answer as for a made-up id', t.err(format('SELECT public.get_support_request(%L)', t.id('q'))) = t.err('SELECT public.get_support_request(gen_random_uuid())'));
SELECT t.refused('own manager reads', format('SELECT public.get_support_request(%L)', t.id('q')), 'P0002');
SELECT t.refused('own manager writes', format('SELECT public.add_support_message(%L,%L)', t.id('q'), 'hi'), 'P0002');
SELECT t.refused('own manager closes', format('SELECT public.close_support_request(%L)', t.id('q')), 'P0002');
SELECT t.refused('own manager opens the staff list', 'SELECT public.list_support_requests()');
SELECT t.refused('own manager reads guide feedback', 'SELECT public.list_guide_feedback()');
SELECT t.refused('client edits the contact details', $$SELECT public.set_support_contact('a@b.co',NULL,NULL)$$);
SELECT t.ok('own manager lists nothing', public.list_my_support_requests() = '[]'::jsonb AND public.support_overview()->'waiting' = 'null'::jsonb);
SELECT t.be(:tech);
SELECT t.refused('technician reads', format('SELECT public.get_support_request(%L)', t.id('q')), 'P0002');
SELECT t.refused('technician opens the staff list', 'SELECT public.list_support_requests()');
SELECT t.refused('technician edits the contact details', $$SELECT public.set_support_contact('a@b.co',NULL,NULL)$$);

-- Tables and helpers cannot be reached around the functions.
SELECT t.be(:owner);
SELECT t.refused('read '||x, 'SELECT * FROM public.'||x) FROM unnest(ARRAY['support_requests','support_messages','help_feedback','support_contact']) x;
SELECT t.refused('helper '||x, 'SELECT '||x) FROM unnest(ARRAY['public.may_answer_support()','public.visible_support_request(gen_random_uuid())','public.erase_support_history(gen_random_uuid())','public.notify_support_team(gen_random_uuid(),''a'',''b'')']) x;
RESET ROLE; SET ROLE anon; SELECT t.be(NULL);
SELECT t.refused('signed out '||x, 'SELECT '||x) FROM unnest(ARRAY['public.support_overview()','public.list_my_support_requests()','public.open_support_request(gen_random_uuid(),''other'',''abc'',''x'')','public.rate_guide(''abc'',true)']) x;
RESET ROLE;
SELECT t.ok('row security is on and forced', (SELECT bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class WHERE oid IN ('public.support_requests'::regclass,'public.support_messages'::regclass,'public.help_feedback'::regclass,'public.support_contact'::regclass)));
SELECT t.ok('server key cannot read questions', NOT has_table_privilege('service_role','public.support_messages','SELECT'));

-- Answering: owner, admin and Super Admin are told and can read; the asker never sees a note.
SELECT t.ok('support is told, once each', (SELECT array_agg(recipient_user_id ORDER BY recipient_user_id) FROM notifications WHERE notification_type='support.asked') = ARRAY[:owner,:admin,:super]::uuid[]);
SELECT t.ok('alerts never carry the text', NOT EXISTS (SELECT 1 FROM notifications WHERE title||coalesce(body,'') LIKE '%shifts%') AND NOT EXISTS (SELECT 1 FROM notification_deliveries WHERE payload::text LIKE '%shifts%'));
SELECT t.ok('nothing in the audit log a company admin reads', NOT EXISTS (SELECT 1 FROM audit_logs WHERE entity_type LIKE 'support%'));
SET ROLE authenticated; SELECT t.be(:owner);
SELECT t.ok('owner reads who asked', public.get_support_request(t.id('q'))->'asker'->>'email' = 'worker@example.com' AND public.get_support_request(t.id('q'))->'asker'->>'role' = 'Store Manager');
SELECT t.ok('a note does not move the question', public.add_support_message(t.id('q'),'SECRET NOTE',true)->>'status' = 'open');
SELECT t.be(:worker);
SELECT t.ok('note hidden from the asker', public.get_support_request(t.id('q'))::text NOT LIKE '%SECRET%' AND public.get_support_request(t.id('q'))::text NOT LIKE '%internal%');
SELECT t.ok('a note is not an unread answer', (public.support_overview()->>'unread')::int = 0);
SELECT t.be(:super);
SELECT t.ok('Super Admin sees the note', public.get_support_request(t.id('q'))::text LIKE '%SECRET%');
SELECT t.ok('answered', public.add_support_message(t.id('q'),'Here is the answer')->>'status' = 'answered');
SELECT t.be(:worker);
SELECT t.ok('answer is unread', (public.support_overview()->>'unread')::int = 1 AND (public.list_my_support_requests()->0->>'unread')::boolean);
SELECT public.get_support_request(t.id('q'));
SELECT t.ok('opening it marks it read', (public.support_overview()->>'unread')::int = 0);
SELECT t.ok('asker cannot write a note', public.add_support_message(t.id('q'),'thanks',true)->>'status' = 'open' AND public.get_support_request(t.id('q'))::text LIKE '%thanks%');
SELECT t.ok('closed', public.close_support_request(t.id('q'))->>'status' = 'closed');
SELECT t.ok('writing again opens it', public.add_support_message(t.id('q'),'one more thing')->>'status' = 'open');
RESET ROLE;
SELECT t.ok('asker told on the client address', (SELECT link FROM notifications WHERE notification_type='support.answered') = '/client/app/help/questions/'||t.id('q'));

-- Flooding: 5 open, 10 a day, 20 messages an hour.
SET ROLE authenticated;
SELECT t.ask(:yalelo,'Question '||g) FROM generate_series(2,5) g;
SELECT t.refused('sixth open question', format('SELECT t.ask(%L,%L)', :yalelo,'Sixth one'), '22023');
SELECT public.close_support_request((x->>'id')::uuid) FROM jsonb_array_elements(public.list_my_support_requests()) x;
SELECT t.ask(:yalelo,'Later '||g) FROM generate_series(6,9) g;
SELECT public.close_support_request((x->>'id')::uuid) FROM jsonb_array_elements(public.list_my_support_requests()) x;
SELECT t.ask(:yalelo,'Tenth one');
SELECT t.refused('eleventh in a day', format('SELECT t.ask(%L,%L)', :yalelo,'Eleventh'), 'PT429');
SELECT public.add_support_message(t.id('q'),'again '||g) FROM generate_series(3,20) g;
SELECT t.refused('21st message in an hour', format('SELECT public.add_support_message(%L,%L)', t.id('q'),'more'), 'PT429');

-- Support staff asking for themselves are treated as the asker.
SELECT t.be(:owner); INSERT INTO t.v SELECT 'own', t.ask(:stgl,'From the owner');
SELECT t.be(:super); SELECT public.add_support_message(t.id('own'),'NOTE ABOUT OWNER',true);
SELECT t.be(:owner); SELECT t.ok('no notes on your own question', public.get_support_request(t.id('own'))::text NOT LIKE '%NOTE ABOUT%');
SELECT t.ok('search', jsonb_array_length(public.list_support_requests(NULL,'from the owner')->'items') = 1 AND jsonb_array_length(public.list_support_requests(NULL,'100%')->'items') = 0);
SELECT t.ok('waiting count', (public.support_overview()->>'waiting')::int = (public.list_support_requests('open')->'counts'->>'open')::int);

-- Contact details: only the confirmed address to begin with, then only what is set, and recorded.
SELECT t.ok('no contact made up', public.support_overview()->'contact' = '{"email":"support@afritechsystemsltd.com","phone":null,"hours":null}'::jsonb);
SELECT t.refused('bad address', $$SELECT public.set_support_contact('not an address',NULL,NULL)$$, '22023');
SELECT t.ok('set', public.set_support_contact('Help@Example.com','','Mon to Fri')->>'email' = 'help@example.com');
RESET ROLE; SELECT t.ok('change recorded', (SELECT count(*) FROM audit_logs WHERE action='support_contact.changed') = 1);

-- Guide feedback: one answer a person, no names for whoever reads it.
SET ROLE authenticated; SELECT t.be(:worker);
SELECT public.rate_guide('raise-ticket',false,'How to add photos'); SELECT public.rate_guide('raise-ticket',true);  SELECT public.rate_guide('raise-ticket',false,'Photos');
SELECT t.refused('bad guide name', $$SELECT public.rate_guide('<b>x</b>',true)$$, '23514');
SELECT t.be(:owner); SELECT t.ok('feedback totals', public.list_guide_feedback() = '[{"guide":"raise-ticket","yes":0,"no":1,"missing":["Photos"]}]'::jsonb);

-- A suspended person is refused, asker or support.
RESET ROLE; UPDATE profiles SET status='suspended' WHERE id IN (:worker,:admin); SET ROLE authenticated;
SELECT t.be(:worker); SELECT t.refused('suspended asker', format('SELECT public.get_support_request(%L)', t.id('q')));
SELECT t.be(:admin); SELECT t.refused('suspended admin', 'SELECT public.list_support_requests()'); SELECT t.refused('suspended admin contact', $$SELECT public.set_support_contact(NULL,NULL,NULL)$$);

-- History cannot be rewritten, except by erasing a person, which happens by itself on deletion.
RESET ROLE;
SELECT t.refused('edit a message', 'UPDATE public.support_messages SET body = ''changed''', '22023');
SELECT t.refused('delete a message', 'DELETE FROM public.support_messages', '22023');
INSERT INTO profiles(id,full_name,email) VALUES ('00000000-0000-0000-0000-0000000000d1','Dee Leaver','dee@example.com');
INSERT INTO organization_members(organization_id,user_id) VALUES (:yalelo,'00000000-0000-0000-0000-0000000000d1');
SET ROLE authenticated; SELECT t.be('00000000-0000-0000-0000-0000000000d1'); INSERT INTO t.v SELECT 'dee', t.ask(:yalelo,'Private matter'); SELECT public.rate_guide('raise-ticket',true,'Dee was here');
SELECT t.be(:owner); SELECT public.add_support_message(t.id('dee'),'Dear Dee');
RESET ROLE; DELETE FROM organization_members WHERE user_id='00000000-0000-0000-0000-0000000000d1';
DELETE FROM profiles WHERE id='00000000-0000-0000-0000-0000000000d1';
SELECT t.ok('erased everywhere', NOT EXISTS (SELECT 1 FROM support_requests r JOIN support_messages m ON m.request_id=r.id WHERE r.id=t.id('dee') AND (r::text||m::text) ~* 'dee |private|dee@') AND NOT EXISTS (SELECT 1 FROM help_feedback WHERE missing LIKE '%Dee%'));
SET ROLE authenticated; SELECT t.be(:owner);
SELECT t.refused('nobody left to answer', format('SELECT public.add_support_message(%L,%L)', t.id('dee'),'hi'), '22023');
SELECT t.ok('other questions untouched', public.get_support_request(t.id('q'))::text LIKE '%Here is the answer%');

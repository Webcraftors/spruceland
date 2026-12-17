-- Tests for 0018 (mail): settings, mailboxes, client domains, ingestion and threading, automatic links,
-- visibility (shared, personal, private, technician, unmatched), notes and @mentions, merge, AI pass.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.as_user(p uuid) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub', p::text, false) $$;
CREATE OR REPLACE FUNCTION pg_temp.expect_error(p_sql text, p_like text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT ILIKE '%'||p_like||'%' THEN RAISE EXCEPTION 'expected error like "%" but got "%" for: %', p_like, SQLERRM, p_sql; END IF; RETURN; END;
 RAISE EXCEPTION 'expected error like "%" but call succeeded: %', p_like, p_sql;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.check(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT coalesce(p_ok,false) THEN RAISE EXCEPTION 'FAILED: %', p_what; END IF; END $$;
CREATE TEMP TABLE m(k text PRIMARY KEY, v jsonb);
GRANT ALL ON m TO authenticated, service_role;
\set stgl '''00000000-0000-0000-0000-00000000a001'''
\set yalelo '''00000000-0000-0000-0000-00000000c001'''
\set owner '''00000000-0000-0000-0000-0000000000a1'''
\set admin '''00000000-0000-0000-0000-0000000000a2'''
\set mgr '''00000000-0000-0000-0000-0000000000a3'''
\set tech '''00000000-0000-0000-0000-0000000000a4'''
\set client '''00000000-0000-0000-0000-0000000000c1'''

-- Records mail can link to
INSERT INTO public.locations(id, organization_id, name) VALUES ('00000000-0000-0000-0000-0000000001c1', :yalelo, 'Kafue store');
INSERT INTO public.equipment(id, organization_id, equipment_name, serial_number, location_id) VALUES ('00000000-0000-0000-0000-0000000001e1', :yalelo, 'Weighbridge 60t', 'WB-778', '00000000-0000-0000-0000-0000000001c1');
INSERT INTO public.breakdowns(id, organization_id, reference, location_id, fault_description) VALUES ('00000000-0000-0000-0000-0000000001b1', :yalelo, 'BD-2026-00001', '00000000-0000-0000-0000-0000000001c1', 'Display dead');
INSERT INTO public.jobs(id, organization_id, reference, breakdown_id, assigned_technician_id, created_by) VALUES ('00000000-0000-0000-0000-0000000001f1', :yalelo, 'JOB-2026-0001', '00000000-0000-0000-0000-0000000001b1', :tech, :owner);
INSERT INTO public.jobs(id, organization_id, reference, created_by) VALUES ('00000000-0000-0000-0000-0000000001f2', :yalelo, 'JOB-2026-0002', :owner);

-- Ingest refuses while capture is off
SET ROLE service_role;
SELECT pg_temp.expect_error($$SELECT public.mail_ingest_message('{"message_id":"x@y","from":{"address":"a@b.com"}}')$$, 'switched off');
RESET ROLE;

-- Signed-in users cannot call service functions
SET ROLE authenticated;
SELECT pg_temp.as_user(:owner);
SELECT pg_temp.expect_error($$SELECT public.mail_ingest_message('{}')$$, 'permission denied');
SELECT pg_temp.expect_error($$SELECT public.mail_ai_queue(5)$$, 'permission denied');

-- Settings: only managers; validation
SELECT pg_temp.as_user(:mgr);
SELECT pg_temp.expect_error(format('SELECT public.save_mail_settings(%L, ''{"enabled":true}'', ''go'')', :stgl), 'denied');
SELECT pg_temp.as_user(:client);
SELECT pg_temp.expect_error(format('SELECT public.get_mail_settings(%L)', :stgl), 'denied');
SELECT pg_temp.as_user(:owner);
SELECT pg_temp.expect_error(format('SELECT public.save_mail_settings(%L, ''{"enabled":true}'', '''')', :stgl), 'reason');
SELECT pg_temp.expect_error(format('SELECT public.save_mail_settings(%L, ''{"colour":"red"}'', ''x1'')', :stgl), 'Unknown mail setting');
SELECT pg_temp.expect_error(format('SELECT public.save_mail_settings(%L, ''{"ai":{"effort":"max"}}'', ''x1'')', :stgl), 'Effort');
SELECT pg_temp.expect_error(format('SELECT public.save_mail_settings(%L, ''{"webmail_url":"http://mail.example.com"}'', ''x1'')', :stgl), 'check');
SELECT public.save_mail_settings(:stgl, '{"enabled":true,"inbound_domain":"In.Stgl.Test","webmail_url":"https://mail.example.com"}', 'Start capture');
SELECT pg_temp.check((public.get_mail_settings(:stgl)->'settings'->>'inbound_domain') = 'in.stgl.test', 'domain saved lowercase');
SELECT pg_temp.check((public.get_mail_settings(:stgl)->'settings'->'ai'->>'model') = 'claude-opus-5-5', 'AI defaults filled in');

-- Mailboxes
SELECT pg_temp.as_user(:admin);
SELECT pg_temp.expect_error(format('SELECT public.save_mail_account(%L, NULL, ''{"address":"not-an-address","kind":"shared"}'', ''x1'')', :stgl), 'valid email');
SELECT pg_temp.expect_error(format('SELECT public.save_mail_account(%L, NULL, ''{"address":"me@stgl.co.zm","kind":"personal"}'', ''x1'')', :stgl), 'owns this');
SELECT pg_temp.expect_error(format('SELECT public.save_mail_account(%L, NULL, %L, ''x1'')', :stgl, jsonb_build_object('address','cara@stgl.co.zm','kind','personal','owner_user_id',:client)), 'active staff');
INSERT INTO m SELECT 'sales', public.save_mail_account(:stgl, NULL, '{"address":"Sales@STGL.co.zm","kind":"shared","display_name":"Sales"}', 'Shared sales box');
INSERT INTO m SELECT 'adam', public.save_mail_account(:stgl, NULL, jsonb_build_object('address','adam@stgl.co.zm','kind','personal','owner_user_id',:admin), 'Adam''s box');
SELECT pg_temp.check((SELECT v->>'address' = 'sales@stgl.co.zm' AND v->>'forward_address' ~ '^sales-[a-f0-9]{8}@in\.stgl\.test$' FROM m WHERE k='sales'), 'forward address made');
SELECT pg_temp.expect_error(format('SELECT public.save_mail_account(%L, NULL, ''{"address":"sales@stgl.co.zm","kind":"shared"}'', ''x1'')', :stgl), 'already set up');
-- Forwarding addresses are only shown to managers and the mailbox owner
SELECT pg_temp.as_user(:mgr);
SELECT pg_temp.check((SELECT bool_and(a->>'forward_address' IS NULL) FROM jsonb_array_elements(public.get_mail_settings(:stgl)->'accounts') a), 'manager does not see forwarding addresses');

-- Client domains
SELECT pg_temp.as_user(:owner);
SELECT pg_temp.expect_error(format('SELECT public.save_mail_client_domain(%L, %L, ''gmail.com'', ''x1'')', :stgl, :yalelo), 'public email service');
SELECT pg_temp.expect_error(format('SELECT public.save_mail_client_domain(%L, %L, ''stgl.co.zm'', ''x1'')', :stgl, :yalelo), 'own domains');
SELECT pg_temp.expect_error(format('SELECT public.save_mail_client_domain(%L, %L, ''acme.com'', ''x1'')', :stgl, :stgl), 'Choose a client');
SELECT public.save_mail_client_domain(:stgl, :yalelo, 'someone@Yalelo.com', 'Yalelo staff');
SELECT pg_temp.expect_error(format('SELECT public.save_mail_client_domain(%L, %L, ''yalelo.com'', ''x1'')', :stgl, :yalelo), 'already linked');
RESET ROLE;

-- Ingest: a fault report to sales@ quoting a breakdown number
SET ROLE service_role;
INSERT INTO m SELECT 'm1', public.mail_ingest_message(jsonb_build_object('provider','resend','provider_message_id','r1','message_id','<m1@yalelo.com>',
 'from', jsonb_build_object('address','Kabwe@Yalelo.com','name','Kabwe M'), 'to', jsonb_build_array(jsonb_build_object('address','sales@stgl.co.zm')),
 'cc', jsonb_build_array(jsonb_build_object('address','adam@stgl.co.zm')),
 'delivered_to', jsonb_build_array((SELECT v->>'forward_address' FROM m WHERE k='sales')),
 'subject','Weighbridge down at Kafue', 'sent_at','2026-12-10T08:00:00Z', 'text','The weighbridge at Kafue is dead again. Ref BD-2026-00001', 'clean_text','The weighbridge at Kafue is dead again. Ref BD-2026-00001',
 'snippet','The weighbridge at Kafue is dead', 'refs', jsonb_build_array('bd-2026-00001','XX-99'),
 'attachments', jsonb_build_array(jsonb_build_object('filename','photo.jpg','content_type','image/jpeg','size',1200,'storage_path','stgl/2026/aaa/photo.jpg'))));
SELECT pg_temp.check((SELECT v->>'duplicate' = 'false' AND v->>'direction' = 'inbound' AND (v->>'mailboxes')::int = 1 FROM m WHERE k='m1'), 'm1 stored for sales');
SELECT pg_temp.check((SELECT count(*) FROM public.mail_links l WHERE l.thread_id = (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1') AND l.status='linked') = 2, 'client (domain) and breakdown (reference) linked once each');
SELECT pg_temp.check((SELECT bool_and(verified_at IS NULL) FROM public.mail_links), 'automatic links start unverified');
-- Same message reaches Adam's personal box (he was Cc'd)
INSERT INTO m SELECT 'm1b', public.mail_ingest_message(jsonb_build_object('provider_message_id','r2','message_id','m1@yalelo.com','from', jsonb_build_object('address','kabwe@yalelo.com'),
 'to', jsonb_build_array(jsonb_build_object('address','sales@stgl.co.zm')), 'cc', jsonb_build_array(jsonb_build_object('address','adam@stgl.co.zm')),
 'delivered_to', jsonb_build_array((SELECT v->>'forward_address' FROM m WHERE k='adam'))));
SELECT pg_temp.check((SELECT v->>'duplicate' = 'true' AND (v->>'new_mailboxes')::int = 1 AND v->>'thread_id' = (SELECT v2.v->>'thread_id' FROM m v2 WHERE v2.k='m1') FROM m WHERE k='m1b'), 'duplicate adds a mailbox only');
SELECT pg_temp.check((SELECT received_as FROM public.mail_message_mailboxes mb JOIN public.mail_accounts a ON a.id = mb.account_id WHERE a.address = 'adam@stgl.co.zm') = 'cc', 'received as cc');
-- STGL replies (threads by In-Reply-To, goes to waiting)
INSERT INTO m SELECT 'm2', public.mail_ingest_message(jsonb_build_object('message_id','<m2@stgl.co.zm>','in_reply_to','<m1@yalelo.com>','references', jsonb_build_array('<m1@yalelo.com>'),
 'from', jsonb_build_object('address','sales@stgl.co.zm'), 'to', jsonb_build_array(jsonb_build_object('address','kabwe@yalelo.com')),
 'delivered_to', jsonb_build_array((SELECT v->>'forward_address' FROM m WHERE k='sales')), 'subject','RE: Weighbridge down at Kafue', 'sent_at','2026-12-10T09:00:00Z', 'text','Technician on the way'));
SELECT pg_temp.check((SELECT v->>'thread_id' = (SELECT v2.v->>'thread_id' FROM m v2 WHERE v2.k='m1') AND v->>'direction' = 'outbound' FROM m WHERE k='m2'), 'reply joins thread as outbound');
SELECT pg_temp.check((SELECT status = 'waiting' AND message_count = 2 FROM public.mail_threads WHERE id = (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1')), 'STGL reply leaves it waiting');
-- Client writes again without reply headers: subject + participant match
INSERT INTO m SELECT 'm3', public.mail_ingest_message(jsonb_build_object('message_id','m3@yalelo.com','from', jsonb_build_object('address','kabwe@yalelo.com'),
 'to', jsonb_build_array(jsonb_build_object('address','sales@stgl.co.zm')), 'delivered_to', jsonb_build_array((SELECT v->>'forward_address' FROM m WHERE k='sales')),
 'subject','Fwd: Re: weighbridge down at   Kafue', 'sent_at','2026-12-11T09:00:00Z', 'text','Still waiting'));
SELECT pg_temp.check((SELECT v->>'thread_id' = (SELECT v2.v->>'thread_id' FROM m v2 WHERE v2.k='m1') FROM m WHERE k='m3'), 'subject threading');
SELECT pg_temp.check((SELECT status = 'open' FROM public.mail_threads WHERE id = (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1')), 'client message reopens');
-- Another conversation to Adam only; and one that matches no mailbox (forwarding confirmation)
INSERT INTO m SELECT 'm4', public.mail_ingest_message(jsonb_build_object('message_id','m4@supplier.com','from', jsonb_build_object('address','rep@supplier.com'),
 'to', jsonb_build_array(jsonb_build_object('address','adam@stgl.co.zm')), 'delivered_to', jsonb_build_array((SELECT v->>'forward_address' FROM m WHERE k='adam')),
 'subject','Load cells price list', 'sent_at','2026-12-12T09:00:00Z', 'text','Prices attached', 'refs', jsonb_build_array('JOB-2026-0002')));
INSERT INTO m SELECT 'm5', public.mail_ingest_message(jsonb_build_object('message_id','m5@google.com','from', jsonb_build_object('address','forwarding-noreply@google.com'),
 'to', jsonb_build_array(jsonb_build_object('address','whoever-12345678@in.stgl.test')), 'subject','Gmail Forwarding Confirmation', 'text','Code 123', 'is_auto', true));
SELECT pg_temp.check((SELECT v->>'mailboxes' = '0' FROM m WHERE k='m5'), 'unmatched mail stored without mailbox');
SELECT pg_temp.check((SELECT NOT ('whoever-12345678@in.stgl.test' = ANY (participants)) FROM public.mail_threads WHERE id = (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m5')), 'receiving addresses are not participants');
-- Append-only and no deletes
SELECT pg_temp.expect_error($$UPDATE public.mail_messages SET subject = 'x'$$, 'append-only');
SELECT pg_temp.expect_error($$DELETE FROM public.mail_message_mailboxes$$, 'append-only');
SELECT pg_temp.expect_error($$DELETE FROM public.mail_threads$$, 'never deleted');
RESET ROLE;

-- Visibility
SET ROLE authenticated;
SELECT pg_temp.as_user(:mgr);
SELECT pg_temp.check(jsonb_array_length(public.list_mail_threads(:stgl)) = 2, 'manager sees the two mailbox conversations, not the unmatched one');
SELECT pg_temp.as_user(:owner);
SELECT pg_temp.check(jsonb_array_length(public.list_mail_threads(:stgl)) = 3, 'owner also sees unmatched mail');
SELECT pg_temp.check(jsonb_array_length(public.list_mail_threads(:stgl, '{"box":"unmatched"}')) = 1, 'unmatched box');
SELECT pg_temp.check(jsonb_array_length(public.list_mail_threads(:stgl, '{"search":"weighbridge"}')) = 1, 'search finds the conversation');
SELECT pg_temp.check(jsonb_array_length(public.list_mail_threads(:stgl, jsonb_build_object('client_id', :yalelo))) = 2, 'client filter (domain + via job reference)');
SELECT pg_temp.check(jsonb_array_length(public.list_entity_mail(:stgl, 'job', '00000000-0000-0000-0000-0000000001f2')) = 1, 'reference linked the supplier mail to job 2');
SELECT pg_temp.as_user(:client);
SELECT pg_temp.expect_error(format('SELECT public.list_mail_threads(%L)', :stgl), 'denied');
SELECT pg_temp.as_user(:tech);
SELECT pg_temp.check(jsonb_array_length(public.list_mail_threads(:stgl)) = 1, 'technician sees only the mail linked to the breakdown on his job');
SELECT pg_temp.expect_error(format('SELECT public.get_mail_thread(%L, %L)', :stgl, (SELECT v->>'thread_id' FROM m WHERE k='m4')), 'access denied');
SELECT pg_temp.as_user(:owner);
INSERT INTO m SELECT 't1', public.get_mail_thread(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'));
SELECT pg_temp.check((SELECT jsonb_array_length(v->'messages') = 3 AND jsonb_array_length(v->'links') = 2 FROM m WHERE k='t1'), 'thread has 3 messages and 2 links');
SELECT pg_temp.as_user(:tech);

-- Links: verify, remove (reason), technician cannot link
SELECT pg_temp.expect_error(format('SELECT public.mail_link(%L, %L, ''job'', %L)', :stgl, (SELECT v->>'thread_id' FROM m WHERE k='m1'), '00000000-0000-0000-0000-0000000001f1'), 'Only people');
SELECT pg_temp.as_user(:admin);
SELECT public.mail_link(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'), 'job', '00000000-0000-0000-0000-0000000001f1', 'Same job');
SELECT pg_temp.expect_error(format('SELECT public.mail_link(%L, %L, ''job'', %L)', :stgl, (SELECT v->>'thread_id' FROM m WHERE k='m1'), gen_random_uuid()), 'not found');
RESET ROLE; SELECT public.mail_decide_link(:stgl, (SELECT id FROM public.mail_links WHERE entity_type='client' AND thread_id = (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1')), 'verify'); SET ROLE authenticated;
RESET ROLE; SELECT pg_temp.check((SELECT verified_by = :admin FROM public.mail_links WHERE entity_type='client' AND thread_id = (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1')), 'domain link verified'); SET ROLE authenticated;
RESET ROLE; SELECT pg_temp.expect_error(format('SELECT public.mail_decide_link(%L, %L, ''remove'')', :stgl, (SELECT id FROM public.mail_links WHERE entity_type='job' AND entity_id='00000000-0000-0000-0000-0000000001f2')), 'reason'); SET ROLE authenticated;
RESET ROLE; SELECT public.mail_decide_link(:stgl, (SELECT id FROM public.mail_links WHERE entity_type='job' AND entity_id='00000000-0000-0000-0000-0000000001f2'), 'remove', 'Not about this job'); SET ROLE authenticated;
RESET ROLE; SELECT pg_temp.check((SELECT status = 'removed' FROM public.mail_links WHERE entity_type='job' AND entity_id='00000000-0000-0000-0000-0000000001f2'), 'link removed, row kept'); SET ROLE authenticated;
RESET ROLE; SELECT pg_temp.expect_error(format('SELECT public.mail_decide_link(%L, %L, ''confirm'')', :stgl, (SELECT id FROM public.mail_links WHERE entity_type='job' AND entity_id='00000000-0000-0000-0000-0000000001f2')), 'can''t be done'); SET ROLE authenticated;

-- Private: manager cannot mark; Adam (personal mailbox in the conversation) can
SELECT pg_temp.as_user(:mgr);
SELECT pg_temp.expect_error(format('SELECT public.mail_set_private(%L, %L, true, ''x1'')', :stgl, (SELECT v->>'thread_id' FROM m WHERE k='m1')), 'Only the owner');
SELECT pg_temp.as_user(:admin);
SELECT public.mail_set_private(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'), true, 'Pricing talk');
SELECT pg_temp.as_user(:mgr);
SELECT pg_temp.check(jsonb_array_length(public.list_mail_threads(:stgl)) = 1, 'manager no longer sees the private one');
SELECT pg_temp.as_user(:tech);
SELECT pg_temp.check(jsonb_array_length(public.list_mail_threads(:stgl)) = 0, 'technician loses it too');
SELECT pg_temp.as_user(:owner);
SELECT pg_temp.check(jsonb_array_length(public.list_mail_threads(:stgl, '{"box":"private"}')) = 1, 'owner sees private');
-- Mentioning the manager while private does not notify (he cannot read it)
SELECT pg_temp.as_user(:admin);
SELECT public.mail_add_note(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'), 'FYI @Ann', jsonb_build_array(jsonb_build_object('type','staff','id',:mgr)));
RESET ROLE; SELECT pg_temp.check((SELECT count(*) FROM public.notifications WHERE recipient_user_id = :mgr) = 0, 'no notification about a private thread'); SET ROLE authenticated;
SELECT public.mail_set_private(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'), false, 'Fine to share');
SELECT public.mail_add_note(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'), 'Please call them @Ann', jsonb_build_array(jsonb_build_object('type','staff','id',:mgr), jsonb_build_object('type','equipment','id','00000000-0000-0000-0000-0000000001e1')));
RESET ROLE; SELECT pg_temp.check((SELECT count(*) FROM public.notifications WHERE recipient_user_id = :mgr AND notification_type = 'mail.mention') = 1, 'mention notifies'); SET ROLE authenticated;
RESET ROLE; SELECT pg_temp.check((SELECT status = 'linked' AND verified_at IS NOT NULL FROM public.mail_links WHERE entity_type = 'equipment'), 'equipment mention links (verified)'); SET ROLE authenticated;
-- Technician mentions become suggestions
SELECT pg_temp.as_user(:tech);
SELECT public.mail_add_note(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'), 'At @Kafue', jsonb_build_array(jsonb_build_object('type','location','id','00000000-0000-0000-0000-0000000001c1')));
RESET ROLE; SELECT pg_temp.check((SELECT status = 'suggested' FROM public.mail_links WHERE entity_type = 'location'), 'technician mention is a suggestion'); SET ROLE authenticated;
-- Editing someone else's note is refused; own edit supersedes
RESET ROLE; SELECT pg_temp.expect_error(format('SELECT public.mail_add_note(%L, %L, ''changed'', ''[]'', %L)', :stgl, (SELECT v->>'thread_id' FROM m WHERE k='m1'), (SELECT id FROM public.mail_notes WHERE author_user_id = :admin ORDER BY created_at LIMIT 1)), 'own notes'); SET ROLE authenticated;
RESET ROLE; SELECT public.mail_add_note(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'), 'At the Kafue store', '[]', (SELECT id FROM public.mail_notes WHERE author_user_id = :tech)); SET ROLE authenticated;
SELECT pg_temp.check((SELECT jsonb_array_length(public.get_mail_thread(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'), false)->'notes')) = 3, 'edited note replaces the old one in the view');

-- Status / assignee
SELECT pg_temp.as_user(:admin);
SELECT pg_temp.expect_error(format('SELECT public.mail_update_thread(%L, %L, ''{"status":"closed"}'')', :stgl, (SELECT v->>'thread_id' FROM m WHERE k='m1')), 'Status must be');
SELECT pg_temp.expect_error(format('SELECT public.mail_update_thread(%L, %L, %L)', :stgl, (SELECT v->>'thread_id' FROM m WHERE k='m4'), jsonb_build_object('assignee_user_id', :tech)), 'cannot read');
SELECT public.mail_update_thread(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'), jsonb_build_object('status','done','assignee_user_id', :mgr));
RESET ROLE; SELECT pg_temp.check((SELECT count(*) FROM public.notifications WHERE recipient_user_id = :mgr AND notification_type = 'mail.assigned') = 1, 'assignee notified'); SET ROLE authenticated;

-- Merge and unmerge
SELECT pg_temp.expect_error(format('SELECT public.mail_merge_threads(%L, %L, %L, ''x1'')', :stgl, (SELECT v->>'thread_id' FROM m WHERE k='m1'), (SELECT v->>'thread_id' FROM m WHERE k='m1')), 'already one');
SELECT public.mail_merge_threads(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m4'), (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'), 'Same topic');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.list_mail_threads(:stgl)) x WHERE x->>'id' = (SELECT v->>'thread_id' FROM m WHERE k='m4')), 'merged conversation leaves the list');
SELECT pg_temp.check(jsonb_array_length(public.get_mail_thread(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m4'), false)->'messages') = 4, 'opening the merged one shows the joined conversation');
SELECT public.mail_unmerge_thread(:stgl, (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m4'), 'Different topic after all');
RESET ROLE; SELECT pg_temp.check((SELECT message_count = 3 FROM public.mail_threads WHERE id = (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1')), 'recounted after unmerge'); SET ROLE authenticated;

-- Mention targets: technician only sees his own jobs; documents need finance access
SELECT pg_temp.as_user(:tech);
SELECT pg_temp.check((SELECT count(*) FROM jsonb_array_elements(public.mail_mention_targets(:stgl, 'JOB')) x WHERE x->>'type' = 'job') = 1, 'technician sees only his job');
SELECT pg_temp.as_user(:mgr);
SELECT pg_temp.check((SELECT count(*) FROM jsonb_array_elements(public.mail_mention_targets(:stgl, 'JOB')) x WHERE x->>'type' = 'job' AND x->>'label' = 'JOB-2026-0002') = 1, 'manager sees other technicians'' jobs');

-- Storage helper
SELECT pg_temp.check(public.mail_can_read_object('stgl/2026/aaa/photo.jpg'), 'manager can read attachment of visible mail');
SELECT pg_temp.as_user(:client);
SELECT pg_temp.check(NOT public.mail_can_read_object('stgl/2026/aaa/photo.jpg'), 'client cannot');
RESET ROLE;

-- AI pass
SET ROLE service_role;
SELECT pg_temp.check((public.mail_ai_queue(5)->>'reason') = 'off', 'AI off by default');
RESET ROLE;
SET ROLE authenticated;
SELECT pg_temp.as_user(:owner);
SELECT public.save_mail_settings(:stgl, '{"ai":{"enabled":true}}', 'Turn on email AI');
RESET ROLE;
SET ROLE service_role;
INSERT INTO m SELECT 'q', public.mail_ai_queue(5);
SELECT pg_temp.check((SELECT jsonb_array_length(v->'items') >= 2 FROM m WHERE k='q'), 'pending conversations queued');
SELECT pg_temp.check((SELECT bool_or(i->'candidates'->'jobs' @> '[{"reference":"JOB-2026-0001"}]') FROM m, jsonb_array_elements(v->'items') i WHERE k='q'), 'candidates include the client''s jobs');
SELECT pg_temp.expect_error(format('SELECT public.mail_ai_record(%L, ''{"category":"gossip"}'', ''{}'')', (SELECT v->>'thread_id' FROM m WHERE k='m1')), 'Unknown category');
SELECT public.mail_ai_record((SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1'),
 jsonb_build_object('category','breakdown','urgency','urgent','summary','Kafue weighbridge display dead; technician sent.', 'flags', jsonb_build_object('needs_reply', true),
  'links', jsonb_build_array(jsonb_build_object('type','job','id','00000000-0000-0000-0000-0000000001f2','confidence',0.7,'reason','Same client'),
                             jsonb_build_object('type','job','id', gen_random_uuid(),'confidence',0.9,'reason','Invented'),
                             jsonb_build_object('type','client','id','00000000-0000-0000-0000-00000000a001','confidence',0.9,'reason','Not a candidate'))),
 '{"model":"claude-opus-5-5","input_tokens":1000,"output_tokens":200}');
SELECT pg_temp.check((SELECT ai_category = 'breakdown' AND ai_urgency = 'urgent' AND NOT ai_pending AND ai_summary LIKE 'Kafue%' FROM public.mail_threads WHERE id = (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m1')), 'labels and summary stored');
SELECT pg_temp.check((SELECT count(*) FROM public.mail_links WHERE source = 'ai' AND status = 'suggested') = 1, 'one valid suggestion; invented and non-candidate ids dropped');
SELECT pg_temp.check((public.mail_ai_record((SELECT (v->>'thread_id')::uuid FROM m WHERE k='m4'), jsonb_build_object('category','supplier','links', jsonb_build_array(jsonb_build_object('type','job','id','00000000-0000-0000-0000-0000000001f2'))), '{}')->>'suggested_links')::int = 0, 'a removed link is not suggested again');
SELECT pg_temp.check(public.mail_ai_month_usage(:stgl) = 1200, 'usage logged');
SELECT public.mail_ai_fail((SELECT (v->>'thread_id')::uuid FROM m WHERE k='m4'), 'model busy', '{"model":"claude-opus-5-5"}');
SELECT pg_temp.check((SELECT NOT ai_pending AND ai_error = 'model busy' FROM public.mail_threads WHERE id = (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m4')), 'failure recorded, not retried');
-- Private conversations are skipped unless allowed
UPDATE public.mail_threads SET is_private = true, ai_pending = true WHERE id = (SELECT (v->>'thread_id')::uuid FROM m WHERE k='m4');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.mail_ai_queue(10)->'items') i WHERE i->'thread'->>'id' = (SELECT v->>'thread_id' FROM m WHERE k='m4')), 'private skipped');
-- Monthly limit shared with the assistant
INSERT INTO public.assistant_settings(organization_id, monthly_token_limit) VALUES (:stgl, 1000) ON CONFLICT (organization_id) DO UPDATE SET monthly_token_limit = 1000;
SELECT pg_temp.check((public.mail_ai_queue(5)->>'reason') = 'limit', 'monthly limit stops the AI pass');
RESET ROLE;

-- Audit trail
SELECT pg_temp.check((SELECT count(*) FROM public.audit_logs WHERE action LIKE 'mail.%') >= 12, 'changes audited');

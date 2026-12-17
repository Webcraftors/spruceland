-- Tests for 0017 (Sage connections, pending queue, results, pulled receipts, manual links, agent tokens).
-- Runs after the 0014/0015 tests, which leave issued invoices, a credit note and payments for Yalelo.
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
CREATE TEMP TABLE t(k text PRIMARY KEY, v jsonb);
GRANT ALL ON t TO authenticated, service_role;
SET ROLE authenticated;
\set stgl '''00000000-0000-0000-0000-00000000a001'''
\set yalelo '''00000000-0000-0000-0000-00000000c001'''

-- Technician and client cannot see or change connections
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a4');
SELECT pg_temp.expect_error($$SELECT public.list_integration_connections('00000000-0000-0000-0000-00000000a001')$$,'denied');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
SELECT pg_temp.expect_error($$SELECT public.list_integration_connections('00000000-0000-0000-0000-00000000a001')$$,'denied');

-- Owner adds a Business Cloud connection (validation first)
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error($$SELECT public.save_integration_connection('00000000-0000-0000-0000-00000000a001',NULL,'sage_business_cloud','Sage','{}','')$$,'reason');
SELECT pg_temp.expect_error($$SELECT public.save_integration_connection('00000000-0000-0000-0000-00000000a001',NULL,'quickbooks','Sage','{}','x')$$,'Choose Sage');
SELECT pg_temp.expect_error($$SELECT public.save_integration_connection('00000000-0000-0000-0000-00000000a001',NULL,'sage_business_cloud','Sage','{"sync":{"invoices":"pull"}}','x')$$,'Unknown sync setting');
SELECT pg_temp.expect_error($$SELECT public.save_integration_connection('00000000-0000-0000-0000-00000000a001',NULL,'sage_business_cloud','Sage','{"api_host":"evil.example.com"}','x')$$,'Unknown Sage address');
INSERT INTO t SELECT 'bc', public.save_integration_connection(:stgl, NULL, 'sage_business_cloud', 'Sage Accounting', '{"company_id":"12345","api_host":"accounting.sageone.co.za","sync":{"customers":"push","invoices":"push","credit_notes":"push","payments_out":"push","payments_in":"pull"},"tax_type_map":{"VAT":"1"},"line_type":0,"line_selection_id":"77","bank_account_id":"5"}', 'Connect Sage');
SELECT pg_temp.check((SELECT v->>'status' = 'paused' AND v->>'has_agent_token' = 'false' AND NOT v ? 'agent_token_hash' FROM t WHERE k='bc'),'new connection starts paused, hash never returned');
SELECT pg_temp.expect_error($$SELECT public.save_integration_connection('00000000-0000-0000-0000-00000000a001',NULL,'sage_business_cloud','Again','{}','x')$$,'already a connection');
SELECT pg_temp.expect_error(format('SELECT public.issue_integration_agent_token(%L,%L,''x'')', :stgl, (SELECT v->>'id' FROM t WHERE k='bc')),'only for Sage 50');

-- Admin can run sync but not change settings
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.check(jsonb_array_length(public.list_integration_connections(:stgl)) = 1,'admin sees connection');
SELECT pg_temp.expect_error(format('SELECT public.set_integration_connection_status(%L,%L,''active'',''x'')', :stgl, (SELECT v->>'id' FROM t WHERE k='bc')),'Only finance settings managers');

-- Pending queue: customer first; documents wait until the customer is linked
INSERT INTO t SELECT 'p1', public.integration_pending(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='bc'), 50);
SELECT pg_temp.check((SELECT (SELECT count(*) FROM jsonb_array_elements(v->'items') e WHERE e->>'entity_type'='customer') = 1 FROM t WHERE k='p1'),'one customer waiting');
SELECT pg_temp.check((SELECT (SELECT count(*) FROM jsonb_array_elements(v->'items') e WHERE e->>'entity_type' IN ('invoice','credit_note','payment')) = 0 FROM t WHERE k='p1'),'documents wait for customer link');
SELECT pg_temp.check((SELECT (v->'items'->0->'payload'->>'name') = 'Yalelo' FROM t WHERE k='p1'),'customer payload has name');

-- Recording needs the connection on
SELECT pg_temp.expect_error(format('SELECT public.integration_record_result(%L,%L,''customer'',%L,''push'',true,''901'',''ok'')', :stgl, (SELECT v->>'id' FROM t WHERE k='bc'), :yalelo),'Turn the connection on');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT public.set_integration_connection_status(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='bc'), 'active', 'Go live');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.expect_error(format('SELECT public.integration_record_result(%L,%L,''customer'',%L,''push'',true,'''',''ok'')', :stgl, (SELECT v->>'id' FROM t WHERE k='bc'), :yalelo),'needs the Sage id');
SELECT public.integration_record_result(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='bc'), 'customer', :yalelo, 'push', true, '901', 'Created in Sage');
SELECT pg_temp.expect_error(format('SELECT public.integration_record_result(%L,%L,''customer'',%L,''push'',true,''902'',''ok'')', :stgl, (SELECT v->>'id' FROM t WHERE k='bc'), :yalelo),'already linked');

-- Now invoices, credit note and app payments are pending, with Sage ids for the customer
INSERT INTO t SELECT 'p2', public.integration_pending(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='bc'), 50);
SELECT pg_temp.check((SELECT (SELECT count(*) FROM jsonb_array_elements(v->'items') e WHERE e->>'entity_type'='invoice') >= 1 FROM t WHERE k='p2'),'invoices pending');
SELECT pg_temp.check((SELECT (SELECT count(*) FROM jsonb_array_elements(v->'items') e WHERE e->>'entity_type'='credit_note') = 1 FROM t WHERE k='p2'),'credit note pending');
SELECT pg_temp.check((SELECT (SELECT count(*) FROM jsonb_array_elements(v->'items') e WHERE e->>'entity_type'='payment') >= 1 FROM t WHERE k='p2'),'payments pending');
SELECT pg_temp.check((SELECT bool_and(e->'payload'->>'customer_external_id' = '901') FROM t, jsonb_array_elements(v->'items') e WHERE k='p2'),'customer Sage id attached');
SELECT pg_temp.check((SELECT bool_and(jsonb_array_length(e->'payload'->'lines') > 0) FROM t, jsonb_array_elements(v->'items') e WHERE k='p2' AND e->>'entity_type'='invoice'),'invoice lines attached');
-- A failure is logged and shows on the pending item; success removes it
INSERT INTO t SELECT 'inv', (SELECT e FROM t, jsonb_array_elements(v->'items') e WHERE k='p2' AND e->>'entity_type'='invoice' LIMIT 1);
SELECT public.integration_record_result(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='bc'), 'invoice', (SELECT (v->>'local_id')::uuid FROM t WHERE k='inv'), 'push', false, NULL, 'Sage: TaxTypeId is invalid');
SELECT pg_temp.check((SELECT e->>'last_error' = 'Sage: TaxTypeId is invalid' FROM jsonb_array_elements(public.integration_pending(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='bc'),50)->'items') e WHERE e->>'local_id' = (SELECT v->>'local_id' FROM t WHERE k='inv')),'failure shown on pending item');
SELECT public.integration_record_result(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='bc'), 'invoice', (SELECT (v->>'local_id')::uuid FROM t WHERE k='inv'), 'push', true, '5001', 'Created');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.integration_pending(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='bc'),50)->'items') e WHERE e->>'local_id' = (SELECT v->>'local_id' FROM t WHERE k='inv')),'synced invoice leaves the queue');
SELECT pg_temp.expect_error(format('SELECT public.integration_record_result(%L,%L,''invoice'',%L,''push'',true,''1'',''x'')', :stgl, (SELECT v->>'id' FROM t WHERE k='bc'), :yalelo),'Record not found');
-- Log is append-only and readable
SELECT pg_temp.check(jsonb_array_length(public.list_integration_sync_log(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='bc'), true, 50)) = 1,'one failure in log');
SELECT pg_temp.check((public.list_integration_sync_log(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='bc'), false, 50))->0->>'label' LIKE 'INV-%','log labels show numbers');

-- Pulled receipts: created once, unallocated; unknown customer is logged not created
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
INSERT INTO t SELECT 'r1', public.integration_record_pulled_receipt(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='bc'),'R-77','901',current_date,150,'zmw','EFT 123');
SELECT pg_temp.check((SELECT v->>'status' = 'created' FROM t WHERE k='r1'),'receipt created');
RESET ROLE;
SELECT pg_temp.check((SELECT p.created_via = 'sage' AND p.amount = 150 AND p.currency = 'ZMW' AND NOT EXISTS (SELECT 1 FROM public.payment_allocations a WHERE a.payment_id = p.id) FROM public.payments p WHERE p.id = (SELECT (v->>'payment_id')::uuid FROM t WHERE k='r1')),'payment from Sage, unallocated');
SET ROLE authenticated;
SELECT pg_temp.check((public.integration_record_pulled_receipt(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='bc'),'R-77','901',current_date,150,'ZMW','EFT 123'))->>'status' = 'duplicate','second pull is a duplicate');
SELECT pg_temp.check((public.integration_record_pulled_receipt(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='bc'),'R-78','999',current_date,10,'ZMW',NULL))->>'status' = 'unmapped_customer','unknown customer not created');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.integration_pending(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='bc'),200)->'items') e WHERE e->>'local_id' = (SELECT v->>'payment_id' FROM t WHERE k='r1')),'Sage receipts are not pushed back');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a4');
SELECT pg_temp.expect_error(format('SELECT public.integration_record_pulled_receipt(%L,%L,''R-79'',''901'',current_date,1,''ZMW'',NULL)', :stgl, (SELECT v->>'id' FROM t WHERE k='bc')),'cannot record payments');

-- Manual links: owner re-links; old link kept as replaced; one Sage id cannot serve two clients
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error(format('SELECT public.integration_map_external_id(%L,%L,''invoice'',%L,''1'',''x'')', :stgl, (SELECT v->>'id' FROM t WHERE k='bc'), :yalelo),'Only clients and price items');
SELECT public.integration_map_external_id(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='bc'),'customer',:yalelo,'905','Matched the existing Sage customer');
RESET ROLE;
SELECT pg_temp.check((SELECT count(*) = 2 AND count(*) FILTER (WHERE status='replaced') = 1 FROM public.integration_external_ids WHERE entity_type='customer'),'old link kept as replaced');
SET ROLE authenticated;
SELECT pg_temp.check((public.list_integration_customer_links(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='bc')))->0->>'external_id' = '905','links list shows new id');

-- CSV export rows
SELECT pg_temp.check(jsonb_array_length(public.integration_export_rows(:stgl,'invoices',NULL,NULL)) > 0,'invoice rows export');
SELECT pg_temp.check(jsonb_array_length(public.integration_export_rows(:stgl,'receipts',NULL,NULL)) > 0,'receipt rows export');
SELECT pg_temp.expect_error($$SELECT public.integration_export_rows('00000000-0000-0000-0000-00000000a001','journals',NULL,NULL)$$,'Choose customers');

-- Sage 50 / Pastel agent: token shown once, hash stored, archived connection retires it
INSERT INTO t SELECT 'p50', public.save_integration_connection(:stgl, NULL, 'sage_50_pastel', 'Pastel on accounts PC', '{"sync":{"payments_in":"pull"}}', 'Pastel agent');
INSERT INTO t SELECT 'tok', public.issue_integration_agent_token(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='p50'),'First install');
SELECT pg_temp.check((SELECT v->>'token' LIKE 'stgl_sage_%' AND length(v->>'token') > 60 FROM t WHERE k='tok'),'token issued');
RESET ROLE;
SELECT pg_temp.check((SELECT c.agent_token_hash <> (SELECT v->>'token' FROM t WHERE k='tok') FROM public.integration_connections c WHERE c.id = (SELECT (v->>'id')::uuid FROM t WHERE k='p50')),'only hash stored');
SET ROLE authenticated;
SELECT pg_temp.expect_error(format('SELECT public.agent_integration_pending(%L,10)', (SELECT v->>'token' FROM t WHERE k='tok')),'permission denied');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.expect_error(format('SELECT public.agent_integration_pending(%L,10)', (SELECT v->>'token' FROM t WHERE k='tok')),'not switched on');
RESET ROLE; SET ROLE authenticated;
SELECT public.set_integration_connection_status(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='p50'),'active','Go live');
RESET ROLE; SET ROLE service_role;
SELECT pg_temp.expect_error($$SELECT public.agent_integration_pending('stgl_sage_wrongwrongwrongwrongwrongwrongwrongwrong',10)$$,'not recognised');
SELECT pg_temp.check(jsonb_typeof((public.agent_integration_pending((SELECT v->>'token' FROM t WHERE k='tok'),10))->'items') = 'array','agent reads pending');
SELECT pg_temp.check((public.agent_integration_pulled_receipt((SELECT v->>'token' FROM t WHERE k='tok'),'P-1','905',current_date,20,'ZMW','cash'))->>'status' = 'unmapped_customer','agent connection has its own links');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM public.integration_sync_log l WHERE l.via = 'agent'),'agent activity logged');
SELECT pg_temp.expect_error($$UPDATE public.integration_sync_log SET ok = true$$,'append-only');
RESET ROLE; SET ROLE authenticated;
SELECT public.set_integration_connection_status(:stgl,(SELECT (v->>'id')::uuid FROM t WHERE k='p50'),'archived','Replaced PC');
RESET ROLE; SET ROLE service_role;
SELECT pg_temp.expect_error(format('SELECT public.agent_integration_pending(%L,10)', (SELECT v->>'token' FROM t WHERE k='tok')),'not recognised');
RESET ROLE; SET ROLE authenticated;

-- Internal helpers are not callable by signed-in users; audits written
SELECT pg_temp.expect_error(format('SELECT public.integration_pending_impl(%L,10)', (SELECT v->>'id' FROM t WHERE k='bc')),'permission denied');
RESET ROLE;
SELECT pg_temp.check((SELECT count(*) FROM public.audit_logs WHERE action LIKE 'integration.%') >= 5,'integration changes audited');

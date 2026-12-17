-- Tests for 0020 (suppliers, purchase orders, supplier bills/payments, expense claims, Sage landing).
-- Runs after the 0017/0019 tests, which leave an active Business Cloud connection ('bc').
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
\set stgl '''00000000-0000-0000-0000-00000000a001'''
\set owner '''00000000-0000-0000-0000-0000000000a1'''
\set admin '''00000000-0000-0000-0000-0000000000a2'''
\set acct '''00000000-0000-0000-0000-0000000000a3'''
\set tech '''00000000-0000-0000-0000-0000000000a4'''
\set client '''00000000-0000-0000-0000-0000000000c1'''

-- Stand-in for 0005's record_stock_movement (not part of the stub core). Same signature and the
-- same inventory.manage check (Owner/Admin hold it via the fixture below).
INSERT INTO public.permissions(permission_code, module, description, is_delegable) VALUES ('inventory.manage','inventory','x',true) ON CONFLICT DO NOTHING;
INSERT INTO public.role_permissions(role_id, permission_id) SELECT r.id, p.id FROM public.roles r, public.permissions p
 WHERE r.organization_id = :stgl AND r.name IN ('Owner','Admin') AND p.permission_code = 'inventory.manage' ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public._stub_moves(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid, qty integer, reference text, supplier_reference text);
CREATE OR REPLACE FUNCTION public.record_stock_movement(p_product_id uuid, p_movement_type text, p_quantity integer, p_reason text DEFAULT NULL, p_reference text DEFAULT NULL, p_supplier_reference text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
 IF NOT public.is_stgl('inventory.manage') THEN RAISE EXCEPTION 'Inventory management denied' USING ERRCODE = '42501'; END IF;
 UPDATE public.products SET quantity_on_hand = quantity_on_hand + p_quantity WHERE id = p_product_id;
 INSERT INTO public._stub_moves(product_id, qty, reference, supplier_reference) VALUES (p_product_id, p_quantity, p_reference, p_supplier_reference) RETURNING id INTO v_id;
 RETURN jsonb_build_object('id', v_id);
END $$;
INSERT INTO public.products(id, sku, name) VALUES ('00000000-0000-0000-0000-0000000000b1','LC-1','Load cell 500kg');
INSERT INTO t SELECT 'bc', to_jsonb(c.id) FROM public.integration_connections c WHERE c.provider = 'sage_business_cloud' AND c.status <> 'archived';

SET ROLE authenticated;

-- ---------- permissions ----------
SELECT pg_temp.as_user(:owner);
SELECT pg_temp.check(public.get_my_purchasing_permissions(:stgl) @> '["finance.purchases.manage","finance.expenses.approve","expenses.submit"]','owner holds both keys');
SELECT pg_temp.as_user(:admin);
SELECT pg_temp.check(public.get_my_purchasing_permissions(:stgl) @> '["finance.purchases.manage"]' AND NOT public.get_my_purchasing_permissions(:stgl) @> '["finance.expenses.approve"]','admin: purchases, not approvals');
SELECT pg_temp.as_user(:tech);
SELECT pg_temp.check(public.get_my_purchasing_permissions(:stgl) = '["expenses.submit"]','technician can only submit claims');
SELECT pg_temp.expect_error($$SELECT public.list_suppliers('00000000-0000-0000-0000-00000000a001')$$,'denied');
SELECT pg_temp.as_user(:client);
SELECT pg_temp.check(public.get_my_purchasing_permissions(:stgl) = '[]','client has nothing');
SELECT pg_temp.expect_error('SELECT count(*) FROM public.suppliers','permission denied');

-- ---------- suppliers ----------
SELECT pg_temp.as_user(:admin);
INSERT INTO t SELECT 'sup', public.save_supplier(:stgl, NULL, '{"name":"Avery Parts Ltd","tpin":"2000000001","email":"sales@avery.test","payment_term_days":30}');
SELECT pg_temp.check((SELECT v->>'currency' FROM t WHERE k='sup') = 'ZMW','supplier defaults to base currency');
SELECT pg_temp.expect_error($$SELECT public.save_supplier('00000000-0000-0000-0000-00000000a001', NULL, '{"name":" avery parts ltd "}')$$,'already exists');
SELECT pg_temp.expect_error($$SELECT public.save_supplier('00000000-0000-0000-0000-00000000a001', NULL, '{}')$$,'supplier name');
INSERT INTO t SELECT 'sup2', public.save_supplier(:stgl, NULL, '{"name":"Copperbelt Fuel"}');
SELECT public.save_supplier(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='sup2'), '{"phone":"+260 97 000 0000"}');
SELECT pg_temp.check(jsonb_array_length(public.list_suppliers(:stgl)) = 2,'two suppliers listed');
SELECT pg_temp.check(jsonb_array_length(public.list_suppliers(:stgl,'avery')) = 1,'search by name');

-- ---------- purchase orders ----------
SELECT pg_temp.expect_error(format($$SELECT public.save_purchase_order(%L, NULL, '{"supplier_id":"%s"}', '[]')$$, :stgl, (SELECT v->>'id' FROM t WHERE k='sup')),'at least one line');
SELECT pg_temp.expect_error(format($$SELECT public.save_purchase_order(%L, NULL, '{"supplier_id":"%s"}', '[{"description":"Load cell","product_id":"00000000-0000-0000-0000-0000000000b1","quantity":1.5,"unit_cost":100}]')$$, :stgl, (SELECT v->>'id' FROM t WHERE k='sup')),'whole units');
INSERT INTO t SELECT 'po', public.save_purchase_order(:stgl, NULL, jsonb_build_object('supplier_id',(SELECT v->>'id' FROM t WHERE k='sup'),'reference','Stock top-up'),
 '[{"description":"Load cell 500kg","product_id":"00000000-0000-0000-0000-0000000000b1","quantity":4,"unit_cost":1250,"tax_rate":16},{"description":"Courier","quantity":1,"unit_cost":300}]');
SELECT pg_temp.check((SELECT (v->>'total')::numeric FROM t WHERE k='po') = 6100 AND (SELECT (v->>'tax_total')::numeric FROM t WHERE k='po') = 800,'PO totals: 5000+800+300');
SELECT pg_temp.check((SELECT v->>'number' FROM t WHERE k='po') IS NULL AND (SELECT v->>'status' FROM t WHERE k='po') = 'draft','draft has no number');
-- edit draft
UPDATE t SET v = public.save_purchase_order(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='po'), jsonb_build_object('supplier_id',(SELECT v->>'id' FROM t WHERE k='sup')),
 '[{"description":"Load cell 500kg","product_id":"00000000-0000-0000-0000-0000000000b1","quantity":4,"unit_cost":1250,"tax_rate":16},{"description":"Courier","quantity":1,"unit_cost":350}]') WHERE k='po';
SELECT pg_temp.check((SELECT jsonb_array_length(v->'lines') FROM t WHERE k='po') = 2 AND (SELECT (v->>'total')::numeric FROM t WHERE k='po') = 6150,'draft edited, lines replaced');
SELECT pg_temp.expect_error(format('SELECT public.receive_purchase_order(%L,%L,''[]'')', :stgl, (SELECT v->>'id' FROM t WHERE k='po')),'Send the order');
UPDATE t SET v = public.purchase_order_action(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='po'), 'send') WHERE k='po';
SELECT pg_temp.check((SELECT v->>'number' FROM t WHERE k='po') = 'PO-'||to_char(current_date,'YYYY')||'-0001' AND (SELECT v->>'status' FROM t WHERE k='po') = 'sent','sent PO numbered');
SELECT pg_temp.expect_error(format($$SELECT public.save_purchase_order(%L, %L, '{"supplier_id":"%s"}', '[{"description":"x","quantity":1,"unit_cost":1}]')$$, :stgl, (SELECT v->>'id' FROM t WHERE k='po'), (SELECT v->>'id' FROM t WHERE k='sup')),'Only draft');
SELECT pg_temp.expect_error(format('SELECT public.set_supplier_status(%L,%L,''archived'',''gone'')', :stgl, (SELECT v->>'id' FROM t WHERE k='sup')),'open purchase orders');
-- receive part
INSERT INTO t SELECT 'l1', (SELECT l->'id' FROM t, jsonb_array_elements(v->'lines') l WHERE k='po' AND (l->>'position')::int = 1);
INSERT INTO t SELECT 'l2', (SELECT l->'id' FROM t, jsonb_array_elements(v->'lines') l WHERE k='po' AND (l->>'position')::int = 2);
SELECT pg_temp.expect_error(format('SELECT public.receive_purchase_order(%L,%L,%L)', :stgl, (SELECT v->>'id' FROM t WHERE k='po'), jsonb_build_array(jsonb_build_object('line_id',(SELECT v#>>'{}' FROM t WHERE k='l1'),'quantity',5))),'only 4');
UPDATE t SET v = public.receive_purchase_order(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='po'), jsonb_build_array(jsonb_build_object('line_id',(SELECT v#>>'{}' FROM t WHERE k='l1'),'quantity',3)), 'DN-88') WHERE k='po';
SELECT pg_temp.check((SELECT v->>'status' FROM t WHERE k='po') = 'part_received','part received');
RESET ROLE;
SELECT pg_temp.check((SELECT quantity_on_hand FROM public.products WHERE id='00000000-0000-0000-0000-0000000000b1') = 3,'stock went up by 3');
SELECT pg_temp.check((SELECT reference FROM public._stub_moves LIMIT 1) LIKE 'PO-%' AND (SELECT supplier_reference FROM public._stub_moves LIMIT 1) = 'DN-88','stock movement carries PO number and delivery note');
SELECT pg_temp.expect_error('UPDATE public.goods_receipts SET quantity = 99','append-only');
SET ROLE authenticated;
SELECT pg_temp.as_user(:admin);
SELECT pg_temp.expect_error(format('SELECT public.purchase_order_action(%L,%L,''cancel'',''changed mind'')', :stgl, (SELECT v->>'id' FROM t WHERE k='po')),'close it instead');
UPDATE t SET v = public.receive_purchase_order(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='po'),
 jsonb_build_array(jsonb_build_object('line_id',(SELECT v#>>'{}' FROM t WHERE k='l1'),'quantity',1), jsonb_build_object('line_id',(SELECT v#>>'{}' FROM t WHERE k='l2'),'quantity',1))) WHERE k='po';
SELECT pg_temp.check((SELECT v->>'status' FROM t WHERE k='po') = 'received' AND (SELECT jsonb_array_length(v->'receipts') FROM t WHERE k='po') = 3,'fully received, three receipt rows');
-- technician cannot receive (no purchases permission)
SELECT pg_temp.as_user(:tech);
SELECT pg_temp.expect_error(format('SELECT public.get_purchase_order(%L,%L)', :stgl, (SELECT v->>'id' FROM t WHERE k='po')),'denied');
-- accountant without inventory.manage cannot receive stock items
SELECT pg_temp.as_user(:acct);
INSERT INTO t SELECT 'po2', public.save_purchase_order(:stgl, NULL, jsonb_build_object('supplier_id',(SELECT v->>'id' FROM t WHERE k='sup')), '[{"description":"Load cell","product_id":"00000000-0000-0000-0000-0000000000b1","quantity":1,"unit_cost":1250}]');
UPDATE t SET v = public.purchase_order_action(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='po2'), 'send') WHERE k='po2';
SELECT pg_temp.expect_error(format('SELECT public.receive_purchase_order(%L,%L,%L)', :stgl, (SELECT v->>'id' FROM t WHERE k='po2'), jsonb_build_array(jsonb_build_object('line_id',(SELECT v->'lines'->0->>'id' FROM t WHERE k='po2'),'quantity',1))),'Inventory management denied');
UPDATE t SET v = public.purchase_order_action(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='po2'), 'cancel', 'Ordered twice') WHERE k='po2';
SELECT pg_temp.check((SELECT v->>'status' FROM t WHERE k='po2') = 'cancelled','unreceived order cancelled');

-- ---------- supplier bills and payments ----------
SELECT pg_temp.as_user(:admin);
INSERT INTO t SELECT 'bill', public.save_supplier_bill(:stgl, NULL, jsonb_build_object('supplier_id',(SELECT v->>'id' FROM t WHERE k='sup'),'purchase_order_id',(SELECT v->>'id' FROM t WHERE k='po'),
 'supplier_reference','AV-1001','bill_date',(current_date - 40)::text,'subtotal',5350,'tax_total',800));
SELECT pg_temp.check((SELECT (v->>'total')::numeric FROM t WHERE k='bill') = 6150 AND (SELECT v->>'due_date' FROM t WHERE k='bill') = (current_date - 10)::text,'bill total and due date from 30-day terms');
SELECT pg_temp.check((SELECT v->>'payment_state' FROM t WHERE k='bill') = 'overdue','bill overdue');
SELECT pg_temp.expect_error(format('SELECT public.save_supplier_bill(%L,NULL,%L)', :stgl, jsonb_build_object('supplier_id',(SELECT v->>'id' FROM t WHERE k='sup'),'supplier_reference','av-1001 ','subtotal',1)),'already recorded');
SELECT pg_temp.expect_error(format('SELECT public.save_supplier_bill(%L,NULL,%L)', :stgl, jsonb_build_object('supplier_id',(SELECT v->>'id' FROM t WHERE k='sup2'),'purchase_order_id',(SELECT v->>'id' FROM t WHERE k='po'),'supplier_reference','X1','subtotal',1)),'not a sent order from this supplier');
SELECT pg_temp.expect_error(format('SELECT public.record_supplier_payment(%L,%L,%L,current_date,7000)', :stgl, (SELECT v->>'id' FROM t WHERE k='sup'), (SELECT v->>'id' FROM t WHERE k='bill')),'More than');
INSERT INTO t SELECT 'pay', public.record_supplier_payment(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='sup'), (SELECT (v->>'id')::uuid FROM t WHERE k='bill'), current_date, 2150, NULL, 'Bank transfer', 'EFT 77');
SELECT pg_temp.check((SELECT v->>'payment_number' FROM t WHERE k='pay') = 'SP-'||to_char(current_date,'YYYY')||'-0001','supplier payment numbered');
SELECT pg_temp.check((SELECT j->>'payment_state' FROM jsonb_array_elements(public.list_supplier_bills(:stgl)) j WHERE j->>'supplier_reference'='AV-1001') = 'overdue'
 AND (SELECT (j->>'balance_due')::numeric FROM jsonb_array_elements(public.list_supplier_bills(:stgl)) j WHERE j->>'supplier_reference'='AV-1001') = 4000,'balance 4000 still overdue');
SELECT pg_temp.expect_error(format('SELECT public.save_supplier_bill(%L,%L,%L)', :stgl, (SELECT v->>'id' FROM t WHERE k='bill'), jsonb_build_object('supplier_id',(SELECT v->>'id' FROM t WHERE k='sup'),'supplier_reference','AV-1001','subtotal',1)),'void them first');
SELECT pg_temp.expect_error(format('SELECT public.void_supplier_bill(%L,%L,''wrong'')', :stgl, (SELECT v->>'id' FROM t WHERE k='bill')),'Void the payments');
-- an unallocated payment on account reduces what is owed
SELECT public.record_supplier_payment(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='sup'), NULL, current_date, 500);
SELECT pg_temp.check((SELECT (r->>'total')::numeric FROM jsonb_array_elements(public.get_aged_creditors(:stgl)->'rows') r) = 3500
 AND (SELECT (r->>'days_1_30')::numeric FROM jsonb_array_elements(public.get_aged_creditors(:stgl)->'rows') r) = 4000,'aged creditors: 4000 in 1-30, 500 on account');
SELECT pg_temp.check((SELECT (j->>'outstanding')::numeric FROM jsonb_array_elements(public.list_suppliers(:stgl)) j WHERE j->>'name' = 'Avery Parts Ltd') = 4000,'supplier outstanding');
SELECT public.void_supplier_payment(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='pay'), 'Bank reversed');
SELECT pg_temp.check((SELECT (j->>'balance_due')::numeric FROM jsonb_array_elements(public.list_supplier_bills(:stgl)) j WHERE j->>'supplier_reference'='AV-1001') = 6150,'voided payment restores balance');
SELECT pg_temp.check(jsonb_array_length(public.list_supplier_payments(:stgl)) = 2,'payments listed incl. void');

-- ---------- expense claims ----------
SELECT pg_temp.as_user(:tech);
SELECT pg_temp.check(public.get_expense_categories(:stgl)->'categories' ? 'Fuel','default categories');
SELECT pg_temp.expect_error($$SELECT public.submit_expense_claim('00000000-0000-0000-0000-00000000a001','{"category":"Fuel","description":"Fuel to Ndola","amount":450,"expense_date":"2999-01-01"}')$$,'future');
SELECT pg_temp.expect_error($$SELECT public.submit_expense_claim('00000000-0000-0000-0000-00000000a001','{"category":"Champagne","description":"Party","amount":450}')$$,'category');
SELECT pg_temp.expect_error($$SELECT public.submit_expense_claim('00000000-0000-0000-0000-00000000a001','{"category":"Fuel","description":"Fuel","amount":450,"receipt_object_key":"00000000-0000-0000-0000-00000000a001/someone-else/x.jpg"}')$$,'Upload the receipt again');
INSERT INTO t SELECT 'exp', public.submit_expense_claim(:stgl, jsonb_build_object('category','Fuel','description','Fuel to Ndola for Yalelo job','amount',450,'tax_amount',62.07,
 'receipt_object_key', :stgl||'/'||:tech||'/1-receipt.jpg'));
SELECT pg_temp.check((SELECT v->>'claim_number' FROM t WHERE k='exp') = 'EXP-'||to_char(current_date,'YYYY')||'-0001' AND (SELECT (v->>'is_mine')::boolean FROM t WHERE k='exp'),'claim numbered, mine');
INSERT INTO t SELECT 'exp2', public.submit_expense_claim(:stgl, '{"category":"Meals","description":"Lunch on site","amount":80}');
SELECT pg_temp.check(jsonb_array_length(public.list_expense_claims(:stgl)) = 2,'technician sees own claims');
SELECT pg_temp.expect_error($$SELECT public.list_expense_claims('00000000-0000-0000-0000-00000000a001','all')$$,'approvers');
SELECT pg_temp.expect_error(format('SELECT public.decide_expense_claim(%L,%L,''approve'')', :stgl, (SELECT v->>'id' FROM t WHERE k='exp')),'denied');
SELECT public.withdraw_expense_claim(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='exp2'), 'Duplicate');
SELECT pg_temp.as_user(:client);
SELECT pg_temp.expect_error($$SELECT public.submit_expense_claim('00000000-0000-0000-0000-00000000a001','{"category":"Fuel","description":"Fuel","amount":1}')$$,'Only members');
SELECT pg_temp.as_user(:owner);
SELECT pg_temp.check(jsonb_array_length(public.list_expense_claims(:stgl,'all')) = 2,'approver sees all claims');
SELECT pg_temp.expect_error(format('SELECT public.decide_expense_claim(%L,%L,''reject'')', :stgl, (SELECT v->>'id' FROM t WHERE k='exp')),'Say why');
SELECT pg_temp.expect_error(format('SELECT public.mark_expense_claim_paid(%L,%L)', :stgl, (SELECT v->>'id' FROM t WHERE k='exp')),'Only approved');
SELECT public.decide_expense_claim(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='exp'), 'approve');
SELECT pg_temp.check((public.mark_expense_claim_paid(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='exp'), current_date, 'Petty cash'))->>'status' = 'paid','approved claim paid');
-- an approver cannot approve their own claim
INSERT INTO t SELECT 'expo', public.submit_expense_claim(:stgl, '{"category":"Travel","description":"Taxi to client","amount":120}');
SELECT pg_temp.expect_error(format('SELECT public.decide_expense_claim(%L,%L,''approve'')', :stgl, (SELECT v->>'id' FROM t WHERE k='expo')),'Someone else');
SELECT pg_temp.as_user(:acct);
SELECT pg_temp.check((public.decide_expense_claim(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='expo'), 'reject', 'No receipt'))->>'status' = 'rejected','accountant rejects with reason');
SELECT public.save_expense_categories(:stgl, ARRAY['Fuel','Travel','Tolls'], 'Simplify');
SELECT pg_temp.check(public.get_expense_categories(:stgl)->'categories' = '["Fuel","Tolls","Travel"]','categories saved');
SELECT pg_temp.as_user(:admin);
SELECT pg_temp.expect_error($$SELECT public.save_expense_categories('00000000-0000-0000-0000-00000000a001', ARRAY['x'], 'y')$$,'denied');

-- ---------- Sage: send suppliers, land Sage records, compare, import ----------
SELECT pg_temp.as_user(:owner);
SELECT public.set_integration_connection_status(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), 'active', 'Back on');
SELECT public.save_integration_connection(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), NULL, 'Sage Accounting', '{"auto_sync":"hourly"}', 'Automatic sync');
SELECT pg_temp.check((SELECT count(*) FROM jsonb_array_elements(public.integration_purchasing_pending(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'))) j WHERE j->>'entity_type'='supplier') = 2,'two suppliers waiting to go to Sage');
SELECT pg_temp.check((SELECT count(*) FROM jsonb_array_elements(public.integration_purchasing_pending(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'))) j WHERE j->>'entity_type'='supplier_payment') = 0,'supplier payments off by default');
SELECT pg_temp.expect_error(format($$SELECT public.save_purchasing_sync_settings(%L,%L,'{"supplier_payments":"pull"}','x')$$, :stgl, (SELECT v#>>'{}' FROM t WHERE k='bc')),'Unknown purchasing sync setting');
SELECT public.save_purchasing_sync_settings(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), '{"supplier_payments":"push"}', 'Send supplier payments');
SELECT public.integration_purchasing_result(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), 'supplier', (SELECT (v->>'id')::uuid FROM t WHERE k='sup'), true, '501', 'Sent');
SELECT pg_temp.check((SELECT count(*) FROM jsonb_array_elements(public.integration_purchasing_pending(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'))) j WHERE j->>'entity_type'='supplier_payment') = 1
 AND (SELECT j->'payload'->>'supplier_external_id' FROM jsonb_array_elements(public.integration_purchasing_pending(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'))) j WHERE j->>'entity_type'='supplier_payment') = '501','recorded supplier payment now waiting, with Sage supplier id');
SELECT pg_temp.expect_error(format('SELECT public.integration_purchasing_result(%L,%L,''supplier'',%L,true,''999'',''x'')', :stgl, (SELECT v#>>'{}' FROM t WHERE k='bc'), (SELECT v->>'id' FROM t WHERE k='sup')),'already linked');

SELECT pg_temp.check((public.integration_store_sage_records(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), 'supplier',
 '[{"external_id":"501","data":{"name":"Avery Parts Ltd","balance":6150}},{"external_id":"502","data":{"name":"Copperbelt Fuel","balance":0}},{"external_id":"503","data":{"name":"Lusaka Hardware","balance":1200,"tax_reference":"2000000009"}}]'))->>'new' = '3','three Sage suppliers landed');
SELECT pg_temp.check((public.integration_store_sage_records(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), 'supplier', '[{"external_id":"503","data":{"name":"Lusaka Hardware","balance":1300,"tax_reference":"2000000009"}}]'))->>'new' = '0','second pull refreshes, not duplicates');
INSERT INTO t SELECT 'cmp', public.get_sage_purchasing_comparison(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'));
SELECT pg_temp.check((SELECT j->>'state' FROM t, jsonb_array_elements(v->'suppliers') j WHERE k='cmp' AND j->>'external_id'='501') = 'matches','linked supplier balance matches');
SELECT pg_temp.check((SELECT j->>'suggested_supplier_id' FROM t, jsonb_array_elements(v->'suppliers') j WHERE k='cmp' AND j->>'external_id'='502') = (SELECT v->>'id' FROM t WHERE k='sup2'),'same-name supplier suggested, not auto-linked');
SELECT pg_temp.check((SELECT (j->>'sage_balance')::numeric FROM t, jsonb_array_elements(v->'suppliers') j WHERE k='cmp' AND j->>'external_id'='503') = 1300,'refreshed balance');
SELECT public.link_sage_supplier(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), (SELECT (v->>'id')::uuid FROM t WHERE k='sup2'), '502', 'Same supplier');
INSERT INTO t SELECT 'imp', public.import_sage_supplier(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), '503');
SELECT pg_temp.check((SELECT v->>'created_via' FROM t WHERE k='imp') = 'sage' AND (SELECT v->>'tpin' FROM t WHERE k='imp') = '2000000009','supplier imported from Sage');
SELECT pg_temp.expect_error(format('SELECT public.import_sage_supplier(%L,%L,''503'')', :stgl, (SELECT v#>>'{}' FROM t WHERE k='bc')),'already linked');

SELECT public.integration_store_sage_records(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), 'supplier_invoice',
 '[{"external_id":"9001","data":{"supplier_external_id":"501","document_number":"AV-1001","date":"2026-11-01","total":6150,"amount_due":4000}},
   {"external_id":"9002","data":{"supplier_external_id":"503","document_number":"LH-77","date":"2026-12-01","due_date":"2026-12-31","total":1300,"tax":179.31,"amount_due":1300}},
   {"external_id":"9003","data":{"supplier_external_id":"999","document_number":"ZZ-1","date":"2026-12-02","total":50}}]');
UPDATE t SET v = public.get_sage_purchasing_comparison(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc')) WHERE k='cmp';
SELECT pg_temp.check((SELECT j->>'state' FROM t, jsonb_array_elements(v->'invoices') j WHERE k='cmp' AND j->>'external_id'='9001') = 'balance_differs','matched by number; Sage shows a payment the app does not');
SELECT pg_temp.check((SELECT j->>'state' FROM t, jsonb_array_elements(v->'invoices') j WHERE k='cmp' AND j->>'external_id'='9002') = 'missing_here','Sage invoice not recorded here');
SELECT pg_temp.check((SELECT (j->>'supplier_linked')::boolean FROM t, jsonb_array_elements(v->'invoices') j WHERE k='cmp' AND j->>'external_id'='9003') = false,'unknown Sage supplier flagged');
SELECT pg_temp.expect_error(format('SELECT public.import_sage_supplier_invoice(%L,%L,''9003'')', :stgl, (SELECT v#>>'{}' FROM t WHERE k='bc')),'supplier first');
INSERT INTO t SELECT 'ib', public.import_sage_supplier_invoice(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), '9002');
SELECT pg_temp.check((SELECT (v->>'total')::numeric FROM t WHERE k='ib') = 1300 AND (SELECT (v->>'tax_total')::numeric FROM t WHERE k='ib') = 179.31 AND (SELECT v->>'created_via' FROM t WHERE k='ib') = 'sage','Sage invoice recorded as a bill');
UPDATE t SET v = public.get_sage_purchasing_comparison(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc')) WHERE k='cmp';
SELECT pg_temp.check((SELECT j->>'state' FROM t, jsonb_array_elements(v->'invoices') j WHERE k='cmp' AND j->>'external_id'='9002') = 'matches','imported invoice now matches');
SELECT pg_temp.check((SELECT jsonb_array_length(v->'local_bills_not_in_sage') FROM t WHERE k='cmp') = 0,'every open bill is in Sage');
SELECT pg_temp.as_user(:tech);
SELECT pg_temp.expect_error(format('SELECT public.get_sage_purchasing_comparison(%L,%L)', :stgl, (SELECT v#>>'{}' FROM t WHERE k='bc')),'denied');
-- pulling can be switched off
SELECT pg_temp.as_user(:owner);
SELECT public.save_purchasing_sync_settings(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), '{"pull":"off"}', 'Pause');
SELECT pg_temp.expect_error(format($$SELECT public.integration_store_sage_records(%L,%L,'supplier','[]')$$, :stgl, (SELECT v#>>'{}' FROM t WHERE k='bc')),'switched off');
SELECT public.save_purchasing_sync_settings(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), '{"pull":"on"}', 'Resume');
SELECT pg_temp.expect_error('SELECT public.cron_purchasing_pending(''00000000-0000-0000-0000-000000000000'')','permission denied');
RESET ROLE;

-- ---------- scheduled sync uses the same functions ----------
SET ROLE service_role;
SELECT pg_temp.check(jsonb_typeof(public.cron_purchasing_pending((SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'))) = 'array','schedule reads purchasing pending');
SELECT pg_temp.check((public.cron_store_sage_records((SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'),'supplier','[{"external_id":"504","data":{"name":"New in Sage"}}]'))->>'new' = '1','schedule lands Sage suppliers');
RESET ROLE;
SELECT pg_temp.check((SELECT via FROM public.integration_sync_log WHERE entity_type = 'supplier' AND direction = 'pull' ORDER BY created_at DESC LIMIT 1) = 'schedule','logged as automatic');
SELECT pg_temp.check((SELECT count(*) FROM public.audit_logs WHERE action LIKE 'purchases.%' OR action LIKE 'expenses.%') >= 15,'changes audited');

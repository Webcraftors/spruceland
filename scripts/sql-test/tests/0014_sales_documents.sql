-- Tests for 0014 (runs after the 0013 tests in the same database: VAT is on, TPIN set, ZMW+USD enabled).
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
CREATE OR REPLACE FUNCTION pg_temp.seq_next(p_type text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
 SELECT next_number FROM public.document_sequences WHERE organization_id='00000000-0000-0000-0000-00000000a001' AND document_type = p_type $$;
CREATE TEMP TABLE t(k text PRIMARY KEY, v jsonb);
GRANT ALL ON t TO authenticated;

-- a completed job for billing (as the database owner)
INSERT INTO public.jobs(id, organization_id, reference, status, description, completed_at, created_by)
VALUES ('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-00000000c001','JOB-0001','completed','Weighbridge load cell replaced', now(), '00000000-0000-0000-0000-0000000000a4');

SET ROLE authenticated;
\set stgl '''00000000-0000-0000-0000-00000000a001'''
\set yalelo '''00000000-0000-0000-0000-00000000c001'''

-- Technician and client staff cannot reach staff finance functions
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a4');
SELECT pg_temp.expect_error($$SELECT public.list_sales_documents('00000000-0000-0000-0000-00000000a001')$$,'denied');
SELECT pg_temp.expect_error($$SELECT public.save_sales_document('00000000-0000-0000-0000-00000000a001',NULL,'quote','{"client_organization_id":"00000000-0000-0000-0000-00000000c001"}','[{"description":"x","quantity":1,"unit_price":1}]')$$,'cannot prepare');

-- Accountant prepares a quotation. Totals computed server-side with money.ts rounding.
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
INSERT INTO t SELECT 'q', public.save_sales_document(:stgl, NULL, 'quote', jsonb_build_object('client_organization_id', :yalelo),
 '[{"description":"Load cell","quantity":2,"unit_price":100,"discount_percent":10},{"description":"Call-out","quantity":1,"unit_price":49.99}]');
SELECT pg_temp.check((SELECT (v->>'subtotal')::numeric = 249.99 AND (v->>'discount_total')::numeric = 20 AND (v->>'tax_total')::numeric = 36.80 AND (v->>'total')::numeric = 266.79 FROM t WHERE k='q'),'quote totals (net 229.99, VAT 36.80)');
SELECT pg_temp.check((SELECT v->>'number' IS NULL AND v->>'status' = 'draft' FROM t WHERE k='q'),'draft has no number');
SELECT pg_temp.expect_error($$SELECT public.save_sales_document('00000000-0000-0000-0000-00000000a001',NULL,'quote','{"client_organization_id":"00000000-0000-0000-0000-00000000c001"}','[{"description":"x","quantity":0,"unit_price":1}]')$$,'quantity');
SELECT pg_temp.expect_error($$SELECT public.save_sales_document('00000000-0000-0000-0000-00000000a001',NULL,'quote','{"client_organization_id":"00000000-0000-0000-0000-00000000a001"}','[{"description":"x","quantity":1,"unit_price":1}]')$$,'own organization');
SELECT pg_temp.expect_error($$SELECT public.save_sales_document('00000000-0000-0000-0000-00000000a001',NULL,'quote','{"client_organization_id":"00000000-0000-0000-0000-00000000c001","currency":"EUR"}','[{"description":"x","quantity":1,"unit_price":1}]')$$,'not enabled');

-- Client cannot see a draft
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
SELECT pg_temp.check(jsonb_array_length(public.client_list_finance_documents(:yalelo)) = 0,'client sees no drafts');

-- Send: numbered, expiry set
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
UPDATE t SET v = public.issue_sales_document(:stgl, (v->>'id')::uuid, 1) WHERE k='q';
SELECT pg_temp.check((SELECT v->>'number' = 'QT-'||extract(year FROM current_date)||'-0001' AND v->>'status' = 'sent' AND (v->>'expiry_date')::date = current_date + 30 FROM t WHERE k='q'),'quote numbered QT-YYYY-0001, valid 30 days');
SELECT pg_temp.check(pg_temp.seq_next('quote') = 2,'quote counter at 2');

-- Revise the sent quote: back to draft, revision 2; re-send keeps the number and does not skip the counter
UPDATE t SET v = public.save_sales_document(:stgl, (v->>'id')::uuid, 'quote', '{"notes":"Revised"}', '[{"description":"Load cell","quantity":2,"unit_price":100}]', 1) WHERE k='q';
SELECT pg_temp.check((SELECT v->>'status' = 'draft' AND (v->>'revision')::int = 2 AND (v->>'total')::numeric = 232 FROM t WHERE k='q'),'revised quote is a draft, revision 2, total 232');
SELECT pg_temp.expect_error(format('SELECT public.issue_sales_document(%L,%L,1)', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='q')),'changed');
UPDATE t SET v = public.issue_sales_document(:stgl, (v->>'id')::uuid, 2) WHERE k='q';
SELECT pg_temp.check((SELECT v->>'number' = 'QT-'||extract(year FROM current_date)||'-0001' FROM t WHERE k='q'),'re-sent quote keeps its number');
SELECT pg_temp.check(pg_temp.seq_next('quote') = 2,'counter did not skip');

-- Client sees and accepts it
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
SELECT pg_temp.check(jsonb_array_length(public.client_list_finance_documents(:yalelo)) = 1,'client sees the sent quote');
SELECT pg_temp.check((public.client_get_finance_document((SELECT (v->>'id')::uuid FROM t WHERE k='q')))->>'can_respond' = 'true','client can respond');
SELECT public.client_respond_to_quote((SELECT (v->>'id')::uuid FROM t WHERE k='q'),'accepted','Cara Client');
SELECT pg_temp.expect_error(format('SELECT public.client_respond_to_quote(%L,''declined'',''Cara'')', (SELECT v->>'id' FROM t WHERE k='q')),'');

-- Convert to invoice; issue
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
INSERT INTO t SELECT 'i', public.convert_quote_to_invoice(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='q'));
SELECT pg_temp.expect_error(format('SELECT public.convert_quote_to_invoice(%L,%L)', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='q')),'already has an invoice');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2'); -- Admin issues (no revenue permission needed)
UPDATE t SET v = public.issue_sales_document(:stgl, (v->>'id')::uuid, 1) WHERE k='i';
SELECT pg_temp.check((SELECT v->>'number' = 'INV-'||extract(year FROM current_date)||'-01044' AND v->>'status' = 'issued' AND (v->>'total')::numeric = 232 AND v->>'payment_state' = 'unpaid' FROM t WHERE k='i'),'invoice issued INV-YYYY-01044, 200 + 16% = 232');
SELECT pg_temp.check((public.get_sales_document(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='q')))->>'status' = 'converted','quote marked converted');

-- Issued invoices are final
SELECT pg_temp.expect_error(format('SELECT public.save_sales_document(%L,%L,''invoice'',''{}'',''[{"description":"x","quantity":1,"unit_price":1}]'')', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='i')),'Only drafts');
SELECT pg_temp.expect_error(format('SELECT public.cancel_sales_document(%L,%L,''oops'')', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='i')),'credit note');
RESET ROLE;
SELECT pg_temp.expect_error(format('UPDATE public.sales_documents SET total = 1 WHERE id = %L', (SELECT v->>'id' FROM t WHERE k='i')),'final');
SET ROLE authenticated;

-- Payments: partial, over-allocation, wrong currency, void
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
INSERT INTO t SELECT 'p', public.record_payment(:stgl, :yalelo, current_date, 100, 'zmw', NULL, 'EFT 123', NULL, jsonb_build_array(jsonb_build_object('document_id', (SELECT v->>'id' FROM t WHERE k='i'), 'amount', 100)));
SELECT pg_temp.check((SELECT v->>'receipt_number' = 'RCT-'||extract(year FROM current_date)||'-0002' AND (v->>'unallocated')::numeric = 0 FROM t WHERE k='p'),'receipt numbered, fully allocated');
SELECT pg_temp.check((public.get_sales_document(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='i')))->>'payment_state' = 'partially_paid','partially paid');
SELECT pg_temp.check(((public.get_sales_document(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='i')))->>'balance_due')::numeric = 132,'balance 132');
INSERT INTO t SELECT 'p2', public.record_payment(:stgl, :yalelo, current_date, 500, 'ZMW', NULL, 'EFT 124', NULL);
SELECT pg_temp.expect_error(format('SELECT public.allocate_payment(%L,%L,%L)', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='p2'), jsonb_build_array(jsonb_build_object('document_id',(SELECT v->>'id' FROM t WHERE k='i'),'amount',200))),'exceeds its balance');
INSERT INTO t SELECT 'p3', public.record_payment(:stgl, :yalelo, current_date, 50, 'USD', NULL, NULL, NULL);
SELECT pg_temp.expect_error(format('SELECT public.allocate_payment(%L,%L,%L)', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='p3'), jsonb_build_array(jsonb_build_object('document_id',(SELECT v->>'id' FROM t WHERE k='i'),'amount',10))),'is in ZMW');
SELECT pg_temp.check(jsonb_array_length(public.list_open_invoices(:stgl, :yalelo, 'ZMW')) = 1,'one open invoice');

-- Credit note: partial, then an over-credit is refused
INSERT INTO t SELECT 'cn', public.create_credit_note(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='i'), 'One load cell returned', '[{"description":"Load cell returned","quantity":1,"unit_price":100}]');
UPDATE t SET v = public.issue_sales_document(:stgl, (v->>'id')::uuid, 1) WHERE k='cn';
SELECT pg_temp.check((SELECT v->>'number' = 'CN-'||extract(year FROM current_date)||'-0001' AND (v->>'total')::numeric = 116 FROM t WHERE k='cn'),'credit note CN-YYYY-0001 for 116');
SELECT pg_temp.check(((public.get_sales_document(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='i')))->>'balance_due')::numeric = 16,'balance after credit 16');
INSERT INTO t SELECT 'cn2', public.create_credit_note(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='i'), 'Full reversal');
SELECT pg_temp.expect_error(format('SELECT public.issue_sales_document(%L,%L,1)', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='cn2')),'cannot exceed');
SELECT public.cancel_sales_document(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='cn2'), 'Raised by mistake');

-- Void the payment: allocation reversed, balance back
SELECT public.void_payment(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='p'), 'Bounced');
SELECT pg_temp.check(((public.get_sales_document(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='i')))->>'balance_due')::numeric = 116,'balance after void 116');
SELECT pg_temp.expect_error(format('SELECT public.void_payment(%L,%L,''again'')', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='p')),'already void');

-- Approval threshold: a second person must approve
SELECT public.save_finance_settings(:stgl, '{"approval_threshold":1000}', 'Two-person rule');
INSERT INTO t SELECT 'big', public.save_sales_document(:stgl, NULL, 'invoice', jsonb_build_object('client_organization_id', :yalelo), '[{"description":"Weighbridge service contract","quantity":1,"unit_price":5000}]');
SELECT pg_temp.expect_error(format('SELECT public.issue_sales_document(%L,%L,1)', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='big')),'approval');
SELECT pg_temp.expect_error(format('SELECT public.approve_sales_document(%L,%L,1)', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='big')),'second person');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT public.approve_sales_document(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='big'), 1);
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
UPDATE t SET v = public.issue_sales_document(:stgl, (v->>'id')::uuid, 1) WHERE k='big';
SELECT pg_temp.check((SELECT v->>'number' = 'INV-'||extract(year FROM current_date)||'-01045' FROM t WHERE k='big'),'approved invoice issued INV-YYYY-01045');

-- Billing from a completed job
SELECT pg_temp.check(jsonb_array_length(public.list_billable_jobs(:stgl)) = 1,'one unbilled completed job');
INSERT INTO t SELECT 'job', public.create_document_from_job(:stgl, '00000000-0000-0000-0000-0000000000b1', 'invoice');
SELECT pg_temp.check((SELECT v->>'job_id' = '00000000-0000-0000-0000-0000000000b1' AND jsonb_array_length(v->'lines') = 1 FROM t WHERE k='job'),'draft invoice from job');
SELECT pg_temp.expect_error($$SELECT public.create_document_from_job('00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-0000000000b1','invoice')$$,'already has');
SELECT pg_temp.check(jsonb_array_length(public.list_billable_jobs(:stgl)) = 0,'job no longer unbilled');

-- Emailing: only sent/issued documents, valid addresses, audited
SELECT pg_temp.expect_error(format('SELECT public.record_document_email(%L,%L,ARRAY[''a@b.co''])', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='job')),'before emailing');
SELECT pg_temp.expect_error(format('SELECT public.record_document_email(%L,%L,ARRAY[''not-an-email''])', '00000000-0000-0000-0000-00000000a001', (SELECT v->>'id' FROM t WHERE k='i')),'Not an email');
SELECT pg_temp.check((public.record_document_email(:stgl, (SELECT (v->>'id')::uuid FROM t WHERE k='i'), ARRAY['accounts@yalelo.example']))->>'number' LIKE 'INV-%','email recorded');
-- Lists and search
SELECT pg_temp.check((public.list_finance_clients(:stgl))->0->>'name' = 'Yalelo' AND (public.list_finance_clients(:stgl))->0->'last_details' IS NOT NULL,'client picker lists Yalelo with last details');
SELECT pg_temp.check(jsonb_array_length(public.list_sales_documents(:stgl, 'invoice')) = 3,'three invoices listed');
SELECT pg_temp.check(jsonb_array_length(public.list_sales_documents(:stgl, NULL, NULL, NULL, 'QT-')) = 2,'search matches the quote number and the invoice that references it');
SELECT pg_temp.check(jsonb_array_length(public.list_payments(:stgl)) = 3,'three payments listed');

-- Internal helpers are not callable directly
SELECT pg_temp.expect_error(format('SELECT public.sales_document_balance(%L)', (SELECT v->>'id' FROM t WHERE k='i')),'permission denied');
SELECT pg_temp.expect_error($$SELECT public.record_zra_result(gen_random_uuid(), true, 'x', 'x', 'x', NULL)$$,'permission denied');

RESET ROLE;
-- every change audited
SELECT pg_temp.check((SELECT count(*) FROM public.audit_logs WHERE action LIKE 'finance.document_%') >= 10,'document changes audited');
SELECT pg_temp.check((SELECT count(*) FROM public.audit_logs WHERE action = 'finance.payment_voided') = 1,'payment void audited');
SELECT pg_temp.check((SELECT count(*) FROM public.sales_document_revisions) >= 8,'revisions kept');

-- Tests for 0013. Each block runs as a given user through the `authenticated` role.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.as_user(p uuid) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub', p::text, false) $$;
CREATE OR REPLACE FUNCTION pg_temp.expect_error(p_sql text, p_like text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT ILIKE '%'||p_like||'%' THEN RAISE EXCEPTION 'expected error like "%" but got "%" for: %', p_like, SQLERRM, p_sql; END IF; RETURN; END;
 RAISE EXCEPTION 'expected error like "%" but call succeeded: %', p_like, p_sql;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.id_of(p_table text, p_code text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v uuid; BEGIN EXECUTE format('SELECT id FROM public.%I WHERE code = $1', p_table) INTO v USING p_code; RETURN v; END $$;
CREATE OR REPLACE FUNCTION pg_temp.check(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT coalesce(p_ok,false) THEN RAISE EXCEPTION 'FAILED: %', p_what; END IF; END $$;

-- numbering formatter (mirrors src/lib/finance/numbering.ts tests)
SELECT pg_temp.check(public.format_document_number('{PREFIX}-{YYYY}-{SEQ:4}','INV',7,DATE '2026-12-17') = 'INV-2026-0007','pattern with padding');
SELECT pg_temp.check(public.format_document_number('{PREFIX}{YY}{MM}/{SEQ}','QT',123,DATE '2026-03-01') = 'QT2603/123','short year, month, unpadded');
SELECT pg_temp.check(public.format_document_number('{PREFIX}-{SEQ:3}','CN',12345,DATE '2026-01-01') = 'CN-12345','padding never truncates');

-- defaults seeded for STGL
SELECT pg_temp.check((SELECT count(*) FROM public.document_sequences WHERE organization_id='00000000-0000-0000-0000-00000000a001' AND document_type IN ('quote','proforma','invoice','credit_note','debit_note','receipt')) = 6,'six sequences seeded');
SELECT pg_temp.check((SELECT vat_registered FROM public.finance_settings WHERE organization_id='00000000-0000-0000-0000-00000000a001') = false,'VAT starts off');
SELECT pg_temp.check(EXISTS(SELECT 1 FROM public.roles WHERE name='Accountant'),'Accountant role created');

SET ROLE authenticated;

-- Owner: full access including revenue
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.check((public.get_my_finance_permissions('00000000-0000-0000-0000-00000000a001')) ? 'finance.revenue.view','owner sees revenue');
SELECT pg_temp.check(jsonb_array_length((public.get_finance_settings('00000000-0000-0000-0000-00000000a001'))->'tax_codes') = 3,'three tax codes');
SELECT pg_temp.check(((public.get_finance_settings('00000000-0000-0000-0000-00000000a001'))->'tax_codes'->0->>'rate')::numeric IN (0,16),'rates resolved');

-- Admin: documents and payments but NOT revenue or settings
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.check(NOT ((public.get_my_finance_permissions('00000000-0000-0000-0000-00000000a001')) ? 'finance.revenue.view'),'admin has no revenue');
SELECT pg_temp.check((public.get_my_finance_permissions('00000000-0000-0000-0000-00000000a001')) ? 'finance.documents.issue','admin can issue');
SELECT pg_temp.expect_error($$SELECT public.save_finance_settings('00000000-0000-0000-0000-00000000a001','{"vat_registered":false}','x')$$,'denied');

-- Accountant (Manager + Accountant roles): everything
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
SELECT pg_temp.check(jsonb_array_length(public.get_my_finance_permissions('00000000-0000-0000-0000-00000000a001')) = 7,'accountant holds all 7 finance permissions');

-- Technician and client: no finance at all
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a4');
SELECT pg_temp.expect_error($$SELECT public.get_finance_settings('00000000-0000-0000-0000-00000000a001')$$,'denied');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
SELECT pg_temp.expect_error($$SELECT public.get_finance_settings('00000000-0000-0000-0000-00000000a001')$$,'denied');
SELECT pg_temp.check(jsonb_array_length(public.get_my_finance_permissions('00000000-0000-0000-0000-00000000a001')) = 0,'client has none');

-- Settings validation (accountant)
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
SELECT pg_temp.expect_error($$SELECT public.save_finance_settings('00000000-0000-0000-0000-00000000a001','{"vat_registered":true,"tpin":""}','go VAT')$$,'TPIN');
SELECT pg_temp.expect_error($$SELECT public.save_finance_settings('00000000-0000-0000-0000-00000000a001','{"zra_enabled":true}','zra')$$,'VAT registration');
SELECT pg_temp.expect_error($$SELECT public.save_finance_settings('00000000-0000-0000-0000-00000000a001','{"base_currency":"USD"}','usd')$$,'base currency');
SELECT pg_temp.check((public.save_finance_settings('00000000-0000-0000-0000-00000000a001','{"vat_registered":true,"tpin":"1000000000","enabled_currencies":["zmw","usd"],"base_currency":"ZMW"}','registered'))->>'vat_registered' = 'true','VAT on with TPIN');
SELECT pg_temp.expect_error($$SELECT public.save_finance_settings('00000000-0000-0000-0000-00000000a001','{"vat_registered":false}','')$$,'reason');

-- Tax rate change is effective-dated; the old rate still applies to earlier dates
-- Far in the future on purpose: once the change date passes, every later test that prices at 16% would fail.
SELECT public.save_tax_code('00000000-0000-0000-0000-00000000a001',pg_temp.id_of('tax_codes','STD'),'STD','Standard rate',18,DATE '2099-01-01',true);
SELECT pg_temp.check(public.tax_rate_on(pg_temp.id_of('tax_codes','STD'),DATE '2098-12-31') = 16,'old rate before change');
SELECT pg_temp.check(public.tax_rate_on(pg_temp.id_of('tax_codes','STD'),DATE '2099-01-02') = 18,'new rate after change');

-- Numbering: start from STGL's existing sequence; never backwards once used
SELECT pg_temp.check((public.save_document_sequence('00000000-0000-0000-0000-00000000a001','invoice','INV','{PREFIX}-{YYYY}-{SEQ:5}',1042,'yearly','continue from paper book'))->>'preview' LIKE 'INV-____-01042','preview of continued numbering');
RESET ROLE;
SELECT pg_temp.check(public.next_document_number('00000000-0000-0000-0000-00000000a001','invoice',current_date) = 'INV-'||extract(year FROM current_date)||'-01042','first issued number');
SELECT pg_temp.check(public.next_document_number('00000000-0000-0000-0000-00000000a001','invoice',current_date) = 'INV-'||extract(year FROM current_date)||'-01043','gapless next');
-- yearly reset, and no backdating into the old year afterwards (tested on the receipt sequence so the
-- invoice counter stays in the current year for the 0014 tests). Dates follow today, so a new year changes nothing.
SELECT pg_temp.check(public.next_document_number('00000000-0000-0000-0000-00000000a001','receipt',date_trunc('year', current_date)::date - 1) = 'RCT-'||(extract(year FROM current_date) - 1)||'-0001','receipt in old year');
SELECT pg_temp.check(public.next_document_number('00000000-0000-0000-0000-00000000a001','receipt',date_trunc('year', current_date)::date + 1) = 'RCT-'||extract(year FROM current_date)||'-0001','yearly reset');
SELECT pg_temp.expect_error($$SELECT public.next_document_number('00000000-0000-0000-0000-00000000a001','receipt',date_trunc('year', current_date)::date - 2)$$,'already started');
SET ROLE authenticated;
SELECT pg_temp.expect_error($$SELECT public.save_document_sequence('00000000-0000-0000-0000-00000000a001','invoice','INV','{PREFIX}-{SEQ}',1,'yearly','rewind')$$,'backwards');
SELECT pg_temp.expect_error($$SELECT public.save_document_sequence('00000000-0000-0000-0000-00000000a001','invoice','INV','{PREFIX}',99,'yearly','no seq')$$,'{SEQ}');
-- internal function is not callable by users
SELECT pg_temp.expect_error($$SELECT public.next_document_number('00000000-0000-0000-0000-00000000a001','invoice')$$,'permission denied');

-- Reference data + archive (no deletes)
SELECT public.save_bank_account('00000000-0000-0000-0000-00000000a001',NULL,'{"label":"ZANACO ZMW","bank_name":"ZANACO","account_number":"123","currency":"zmw"}');
SELECT public.save_price_item('00000000-0000-0000-0000-00000000a001',NULL,'{"code":"callout","name":"Call-out fee","unit_price":"450","category":"service"}');
SELECT pg_temp.check(jsonb_array_length(public.list_price_items('00000000-0000-0000-0000-00000000a001')) = 1,'price item listed');
SELECT public.set_finance_record_status('00000000-0000-0000-0000-00000000a001','price_item',pg_temp.id_of('price_items','CALLOUT'),'archived','replaced');
SELECT pg_temp.check(jsonb_array_length(public.list_price_items('00000000-0000-0000-0000-00000000a001')) = 0,'archived hidden');
SELECT pg_temp.check(jsonb_array_length(public.list_price_items('00000000-0000-0000-0000-00000000a001',NULL,true)) = 1,'archived still exists');
SELECT pg_temp.expect_error($$SELECT public.set_finance_record_status('00000000-0000-0000-0000-00000000a001','users',gen_random_uuid(),'archived','x')$$,'Unknown record type');
SELECT public.save_document_template('00000000-0000-0000-0000-00000000a001',NULL,'STGL invoice','invoice','{"accent":"#0f766e"}',NULL,true);
RESET ROLE;
SELECT pg_temp.check((SELECT count(*) FROM public.audit_logs WHERE action LIKE 'finance.%') >= 7,'changes audited');
SELECT pg_temp.check(NOT has_table_privilege('authenticated','public.finance_settings','SELECT'),'no table grant');

-- Tests for 0015 (runs after the 0013/0014 tests: one invoice 232 balance 116, one 5800 unpaid, a draft from a job,
-- a credit note 116, payments 500 ZMW unallocated, 50 USD unallocated, 100 ZMW void).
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
SET ROLE authenticated;
\set stgl '''00000000-0000-0000-0000-00000000a001'''
\set yalelo '''00000000-0000-0000-0000-00000000c001'''

-- Owner sees revenue
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.check((public.get_finance_dashboard(:stgl))->>'revenue_visible' = 'true','owner: revenue visible');
-- sales this month: 232 + 5800 - 116 = 5916
SELECT pg_temp.check(((public.get_finance_dashboard(:stgl))->'sales'->0->>'total')::numeric = 5916,'sales net of credit notes');
SELECT pg_temp.check((SELECT (e->>'amount')::numeric FROM jsonb_array_elements((public.get_finance_dashboard(:stgl))->'collected') e WHERE e->>'currency' = 'ZMW') = 500,'collections exclude void, per currency');
SELECT pg_temp.check(jsonb_array_length((public.get_finance_dashboard(:stgl))->'collected') = 2,'USD collected separately');
SELECT pg_temp.check(((public.get_finance_dashboard(:stgl))->'outstanding'->0->>'outstanding')::numeric = 5916,'outstanding 116 + 5800');
SELECT pg_temp.check(((public.get_vat_summary(:stgl, current_date - 31, current_date))->'rows'->0->>'tax')::numeric = 816,'output VAT 32 + 800 - 16');

-- Admin: operational figures yes, revenue no
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.check((public.get_finance_dashboard(:stgl))->>'revenue_visible' = 'false','admin: revenue hidden');
SELECT pg_temp.check(NOT ((public.get_finance_dashboard(:stgl)) ? 'sales') AND NOT ((public.get_finance_dashboard(:stgl)) ? 'collected'),'admin: no sales or collections in payload');
SELECT pg_temp.check(((public.get_finance_dashboard(:stgl))->'counts'->>'unpaid_invoices')::int = 2,'admin: unpaid count');
SELECT pg_temp.expect_error($$SELECT public.get_vat_summary('00000000-0000-0000-0000-00000000a001', current_date - 31, current_date)$$,'revenue');
SELECT pg_temp.check(((public.get_aged_debtors(:stgl))->'rows'->0->>'total')::numeric = 5916,'admin: aged debtors');

-- Statement: invoice 232, invoice 5800, credit 116, payment 500 -> closing 5416 (void payment excluded)
SELECT pg_temp.check(((public.get_client_statement(:stgl, :yalelo, 'ZMW'))->>'closing_balance')::numeric = 5416,'statement closing balance');
SELECT pg_temp.check(jsonb_array_length((public.get_client_statement(:stgl, :yalelo, 'ZMW'))->'rows') = 4,'statement rows');

-- Client sees own statement; technician sees nothing
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
SELECT pg_temp.check(((public.client_get_statement(:yalelo, NULL, 'ZMW'))->>'closing_balance')::numeric = 5416,'client statement');
SELECT pg_temp.expect_error($$SELECT public.get_aged_debtors('00000000-0000-0000-0000-00000000a001')$$,'denied');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a4');
SELECT pg_temp.expect_error($$SELECT public.get_finance_dashboard('00000000-0000-0000-0000-00000000a001')$$,'denied');
SELECT pg_temp.expect_error($$SELECT public.client_get_statement('00000000-0000-0000-0000-00000000c001')$$,'denied');

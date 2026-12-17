-- Tests for 0019 (scheduled Sage Business Cloud sync). Runs after the 0017 tests, which leave an
-- active Business Cloud connection with Yalelo linked as Sage customer 905.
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
INSERT INTO t SELECT 'bc', to_jsonb(c.id) FROM public.integration_connections c WHERE c.provider = 'sage_business_cloud' AND c.status = 'active';
\set stgl '''00000000-0000-0000-0000-00000000a001'''

-- Off by default: nothing is due and the cron functions refuse the connection
SET ROLE service_role;
SELECT pg_temp.check(jsonb_array_length(public.cron_due_integration_connections()) = 0,'auto sync off by default');
SELECT pg_temp.expect_error(format('SELECT public.cron_integration_pending(%L,10)', (SELECT v#>>'{}' FROM t WHERE k='bc')),'not switched on');
RESET ROLE;

-- Owner turns on hourly sync through the normal settings function
SET ROLE authenticated;
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT public.save_integration_connection(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), NULL, 'Sage Accounting', '{"auto_sync":"hourly"}', 'Automatic sync');
-- Signed-in users cannot call the cron functions
SELECT pg_temp.expect_error('SELECT public.cron_due_integration_connections()','permission denied');
RESET ROLE;

SET ROLE service_role;
SELECT pg_temp.check(jsonb_array_length(public.cron_due_integration_connections()) = 1,'connection due');
SELECT pg_temp.check(jsonb_typeof(public.cron_integration_pending((SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), 50)) = 'array','pending readable by schedule');
SELECT pg_temp.check((public.cron_integration_pulled_receipt((SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'),'R-S1','905',current_date,75,'ZMW','EFT 9'))->>'status' = 'created','scheduled pull creates receipt');
SELECT pg_temp.check((public.cron_integration_pulled_receipt((SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'),'R-S1','905',current_date,75,'ZMW','EFT 9'))->>'status' = 'duplicate','and only once');
SELECT public.cron_integration_finish((SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), true, '{"sent":0,"failed":0}');
SELECT pg_temp.check(jsonb_array_length(public.cron_due_integration_connections()) = 0,'not due again straight after a run');
SELECT public.cron_integration_finish((SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), false, '{"error":"Sage 401"}');
RESET ROLE;
SELECT pg_temp.check(EXISTS (SELECT 1 FROM public.integration_sync_log WHERE via = 'schedule' AND ok) ,'scheduled activity logged');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM public.integration_sync_log WHERE via = 'schedule' AND NOT ok AND message = 'Sage 401'),'failed run logged');
SELECT pg_temp.check((SELECT last_auto_sync_result->>'ok' = 'false' FROM public.integration_connections WHERE id = (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc')),'last run result kept');
SELECT pg_temp.check((SELECT created_via = 'sage' FROM public.payments WHERE id = (SELECT local_id FROM public.integration_external_ids WHERE external_id = 'R-S1')),'payment marked from Sage');

-- Paused connections are never run
SET ROLE authenticated;
SELECT public.set_integration_connection_status(:stgl, (SELECT (v#>>'{}')::uuid FROM t WHERE k='bc'), 'paused', 'Holiday');
RESET ROLE; SET ROLE service_role;
SELECT pg_temp.expect_error(format('SELECT public.cron_integration_pending(%L,10)', (SELECT v#>>'{}' FROM t WHERE k='bc')),'not switched on');
RESET ROLE;

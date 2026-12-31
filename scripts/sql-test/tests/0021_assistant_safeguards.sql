-- Tests for 0021 (signed server entries, limits, budget, tool log, changes off by default).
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
-- The app server's side: sign as the current person. Superuser-owned so the test can use the key.
CREATE OR REPLACE FUNCTION public._sign(p jsonb, p_secret text DEFAULT 'test-signing-key-0123456789-abcdefghij') RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE t text; BEGIN
 t := (jsonb_build_object('user_id', auth.uid(), 'nonce', gen_random_uuid(), 'ts', extract(epoch FROM clock_timestamp())) || p)::text;
 RETURN ARRAY[t, encode(extensions.hmac(t, p_secret, 'sha256'), 'hex')]; END $$;
CREATE OR REPLACE FUNCTION pg_temp.sw(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$ DECLARE a text[]; BEGIN a := public._sign(p); RETURN public.assistant_server_write(a[1], a[2]); END $$;
CREATE OR REPLACE FUNCTION pg_temp.begin(p_org uuid, p_portal text) RETURNS jsonb LANGUAGE sql AS $$ SELECT pg_temp.sw(jsonb_build_object('op','begin_turn','organization_id',p_org,'portal',p_portal)) $$;
CREATE TEMP TABLE t(k text PRIMARY KEY, v jsonb);
GRANT ALL ON t TO authenticated;
SET ROLE authenticated;
\set stgl '''00000000-0000-0000-0000-00000000a001'''
\set yalelo '''00000000-0000-0000-0000-00000000c001'''

-- No key yet: refused. Then set it (as the owner of the database would).
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
SELECT pg_temp.expect_error($$SELECT pg_temp.sw('{"op":"settle_usage"}')$$, 'signing key is not set');
RESET ROLE; INSERT INTO public.assistant_server_key(secret) VALUES ('test-signing-key-0123456789-abcdefghij'); SET ROLE authenticated;

-- Defaults, roles and permissions come with the turn
INSERT INTO t SELECT 'turn', pg_temp.begin(:stgl, 'staff');
SELECT pg_temp.check((SELECT v->>'writes_enabled' = 'false' AND v->'enabled_write_tools' = '[]' FROM t WHERE k='turn'), 'changes off by default');
SELECT pg_temp.check((SELECT v->>'model' = 'claude-opus-5-6' AND v->>'effort' = 'low' FROM t WHERE k='turn'), 'model defaults');
SELECT pg_temp.check((SELECT v->'roles' ? 'Accountant' AND jsonb_array_length(v->'permissions') > 0 FROM t WHERE k='turn'), 'roles and permissions sent');
SELECT pg_temp.expect_error($$SELECT pg_temp.begin('00000000-0000-0000-0000-00000000c001','client')$$, 'denied');
INSERT INTO t SELECT 'c', public.assistant_start_conversation(:stgl, 'staff');


-- The portal must match the organization, for turns and for new conversations
SELECT pg_temp.expect_error($$SELECT pg_temp.begin('00000000-0000-0000-0000-00000000a001','client')$$, 'denied');
SELECT pg_temp.expect_error($$SELECT pg_temp.begin('00000000-0000-0000-0000-00000000a001','super_admin')$$, 'denied');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
SELECT pg_temp.expect_error($$SELECT pg_temp.begin('00000000-0000-0000-0000-00000000c001','staff')$$, 'denied');
SELECT pg_temp.expect_error($$SELECT pg_temp.begin('00000000-0000-0000-0000-00000000c001',NULL)$$, 'denied');
SELECT pg_temp.expect_error($$SELECT public.assistant_start_conversation('00000000-0000-0000-0000-00000000c001','staff')$$, 'denied');
SELECT pg_temp.check((public.assistant_start_conversation(:yalelo,'client'))->>'portal' = 'client', 'client can start a client conversation');
-- STGL's instructions, budget and log can't be fetched from a browser or by whoever manages a client
SELECT pg_temp.expect_error($$SELECT public.assistant_turn_context('00000000-0000-0000-0000-00000000c001','client')$$, 'permission denied');
SELECT pg_temp.expect_error($$SELECT public.assistant_begin_turn('00000000-0000-0000-0000-00000000c001','client')$$, 'permission denied');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
SELECT pg_temp.expect_error($$SELECT public.get_assistant_settings('00000000-0000-0000-0000-00000000c001')$$, 'denied');
SELECT pg_temp.expect_error($$SELECT public.save_assistant_settings('00000000-0000-0000-0000-00000000c001','{}','x')$$, 'denied');
SELECT pg_temp.expect_error($$SELECT public.list_assistant_tool_log('00000000-0000-0000-0000-00000000c001')$$, 'denied');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
-- A turn that hasn't settled already counts: 15,000 in + 3,000 out on Opus = 0.12
RESET ROLE; SELECT pg_temp.check(public.assistant_month_cost(:stgl) = 0.12, 'estimate held'); SET ROLE authenticated;

-- People cannot write server entries, read the key, or call the old functions
SELECT pg_temp.expect_error($$SELECT * FROM public.assistant_server_key$$, 'permission denied');
SELECT pg_temp.expect_error($$SELECT * FROM public.assistant_tool_log$$, 'permission denied');
SELECT pg_temp.expect_error($$SELECT public.assistant_server_write('{"op":"settle_usage"}','00')$$, 'refused');
SELECT pg_temp.expect_error($$SELECT public.assistant_server_write(a[1], a[2]) FROM (SELECT public._sign('{"op":"settle_usage"}','a-guessed-key-that-is-long-enough-xx') a) x$$, 'refused');
SELECT pg_temp.expect_error(format('SELECT public.assistant_append_messages(%L,''[]'')', (SELECT v->>'id' FROM t WHERE k='c')), 'permission denied');
SELECT pg_temp.expect_error($$SELECT public.assistant_finish_action(gen_random_uuid(), true, '{}')$$, 'permission denied');
SELECT pg_temp.expect_error($$SELECT public.assistant_propose_action(gen_random_uuid(), 'x','y','{}','z')$$, 'permission denied');
-- Someone else's or an old signature is refused, and a signature works once
SELECT pg_temp.expect_error($$SELECT pg_temp.sw('{"op":"settle_usage","user_id":"00000000-0000-0000-0000-0000000000a1"}')$$, 'refused');
SELECT pg_temp.expect_error($$SELECT pg_temp.sw('{"op":"settle_usage","ts":1000}')$$, 'refused');

-- Messages, log and usage
INSERT INTO t SELECT 'signed', to_jsonb(public._sign(jsonb_build_object('op','append_messages','conversation_id',(SELECT v->>'id' FROM t WHERE k='c'),'title','Overdue','context','{"path":"/financials"}'::jsonb,
 'messages','[{"role":"user","content":[{"type":"text","text":"Which are overdue?"}]},{"role":"assistant","content":[{"type":"text","text":"None."}]}]'::jsonb)));
SELECT pg_temp.check((SELECT (public.assistant_server_write(v->>0, v->>1))->>'saved' = '2' FROM t WHERE k='signed'), 'messages saved');
SELECT pg_temp.expect_error((SELECT format('SELECT public.assistant_server_write(%L,%L)', v->>0, v->>1) FROM t WHERE k='signed'), 'refused');
SELECT pg_temp.check((public.assistant_get_conversation((SELECT (v->>'id')::uuid FROM t WHERE k='c')))->'context'->>'path' = '/financials', 'starting page kept');
SELECT pg_temp.sw(jsonb_build_object('op','log_tools','conversation_id',(SELECT v->>'id' FROM t WHERE k='c'),'turn_id',(SELECT v->>'turn_id' FROM t WHERE k='turn'),
 'entries','[{"tool":"list_sales_documents","kind":"read","arguments":{"status":"overdue"},"outcome":"ok"},{"tool":"made_up","kind":"unknown","outcome":"refused","error":"no such tool"}]'::jsonb));
-- 1M in + 1M cached + 1M out on Opus = 4 + 0.20 + 20; negatives count as zero; unknown model uses the dearest price
SELECT pg_temp.check(((pg_temp.sw(jsonb_build_object('op','settle_usage','turn_id',(SELECT v->>'turn_id' FROM t WHERE k='turn'),'calls',
 '[{"model":"claude-opus-5-6","input":1000000,"cache_read":1000000,"cache_write":0,"output":1000000},{"model":"claude-new","input":-5,"output":100000}]'::jsonb)))->>'cost_usd')::numeric = 26.2, 'cost metered');
SELECT pg_temp.expect_error(format('SELECT pg_temp.sw(%L)', jsonb_build_object('op','settle_usage','turn_id',(SELECT v->>'turn_id' FROM t WHERE k='turn'),'calls','[]'::jsonb)), 'Turn not found');
-- 26.20 is over the default 25 budget, for staff and for clients (who run on STGL's budget)
SELECT pg_temp.check((pg_temp.begin(:stgl, 'staff'))->>'blocked' = 'budget', 'budget stops staff');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
SELECT pg_temp.check((pg_temp.begin(:yalelo, 'client'))->>'blocked' = 'budget', 'budget stops clients');

-- Settings and log: Owner only
SELECT pg_temp.expect_error($$SELECT public.list_assistant_tool_log('00000000-0000-0000-0000-00000000a001')$$, 'denied');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error($$SELECT public.save_assistant_settings('00000000-0000-0000-0000-00000000a001','{"model":"claude-made-up"}','x')$$, 'Unknown model');
SELECT pg_temp.expect_error($$SELECT public.save_assistant_settings('00000000-0000-0000-0000-00000000a001','{"user_minute_limit":0}','x')$$, 'limits_check');
SELECT public.save_assistant_settings(:stgl, '{"monthly_cost_limit_usd":100,"user_minute_limit":3,"user_day_limit":5}', 'Pilot limits');
SELECT pg_temp.check((SELECT s->>'month_cost_usd' = '26.20' AND jsonb_array_length(s->'models') = 3 AND NOT s ? 'secret' FROM public.get_assistant_settings(:stgl) s), 'settings show cost');
SELECT pg_temp.check((SELECT jsonb_array_length(l) = 2 AND l->0->>'tool' = 'made_up' AND l->1->>'person' = 'Ann Accountant' FROM public.list_assistant_tool_log(:stgl) l), 'log lists who and what');

-- Limits per person: 3 a minute, then 5 a day
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a4');
SELECT pg_temp.begin(:stgl, 'staff') FROM generate_series(1,3);
SELECT pg_temp.check((pg_temp.begin(:stgl, 'staff'))->>'blocked' = 'minute', 'minute limit');
RESET ROLE; UPDATE public.assistant_usage SET started_at = now() - interval '2 hours' WHERE user_id = '00000000-0000-0000-0000-0000000000a4'; SET ROLE authenticated;
SELECT pg_temp.begin(:stgl, 'staff') FROM generate_series(1,2);
SELECT pg_temp.check((pg_temp.begin(:stgl, 'staff'))->>'blocked' = 'day', 'day limit');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.check((pg_temp.begin(:stgl, 'staff')) ? 'turn_id', 'another person is not affected');

-- Changes need the switch AND the tool to be listed
INSERT INTO t SELECT 'c2', public.assistant_start_conversation(:stgl, 'staff');
INSERT INTO t SELECT 'prop', jsonb_build_object('op','propose_action','conversation_id',(SELECT v->>'id' FROM t WHERE k='c2'),'tool','update_breakdown','tool_use_id','tu','input','{}'::jsonb,'summary','Set priority');
SELECT pg_temp.expect_error(format('SELECT pg_temp.sw(%L)', (SELECT v FROM t WHERE k='prop')), 'not switched on');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT public.save_assistant_settings(:stgl, '{"enabled_write_tools":["update_breakdown"]}', 'Listed, main switch still off');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.expect_error(format('SELECT pg_temp.sw(%L)', (SELECT v FROM t WHERE k='prop')), 'turned off');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT public.save_assistant_settings(:stgl, '{"writes_enabled":true}', 'Both on');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
INSERT INTO t SELECT 'act', pg_temp.sw((SELECT v FROM t WHERE k='prop'));
SELECT pg_temp.expect_error($$SELECT public.assistant_decide_action(gen_random_uuid(), 'confirm')$$, 'permission denied');
SELECT pg_temp.check((pg_temp.sw(jsonb_build_object('op','decide_action','action_id',(SELECT v->>'id' FROM t WHERE k='act'),'decision','confirm')))->>'status' = 'confirmed', 'confirmed');
SELECT pg_temp.expect_error(format('SELECT pg_temp.sw(%L)', jsonb_build_object('op','decide_action','action_id',(SELECT v->>'id' FROM t WHERE k='act'),'decision','confirm')), 'already');
SELECT pg_temp.check((pg_temp.sw(jsonb_build_object('op','finish_action','conversation_id',(SELECT v->>'id' FROM t WHERE k='c2'),'action_id',(SELECT v->>'id' FROM t WHERE k='act'),'ok',true,'result','{}'::jsonb)))->>'status' = 'executed', 'signed finish');
-- Switched off after the proposal was made: refused, logged and closed. Someone else can't answer it.
INSERT INTO t SELECT 'act2', pg_temp.sw((SELECT v FROM t WHERE k='prop'));
INSERT INTO t SELECT 'dec2', jsonb_build_object('op','decide_action','action_id',(SELECT v->>'id' FROM t WHERE k='act2'),'decision','confirm');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error(format('SELECT pg_temp.sw(%L)', (SELECT v FROM t WHERE k='dec2')), 'not found');
SELECT public.save_assistant_settings(:stgl, '{"writes_enabled":false}', 'Off again');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.check((pg_temp.sw((SELECT v FROM t WHERE k='dec2')))->>'status' = 'failed', 'refused once switched off');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.check((SELECT l->0->>'outcome' = 'refused' AND l->1->>'outcome' = 'approved' FROM public.list_assistant_tool_log(:stgl) l), 'decisions logged');
RESET ROLE;
SELECT pg_temp.expect_error($$DELETE FROM public.assistant_tool_log$$, 'append-only');
DROP FUNCTION public._sign(jsonb, text);

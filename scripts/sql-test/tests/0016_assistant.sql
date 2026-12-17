-- Tests for 0016 (assistant storage, ownership, confirm-before-change, client read-only, settings).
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
GRANT ALL ON t TO authenticated;
SET ROLE authenticated;
\set stgl '''00000000-0000-0000-0000-00000000a001'''
\set yalelo '''00000000-0000-0000-0000-00000000c001'''

-- Admin starts a staff conversation; context reflects defaults
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.check((public.assistant_turn_context(:stgl, 'staff'))->>'writes_enabled' = 'true','staff writes on by default');
SELECT pg_temp.expect_error($$SELECT public.assistant_turn_context('00000000-0000-0000-0000-00000000a001','super_admin')$$,'denied');
SELECT pg_temp.expect_error($$SELECT public.assistant_turn_context('00000000-0000-0000-0000-00000000c001','client')$$,'denied');
INSERT INTO t SELECT 'c', public.assistant_start_conversation(:stgl, 'staff');
SELECT public.assistant_append_messages((SELECT (v->>'id')::uuid FROM t WHERE k='c'),
 '[{"role":"user","content":[{"type":"text","text":"Which invoices are overdue?"}]},{"role":"assistant","content":[{"type":"text","text":"None."}],"usage":{"input_tokens":1200,"output_tokens":80,"model":"claude-opus-5-5"}}]', '{"title":"Overdue invoices"}');
SELECT pg_temp.check(jsonb_array_length((public.assistant_get_conversation((SELECT (v->>'id')::uuid FROM t WHERE k='c')))->'messages') = 2,'messages stored in order');
SELECT pg_temp.check((public.assistant_get_conversation((SELECT (v->>'id')::uuid FROM t WHERE k='c')))->>'title' = 'Overdue invoices','title set from first turn');
SELECT pg_temp.check(((public.assistant_turn_context(:stgl, 'staff'))->>'month_usage')::int = 1280,'usage metered');

-- Proposed change waits for confirmation; only the owner decides; one decision only
INSERT INTO t SELECT 'a', public.assistant_propose_action((SELECT (v->>'id')::uuid FROM t WHERE k='c'), 'create_quote_draft', 'toolu_1', '{"client":"Yalelo"}', 'Create a draft quotation for Yalelo');
SELECT pg_temp.check((SELECT v->>'status' = 'pending' FROM t WHERE k='a'),'action pending');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
SELECT pg_temp.expect_error(format('SELECT public.assistant_decide_action(%L,''confirm'')', (SELECT v->>'id' FROM t WHERE k='a')),'not found');
SELECT pg_temp.expect_error(format('SELECT public.assistant_get_conversation(%L)', (SELECT v->>'id' FROM t WHERE k='c')),'not found');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.expect_error(format('SELECT public.assistant_finish_action(%L,true,''{}'')', (SELECT v->>'id' FROM t WHERE k='a')),'not waiting');
SELECT pg_temp.check((public.assistant_decide_action((SELECT (v->>'id')::uuid FROM t WHERE k='a'), 'confirm'))->>'status' = 'confirmed','confirmed by owner');
SELECT pg_temp.expect_error(format('SELECT public.assistant_decide_action(%L,''confirm'')', (SELECT v->>'id' FROM t WHERE k='a')),'already confirmed');
SELECT pg_temp.check((public.assistant_finish_action((SELECT (v->>'id')::uuid FROM t WHERE k='a'), true, '{"id":"x"}'))->>'status' = 'executed','executed');

-- Client: read-only conversation
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
SELECT pg_temp.check((public.assistant_turn_context(:yalelo, 'client'))->>'writes_enabled' = 'false','client has no writes');
INSERT INTO t SELECT 'cc', public.assistant_start_conversation(:yalelo, 'client');
SELECT pg_temp.expect_error(format('SELECT public.assistant_propose_action(%L,''x'',''t'',''{}'',''Do something'')', (SELECT v->>'id' FROM t WHERE k='cc')),'read-only');
SELECT pg_temp.check(jsonb_array_length(public.assistant_list_conversations(:yalelo, 'client')) = 1,'client lists own conversation');

-- Settings: Owner can turn writes off; Admin cannot change settings
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.expect_error($$SELECT public.save_assistant_settings('00000000-0000-0000-0000-00000000a001','{"writes_enabled":false}','x')$$,'denied');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SELECT public.save_assistant_settings(:stgl, '{"writes_enabled":false,"client_assistant_enabled":false}', 'Pilot read-only first');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.expect_error(format('SELECT public.assistant_propose_action(%L,''x'',''t'',''{}'',''Do something'')', (SELECT v->>'id' FROM t WHERE k='c')),'turned off');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
SELECT pg_temp.check((public.assistant_turn_context(:yalelo, 'client'))->>'enabled' = 'false','client assistant follows STGL switch');

-- Archive, never delete; messages append-only
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
SELECT public.assistant_set_conversation_status((SELECT (v->>'id')::uuid FROM t WHERE k='c'), 'archived');
SELECT pg_temp.check(jsonb_array_length(public.assistant_list_conversations(:stgl, 'staff')) = 0,'archived hidden');
RESET ROLE;
SELECT pg_temp.expect_error($$DELETE FROM public.assistant_messages$$,'append-only');
SELECT pg_temp.check((SELECT count(*) FROM public.audit_logs WHERE action LIKE 'assistant.%') = 2,'action and settings audited');

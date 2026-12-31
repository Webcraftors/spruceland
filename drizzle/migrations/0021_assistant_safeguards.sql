-- 0021: assistant safeguards for the read-only release (docs/backend-implementation/11-assistant.md,
-- docs/security/security-standard.md). Builds on 0016; nothing in 0016 is edited.
--
--  * Changes are OFF by default, and each change tool must also be listed in enabled_write_tools.
--  * Per-person limits (messages per minute and per 24 hours), counted when a turn STARTS, so a failed
--    or abandoned turn still counts.
--  * Cost is metered in US dollars per organization per month from assistant_model_prices.
--  * Every tool call is recorded in assistant_tool_log (append-only): who, when, which tool, with what
--    arguments and how it ended. Results are not copied into the log.
--  * The portal must match the organization: "staff" only for STGL, "client" only for a client.
--  * A started turn holds an estimate against the budget until its real cost is recorded.
--  * What only the app server may do (start a turn, which returns STGL's instructions; write messages,
--    usage, tool log, proposals, decisions and action results) goes through assistant_server_write, which needs an HMAC signature made with a key that signed-in
--    people cannot read. Everything still runs as the signed-in person; no service key is used.
--
-- After applying, set the signing key once (same value as the server secret ASSISTANT_SIGNING_SECRET):
--   INSERT INTO public.assistant_server_key(id, secret) VALUES (true, '<at least 32 random characters>')
--   ON CONFLICT (id) DO UPDATE SET secret = excluded.secret, updated_at = now();
--
-- NOT APPLIED YET (database paused). Apply after 0016.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ---- Settings -------------------------------------------------------------------------------------
ALTER TABLE public.assistant_settings
 ADD COLUMN IF NOT EXISTS enabled_write_tools text[] NOT NULL DEFAULT '{}',
 ADD COLUMN IF NOT EXISTS user_minute_limit integer NOT NULL DEFAULT 10,
 ADD COLUMN IF NOT EXISTS user_day_limit integer NOT NULL DEFAULT 100,
 ADD COLUMN IF NOT EXISTS monthly_cost_limit_usd numeric(10,2) NOT NULL DEFAULT 25;
ALTER TABLE public.assistant_settings DROP CONSTRAINT IF EXISTS assistant_settings_limits_check;
ALTER TABLE public.assistant_settings ADD CONSTRAINT assistant_settings_limits_check
 CHECK (user_minute_limit BETWEEN 1 AND 60 AND user_day_limit BETWEEN 1 AND 2000 AND monthly_cost_limit_usd > 0);
ALTER TABLE public.assistant_settings ALTER COLUMN writes_enabled SET DEFAULT false;
ALTER TABLE public.assistant_settings ALTER COLUMN model SET DEFAULT 'claude-opus-5-6';
ALTER TABLE public.assistant_settings ALTER COLUMN effort SET DEFAULT 'low';
UPDATE public.assistant_settings SET writes_enabled = false WHERE writes_enabled;

-- What the page showed when the conversation started: {path, title, record:{type,id,label}}.
ALTER TABLE public.assistant_conversations ADD COLUMN IF NOT EXISTS context jsonb NOT NULL DEFAULT '{}'::jsonb;

-- US dollars per million tokens. Editable by SQL when Anthropic changes prices.
CREATE TABLE IF NOT EXISTS public.assistant_model_prices (
 model text PRIMARY KEY CHECK (model ~ '^claude-[a-z0-9.-]+$'),
 label text NOT NULL,
 input_usd numeric NOT NULL CHECK (input_usd >= 0),
 cache_read_usd numeric NOT NULL CHECK (cache_read_usd >= 0),
 cache_write_usd numeric NOT NULL CHECK (cache_write_usd >= 0),
 output_usd numeric NOT NULL CHECK (output_usd >= 0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.assistant_model_prices(model, label, input_usd, cache_read_usd, cache_write_usd, output_usd) VALUES
 ('claude-opus-5-6', 'Claude Opus 5.6', 4, 0.20, 5, 20),
 ('claude-sonnet-5-6', 'Claude Sonnet 5.6', 2, 0.10, 2.50, 10),
 ('claude-haiku-5-5', 'Claude Haiku 5.5', 0.10, 0.01, 0.125, 0.50)
ON CONFLICT (model) DO NOTHING;

-- ---- Usage and tool log ---------------------------------------------------------------------------
-- One row per turn, created when the turn starts. billing_organization_id is the organization whose
-- settings and budget apply (STGL for client conversations).
CREATE TABLE IF NOT EXISTS public.assistant_usage (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES public.profiles(id),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 billing_organization_id uuid NOT NULL REFERENCES public.organizations(id),
 portal text NOT NULL,
 model_calls integer NOT NULL DEFAULT 0,
 input_tokens bigint NOT NULL DEFAULT 0,
 output_tokens bigint NOT NULL DEFAULT 0,
 cost_usd numeric NOT NULL DEFAULT 0,
 started_at timestamptz NOT NULL DEFAULT now(),
 settled_at timestamptz
);
CREATE INDEX IF NOT EXISTS assistant_usage_user_idx ON public.assistant_usage (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS assistant_usage_billing_idx ON public.assistant_usage (billing_organization_id, started_at);

CREATE TABLE IF NOT EXISTS public.assistant_tool_log (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 turn_id uuid REFERENCES public.assistant_usage(id),
 conversation_id uuid NOT NULL REFERENCES public.assistant_conversations(id),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 user_id uuid NOT NULL REFERENCES public.profiles(id),
 tool_name text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('read','write','unknown')),
 arguments jsonb NOT NULL DEFAULT '{}'::jsonb,
 outcome text NOT NULL CHECK (outcome IN ('ok','failed','refused','proposed','approved','declined','executed')),
 error text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_tool_log_org_idx ON public.assistant_tool_log (organization_id, id DESC);

-- The signing key, and signatures already used (so a captured one cannot be sent twice).
CREATE TABLE IF NOT EXISTS public.assistant_server_key (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 secret text NOT NULL CHECK (length(secret) >= 32),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.assistant_used_nonces (nonce uuid PRIMARY KEY, used_at timestamptz NOT NULL DEFAULT now());

ALTER TABLE public.assistant_model_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_tool_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_server_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_used_nonces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assistant_model_prices, public.assistant_usage, public.assistant_tool_log, public.assistant_server_key, public.assistant_used_nonces FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.assistant_model_prices, public.assistant_usage, public.assistant_tool_log TO service_role;

CREATE OR REPLACE FUNCTION public.guard_assistant_tool_log() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'The assistant tool log is append-only' USING ERRCODE='22023'; END $$;
DROP TRIGGER IF EXISTS assistant_tool_log_append_only ON public.assistant_tool_log;
CREATE TRIGGER assistant_tool_log_append_only BEFORE UPDATE OR DELETE ON public.assistant_tool_log FOR EACH ROW EXECUTE FUNCTION public.guard_assistant_tool_log();

-- ---- Internal helpers -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.effective_assistant_settings(p_organization_id uuid) RETURNS public.assistant_settings
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.assistant_settings%ROWTYPE; v_owner uuid;
BEGIN
 v_owner := CASE WHEN (SELECT organization_type FROM public.organizations WHERE id = p_organization_id) = 'client' THEN public.stgl_organization_id() ELSE p_organization_id END;
 SELECT * INTO s FROM public.assistant_settings WHERE organization_id = coalesce(v_owner, p_organization_id);
 IF NOT FOUND THEN
  s.organization_id := coalesce(v_owner, p_organization_id); s.enabled := true; s.writes_enabled := false; s.client_assistant_enabled := true;
  s.model := 'claude-opus-5-6'; s.effort := 'low'; s.monthly_token_limit := 0;
  s.enabled_write_tools := '{}'; s.user_minute_limit := 10; s.user_day_limit := 100; s.monthly_cost_limit_usd := 25;
 END IF;
 RETURN s;
END $$;
REVOKE ALL ON FUNCTION public.effective_assistant_settings(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assistant_month_cost(p_billing_organization_id uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(sum(cost_usd), 0) FROM public.assistant_usage WHERE billing_organization_id = p_billing_organization_id AND started_at >= date_trunc('month', now()) $$;
REVOKE ALL ON FUNCTION public.assistant_month_cost(uuid) FROM PUBLIC, anon, authenticated;

-- What a turn may use: 0016's checks plus the portal matching the kind of organization, so a client can't
-- ask for the staff assistant (or skip the client switch) by sending another portal name. Also applies to
-- assistant_start_conversation, which calls it. No longer callable from a browser: it returns STGL's instructions.
CREATE OR REPLACE FUNCTION public.assistant_turn_context(p_organization_id uuid, p_portal text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.assistant_settings%ROWTYPE; v_type text;
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE='42501'; END IF;
 IF NOT coalesce(public.is_org_member(p_organization_id) OR public.is_platform_admin(), false) THEN RAISE EXCEPTION 'Assistant access denied' USING ERRCODE='42501'; END IF;
 SELECT organization_type INTO v_type FROM public.organizations WHERE id = p_organization_id;
 IF NOT coalesce(CASE p_portal WHEN 'staff' THEN v_type = 'stgl' WHEN 'client' THEN v_type = 'client' WHEN 'super_admin' THEN public.is_platform_admin() END, false)
  THEN RAISE EXCEPTION 'Assistant access denied' USING ERRCODE='42501'; END IF;
 s := public.effective_assistant_settings(p_organization_id);
 RETURN jsonb_build_object(
  'enabled', s.enabled AND (p_portal <> 'client' OR s.client_assistant_enabled),
  'writes_enabled', s.writes_enabled AND p_portal <> 'client',
  'model', s.model, 'effort', s.effort, 'extra_instructions', s.extra_instructions,
  'organization', (SELECT jsonb_build_object('id', o.id, 'name', o.name, 'type', o.organization_type) FROM public.organizations o WHERE o.id = p_organization_id),
  'user', (SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name) FROM public.profiles p WHERE p.id = auth.uid()),
  'is_platform_admin', public.is_platform_admin());
END $$;
REVOKE ALL ON FUNCTION public.assistant_turn_context(uuid,text) FROM PUBLIC, anon, authenticated;

-- What a turn is assumed to cost until it is settled: 15,000 tokens in and 3,000 out at the model's price
-- (the dearest price when the model has none). A turn that crashes keeps this estimate.
CREATE OR REPLACE FUNCTION public.assistant_turn_estimate(p_model text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT (15000 * q.input_usd + 3000 * q.output_usd) / 1000000 FROM public.assistant_model_prices q ORDER BY (q.model = p_model) DESC, q.output_usd DESC LIMIT 1 $$;
REVOKE ALL ON FUNCTION public.assistant_turn_estimate(text) FROM PUBLIC, anon, authenticated;

-- ---- Start of a turn (only from assistant_server_write) ---------------------------------------------
-- Checks access, limits and budget, counts the turn, and returns what the server needs.
CREATE OR REPLACE FUNCTION public.assistant_begin_turn(p_organization_id uuid, p_portal text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.assistant_settings%ROWTYPE; v_ctx jsonb; v_id uuid; v_minute int; v_day int; v_estimate numeric;
BEGIN
 v_ctx := public.assistant_turn_context(p_organization_id, p_portal);
 IF NOT (v_ctx->>'enabled')::boolean THEN RETURN jsonb_build_object('blocked','off'); END IF;
 s := public.effective_assistant_settings(p_organization_id);
 -- One start at a time per budget, so turns started together can't all pass the same check.
 PERFORM pg_advisory_xact_lock(hashtextextended('assistant-budget:' || s.organization_id::text, 0));
 PERFORM pg_advisory_xact_lock(hashtextextended('assistant:' || auth.uid()::text, 0));
 SELECT count(*) FILTER (WHERE started_at > now() - interval '1 minute'), count(*) INTO v_minute, v_day
  FROM public.assistant_usage WHERE user_id = auth.uid() AND started_at > now() - interval '24 hours';
 IF v_day >= s.user_day_limit THEN RETURN jsonb_build_object('blocked','day','limit',s.user_day_limit); END IF;
 IF v_minute >= s.user_minute_limit THEN RETURN jsonb_build_object('blocked','minute','limit',s.user_minute_limit); END IF;
 v_estimate := public.assistant_turn_estimate(s.model);
 IF public.assistant_month_cost(s.organization_id) + v_estimate > s.monthly_cost_limit_usd THEN RETURN jsonb_build_object('blocked','budget'); END IF;
 INSERT INTO public.assistant_usage(user_id, organization_id, billing_organization_id, portal, cost_usd)
 VALUES (auth.uid(), p_organization_id, s.organization_id, p_portal, v_estimate) RETURNING id INTO v_id;
 RETURN v_ctx || jsonb_build_object('turn_id', v_id,
  'enabled_write_tools', CASE WHEN (v_ctx->>'writes_enabled')::boolean THEN to_jsonb(s.enabled_write_tools) ELSE '[]'::jsonb END,
  'roles', coalesce((SELECT jsonb_agg(DISTINCT r.name) FROM public.organization_members m JOIN public.member_roles mr ON mr.member_id = m.id JOIN public.roles r ON r.id = mr.role_id
    WHERE m.user_id = auth.uid() AND m.organization_id = p_organization_id AND m.membership_status = 'active'), '[]'::jsonb),
  'permissions', coalesce((SELECT jsonb_agg(DISTINCT p.permission_code) FROM public.organization_members m JOIN public.member_roles mr ON mr.member_id = m.id
    JOIN public.role_permissions rp ON rp.role_id = mr.role_id JOIN public.permissions p ON p.id = rp.permission_id
    WHERE m.user_id = auth.uid() AND m.organization_id = p_organization_id AND m.membership_status = 'active'), '[]'::jsonb));
END $$;

REVOKE ALL ON FUNCTION public.assistant_begin_turn(uuid,text) FROM PUBLIC, anon, authenticated;

-- ---- Entries only the app server may write ----------------------------------------------------------
-- p_payload is the exact JSON text that was signed: {op, user_id, nonce, ts, ...}. ts is epoch seconds.
CREATE OR REPLACE FUNCTION public.assistant_server_write(p_payload text, p_signature text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_secret text; b jsonb; c public.assistant_conversations%ROWTYPE; s public.assistant_settings%ROWTYPE; u public.assistant_usage%ROWTYPE; v_in bigint; v_out bigint; v_calls int; v_cost numeric; a public.assistant_actions%ROWTYPE; v_ctx jsonb; v_error text;
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE='42501'; END IF;
 SELECT secret INTO v_secret FROM public.assistant_server_key;
 IF v_secret IS NULL THEN RAISE EXCEPTION 'The assistant signing key is not set' USING ERRCODE='55000'; END IF;
 IF p_signature IS NULL OR encode(extensions.hmac(p_payload, v_secret, 'sha256'), 'hex') <> p_signature THEN RAISE EXCEPTION 'Assistant entry refused' USING ERRCODE='42501'; END IF;
 b := p_payload::jsonb;
 IF (b->>'user_id')::uuid IS DISTINCT FROM auth.uid() OR abs(extract(epoch FROM clock_timestamp()) - (b->>'ts')::numeric) > 300 THEN RAISE EXCEPTION 'Assistant entry refused' USING ERRCODE='42501'; END IF;
 BEGIN INSERT INTO public.assistant_used_nonces(nonce) VALUES ((b->>'nonce')::uuid);
 EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Assistant entry refused' USING ERRCODE='42501'; END;
 DELETE FROM public.assistant_used_nonces WHERE used_at < now() - interval '1 hour';

 IF b->>'op' = 'settle_usage' THEN
  SELECT * INTO u FROM public.assistant_usage WHERE id = (b->>'turn_id')::uuid AND user_id = auth.uid() AND settled_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Turn not found' USING ERRCODE='22023'; END IF;
  -- An unpriced model is charged at the dearest known price, so a missing row can never make usage free.
  SELECT count(*), coalesce(sum(x.input + x.cache_read + x.cache_write), 0), coalesce(sum(x.output), 0),
   coalesce(sum((x.input * p.input_usd + x.cache_read * p.cache_read_usd + x.cache_write * p.cache_write_usd + x.output * p.output_usd) / 1000000), 0)
  INTO v_calls, v_in, v_out, v_cost
  FROM (SELECT y.model, greatest(coalesce(y.input,0),0) AS input, greatest(coalesce(y.cache_read,0),0) AS cache_read, greatest(coalesce(y.cache_write,0),0) AS cache_write, greatest(coalesce(y.output,0),0) AS output
        FROM jsonb_to_recordset(b->'calls') AS y(model text, input bigint, cache_read bigint, cache_write bigint, output bigint)) x
  CROSS JOIN LATERAL (SELECT q.* FROM public.assistant_model_prices q ORDER BY (q.model = x.model) DESC, q.output_usd DESC LIMIT 1) p;
  UPDATE public.assistant_usage SET model_calls = v_calls, input_tokens = v_in, output_tokens = v_out, cost_usd = v_cost, settled_at = now() WHERE id = u.id;
  RETURN jsonb_build_object('cost_usd', v_cost);
 END IF;

 IF b->>'op' = 'begin_turn' THEN RETURN public.assistant_begin_turn((b->>'organization_id')::uuid, b->>'portal'); END IF;

 -- The person's answer to a proposed change. Everything is checked again now, not only when it was
 -- proposed, and the answer is logged in the same step, so none can go unrecorded.
 IF b->>'op' = 'decide_action' THEN
  SELECT * INTO a FROM public.assistant_actions WHERE id = (b->>'action_id')::uuid AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Action not found' USING ERRCODE='42501'; END IF;
  c := public.own_assistant_conversation(a.conversation_id);
  IF b->>'decision' = 'confirm' THEN
   v_ctx := public.assistant_turn_context(c.organization_id, c.portal);
   s := public.effective_assistant_settings(c.organization_id);
   IF NOT ((v_ctx->>'enabled')::boolean AND (v_ctx->>'writes_enabled')::boolean AND a.tool_name = ANY (s.enabled_write_tools)) THEN v_error := 'This kind of change has been switched off for the assistant.'; END IF;
  END IF;
  -- 0016's function still enforces: pending only, once, before expiry.
  PERFORM public.assistant_decide_action(a.id, b->>'decision');
  IF v_error IS NOT NULL THEN PERFORM public.assistant_finish_action(a.id, false, NULL, v_error); END IF;
  INSERT INTO public.assistant_tool_log(conversation_id, organization_id, user_id, tool_name, kind, arguments, outcome, error)
  VALUES (c.id, c.organization_id, auth.uid(), a.tool_name, 'write', a.input, CASE WHEN v_error IS NOT NULL THEN 'refused' WHEN b->>'decision' = 'confirm' THEN 'approved' ELSE 'declined' END, v_error);
  RETURN (SELECT to_jsonb(x) - 'user_id' FROM public.assistant_actions x WHERE x.id = a.id);
 END IF;

 c := public.own_assistant_conversation((b->>'conversation_id')::uuid);
 CASE b->>'op'
 WHEN 'append_messages' THEN
  IF b ? 'context' AND c.context = '{}'::jsonb THEN UPDATE public.assistant_conversations SET context = b->'context' WHERE id = c.id; END IF;
  RETURN jsonb_build_object('saved', public.assistant_append_messages(c.id, b->'messages', CASE WHEN b ? 'title' THEN jsonb_build_object('title', b->>'title') ELSE '{}'::jsonb END));
 WHEN 'log_tools' THEN
  INSERT INTO public.assistant_tool_log(turn_id, conversation_id, organization_id, user_id, tool_name, kind, arguments, outcome, error)
  SELECT (b->>'turn_id')::uuid, c.id, c.organization_id, auth.uid(), left(e->>'tool', 100), e->>'kind', coalesce(e->'arguments', '{}'::jsonb), e->>'outcome', left(e->>'error', 500)
  FROM jsonb_array_elements(b->'entries') e;
  RETURN jsonb_build_object('logged', jsonb_array_length(b->'entries'));
 WHEN 'propose_action' THEN
  s := public.effective_assistant_settings(c.organization_id);
  IF NOT ((b->>'tool') = ANY (s.enabled_write_tools)) THEN RAISE EXCEPTION 'This kind of change is not switched on for the assistant' USING ERRCODE='42501'; END IF;
  RETURN public.assistant_propose_action(c.id, b->>'tool', b->>'tool_use_id', b->'input', b->>'summary');
 WHEN 'finish_action' THEN
  IF NOT EXISTS (SELECT 1 FROM public.assistant_actions WHERE id = (b->>'action_id')::uuid AND conversation_id = c.id) THEN RAISE EXCEPTION 'Action not found' USING ERRCODE='42501'; END IF;
  RETURN public.assistant_finish_action((b->>'action_id')::uuid, (b->>'ok')::boolean, b->'result', b->>'error');
 ELSE RAISE EXCEPTION 'Unknown assistant entry' USING ERRCODE='22023';
 END CASE;
END $$;

-- These now run only from assistant_server_write.
REVOKE ALL ON FUNCTION public.assistant_append_messages(uuid,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assistant_propose_action(uuid,text,text,jsonb,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assistant_decide_action(uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assistant_finish_action(uuid,boolean,jsonb,text) FROM PUBLIC, anon, authenticated;

-- ---- Settings screen --------------------------------------------------------------------------------
-- Client organizations have no settings of their own (they run on STGL's), so whoever manages one can't
-- open these screens and see STGL's instructions, budget or spend.
CREATE OR REPLACE FUNCTION public.can_manage_assistant(p_organization_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce((public.is_platform_admin() OR public.can_manage_organization(p_organization_id))
  AND (SELECT organization_type FROM public.organizations WHERE id = p_organization_id) <> 'client', false) $$;
REVOKE ALL ON FUNCTION public.can_manage_assistant(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_assistant_settings(p_organization_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.assistant_settings%ROWTYPE;
BEGIN
 IF NOT public.can_manage_assistant(p_organization_id) THEN RAISE EXCEPTION 'Assistant settings access denied' USING ERRCODE='42501'; END IF;
 s := public.effective_assistant_settings(p_organization_id);
 RETURN to_jsonb(s) || jsonb_build_object(
  'month_cost_usd', round(public.assistant_month_cost(s.organization_id), 2),
  'messages_this_month', (SELECT count(*) FROM public.assistant_usage WHERE billing_organization_id = s.organization_id AND started_at >= date_trunc('month', now())),
  'models', (SELECT jsonb_agg(jsonb_build_object('model', m.model, 'label', m.label, 'input_usd', m.input_usd, 'output_usd', m.output_usd) ORDER BY m.output_usd DESC) FROM public.assistant_model_prices m),
  'signing_key_set', EXISTS (SELECT 1 FROM public.assistant_server_key));
END $$;

CREATE OR REPLACE FUNCTION public.save_assistant_settings(p_organization_id uuid, p_settings jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old public.assistant_settings%ROWTYPE; s public.assistant_settings%ROWTYPE;
BEGIN
 IF NOT public.can_manage_assistant(p_organization_id) THEN RAISE EXCEPTION 'Assistant settings access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 IF p_settings ? 'model' AND NOT EXISTS (SELECT 1 FROM public.assistant_model_prices WHERE model = p_settings->>'model') THEN RAISE EXCEPTION 'Unknown model name' USING ERRCODE='22023'; END IF;
 old := public.effective_assistant_settings(p_organization_id);
 INSERT INTO public.assistant_settings AS t(organization_id, enabled, writes_enabled, client_assistant_enabled, model, effort, monthly_token_limit, extra_instructions, enabled_write_tools, user_minute_limit, user_day_limit, monthly_cost_limit_usd, updated_by, updated_at)
 VALUES (p_organization_id,
  coalesce((p_settings->>'enabled')::boolean, old.enabled), coalesce((p_settings->>'writes_enabled')::boolean, old.writes_enabled),
  coalesce((p_settings->>'client_assistant_enabled')::boolean, old.client_assistant_enabled), coalesce(p_settings->>'model', old.model), coalesce(p_settings->>'effort', old.effort), 0,
  CASE WHEN p_settings ? 'extra_instructions' THEN nullif(btrim(p_settings->>'extra_instructions'),'') ELSE old.extra_instructions END,
  CASE WHEN p_settings ? 'enabled_write_tools' THEN ARRAY(SELECT jsonb_array_elements_text(p_settings->'enabled_write_tools')) ELSE old.enabled_write_tools END,
  coalesce((p_settings->>'user_minute_limit')::int, old.user_minute_limit), coalesce((p_settings->>'user_day_limit')::int, old.user_day_limit),
  coalesce((p_settings->>'monthly_cost_limit_usd')::numeric, old.monthly_cost_limit_usd), auth.uid(), now())
 ON CONFLICT (organization_id) DO UPDATE SET enabled = excluded.enabled, writes_enabled = excluded.writes_enabled, client_assistant_enabled = excluded.client_assistant_enabled,
  model = excluded.model, effort = excluded.effort, monthly_token_limit = excluded.monthly_token_limit, extra_instructions = excluded.extra_instructions, enabled_write_tools = excluded.enabled_write_tools,
  user_minute_limit = excluded.user_minute_limit, user_day_limit = excluded.user_day_limit, monthly_cost_limit_usd = excluded.monthly_cost_limit_usd, updated_by = excluded.updated_by, updated_at = now()
 RETURNING * INTO s;
 INSERT INTO public.audit_logs(organization_id, actor_user_id, action, entity_type, entity_id, old_values, new_values, metadata)
 VALUES (p_organization_id, auth.uid(), 'assistant.settings_saved', 'assistant_settings', p_organization_id, to_jsonb(old), to_jsonb(s), jsonb_build_object('reason', p_reason));
 RETURN to_jsonb(s);
END $$;

-- Tool log for whoever manages STGL: its own entries plus client conversations
-- (those run on STGL's settings and budget).
CREATE OR REPLACE FUNCTION public.list_assistant_tool_log(p_organization_id uuid, p_limit integer DEFAULT 50, p_before_id bigint DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.can_manage_assistant(p_organization_id) THEN RAISE EXCEPTION 'Assistant log access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.id DESC) FROM (
  SELECT l.id, jsonb_build_object('id', l.id, 'created_at', l.created_at, 'person', p.full_name, 'organization', o.name, 'tool', l.tool_name, 'arguments', l.arguments, 'outcome', l.outcome, 'error', l.error) AS j
  FROM public.assistant_tool_log l JOIN public.profiles p ON p.id = l.user_id JOIN public.organizations o ON o.id = l.organization_id
  WHERE (l.organization_id = p_organization_id OR (p_organization_id = public.stgl_organization_id() AND o.organization_type = 'client'))
   AND (p_before_id IS NULL OR l.id < p_before_id)
  ORDER BY l.id DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.assistant_server_write(text,text)','public.get_assistant_settings(uuid)',
  'public.save_assistant_settings(uuid,jsonb,text)','public.list_assistant_tool_log(uuid,integer,bigint)']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
 END LOOP;
END $$;

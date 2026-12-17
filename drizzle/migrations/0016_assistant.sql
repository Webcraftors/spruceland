-- 0016: context-aware AI assistant (docs/remaining-build-plan-2026-12-16.md section 7).
--
-- How it stays inside each user's permissions:
--  * The server route (src/routes/api/public/assistant.ts) calls Claude with the API key held on the
--    server, and runs every tool through the database AS THE SIGNED-IN USER. The assistant can never
--    read or change more than the person could in the app.
--  * Reads run automatically. Every change is stored here as a PROPOSED action and only runs after the
--    person confirms it in the panel (assistant_decide_action), re-checked when it runs.
--  * Conversations belong to one person in one organization and portal; nobody else can read them
--    (Super Admin included) through these functions. Conversations are archived, never deleted.
--  * Clients get read-only help: the route offers them no write tools, and assistant_propose_action
--    refuses actions in client conversations as a second guard.
--  * Usage is metered per organization per month against a configurable cap.
--
-- NOT APPLIED YET (database paused). Apply after 0015.

CREATE TABLE IF NOT EXISTS public.assistant_settings (
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
 enabled boolean NOT NULL DEFAULT true,
 writes_enabled boolean NOT NULL DEFAULT true,
 client_assistant_enabled boolean NOT NULL DEFAULT true,
 model text NOT NULL DEFAULT 'claude-opus-5-5',
 effort text NOT NULL DEFAULT 'medium' CHECK (effort IN ('low','medium','high')),
 monthly_token_limit bigint NOT NULL DEFAULT 5000000 CHECK (monthly_token_limit >= 0),
 extra_instructions text CHECK (extra_instructions IS NULL OR length(extra_instructions) <= 4000),
 updated_by uuid REFERENCES public.profiles(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.assistant_conversations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 user_id uuid NOT NULL REFERENCES public.profiles(id),
 portal text NOT NULL CHECK (portal IN ('staff','client','super_admin')),
 title text NOT NULL DEFAULT 'New conversation',
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_conversations_user_idx ON public.assistant_conversations (user_id, updated_at DESC);

-- Append-only: messages are exactly what was sent to / received from the model, in order.
CREATE TABLE IF NOT EXISTS public.assistant_messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 conversation_id uuid NOT NULL REFERENCES public.assistant_conversations(id),
 role text NOT NULL CHECK (role IN ('user','assistant')),
 content jsonb NOT NULL,
 input_tokens integer NOT NULL DEFAULT 0,
 output_tokens integer NOT NULL DEFAULT 0,
 model text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_messages_conv_idx ON public.assistant_messages (conversation_id, id);

CREATE TABLE IF NOT EXISTS public.assistant_actions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 conversation_id uuid NOT NULL REFERENCES public.assistant_conversations(id),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 user_id uuid NOT NULL REFERENCES public.profiles(id),
 tool_name text NOT NULL,
 tool_use_id text,
 input jsonb NOT NULL,
 summary text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected','executed','failed','expired')),
 result jsonb,
 error text,
 expires_at timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
 decided_at timestamptz,
 finished_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_actions_conv_idx ON public.assistant_actions (conversation_id, created_at);

GRANT ALL ON public.assistant_settings, public.assistant_conversations, public.assistant_messages, public.assistant_actions TO service_role;
ALTER TABLE public.assistant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_actions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.guard_assistant_messages() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'Assistant messages are append-only' USING ERRCODE='22023'; END $$;
DROP TRIGGER IF EXISTS assistant_messages_append_only ON public.assistant_messages;
CREATE TRIGGER assistant_messages_append_only BEFORE UPDATE OR DELETE ON public.assistant_messages FOR EACH ROW EXECUTE FUNCTION public.guard_assistant_messages();

-- The caller's own conversation, locked; raises if it is not theirs.
CREATE OR REPLACE FUNCTION public.own_assistant_conversation(p_conversation_id uuid) RETURNS public.assistant_conversations
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.assistant_conversations%ROWTYPE;
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.assistant_conversations WHERE id = p_conversation_id AND user_id = auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found' USING ERRCODE='42501'; END IF;
 RETURN c;
END $$;
REVOKE ALL ON FUNCTION public.own_assistant_conversation(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assistant_month_usage(p_organization_id uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(sum(m.input_tokens + m.output_tokens), 0)::bigint FROM public.assistant_messages m JOIN public.assistant_conversations c ON c.id = m.conversation_id
 WHERE c.organization_id = p_organization_id AND m.created_at >= date_trunc('month', now()) $$;
REVOKE ALL ON FUNCTION public.assistant_month_usage(uuid) FROM PUBLIC, anon, authenticated;

-- Settings that apply to a conversation in this organization. Client organizations follow the
-- settings of the issuing (STGL) organization for the client switch, model and cap.
CREATE OR REPLACE FUNCTION public.effective_assistant_settings(p_organization_id uuid) RETURNS public.assistant_settings
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.assistant_settings%ROWTYPE; v_owner uuid;
BEGIN
 v_owner := CASE WHEN (SELECT organization_type FROM public.organizations WHERE id = p_organization_id) = 'client' THEN public.stgl_organization_id() ELSE p_organization_id END;
 SELECT * INTO s FROM public.assistant_settings WHERE organization_id = coalesce(v_owner, p_organization_id);
 IF NOT FOUND THEN s.organization_id := coalesce(v_owner, p_organization_id); s.enabled := true; s.writes_enabled := true; s.client_assistant_enabled := true;
  s.model := 'claude-opus-5-5'; s.effort := 'medium'; s.monthly_token_limit := 5000000; END IF;
 RETURN s;
END $$;
REVOKE ALL ON FUNCTION public.effective_assistant_settings(uuid) FROM PUBLIC, anon, authenticated;

-- Read by the server route at the start of each turn (as the user).
CREATE OR REPLACE FUNCTION public.assistant_turn_context(p_organization_id uuid, p_portal text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.assistant_settings%ROWTYPE; v_member boolean;
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE='42501'; END IF;
 v_member := public.is_org_member(p_organization_id) OR public.is_platform_admin();
 IF NOT v_member THEN RAISE EXCEPTION 'Assistant access denied' USING ERRCODE='42501'; END IF;
 IF p_portal = 'super_admin' AND NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Assistant access denied' USING ERRCODE='42501'; END IF;
 s := public.effective_assistant_settings(p_organization_id);
 RETURN jsonb_build_object(
  'enabled', s.enabled AND (p_portal <> 'client' OR s.client_assistant_enabled),
  'writes_enabled', s.writes_enabled AND p_portal <> 'client',
  'model', s.model, 'effort', s.effort, 'extra_instructions', s.extra_instructions,
  'monthly_token_limit', s.monthly_token_limit, 'month_usage', public.assistant_month_usage(s.organization_id),
  'organization', (SELECT jsonb_build_object('id', o.id, 'name', o.name, 'type', o.organization_type) FROM public.organizations o WHERE o.id = p_organization_id),
  'user', (SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name) FROM public.profiles p WHERE p.id = auth.uid()),
  'is_platform_admin', public.is_platform_admin());
END $$;

CREATE OR REPLACE FUNCTION public.assistant_start_conversation(p_organization_id uuid, p_portal text, p_title text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.assistant_conversations%ROWTYPE; v_ctx jsonb;
BEGIN
 IF p_portal NOT IN ('staff','client','super_admin') THEN RAISE EXCEPTION 'Unknown portal' USING ERRCODE='22023'; END IF;
 v_ctx := public.assistant_turn_context(p_organization_id, p_portal);
 IF NOT (v_ctx->>'enabled')::boolean THEN RAISE EXCEPTION 'The assistant is turned off for this organization' USING ERRCODE='22023'; END IF;
 INSERT INTO public.assistant_conversations(organization_id, user_id, portal, title)
 VALUES (p_organization_id, auth.uid(), p_portal, left(coalesce(nullif(btrim(p_title),''),'New conversation'), 120)) RETURNING * INTO c;
 RETURN to_jsonb(c);
END $$;

CREATE OR REPLACE FUNCTION public.assistant_list_conversations(p_organization_id uuid, p_portal text, p_include_archived boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.updated_at DESC) FROM (
  SELECT * FROM public.assistant_conversations WHERE user_id = auth.uid() AND organization_id = p_organization_id AND portal = p_portal
   AND (p_include_archived OR status = 'active') ORDER BY updated_at DESC LIMIT 50) c), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.assistant_get_conversation(p_conversation_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.assistant_conversations%ROWTYPE;
BEGIN
 c := public.own_assistant_conversation(p_conversation_id);
 UPDATE public.assistant_actions SET status = 'expired' WHERE conversation_id = c.id AND status = 'pending' AND expires_at < now();
 RETURN to_jsonb(c) || jsonb_build_object(
  'messages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'role', m.role, 'content', m.content, 'created_at', m.created_at) ORDER BY m.id) FROM public.assistant_messages m WHERE m.conversation_id = c.id), '[]'::jsonb),
  'actions', coalesce((SELECT jsonb_agg(to_jsonb(a) - 'user_id' ORDER BY a.created_at) FROM public.assistant_actions a WHERE a.conversation_id = c.id), '[]'::jsonb));
END $$;

-- p_messages: [{role, content}] in order; p_usage: {input_tokens, output_tokens, model} for the last assistant message.
CREATE OR REPLACE FUNCTION public.assistant_append_messages(p_conversation_id uuid, p_messages jsonb, p_usage jsonb DEFAULT '{}'::jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.assistant_conversations%ROWTYPE; m jsonb; n int := 0;
BEGIN
 c := public.own_assistant_conversation(p_conversation_id);
 IF c.status <> 'active' THEN RAISE EXCEPTION 'This conversation is archived' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_messages) <> 'array' OR jsonb_array_length(p_messages) = 0 OR jsonb_array_length(p_messages) > 40 THEN RAISE EXCEPTION 'Nothing to save' USING ERRCODE='22023'; END IF;
 IF octet_length(p_messages::text) > 8000000 THEN RAISE EXCEPTION 'Message too large' USING ERRCODE='22023'; END IF;
 FOR m IN SELECT * FROM jsonb_array_elements(p_messages) LOOP
  IF m->>'role' NOT IN ('user','assistant') OR m->'content' IS NULL THEN RAISE EXCEPTION 'Bad message' USING ERRCODE='22023'; END IF;
  n := n + 1;
  INSERT INTO public.assistant_messages(conversation_id, role, content, input_tokens, output_tokens, model)
  VALUES (c.id, m->>'role', m->'content',
   coalesce((m->'usage'->>'input_tokens')::int, 0), coalesce((m->'usage'->>'output_tokens')::int, 0), m->'usage'->>'model');
 END LOOP;
 UPDATE public.assistant_conversations SET updated_at = now(),
  title = CASE WHEN title = 'New conversation' AND p_usage ? 'title' THEN left(p_usage->>'title', 120) ELSE title END
 WHERE id = c.id;
 RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.assistant_set_conversation_status(p_conversation_id uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.assistant_conversations%ROWTYPE;
BEGIN
 IF p_status NOT IN ('active','archived') THEN RAISE EXCEPTION 'Unknown status' USING ERRCODE='22023'; END IF;
 c := public.own_assistant_conversation(p_conversation_id);
 UPDATE public.assistant_conversations SET status = p_status, updated_at = now() WHERE id = c.id RETURNING * INTO c;
 RETURN to_jsonb(c);
END $$;

-- A change the assistant wants to make. Stored as pending; nothing runs until the person confirms.
CREATE OR REPLACE FUNCTION public.assistant_propose_action(p_conversation_id uuid, p_tool_name text, p_tool_use_id text, p_input jsonb, p_summary text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.assistant_conversations%ROWTYPE; a public.assistant_actions%ROWTYPE; s public.assistant_settings%ROWTYPE;
BEGIN
 c := public.own_assistant_conversation(p_conversation_id);
 IF c.portal = 'client' THEN RAISE EXCEPTION 'The client assistant is read-only' USING ERRCODE='42501'; END IF;
 s := public.effective_assistant_settings(c.organization_id);
 IF NOT s.writes_enabled THEN RAISE EXCEPTION 'Changes through the assistant are turned off' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_summary,'')),'') IS NULL OR nullif(btrim(coalesce(p_tool_name,'')),'') IS NULL THEN RAISE EXCEPTION 'Describe the change' USING ERRCODE='22023'; END IF;
 INSERT INTO public.assistant_actions(conversation_id, organization_id, user_id, tool_name, tool_use_id, input, summary)
 VALUES (c.id, c.organization_id, auth.uid(), p_tool_name, p_tool_use_id, coalesce(p_input,'{}'::jsonb), left(p_summary, 1000)) RETURNING * INTO a;
 RETURN to_jsonb(a) - 'user_id';
END $$;

-- The person's answer. 'confirm' returns the action for the server to run; it must then call
-- assistant_finish_action. Only the person who owns the conversation can decide, once, before expiry.
CREATE OR REPLACE FUNCTION public.assistant_decide_action(p_action_id uuid, p_decision text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a public.assistant_actions%ROWTYPE;
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE='42501'; END IF;
 IF p_decision NOT IN ('confirm','reject') THEN RAISE EXCEPTION 'Confirm or reject' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM public.assistant_actions WHERE id = p_action_id AND user_id = auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Action not found' USING ERRCODE='42501'; END IF;
 IF a.status <> 'pending' THEN RAISE EXCEPTION 'This change was already %', a.status USING ERRCODE='22023'; END IF;
 IF a.expires_at < now() THEN UPDATE public.assistant_actions SET status = 'expired' WHERE id = a.id; RAISE EXCEPTION 'This proposal expired. Ask the assistant again.' USING ERRCODE='22023'; END IF;
 UPDATE public.assistant_actions SET status = CASE WHEN p_decision = 'confirm' THEN 'confirmed' ELSE 'rejected' END, decided_at = now() WHERE id = a.id RETURNING * INTO a;
 RETURN to_jsonb(a) - 'user_id';
END $$;

CREATE OR REPLACE FUNCTION public.assistant_finish_action(p_action_id uuid, p_ok boolean, p_result jsonb, p_error text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a public.assistant_actions%ROWTYPE;
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE='42501'; END IF;
 UPDATE public.assistant_actions SET status = CASE WHEN p_ok THEN 'executed' ELSE 'failed' END, result = p_result, error = left(p_error, 2000), finished_at = now()
 WHERE id = p_action_id AND user_id = auth.uid() AND status = 'confirmed' RETURNING * INTO a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Action is not waiting to run' USING ERRCODE='22023'; END IF;
 INSERT INTO public.audit_logs(organization_id, actor_user_id, action, entity_type, entity_id, new_values, metadata)
 VALUES (a.organization_id, auth.uid(), 'assistant.action_'||a.status, 'assistant_action', a.id,
  jsonb_build_object('tool', a.tool_name, 'summary', a.summary, 'error', a.error), jsonb_build_object('via','assistant','conversation_id', a.conversation_id));
 RETURN to_jsonb(a) - 'user_id';
END $$;

-- Settings screen (Super Admin, or whoever can manage the organization).
CREATE OR REPLACE FUNCTION public.get_assistant_settings(p_organization_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.assistant_settings%ROWTYPE;
BEGIN
 IF NOT (public.is_platform_admin() OR public.can_manage_organization(p_organization_id)) THEN RAISE EXCEPTION 'Assistant settings access denied' USING ERRCODE='42501'; END IF;
 s := public.effective_assistant_settings(p_organization_id);
 RETURN to_jsonb(s) || jsonb_build_object('month_usage', public.assistant_month_usage(s.organization_id),
  'conversations_this_month', (SELECT count(*) FROM public.assistant_conversations c WHERE c.organization_id = p_organization_id AND c.created_at >= date_trunc('month', now())),
  'actions_this_month', (SELECT jsonb_object_agg(x.status, x.n) FROM (SELECT status, count(*) n FROM public.assistant_actions WHERE organization_id = p_organization_id AND created_at >= date_trunc('month', now()) GROUP BY status) x));
END $$;

CREATE OR REPLACE FUNCTION public.save_assistant_settings(p_organization_id uuid, p_settings jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old public.assistant_settings%ROWTYPE; s public.assistant_settings%ROWTYPE;
BEGIN
 IF NOT (public.is_platform_admin() OR public.can_manage_organization(p_organization_id)) THEN RAISE EXCEPTION 'Assistant settings access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 IF p_settings ? 'model' AND (p_settings->>'model') !~ '^claude-[a-z0-9.-]+$' THEN RAISE EXCEPTION 'Unknown model name' USING ERRCODE='22023'; END IF;
 old := public.effective_assistant_settings(p_organization_id);
 INSERT INTO public.assistant_settings AS t(organization_id, enabled, writes_enabled, client_assistant_enabled, model, effort, monthly_token_limit, extra_instructions, updated_by, updated_at)
 VALUES (p_organization_id,
  coalesce((p_settings->>'enabled')::boolean, old.enabled), coalesce((p_settings->>'writes_enabled')::boolean, old.writes_enabled),
  coalesce((p_settings->>'client_assistant_enabled')::boolean, old.client_assistant_enabled), coalesce(p_settings->>'model', old.model),
  coalesce(p_settings->>'effort', old.effort), coalesce((p_settings->>'monthly_token_limit')::bigint, old.monthly_token_limit),
  CASE WHEN p_settings ? 'extra_instructions' THEN nullif(btrim(p_settings->>'extra_instructions'),'') ELSE old.extra_instructions END, auth.uid(), now())
 ON CONFLICT (organization_id) DO UPDATE SET enabled = excluded.enabled, writes_enabled = excluded.writes_enabled, client_assistant_enabled = excluded.client_assistant_enabled,
  model = excluded.model, effort = excluded.effort, monthly_token_limit = excluded.monthly_token_limit, extra_instructions = excluded.extra_instructions, updated_by = excluded.updated_by, updated_at = now()
 RETURNING * INTO s;
 INSERT INTO public.audit_logs(organization_id, actor_user_id, action, entity_type, entity_id, old_values, new_values, metadata)
 VALUES (p_organization_id, auth.uid(), 'assistant.settings_saved', 'assistant_settings', p_organization_id, to_jsonb(old), to_jsonb(s), jsonb_build_object('reason', p_reason));
 RETURN to_jsonb(s);
END $$;

DO $$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.assistant_turn_context(uuid,text)','public.assistant_start_conversation(uuid,text,text)','public.assistant_list_conversations(uuid,text,boolean)',
  'public.assistant_get_conversation(uuid)','public.assistant_append_messages(uuid,jsonb,jsonb)','public.assistant_set_conversation_status(uuid,text)',
  'public.assistant_propose_action(uuid,text,text,jsonb,text)','public.assistant_decide_action(uuid,text)','public.assistant_finish_action(uuid,boolean,jsonb,text)',
  'public.get_assistant_settings(uuid)','public.save_assistant_settings(uuid,jsonb,text)']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
 END LOOP;
END $$;

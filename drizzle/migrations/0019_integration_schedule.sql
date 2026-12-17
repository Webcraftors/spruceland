-- 0019: automatic (scheduled) Sage Business Cloud sync, alongside the manual buttons from 0017.
-- Numbered 0019 because 0018 is taken by the mail work (PR 1).
--  * Each connection chooses settings->>'auto_sync': 'off' (default), 'hourly', 'every_6_hours' or 'daily'.
--  * The server's scheduled route (POST /api/public/cron/sage-sync, cron secret) asks which connections
--    are due, sends waiting records and, if pulling is on, brings receipts in — the same rules as the
--    manual buttons (0017's *_impl functions), logged with via = 'schedule'.
--  * Everything here is service-role only. Sage 50 / Pastel keeps syncing through its agent.
-- NOT APPLIED YET (database paused). Apply after 0017 (and 0018 if merged).

ALTER TABLE public.integration_sync_log DROP CONSTRAINT IF EXISTS integration_sync_log_via_check;
ALTER TABLE public.integration_sync_log ADD CONSTRAINT integration_sync_log_via_check CHECK (via IN ('app','agent','schedule'));
ALTER TABLE public.integration_connections ADD COLUMN IF NOT EXISTS last_auto_sync_at timestamptz;
ALTER TABLE public.integration_connections ADD COLUMN IF NOT EXISTS last_auto_sync_result jsonb;

CREATE OR REPLACE FUNCTION public.integration_auto_interval(p_settings jsonb) RETURNS interval
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT CASE p_settings->>'auto_sync' WHEN 'hourly' THEN interval '1 hour' WHEN 'every_6_hours' THEN interval '6 hours' WHEN 'daily' THEN interval '1 day' END;
$$;

-- Connections due a scheduled run. A small grace (5 minutes) keeps an hourly job from skipping a beat.
CREATE OR REPLACE FUNCTION public.cron_due_integration_connections() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'organization_id', c.organization_id, 'settings', c.settings, 'last_pull_at', c.last_pull_at) ORDER BY c.last_auto_sync_at NULLS FIRST), '[]'::jsonb)
 FROM public.integration_connections c
 WHERE c.status = 'active' AND c.provider = 'sage_business_cloud'
   AND public.integration_auto_interval(c.settings) IS NOT NULL
   AND (c.last_auto_sync_at IS NULL OR c.last_auto_sync_at <= now() - public.integration_auto_interval(c.settings) + interval '5 minutes');
$$;

CREATE OR REPLACE FUNCTION public.cron_integration_connection(p_connection_id uuid) RETURNS public.integration_connections
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 SELECT * INTO c FROM public.integration_connections WHERE id = p_connection_id;
 IF NOT FOUND OR c.status <> 'active' OR c.provider <> 'sage_business_cloud' OR public.integration_auto_interval(c.settings) IS NULL THEN
  RAISE EXCEPTION 'Automatic sync is not switched on for this connection' USING ERRCODE='42501';
 END IF;
 RETURN c;
END $$;

CREATE OR REPLACE FUNCTION public.cron_integration_pending(p_connection_id uuid, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 c := public.cron_integration_connection(p_connection_id);
 RETURN public.integration_pending_impl(c.id, p_limit);
END $$;

CREATE OR REPLACE FUNCTION public.cron_integration_record_result(p_connection_id uuid, p_entity_type text, p_local_id uuid, p_ok boolean, p_external_id text, p_message text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 c := public.cron_integration_connection(p_connection_id);
 RETURN public.integration_record_result_impl(c.id, 'schedule', p_entity_type, p_local_id, 'push', p_ok, p_external_id, p_message, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.cron_integration_pulled_receipt(p_connection_id uuid, p_external_id text, p_customer_external_id text, p_payment_date date, p_amount numeric, p_currency text, p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 c := public.cron_integration_connection(p_connection_id);
 RETURN public.integration_pulled_receipt_impl(c.id, 'schedule', p_external_id, p_customer_external_id, p_payment_date, p_amount, p_currency, p_reference);
END $$;

-- Records the end of a scheduled run (also when it failed), so the screen can show it and the next
-- run waits a full interval.
CREATE OR REPLACE FUNCTION public.cron_integration_finish(p_connection_id uuid, p_ok boolean, p_summary jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 SELECT * INTO c FROM public.integration_connections WHERE id = p_connection_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Connection not found' USING ERRCODE='42501'; END IF;
 UPDATE public.integration_connections SET last_auto_sync_at = now(), last_auto_sync_result = jsonb_build_object('ok', p_ok, 'at', now()) || coalesce(p_summary,'{}'::jsonb) WHERE id = c.id;
 IF NOT p_ok THEN
  INSERT INTO public.integration_sync_log(connection_id, organization_id, direction, entity_type, ok, message, details, via)
  VALUES (c.id, c.organization_id, 'test', 'connection', false, left(coalesce(p_summary->>'error','Automatic sync failed'),2000), coalesce(p_summary,'{}'::jsonb), 'schedule');
 END IF;
 RETURN jsonb_build_object('id', c.id, 'ok', p_ok);
END $$;

DO $$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.integration_auto_interval(jsonb)','public.cron_integration_connection(uuid)'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY['public.cron_due_integration_connections()','public.cron_integration_pending(uuid,integer)',
  'public.cron_integration_record_result(uuid,text,uuid,boolean,text,text)','public.cron_integration_pulled_receipt(uuid,text,text,date,numeric,text,text)',
  'public.cron_integration_finish(uuid,boolean,jsonb)'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
 END LOOP;
END $$;

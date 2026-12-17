-- 0017: Sage sync (docs/remaining-build-plan-2026-12-16.md section 6). Two products, one design:
--  * Sage Business Cloud Accounting (South Africa region API, used across southern Africa): our server
--    route talks to Sage's REST API (src/server/sage.server.ts) on behalf of a signed-in finance user.
--  * Sage 50 / Pastel (desktop): no public REST API. A small sync agent on STGL's Sage PC calls our
--    server with a per-connection token (src/routes/api/public/sage-agent.ts); the server calls the
--    agent_* functions below with the service role. Protocol: docs/integrations/sage-sync.md.
--
-- What syncs (each direction configurable per connection, settings->'sync'):
--  push  customers (client organizations), optional items (price list), issued invoices and credit
--        notes, recorded payments (receipts)
--  pull  customer receipts entered in Sage → payments here (created_via 'sage', left unallocated for
--        the accountant to allocate), and customer lists for manual mapping
-- Rules: the app is master for documents it issued; Sage is master for receipts entered in Sage.
-- Duplicates are prevented by stored external ids. Nothing here deletes anything in Sage or in the app;
-- re-mapping keeps the old mapping row as 'replaced'. The sync log is append-only.
--
-- Credentials are NOT stored in the database: Sage Business Cloud uses server secrets
-- (SAGE_ZA_API_KEY, SAGE_ZA_USERNAME, SAGE_ZA_PASSWORD); the Sage 50 agent token is stored only as a
-- SHA-256 hash and shown once.
--
-- NOT APPLIED YET (database paused). Apply after 0016.

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.integration_connections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 provider text NOT NULL CHECK (provider IN ('sage_business_cloud','sage_50_pastel')),
 name text NOT NULL,
 status text NOT NULL DEFAULT 'paused' CHECK (status IN ('active','paused','archived')),
 settings jsonb NOT NULL DEFAULT '{}'::jsonb,
 agent_token_hash text,
 agent_token_hint text,
 agent_last_seen_at timestamptz,
 last_push_at timestamptz,
 last_pull_at timestamptz,
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES public.profiles(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS integration_connections_one_live ON public.integration_connections (organization_id, provider) WHERE status <> 'archived';
CREATE UNIQUE INDEX IF NOT EXISTS integration_connections_token ON public.integration_connections (agent_token_hash) WHERE agent_token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.integration_external_ids (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 connection_id uuid NOT NULL REFERENCES public.integration_connections(id),
 entity_type text NOT NULL CHECK (entity_type IN ('customer','item','invoice','credit_note','payment')),
 local_id uuid NOT NULL,
 external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 100),
 source text NOT NULL CHECK (source IN ('push','pull','manual')),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','replaced')),
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS integration_external_ids_local ON public.integration_external_ids (connection_id, entity_type, local_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS integration_external_ids_external ON public.integration_external_ids (connection_id, entity_type, external_id) WHERE status = 'active';

-- Append-only: one row per attempt. Never updated or deleted.
CREATE TABLE IF NOT EXISTS public.integration_sync_log (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 connection_id uuid NOT NULL REFERENCES public.integration_connections(id),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 direction text NOT NULL CHECK (direction IN ('push','pull','map','test')),
 entity_type text NOT NULL,
 local_id uuid,
 external_id text,
 ok boolean NOT NULL,
 message text,
 details jsonb NOT NULL DEFAULT '{}'::jsonb,
 via text NOT NULL CHECK (via IN ('app','agent')),
 actor_user_id uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS integration_sync_log_conn_idx ON public.integration_sync_log (connection_id, created_at DESC);
CREATE INDEX IF NOT EXISTS integration_sync_log_local_idx ON public.integration_sync_log (connection_id, entity_type, local_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.guard_integration_sync_log() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'The sync log is append-only' USING ERRCODE='42501'; END $$;
DROP TRIGGER IF EXISTS integration_sync_log_append_only ON public.integration_sync_log;
CREATE TRIGGER integration_sync_log_append_only BEFORE UPDATE OR DELETE ON public.integration_sync_log FOR EACH ROW EXECUTE FUNCTION public.guard_integration_sync_log();

GRANT ALL ON public.integration_connections, public.integration_external_ids, public.integration_sync_log TO service_role;
ALTER TABLE public.integration_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_external_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_sync_log ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------------------------
-- Internal helpers (not callable by signed-in users)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_run_integration(p_organization_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.can_finance(p_organization_id,'finance.settings.manage') OR public.can_finance(p_organization_id,'finance.documents.issue');
$$;

CREATE OR REPLACE FUNCTION public.integration_connection_row(p_organization_id uuid, p_connection_id uuid) RETURNS public.integration_connections
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 SELECT * INTO c FROM public.integration_connections WHERE id = p_connection_id AND organization_id = p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Connection not found' USING ERRCODE='42501'; END IF;
 RETURN c;
END $$;

CREATE OR REPLACE FUNCTION public.integration_connection_json(p_connection_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT (to_jsonb(c) - 'agent_token_hash') || jsonb_build_object(
  'has_agent_token', c.agent_token_hash IS NOT NULL,
  'mapped', coalesce((SELECT jsonb_object_agg(x.entity_type, x.n) FROM (SELECT entity_type, count(*) n FROM public.integration_external_ids e WHERE e.connection_id = c.id AND e.status = 'active' GROUP BY entity_type) x), '{}'::jsonb),
  'failures_7d', (SELECT count(*) FROM public.integration_sync_log l WHERE l.connection_id = c.id AND NOT l.ok AND l.created_at > now() - interval '7 days'),
  'last_activity', (SELECT max(l.created_at) FROM public.integration_sync_log l WHERE l.connection_id = c.id))
 FROM public.integration_connections c WHERE c.id = p_connection_id;
$$;

CREATE OR REPLACE FUNCTION public.integration_external_id(p_connection_id uuid, p_entity_type text, p_local_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT e.external_id FROM public.integration_external_ids e WHERE e.connection_id = p_connection_id AND e.entity_type = p_entity_type AND e.local_id = p_local_id AND e.status = 'active';
$$;

CREATE OR REPLACE FUNCTION public.integration_sync_on(c public.integration_connections, p_key text, p_value text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT coalesce(c.settings->'sync'->>p_key, CASE p_key WHEN 'items' THEN 'off' ELSE p_value END) = p_value;
$$;

-- Records waiting to go to Sage, in dependency order (customers, items, documents, payments), each
-- with everything the connector needs. Computed from the data, so there is no queue to drift.
CREATE OR REPLACE FUNCTION public.integration_pending_impl(p_connection_id uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; v_from date; v_limit integer := least(greatest(coalesce(p_limit,50),1),200); out jsonb := '[]'::jsonb; part jsonb;
BEGIN
 SELECT * INTO c FROM public.integration_connections WHERE id = p_connection_id;
 v_from := coalesce(nullif(c.settings->>'start_date','')::date, date '1900-01-01');

 IF public.integration_sync_on(c,'customers','push') THEN
  SELECT coalesce(jsonb_agg(x.j), '[]'::jsonb) INTO part FROM (
   SELECT jsonb_build_object('entity_type','customer','local_id',o.id,'payload', jsonb_build_object(
     'name', o.name,
     'email', (SELECT d.client_email FROM public.sales_documents d WHERE d.organization_id = c.organization_id AND d.client_organization_id = o.id AND d.client_email IS NOT NULL ORDER BY d.created_at DESC LIMIT 1),
     'tpin', (SELECT d.client_tpin FROM public.sales_documents d WHERE d.organization_id = c.organization_id AND d.client_organization_id = o.id AND d.client_tpin IS NOT NULL ORDER BY d.created_at DESC LIMIT 1),
     'address', (SELECT d.client_address FROM public.sales_documents d WHERE d.organization_id = c.organization_id AND d.client_organization_id = o.id AND d.client_address IS NOT NULL ORDER BY d.created_at DESC LIMIT 1))) j
   FROM public.organizations o
   WHERE o.id <> c.organization_id
     AND public.integration_external_id(c.id,'customer',o.id) IS NULL
     AND (EXISTS (SELECT 1 FROM public.sales_documents d WHERE d.organization_id = c.organization_id AND d.client_organization_id = o.id AND d.status = 'issued' AND d.document_type IN ('invoice','credit_note') AND d.issue_date >= v_from)
       OR EXISTS (SELECT 1 FROM public.payments p WHERE p.organization_id = c.organization_id AND p.client_organization_id = o.id AND p.status = 'recorded' AND p.payment_date >= v_from))
   ORDER BY o.name LIMIT v_limit) x;
  out := out || part;
 END IF;

 IF public.integration_sync_on(c,'items','push') AND jsonb_array_length(out) < v_limit THEN
  SELECT coalesce(jsonb_agg(x.j), '[]'::jsonb) INTO part FROM (
   SELECT jsonb_build_object('entity_type','item','local_id',i.id,'payload', jsonb_build_object('code',i.code,'name',i.name,'description',i.description,'unit',i.unit,'unit_price',i.unit_price,'currency',i.currency,
     'tax_code',(SELECT t.code FROM public.tax_codes t WHERE t.id = i.tax_code_id))) j
   FROM public.price_items i WHERE i.organization_id = c.organization_id AND i.status = 'active' AND public.integration_external_id(c.id,'item',i.id) IS NULL
   ORDER BY i.code LIMIT v_limit - jsonb_array_length(out)) x;
  out := out || part;
 END IF;

 IF jsonb_array_length(out) < v_limit THEN
  SELECT coalesce(jsonb_agg(x.j), '[]'::jsonb) INTO part FROM (
   SELECT jsonb_build_object('entity_type', d.document_type, 'local_id', d.id, 'payload', jsonb_build_object(
     'number', d.number, 'issue_date', d.issue_date, 'due_date', coalesce(d.due_date, d.issue_date), 'currency', d.currency, 'exchange_rate', d.exchange_rate,
     'reference', coalesce(d.customer_po, d.reference), 'notes', d.notes, 'subtotal', d.subtotal, 'tax_total', d.tax_total, 'total', d.total,
     'client_name', d.client_name,
     'customer_external_id', public.integration_external_id(c.id,'customer',d.client_organization_id),
     'original_number', (SELECT o.number FROM public.sales_documents o WHERE o.id = d.original_document_id),
     'original_external_id', CASE WHEN d.original_document_id IS NOT NULL THEN public.integration_external_id(c.id,'invoice',d.original_document_id) END,
     'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('description',l.description,'quantity',l.quantity,'unit',l.unit,'unit_price',l.unit_price,'discount_percent',l.discount_percent,
        'tax_code',l.tax_code,'tax_rate',l.tax_rate,'line_net',l.line_net,'line_tax',l.line_tax,'line_total',l.line_total,
        'item_external_id', CASE WHEN l.price_item_id IS NOT NULL THEN public.integration_external_id(c.id,'item',l.price_item_id) END) ORDER BY l.position)
       FROM public.sales_document_lines l WHERE l.document_id = d.id), '[]'::jsonb))) j
   FROM public.sales_documents d
   WHERE d.organization_id = c.organization_id AND d.status = 'issued' AND d.issue_date >= v_from
     AND ((d.document_type = 'invoice' AND public.integration_sync_on(c,'invoices','push')) OR (d.document_type = 'credit_note' AND public.integration_sync_on(c,'credit_notes','push')))
     AND public.integration_external_id(c.id, d.document_type, d.id) IS NULL
     AND public.integration_external_id(c.id,'customer',d.client_organization_id) IS NOT NULL
   ORDER BY d.issue_date, d.number LIMIT v_limit - jsonb_array_length(out)) x;
  out := out || part;
 END IF;

 IF public.integration_sync_on(c,'payments_out','push') AND jsonb_array_length(out) < v_limit THEN
  SELECT coalesce(jsonb_agg(x.j), '[]'::jsonb) INTO part FROM (
   SELECT jsonb_build_object('entity_type','payment','local_id',p.id,'payload', jsonb_build_object(
     'receipt_number', p.receipt_number, 'payment_date', p.payment_date, 'amount', p.amount, 'currency', p.currency, 'method', p.method_name, 'reference', p.reference, 'notes', p.notes,
     'client_name', (SELECT o.name FROM public.organizations o WHERE o.id = p.client_organization_id),
     'customer_external_id', public.integration_external_id(c.id,'customer',p.client_organization_id),
     'allocations', coalesce((SELECT jsonb_agg(jsonb_build_object('number',d.number,'amount',a.amount,'document_external_id',public.integration_external_id(c.id, d.document_type, d.id)))
        FROM public.payment_allocations a JOIN public.sales_documents d ON d.id = a.document_id WHERE a.payment_id = p.id AND a.status = 'active'), '[]'::jsonb))) j
   FROM public.payments p
   WHERE p.organization_id = c.organization_id AND p.status = 'recorded' AND p.created_via <> 'sage' AND p.payment_date >= v_from
     AND public.integration_external_id(c.id,'payment',p.id) IS NULL
     AND public.integration_external_id(c.id,'customer',p.client_organization_id) IS NOT NULL
   ORDER BY p.payment_date, p.receipt_number LIMIT v_limit - jsonb_array_length(out)) x;
  out := out || part;
 END IF;

 -- Attach the latest failure so a record that keeps failing is visible, not silently retried forever.
 RETURN coalesce((SELECT jsonb_agg(e || jsonb_build_object('last_error', (SELECT l.message FROM public.integration_sync_log l
     WHERE l.connection_id = c.id AND l.local_id = (e->>'local_id')::uuid AND NOT l.ok ORDER BY l.created_at DESC LIMIT 1)))
   FROM jsonb_array_elements(out) e), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.integration_record_result_impl(p_connection_id uuid, p_via text, p_entity_type text, p_local_id uuid, p_direction text, p_ok boolean, p_external_id text, p_message text, p_details jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; v_existing text; v_ext text := nullif(btrim(coalesce(p_external_id,'')),''); v_found boolean;
BEGIN
 SELECT * INTO c FROM public.integration_connections WHERE id = p_connection_id;
 IF p_entity_type NOT IN ('customer','item','invoice','credit_note','payment') THEN RAISE EXCEPTION 'Unknown record type' USING ERRCODE='22023'; END IF;
 IF p_direction NOT IN ('push','pull') THEN RAISE EXCEPTION 'Unknown direction' USING ERRCODE='22023'; END IF;
 -- The local record must belong to this organization.
 v_found := CASE p_entity_type
   WHEN 'customer' THEN EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_local_id AND o.id <> c.organization_id)
   WHEN 'item' THEN EXISTS (SELECT 1 FROM public.price_items i WHERE i.id = p_local_id AND i.organization_id = c.organization_id)
   WHEN 'payment' THEN EXISTS (SELECT 1 FROM public.payments p WHERE p.id = p_local_id AND p.organization_id = c.organization_id)
   ELSE EXISTS (SELECT 1 FROM public.sales_documents d WHERE d.id = p_local_id AND d.organization_id = c.organization_id AND d.document_type = p_entity_type) END;
 IF NOT coalesce(v_found,false) THEN RAISE EXCEPTION 'Record not found' USING ERRCODE='42501'; END IF;
 IF p_ok THEN
  IF v_ext IS NULL THEN RAISE EXCEPTION 'A successful sync needs the Sage id' USING ERRCODE='22023'; END IF;
  v_existing := public.integration_external_id(c.id, p_entity_type, p_local_id);
  IF v_existing IS NOT NULL AND v_existing <> v_ext THEN RAISE EXCEPTION 'This record is already linked to Sage id %', v_existing USING ERRCODE='23505'; END IF;
  IF v_existing IS NULL THEN
   INSERT INTO public.integration_external_ids(connection_id, entity_type, local_id, external_id, source, created_by) VALUES (c.id, p_entity_type, p_local_id, v_ext, p_direction, auth.uid());
  END IF;
 END IF;
 INSERT INTO public.integration_sync_log(connection_id, organization_id, direction, entity_type, local_id, external_id, ok, message, details, via, actor_user_id)
 VALUES (c.id, c.organization_id, p_direction, p_entity_type, p_local_id, v_ext, p_ok, left(p_message, 2000), coalesce(p_details,'{}'::jsonb), p_via, auth.uid());
 UPDATE public.integration_connections SET last_push_at = CASE WHEN p_direction = 'push' THEN now() ELSE last_push_at END,
  last_pull_at = CASE WHEN p_direction = 'pull' THEN now() ELSE last_pull_at END WHERE id = c.id;
 RETURN jsonb_build_object('entity_type', p_entity_type, 'local_id', p_local_id, 'external_id', v_ext, 'ok', p_ok);
END $$;

-- A receipt captured in Sage becomes a payment here, once. It is left unallocated so the accountant
-- allocates it to invoices in the app (Sage's own allocation is not guessed at).
CREATE OR REPLACE FUNCTION public.integration_pulled_receipt_impl(p_connection_id uuid, p_via text, p_external_id text, p_customer_external_id text, p_payment_date date, p_amount numeric, p_currency text, p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; v_client uuid; v_ext text := nullif(btrim(coalesce(p_external_id,'')),''); p public.payments%ROWTYPE; fs public.finance_settings%ROWTYPE; v_cur text;
BEGIN
 SELECT * INTO c FROM public.integration_connections WHERE id = p_connection_id;
 IF NOT public.integration_sync_on(c,'payments_in','pull') THEN RAISE EXCEPTION 'Pulling receipts from Sage is switched off for this connection' USING ERRCODE='22023'; END IF;
 IF v_ext IS NULL THEN RAISE EXCEPTION 'The Sage receipt id is required' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM public.integration_external_ids e WHERE e.connection_id = c.id AND e.entity_type = 'payment' AND e.external_id = v_ext AND e.status = 'active') THEN
  RETURN jsonb_build_object('status','duplicate','external_id',v_ext);
 END IF;
 IF p_payment_date IS NULL OR p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'The Sage receipt needs a date and an amount above zero' USING ERRCODE='22023'; END IF;
 IF c.settings->>'start_date' IS NOT NULL AND p_payment_date < (c.settings->>'start_date')::date THEN RETURN jsonb_build_object('status','before_start_date','external_id',v_ext); END IF;
 SELECT e.local_id INTO v_client FROM public.integration_external_ids e WHERE e.connection_id = c.id AND e.entity_type = 'customer' AND e.external_id = btrim(coalesce(p_customer_external_id,'')) AND e.status = 'active';
 IF v_client IS NULL THEN
  INSERT INTO public.integration_sync_log(connection_id, organization_id, direction, entity_type, external_id, ok, message, details, via, actor_user_id)
  VALUES (c.id, c.organization_id, 'pull', 'payment', v_ext, false, 'Sage customer '||coalesce(p_customer_external_id,'?')||' is not linked to a client yet', jsonb_build_object('amount',p_amount,'date',p_payment_date), p_via, auth.uid());
  RETURN jsonb_build_object('status','unmapped_customer','external_id',v_ext,'customer_external_id',p_customer_external_id);
 END IF;
 SELECT * INTO fs FROM public.finance_settings WHERE organization_id = c.organization_id;
 v_cur := upper(coalesce(nullif(btrim(p_currency),''), fs.base_currency, 'ZMW'));
 INSERT INTO public.payments(organization_id, client_organization_id, receipt_number, payment_date, amount, currency, method_name, reference, notes, created_by, created_via)
 VALUES (c.organization_id, v_client, public.next_document_number(c.organization_id,'receipt',p_payment_date), p_payment_date, round(p_amount,2), v_cur, 'Sage',
  left(nullif(btrim(coalesce(p_reference,'')),''),200), 'Imported from Sage receipt '||v_ext, auth.uid(), 'sage')
 RETURNING * INTO p;
 INSERT INTO public.integration_external_ids(connection_id, entity_type, local_id, external_id, source, created_by) VALUES (c.id, 'payment', p.id, v_ext, 'pull', auth.uid());
 INSERT INTO public.integration_sync_log(connection_id, organization_id, direction, entity_type, local_id, external_id, ok, message, via, actor_user_id)
 VALUES (c.id, c.organization_id, 'pull', 'payment', p.id, v_ext, true, 'Receipt '||p.receipt_number||' created from Sage', p_via, auth.uid());
 INSERT INTO public.audit_logs(organization_id, actor_user_id, action, entity_type, entity_id, new_values, metadata)
 VALUES (c.organization_id, auth.uid(), 'finance.payment_recorded', 'payment', p.id, jsonb_build_object('receipt_number',p.receipt_number,'amount',p.amount,'currency',p.currency), jsonb_build_object('via','sage','sage_id',v_ext,'connection',c.id));
 UPDATE public.integration_connections SET last_pull_at = now() WHERE id = c.id;
 RETURN jsonb_build_object('status','created','external_id',v_ext,'payment_id',p.id,'receipt_number',p.receipt_number);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Signed-in finance users
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_integration_connections(p_organization_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.can_run_integration(p_organization_id) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(public.integration_connection_json(c.id) ORDER BY c.created_at)
  FROM public.integration_connections c WHERE c.organization_id = p_organization_id AND c.status <> 'archived'), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.save_integration_connection(p_organization_id uuid, p_connection_id uuid, p_provider text, p_name text, p_settings jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; old jsonb; k text; v text;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Only finance settings managers can change Sage connections' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 IF nullif(btrim(coalesce(p_name,'')),'') IS NULL THEN RAISE EXCEPTION 'Give the connection a name' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(coalesce(p_settings,'{}'::jsonb)) <> 'object' THEN RAISE EXCEPTION 'Settings must be an object' USING ERRCODE='22023'; END IF;
 IF p_settings ? 'start_date' AND nullif(p_settings->>'start_date','') IS NOT NULL THEN PERFORM (p_settings->>'start_date')::date; END IF;
 IF p_settings ? 'sync' THEN
  FOR k, v IN SELECT key, value #>> '{}' FROM jsonb_each(p_settings->'sync') LOOP
   IF NOT ((k IN ('customers','items','invoices','credit_notes','payments_out') AND v IN ('push','off')) OR (k = 'payments_in' AND v IN ('pull','off'))) THEN
    RAISE EXCEPTION 'Unknown sync setting %=%', k, v USING ERRCODE='22023';
   END IF;
  END LOOP;
 END IF;
 IF p_settings ? 'api_host' AND (p_settings->>'api_host') NOT IN ('accounting.sageone.co.za','resellers.accounting.sageone.co.za') THEN
  RAISE EXCEPTION 'Unknown Sage address' USING ERRCODE='22023';
 END IF;
 IF p_connection_id IS NULL THEN
  IF p_provider NOT IN ('sage_business_cloud','sage_50_pastel') THEN RAISE EXCEPTION 'Choose Sage Business Cloud or Sage 50 / Pastel' USING ERRCODE='22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.integration_connections x WHERE x.organization_id = p_organization_id AND x.provider = p_provider AND x.status <> 'archived') THEN
   RAISE EXCEPTION 'There is already a connection for this Sage product' USING ERRCODE='23505';
  END IF;
  INSERT INTO public.integration_connections(organization_id, provider, name, settings, created_by, updated_by)
  VALUES (p_organization_id, p_provider, btrim(p_name), coalesce(p_settings,'{}'::jsonb), auth.uid(), auth.uid()) RETURNING * INTO c;
 ELSE
  c := public.integration_connection_row(p_organization_id, p_connection_id);
  IF c.status = 'archived' THEN RAISE EXCEPTION 'This connection is archived' USING ERRCODE='22023'; END IF;
  old := to_jsonb(c) - 'agent_token_hash';
  UPDATE public.integration_connections SET name = btrim(p_name), settings = c.settings || coalesce(p_settings,'{}'::jsonb), updated_by = auth.uid(), updated_at = now()
  WHERE id = c.id RETURNING * INTO c;
 END IF;
 PERFORM public.finance_audit(p_organization_id, 'integration.connection_saved', 'integration_connection', c.id, old, to_jsonb(c) - 'agent_token_hash', jsonb_build_object('reason', p_reason));
 RETURN public.integration_connection_json(c.id);
END $$;

CREATE OR REPLACE FUNCTION public.set_integration_connection_status(p_organization_id uuid, p_connection_id uuid, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; v_old text;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Only finance settings managers can change Sage connections' USING ERRCODE='42501'; END IF;
 IF p_status NOT IN ('active','paused','archived') THEN RAISE EXCEPTION 'Unknown status' USING ERRCODE='22023'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 IF c.status = 'archived' THEN RAISE EXCEPTION 'Archived connections stay archived; add a new one' USING ERRCODE='22023'; END IF;
 v_old := c.status;
 -- Archiving also retires the agent token so an old agent cannot keep syncing.
 UPDATE public.integration_connections SET status = p_status, agent_token_hash = CASE WHEN p_status = 'archived' THEN NULL ELSE agent_token_hash END,
  updated_by = auth.uid(), updated_at = now() WHERE id = c.id;
 PERFORM public.finance_audit(p_organization_id, 'integration.connection_'||p_status, 'integration_connection', c.id, jsonb_build_object('status',v_old), jsonb_build_object('status',p_status), jsonb_build_object('reason',p_reason));
 RETURN public.integration_connection_json(c.id);
END $$;

-- New agent token for a Sage 50 / Pastel connection. Shown once; only its hash is kept. Issuing a new
-- token retires the old one.
CREATE OR REPLACE FUNCTION public.issue_integration_agent_token(p_organization_id uuid, p_connection_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; v_token text;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Only finance settings managers can issue agent tokens' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 IF c.provider <> 'sage_50_pastel' THEN RAISE EXCEPTION 'Agent tokens are only for Sage 50 / Pastel' USING ERRCODE='22023'; END IF;
 IF c.status = 'archived' THEN RAISE EXCEPTION 'This connection is archived' USING ERRCODE='22023'; END IF;
 v_token := 'stgl_sage_' || replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
 UPDATE public.integration_connections SET agent_token_hash = encode(sha256(convert_to(v_token,'UTF8')),'hex'), agent_token_hint = right(v_token,4), updated_by = auth.uid(), updated_at = now() WHERE id = c.id;
 PERFORM public.finance_audit(p_organization_id, 'integration.agent_token_issued', 'integration_connection', c.id, NULL, jsonb_build_object('hint', right(v_token,4)), jsonb_build_object('reason',p_reason));
 RETURN jsonb_build_object('token', v_token, 'hint', right(v_token,4));
END $$;

CREATE OR REPLACE FUNCTION public.integration_pending(p_organization_id uuid, p_connection_id uuid, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 IF NOT public.can_run_integration(p_organization_id) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 RETURN jsonb_build_object('connection', public.integration_connection_json(c.id), 'items', public.integration_pending_impl(c.id, p_limit));
END $$;

CREATE OR REPLACE FUNCTION public.integration_record_result(p_organization_id uuid, p_connection_id uuid, p_entity_type text, p_local_id uuid, p_direction text, p_ok boolean, p_external_id text, p_message text, p_details jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 IF NOT public.can_run_integration(p_organization_id) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 IF c.status <> 'active' THEN RAISE EXCEPTION 'Turn the connection on before syncing' USING ERRCODE='22023'; END IF;
 RETURN public.integration_record_result_impl(c.id, 'app', p_entity_type, p_local_id, p_direction, p_ok, p_external_id, p_message, p_details);
END $$;

CREATE OR REPLACE FUNCTION public.integration_record_pulled_receipt(p_organization_id uuid, p_connection_id uuid, p_external_id text, p_customer_external_id text, p_payment_date date, p_amount numeric, p_currency text, p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.payments.record') THEN RAISE EXCEPTION 'You cannot record payments' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 IF c.status <> 'active' THEN RAISE EXCEPTION 'Turn the connection on before syncing' USING ERRCODE='22023'; END IF;
 RETURN public.integration_pulled_receipt_impl(c.id, 'app', p_external_id, p_customer_external_id, p_payment_date, p_amount, p_currency, p_reference);
END $$;

-- Link (or re-link) a local record to an existing Sage record by hand, e.g. a client that already
-- exists in Sage. The previous link is kept as 'replaced'.
CREATE OR REPLACE FUNCTION public.integration_map_external_id(p_organization_id uuid, p_connection_id uuid, p_entity_type text, p_local_id uuid, p_external_id text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; v_ext text := nullif(btrim(coalesce(p_external_id,'')),''); v_old text;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Only finance settings managers can link Sage records' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 IF v_ext IS NULL THEN RAISE EXCEPTION 'Enter the Sage id' USING ERRCODE='22023'; END IF;
 IF p_entity_type NOT IN ('customer','item') THEN RAISE EXCEPTION 'Only clients and price items are linked by hand' USING ERRCODE='22023'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 IF p_entity_type = 'customer' AND NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_local_id AND o.organization_type = 'client') THEN RAISE EXCEPTION 'Client not found' USING ERRCODE='42501'; END IF;
 IF p_entity_type = 'item' AND NOT EXISTS (SELECT 1 FROM public.price_items i WHERE i.id = p_local_id AND i.organization_id = p_organization_id) THEN RAISE EXCEPTION 'Price item not found' USING ERRCODE='42501'; END IF;
 IF EXISTS (SELECT 1 FROM public.integration_external_ids e WHERE e.connection_id = c.id AND e.entity_type = p_entity_type AND e.external_id = v_ext AND e.status = 'active' AND e.local_id <> p_local_id) THEN
  RAISE EXCEPTION 'Sage id % is already linked to another record', v_ext USING ERRCODE='23505';
 END IF;
 v_old := public.integration_external_id(c.id, p_entity_type, p_local_id);
 IF v_old = v_ext THEN RETURN jsonb_build_object('entity_type',p_entity_type,'local_id',p_local_id,'external_id',v_ext,'unchanged',true); END IF;
 UPDATE public.integration_external_ids SET status = 'replaced' WHERE connection_id = c.id AND entity_type = p_entity_type AND local_id = p_local_id AND status = 'active';
 INSERT INTO public.integration_external_ids(connection_id, entity_type, local_id, external_id, source, created_by) VALUES (c.id, p_entity_type, p_local_id, v_ext, 'manual', auth.uid());
 INSERT INTO public.integration_sync_log(connection_id, organization_id, direction, entity_type, local_id, external_id, ok, message, details, via, actor_user_id)
 VALUES (c.id, c.organization_id, 'map', p_entity_type, p_local_id, v_ext, true, 'Linked by hand', jsonb_build_object('previous', v_old, 'reason', p_reason), 'app', auth.uid());
 PERFORM public.finance_audit(p_organization_id, 'integration.record_linked', p_entity_type, p_local_id, jsonb_build_object('external_id',v_old), jsonb_build_object('external_id',v_ext), jsonb_build_object('reason',p_reason,'connection',c.id));
 RETURN jsonb_build_object('entity_type',p_entity_type,'local_id',p_local_id,'external_id',v_ext,'previous',v_old);
END $$;

-- Connection test results (and other notes) go in the same log.
CREATE OR REPLACE FUNCTION public.integration_log_test(p_organization_id uuid, p_connection_id uuid, p_ok boolean, p_message text, p_details jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 IF NOT public.can_run_integration(p_organization_id) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 INSERT INTO public.integration_sync_log(connection_id, organization_id, direction, entity_type, ok, message, details, via, actor_user_id)
 VALUES (c.id, c.organization_id, 'test', 'connection', p_ok, left(p_message,2000), coalesce(p_details,'{}'::jsonb), 'app', auth.uid());
 RETURN jsonb_build_object('ok', p_ok);
END $$;

CREATE OR REPLACE FUNCTION public.list_integration_sync_log(p_organization_id uuid, p_connection_id uuid, p_only_failures boolean DEFAULT false, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 IF NOT public.can_run_integration(p_organization_id) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.created_at DESC) FROM (
  SELECT l.created_at, to_jsonb(l) || jsonb_build_object('actor_name', (SELECT pr.full_name FROM public.profiles pr WHERE pr.id = l.actor_user_id),
    'label', CASE l.entity_type
      WHEN 'customer' THEN (SELECT o.name FROM public.organizations o WHERE o.id = l.local_id)
      WHEN 'item' THEN (SELECT i.code FROM public.price_items i WHERE i.id = l.local_id)
      WHEN 'payment' THEN (SELECT p.receipt_number FROM public.payments p WHERE p.id = l.local_id)
      ELSE (SELECT d.number FROM public.sales_documents d WHERE d.id = l.local_id) END) j
  FROM public.integration_sync_log l WHERE l.connection_id = c.id AND (NOT coalesce(p_only_failures,false) OR NOT l.ok)
  ORDER BY l.created_at DESC LIMIT least(greatest(coalesce(p_limit,100),1),500)) x), '[]'::jsonb);
END $$;

-- Client list with their Sage link, for the mapping screen.
CREATE OR REPLACE FUNCTION public.list_integration_customer_links(p_organization_id uuid, p_connection_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 IF NOT public.can_run_integration(p_organization_id) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'external_id',public.integration_external_id(c.id,'customer',o.id)) ORDER BY o.name)
  FROM public.organizations o WHERE o.organization_type = 'client' AND o.status <> 'archived' AND o.id <> p_organization_id), '[]'::jsonb);
END $$;

-- Flat rows for CSV export (any Sage product, or a manual import). Documents need documents.view;
-- receipts need payments.record or documents.view.
CREATE OR REPLACE FUNCTION public.integration_export_rows(p_organization_id uuid, p_entity text, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.view') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 IF p_entity = 'customers' THEN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('name',o.name,
    'email',(SELECT d.client_email FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.client_organization_id = o.id AND d.client_email IS NOT NULL ORDER BY d.created_at DESC LIMIT 1),
    'tpin',(SELECT d.client_tpin FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.client_organization_id = o.id AND d.client_tpin IS NOT NULL ORDER BY d.created_at DESC LIMIT 1),
    'address',(SELECT d.client_address FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.client_organization_id = o.id AND d.client_address IS NOT NULL ORDER BY d.created_at DESC LIMIT 1)) ORDER BY o.name)
   FROM public.organizations o WHERE o.organization_type = 'client' AND o.status <> 'archived' AND o.id <> p_organization_id), '[]'::jsonb);
 ELSIF p_entity IN ('invoices','credit_notes') THEN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('document_number',d.number,'document_type',d.document_type,'date',d.issue_date,'due_date',d.due_date,'customer',d.client_name,'customer_tpin',d.client_tpin,
     'currency',d.currency,'reference',coalesce(d.customer_po,d.reference),'original_number',(SELECT o.number FROM public.sales_documents o WHERE o.id = d.original_document_id),
     'line',l.position,'description',l.description,'quantity',l.quantity,'unit_price_excl',l.unit_price,'discount_percent',l.discount_percent,'tax_code',l.tax_code,'tax_rate',l.tax_rate,
     'line_net',l.line_net,'line_tax',l.line_tax,'line_total',l.line_total,'document_total',d.total) ORDER BY d.issue_date, d.number, l.position)
   FROM public.sales_documents d JOIN public.sales_document_lines l ON l.document_id = d.id
   WHERE d.organization_id = p_organization_id AND d.status = 'issued' AND d.document_type = CASE p_entity WHEN 'invoices' THEN 'invoice' ELSE 'credit_note' END
     AND (p_from IS NULL OR d.issue_date >= p_from) AND (p_to IS NULL OR d.issue_date <= p_to)), '[]'::jsonb);
 ELSIF p_entity = 'receipts' THEN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('receipt_number',p.receipt_number,'date',p.payment_date,'customer',(SELECT o.name FROM public.organizations o WHERE o.id = p.client_organization_id),
     'amount',p.amount,'currency',p.currency,'method',p.method_name,'reference',p.reference,
     'allocated_to',(SELECT string_agg(d.number||' '||a.amount, '; ' ORDER BY d.number) FROM public.payment_allocations a JOIN public.sales_documents d ON d.id = a.document_id WHERE a.payment_id = p.id AND a.status = 'active')) ORDER BY p.payment_date, p.receipt_number)
   FROM public.payments p WHERE p.organization_id = p_organization_id AND p.status = 'recorded' AND (p_from IS NULL OR p.payment_date >= p_from) AND (p_to IS NULL OR p.payment_date <= p_to)), '[]'::jsonb);
 END IF;
 RAISE EXCEPTION 'Choose customers, invoices, credit_notes or receipts' USING ERRCODE='22023';
END $$;

-- ---------------------------------------------------------------------------------------------
-- Sage 50 / Pastel sync agent (service role only: the server route checks nothing but the token,
-- so every function here resolves the connection from the token hash itself)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.agent_integration_connection(p_token text) RETURNS public.integration_connections
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 IF p_token IS NULL OR length(p_token) < 40 THEN RAISE EXCEPTION 'Agent token not recognised' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.integration_connections WHERE agent_token_hash = encode(sha256(convert_to(p_token,'UTF8')),'hex') AND provider = 'sage_50_pastel';
 IF NOT FOUND THEN RAISE EXCEPTION 'Agent token not recognised' USING ERRCODE='42501'; END IF;
 IF c.status <> 'active' THEN RAISE EXCEPTION 'This Sage connection is not switched on' USING ERRCODE='42501'; END IF;
 UPDATE public.integration_connections SET agent_last_seen_at = now() WHERE id = c.id;
 RETURN c;
END $$;

CREATE OR REPLACE FUNCTION public.agent_integration_pending(p_token text, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 c := public.agent_integration_connection(p_token);
 RETURN jsonb_build_object('connection', jsonb_build_object('id', c.id, 'name', c.name, 'settings', c.settings), 'items', public.integration_pending_impl(c.id, p_limit));
END $$;

CREATE OR REPLACE FUNCTION public.agent_integration_record_result(p_token text, p_entity_type text, p_local_id uuid, p_ok boolean, p_external_id text, p_message text, p_details jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 c := public.agent_integration_connection(p_token);
 RETURN public.integration_record_result_impl(c.id, 'agent', p_entity_type, p_local_id, 'push', p_ok, p_external_id, p_message, p_details);
END $$;

CREATE OR REPLACE FUNCTION public.agent_integration_pulled_receipt(p_token text, p_external_id text, p_customer_external_id text, p_payment_date date, p_amount numeric, p_currency text, p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 c := public.agent_integration_connection(p_token);
 RETURN public.integration_pulled_receipt_impl(c.id, 'agent', p_external_id, p_customer_external_id, p_payment_date, p_amount, p_currency, p_reference);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.can_run_integration(uuid)','public.integration_connection_row(uuid,uuid)','public.integration_connection_json(uuid)',
  'public.integration_external_id(uuid,text,uuid)','public.integration_sync_on(public.integration_connections,text,text)','public.integration_pending_impl(uuid,integer)',
  'public.integration_record_result_impl(uuid,text,text,uuid,text,boolean,text,text,jsonb)','public.integration_pulled_receipt_impl(uuid,text,text,text,date,numeric,text,text)',
  'public.agent_integration_connection(text)','public.guard_integration_sync_log()']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY['public.agent_integration_pending(text,integer)','public.agent_integration_record_result(text,text,uuid,boolean,text,text,jsonb)',
  'public.agent_integration_pulled_receipt(text,text,text,date,numeric,text,text)']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY['public.list_integration_connections(uuid)','public.save_integration_connection(uuid,uuid,text,text,jsonb,text)',
  'public.set_integration_connection_status(uuid,uuid,text,text)','public.issue_integration_agent_token(uuid,uuid,text)','public.integration_pending(uuid,uuid,integer)',
  'public.integration_record_result(uuid,uuid,text,uuid,text,boolean,text,text,jsonb)','public.integration_record_pulled_receipt(uuid,uuid,text,text,date,numeric,text,text)',
  'public.integration_map_external_id(uuid,uuid,text,uuid,text,text)','public.integration_log_test(uuid,uuid,boolean,text,jsonb)',
  'public.list_integration_sync_log(uuid,uuid,boolean,integer)','public.list_integration_customer_links(uuid,uuid)','public.integration_export_rows(uuid,text,date,date)']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
 END LOOP;
END $$;

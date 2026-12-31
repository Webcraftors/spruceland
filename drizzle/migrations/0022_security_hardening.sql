-- 0022: security hardening (approved security plan, 2026-12-31). NOT APPLIED: the database is paused.
--
-- Apply after 0020 (and 0021 when it is merged), then regenerate src/integrations/supabase/types.ts.
-- Shipped functions are never edited in place: get_job, get_job_card, get_repair_card,
-- get_breakdown_record, list_breakdowns, get_breakdown_email_draft, record_document_email, register_knowledge_attachment
-- and can_access_knowledge_attachment_path get a new revision here with the same name, parameters and
-- result shape. Storage buckets and policies are in 0023.
--
-- Relies on live functions whose bodies are not in this repository: can_manage_members and
-- is_protected_membership. Confirm on resume that is_protected_membership takes organization_members.id.

-- =============================================================================================
-- 1. Use limits (finding 2). Numbers are data, changed by a platform admin from Settings.
-- =============================================================================================
CREATE TABLE public.usage_limits (
 action text PRIMARY KEY,
 label text NOT NULL,
 max_uses integer NOT NULL CHECK (max_uses > 0),
 staff_max_uses integer NOT NULL CHECK (staff_max_uses > 0),
 window_seconds integer NOT NULL CHECK (window_seconds BETWEEN 60 AND 604800),
 updated_by uuid REFERENCES public.profiles(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
-- Short-lived counting rows (a person or an address, and when). Not an operational record.
CREATE TABLE public.usage_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 action text NOT NULL REFERENCES public.usage_limits(action),
 subject text NOT NULL,
 used_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX usage_events_lookup_idx ON public.usage_events (action, subject, used_at);
ALTER TABLE public.usage_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.usage_limits, public.usage_events FROM PUBLIC, anon, authenticated;

INSERT INTO public.usage_limits(action, label, max_uses, staff_max_uses, window_seconds) VALUES
 ('ticket', 'Breakdown tickets raised', 10, 60, 3600),
 ('store_order', 'Store orders placed', 20, 60, 86400),
 ('invitation', 'Invitation emails requested', 20, 20, 3600),
 ('invitation_saved', 'Invitations created', 20, 20, 3600),
 ('finance_email', 'Finance documents emailed', 50, 50, 86400),
 ('sage_sync', 'Sage sync runs started by hand', 30, 30, 3600),
 ('sage_agent', 'Sage computer requests, per network address', 300, 300, 60);

-- Internal: counts one use, or says how long to wait. One person's uses are counted one at a time.
CREATE FUNCTION public.usage_take(p_action text, p_subject text, p_staff boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE l public.usage_limits%ROWTYPE; v_max integer; v_since timestamptz; v_used integer; v_frees timestamptz;
BEGIN
 SELECT * INTO l FROM public.usage_limits WHERE action = p_action;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown limit %', p_action USING ERRCODE='22023'; END IF;
 v_max := CASE WHEN p_staff THEN l.staff_max_uses ELSE l.max_uses END;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_action || '|' || p_subject, 0));
 v_since := clock_timestamp() - make_interval(secs => l.window_seconds);
 DELETE FROM public.usage_events e WHERE e.action = p_action AND e.subject = p_subject AND e.used_at <= v_since;
 SELECT count(*) INTO v_used FROM public.usage_events e WHERE e.action = p_action AND e.subject = p_subject;
 IF v_used >= v_max THEN
  SELECT e.used_at INTO v_frees FROM public.usage_events e WHERE e.action = p_action AND e.subject = p_subject ORDER BY e.used_at DESC OFFSET v_max - 1 LIMIT 1;
  RETURN jsonb_build_object('allowed', false, 'max', v_max,
   'retry_after', greatest(1, ceil(extract(epoch FROM v_frees - v_since))::integer));
 END IF;
 INSERT INTO public.usage_events(action, subject) VALUES (p_action, p_subject);
 RETURN jsonb_build_object('allowed', true, 'max', v_max);
END $$;

-- Internal: the refusal, in words, for use inside other functions and triggers. PT429 reaches the app as "429".
CREATE FUNCTION public.usage_require(p_action text, p_what text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r jsonb; s integer;
BEGIN
 r := public.usage_take(p_action, auth.uid()::text, public.is_org_member(public.stgl_organization_id()));
 IF (r->>'allowed')::boolean THEN RETURN; END IF;
 s := (r->>'retry_after')::integer;
 RAISE EXCEPTION 'You have reached the limit of % %. Try again in about %.', r->>'max', p_what,
  CASE WHEN s < 5400 THEN ceil(s / 60.0)::text || ' minute(s)' ELSE ceil(s / 3600.0)::text || ' hour(s)' END USING ERRCODE='PT429';
END $$;

CREATE FUNCTION public.use_my_limit(p_action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 RETURN public.usage_take(p_action, auth.uid()::text, public.is_org_member(public.stgl_organization_id()));
END $$;

-- Service role only: used by routes that have no signed-in person.
CREATE FUNCTION public.use_address_limit(p_action text, p_address text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.usage_take(p_action, 'address:' || left(p_address, 64), false);
$$;

-- Counting at the table covers every way of creating the record, including direct calls.
-- Work done by the server itself (no signed-in person) is not counted.
CREATE FUNCTION public.usage_on_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF auth.uid() IS NOT NULL THEN PERFORM public.usage_require(TG_ARGV[0], TG_ARGV[1]); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER breakdowns_use_limit BEFORE INSERT ON public.breakdowns FOR EACH ROW EXECUTE FUNCTION public.usage_on_insert('ticket', 'tickets an hour');
CREATE TRIGGER store_orders_use_limit BEFORE INSERT ON public.store_orders FOR EACH ROW EXECUTE FUNCTION public.usage_on_insert('store_order', 'orders a day');
CREATE TRIGGER user_invitations_use_limit BEFORE INSERT ON public.user_invitations FOR EACH ROW EXECUTE FUNCTION public.usage_on_insert('invitation_saved', 'invitations an hour');

CREATE FUNCTION public.list_usage_limits() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT (public.is_active_user() AND public.is_platform_admin()) THEN RAISE EXCEPTION 'Limits access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(l) - 'updated_by' ORDER BY l.label) FROM public.usage_limits l), '[]'::jsonb);
END $$;

CREATE FUNCTION public.set_usage_limit(p_action text, p_max_uses integer, p_staff_max_uses integer, p_window_seconds integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o public.usage_limits%ROWTYPE; n public.usage_limits%ROWTYPE;
BEGIN
 IF NOT (public.is_active_user() AND public.is_platform_admin()) THEN RAISE EXCEPTION 'Limits access denied' USING ERRCODE='42501'; END IF;
 IF length(btrim(coalesce(p_reason,''))) < 3 THEN RAISE EXCEPTION 'Give a reason for the change' USING ERRCODE='22023'; END IF;
 IF p_max_uses IS NULL OR p_staff_max_uses IS NULL OR p_max_uses NOT BETWEEN 1 AND 100000 OR p_staff_max_uses NOT BETWEEN 1 AND 100000 THEN RAISE EXCEPTION 'The limit must be between 1 and 100000' USING ERRCODE='22023'; END IF;
 IF p_window_seconds IS NULL OR p_window_seconds NOT BETWEEN 60 AND 604800 THEN RAISE EXCEPTION 'The period must be between 1 minute and 7 days' USING ERRCODE='22023'; END IF;
 SELECT * INTO o FROM public.usage_limits WHERE action = p_action FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Limit not found' USING ERRCODE='22023'; END IF;
 UPDATE public.usage_limits SET max_uses = p_max_uses, staff_max_uses = p_staff_max_uses, window_seconds = p_window_seconds, updated_by = auth.uid(), updated_at = now()
  WHERE action = p_action RETURNING * INTO n;
 INSERT INTO public.audit_logs(organization_id, actor_user_id, action, entity_type, old_values, new_values, metadata)
 VALUES (public.stgl_organization_id(), auth.uid(), 'usage_limit.changed', 'usage_limit', to_jsonb(o), to_jsonb(n), jsonb_build_object('reason', btrim(p_reason)));
 RETURN to_jsonb(n) - 'updated_by';
END $$;

-- =============================================================================================
-- 2. Names and Employee IDs (finding 1). A client's sign-off is checked against these, so people no
--    longer set their own; their company admin or Spruceland does.
-- =============================================================================================
REVOKE UPDATE ON public.profiles FROM authenticated;
REVOKE UPDATE (full_name, employee_ref) ON public.profiles FROM authenticated;
GRANT UPDATE (phone, avatar_url, client_context) ON public.profiles TO authenticated;

CREATE FUNCTION public.set_member_identity(p_organization_id uuid, p_member_id uuid, p_full_name text, p_employee_ref text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE m public.organization_members%ROWTYPE; o public.profiles%ROWTYPE; n public.profiles%ROWTYPE;
 v_platform boolean := public.is_platform_admin();
 v_stgl uuid := public.stgl_organization_id();
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.organization_members WHERE id = p_member_id AND organization_id = p_organization_id AND membership_status = 'active';
 -- The same answer for "not there" and "not yours".
 IF NOT FOUND OR NOT (v_platform OR public.can_manage_members(p_organization_id) OR public.can_manage_members(v_stgl)) THEN
  RAISE EXCEPTION 'You cannot change this person''s details' USING ERRCODE='42501'; END IF;
 IF NOT v_platform THEN
  IF m.user_id = auth.uid() THEN RAISE EXCEPTION 'Ask another administrator to change your own name or Employee ID' USING ERRCODE='42501'; END IF;
  IF public.is_protected_membership(p_member_id, p_organization_id)
     -- One profile serves every company a person belongs to, so a company admin can't change
     -- someone who also belongs to a company they don't run. Platform admins only by each other.
     OR EXISTS (SELECT 1 FROM public.platform_admins a WHERE a.user_id = m.user_id AND a.status = 'active')
     OR EXISTS (SELECT 1 FROM public.organization_members x WHERE x.user_id = m.user_id AND x.membership_status = 'active'
        AND NOT public.can_manage_members(x.organization_id) AND (x.organization_id = v_stgl OR NOT public.can_manage_members(v_stgl))) THEN
   RAISE EXCEPTION 'You cannot change this person''s details' USING ERRCODE='42501'; END IF;
 END IF;
 IF length(btrim(coalesce(p_full_name,''))) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'Enter the full name' USING ERRCODE='22023'; END IF;
 IF length(btrim(coalesce(p_employee_ref,''))) > 150 THEN RAISE EXCEPTION 'The Employee ID is too long' USING ERRCODE='22023'; END IF;
 IF length(btrim(coalesce(p_reason,''))) < 3 THEN RAISE EXCEPTION 'Give a reason for the change' USING ERRCODE='22023'; END IF;
 SELECT * INTO o FROM public.profiles WHERE id = m.user_id FOR UPDATE;
 UPDATE public.profiles SET full_name = btrim(p_full_name), employee_ref = nullif(btrim(coalesce(p_employee_ref,'')),''), updated_at = now() WHERE id = m.user_id RETURNING * INTO n;
 INSERT INTO public.audit_logs(organization_id, actor_user_id, action, entity_type, entity_id, old_values, new_values, metadata)
 VALUES (p_organization_id, auth.uid(), 'member.identity_changed', 'profile', m.user_id, jsonb_build_object('full_name', o.full_name, 'employee_ref', o.employee_ref),
  jsonb_build_object('full_name', n.full_name, 'employee_ref', n.employee_ref), jsonb_build_object('reason', btrim(p_reason)));
 RETURN jsonb_build_object('member_id', m.id, 'full_name', n.full_name, 'employee_ref', n.employee_ref);
END $$;

-- =============================================================================================
-- 3. Leavers and internal notes (findings 4 and 9)
-- =============================================================================================
CREATE OR REPLACE FUNCTION public.get_job_card(p_job_card_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_c public.job_cards%ROWTYPE; v_job public.jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_c FROM public.job_cards WHERE id = p_job_card_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Job card access denied' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_job FROM public.jobs WHERE id = v_c.job_id;
  -- 0022: the account must be active, and having written the card is only enough while still a technician.
  IF NOT (public.is_active_user() AND (public.is_stgl('job.manage')
     OR (public.is_stgl('job.execute') AND (v_job.assigned_technician_id = auth.uid() OR v_c.technician_id = auth.uid()))
     OR (public.has_org_permission(v_job.organization_id, 'breakdown.view') AND public.user_can_see_location(auth.uid(), v_job.organization_id, v_job.location_id)))) THEN
    RAISE EXCEPTION 'Job card access denied' USING ERRCODE = '42501'; END IF;
  RETURN to_jsonb(v_c) || jsonb_build_object('is_superseded', EXISTS (SELECT 1 FROM public.job_cards x WHERE x.supersedes_job_card_id = v_c.id));
END $$;

CREATE OR REPLACE FUNCTION public.get_breakdown_email_draft(p_breakdown_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_b public.breakdowns%ROWTYPE; v_d public.breakdown_email_drafts%ROWTYPE;
BEGIN
  SELECT * INTO v_b FROM public.breakdowns WHERE id = p_breakdown_id;
  -- 0022: having reported it is only enough while the account is active and still in that company.
  IF NOT FOUND OR NOT ((v_b.reported_by = auth.uid() AND public.is_active_user() AND public.is_org_member(v_b.organization_id))
     OR public.can_view_client_service_record(v_b.organization_id, v_b.location_id)) THEN
    RAISE EXCEPTION 'Breakdown access denied' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_d FROM public.breakdown_email_drafts WHERE breakdown_id = p_breakdown_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN to_jsonb(v_d) || jsonb_build_object('mailto', 'mailto:' || array_to_string(v_d.to_recipients, ',')
    || '?subject=' || replace(replace(replace(v_d.subject,'%','%25'),' ','%20'),'&','%26') || '&body=' || replace(replace(replace(replace(v_d.body,'%','%25'),' ','%20'),'&','%26'),E'\n','%0A'),
    'delivery_confirmed', v_d.status = 'sent_confirmed');
END $$;

CREATE OR REPLACE FUNCTION public.get_job(p_job_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_job public.jobs%ROWTYPE; v_internal boolean;
BEGIN
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id;
  IF NOT FOUND OR NOT public.is_active_user() THEN RAISE EXCEPTION 'Job access denied' USING ERRCODE = '42501'; END IF;
  v_internal := public.is_stgl('job.manage') OR public.is_stgl('breakdown.manage')
    OR (public.is_stgl('job.execute') AND (v_job.assigned_technician_id = auth.uid() OR v_job.status = 'open'));
  IF NOT v_internal AND NOT (public.has_org_permission(v_job.organization_id, 'breakdown.view') AND public.user_can_see_location(auth.uid(), v_job.organization_id, v_job.location_id)) THEN
    RAISE EXCEPTION 'Job access denied' USING ERRCODE = '42501'; END IF;
  RETURN public.job_public_json(v_job, v_internal) || jsonb_build_object(
    -- 0022: a client sees a reason only for the steps they are notified about; why a technician
    -- declined or returned a job, or why it was reopened, stays with Spruceland.
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('action', e.action, 'from_status', e.from_status, 'to_status', e.to_status,
                          'reason', CASE WHEN v_internal OR e.action IN ('hold','visit_completed_unresolved','close','cancel','cancelled') THEN e.reason END, 'created_at', e.created_at) ORDER BY e.created_at)
                        FROM public.job_events e WHERE e.job_id = v_job.id), '[]'::jsonb),
    'job_cards', coalesce((SELECT jsonb_agg(to_jsonb(c) - 'signature_data' || jsonb_build_object('has_signature', c.signature_data IS NOT NULL,
        'is_superseded', EXISTS (SELECT 1 FROM public.job_cards x WHERE x.supersedes_job_card_id = c.id)) ORDER BY c.created_at)
                        FROM public.job_cards c WHERE c.job_id = v_job.id), '[]'::jsonb));
END $$;

-- 0022: Spruceland also sees which account gave a client's approval, next to the name typed.
CREATE OR REPLACE FUNCTION public.get_repair_card(p_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.job_cards%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO c FROM public.job_cards WHERE id=p_id OR job_id=p_id ORDER BY revision DESC,created_at DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Job card not found or access denied' USING ERRCODE='42501'; END IF;
 result:=public.get_job_card(c.id);
 RETURN result || jsonb_build_object('client_approval',(SELECT to_jsonb(a)-'approved_by' || CASE WHEN public.is_stgl('job.manage') THEN
   jsonb_build_object('approved_by_account',(SELECT p.email FROM public.profiles p WHERE p.id=a.approved_by)) ELSE '{}'::jsonb END
  FROM public.job_card_client_approvals a WHERE a.job_card_id=c.id));
END $$;

-- 0022: why Spruceland escalated a ticket is an internal note.
CREATE OR REPLACE FUNCTION public.get_breakdown_record(p_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.breakdowns%ROWTYPE; j public.jobs%ROWTYPE; cards jsonb;
BEGIN
 IF NOT public.can_access_breakdown_media(p_id,false) THEN RAISE EXCEPTION 'Breakdown access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM public.breakdowns WHERE id=p_id;
 SELECT * INTO j FROM public.jobs WHERE breakdown_id=p_id ORDER BY created_at DESC LIMIT 1;
 SELECT coalesce(jsonb_agg(public.get_repair_card(c.id) ORDER BY c.created_at DESC),'[]'::jsonb) INTO cards FROM public.job_cards c JOIN public.jobs x ON x.id=c.job_id WHERE x.breakdown_id=p_id AND NOT EXISTS(SELECT 1 FROM public.job_cards newer WHERE newer.supersedes_job_card_id=c.id);
 RETURN (to_jsonb(b)-'client_request_key'-CASE WHEN public.is_org_member(public.stgl_organization_id()) THEN 'none' ELSE 'escalation_reason' END) || jsonb_build_object('status',public.breakdown_derived_status(b),'location_name',(SELECT name FROM public.locations WHERE id=b.location_id),'equipment_name',(SELECT equipment_name FROM public.equipment WHERE id=b.equipment_id),'latest_job',CASE WHEN j.id IS NOT NULL THEN jsonb_build_object('id',j.id,'reference',j.reference,'status',j.status,'technician_name',(SELECT full_name FROM public.profiles WHERE id=j.assigned_technician_id)) END,'job_cards',cards);
END $$;

CREATE OR REPLACE FUNCTION public.list_breakdowns(p_organization_id uuid DEFAULT NULL, p_status text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_internal boolean := public.is_stgl('breakdown.manage') OR public.is_stgl('job.manage');
BEGIN
  IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  IF NOT v_internal AND (p_organization_id IS NULL OR NOT public.has_org_permission(p_organization_id, 'breakdown.view')) THEN
    RAISE EXCEPTION 'Breakdown access denied' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.reported_at DESC) FROM (
    SELECT b.reported_at, to_jsonb(b) - 'client_request_key' - CASE WHEN v_internal THEN 'none' ELSE 'escalation_reason' END || jsonb_build_object('status', public.breakdown_derived_status(b),
      'client_name', o.name, 'location_name', l.name, 'equipment_name', e.equipment_name,
      'latest_job', (SELECT jsonb_build_object('id', j.id, 'reference', j.reference, 'status', j.status, 'technician_name', pr.full_name, 'scheduled_for', j.scheduled_for)
                     FROM public.jobs j LEFT JOIN public.profiles pr ON pr.id = j.assigned_technician_id WHERE j.breakdown_id = b.id ORDER BY j.created_at DESC LIMIT 1)) j
    FROM public.breakdowns b JOIN public.organizations o ON o.id = b.organization_id
    LEFT JOIN public.locations l ON l.id = b.location_id LEFT JOIN public.equipment e ON e.id = b.equipment_id
    WHERE (p_organization_id IS NULL OR b.organization_id = p_organization_id)
      AND (v_internal OR public.user_can_see_location(auth.uid(), b.organization_id, b.location_id))
      AND (p_status IS NULL OR public.breakdown_derived_status(b) = p_status)
    ORDER BY b.reported_at DESC LIMIT least(greatest(p_limit,1),200) OFFSET greatest(p_offset,0)) x), '[]'::jsonb);
END $$;

-- =============================================================================================
-- 4. Knowledge files (finding 10): a file belongs to its own article, and technicians open files
--    only from published articles.
-- =============================================================================================
CREATE OR REPLACE FUNCTION public.register_knowledge_attachment(p_article_id uuid, p_object_key text, p_file_name text, p_mime_type text DEFAULT NULL, p_size_bytes bigint DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE k public.knowledge_attachments%ROWTYPE;
BEGIN
 IF NOT public.can_manage_knowledge() THEN RAISE EXCEPTION 'Knowledge base access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.knowledge_articles WHERE id=p_article_id AND organization_id=public.stgl_organization_id()) THEN RAISE EXCEPTION 'Article not found' USING ERRCODE='42501'; END IF;
 IF p_object_key IS NULL OR split_part(p_object_key,'/',1) <> p_article_id::text OR p_object_key !~ '^[^/]+/[^/]+$' THEN RAISE EXCEPTION 'Upload the file again' USING ERRCODE='22023'; END IF;
 INSERT INTO public.knowledge_attachments(article_id,object_key,file_name,mime_type,size_bytes,uploaded_by)
 VALUES(p_article_id,p_object_key,p_file_name,p_mime_type,p_size_bytes,auth.uid()) RETURNING * INTO k;
 INSERT INTO public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,new_values)
 VALUES(public.stgl_organization_id(),auth.uid(),'knowledge_attachment.added','knowledge_article',p_article_id,jsonb_build_object('file_name',p_file_name));
 RETURN to_jsonb(k);
END $$;

CREATE OR REPLACE FUNCTION public.can_access_knowledge_attachment_path(p_name text, p_write boolean DEFAULT false) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_status text;
BEGIN
 IF p_name IS NULL OR p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$' THEN RETURN false; END IF;
 SELECT a.status INTO v_status FROM public.knowledge_articles a WHERE a.id=split_part(p_name,'/',1)::uuid AND a.organization_id=public.stgl_organization_id();
 IF NOT FOUND THEN RETURN false; END IF;
 IF public.can_manage_knowledge() THEN RETURN true; END IF;
 RETURN NOT p_write AND v_status='published' AND public.can_read_knowledge()
  AND EXISTS(SELECT 1 FROM public.knowledge_attachments k WHERE k.object_key=p_name AND k.article_id=split_part(p_name,'/',1)::uuid AND k.status='active');
END $$;

-- =============================================================================================
-- 5. Finance email (finding 6)
-- =============================================================================================
CREATE OR REPLACE FUNCTION public.record_document_email(p_organization_id uuid, p_document_id uuid, p_recipients text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE; r text;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'You cannot send finance documents' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM public.sales_documents WHERE id = p_document_id AND organization_id = p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Document not found' USING ERRCODE='42501'; END IF;
 IF NOT ((d.document_type IN ('quote','proforma') AND d.status IN ('sent','accepted')) OR d.status = 'issued') THEN
  RAISE EXCEPTION 'Send or issue the document before emailing it' USING ERRCODE='22023'; END IF;
 IF p_recipients IS NULL OR array_length(p_recipients,1) IS NULL OR array_length(p_recipients,1) > 5 THEN RAISE EXCEPTION 'Give between 1 and 5 email addresses' USING ERRCODE='22023'; END IF;
 FOREACH r IN ARRAY p_recipients LOOP
  IF r IS NULL OR r !~ '^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$' THEN RAISE EXCEPTION 'Not an email address: %', coalesce(r,'(empty)') USING ERRCODE='22023'; END IF;
 END LOOP;
 PERFORM public.usage_require('finance_email', 'emailed documents a day');
 PERFORM public.finance_audit(p_organization_id,'finance.document_emailed','sales_document',d.id,NULL,
  jsonb_build_object('number',d.number,'to',to_jsonb(p_recipients),'new_addresses',to_jsonb(public.list_new_document_recipients(p_organization_id,p_document_id,p_recipients))));
 RETURN public.sales_document_json(d.id, true) || jsonb_build_object(
  'company', (SELECT to_jsonb(cb) FROM public.company_branding cb WHERE cb.organization_id = d.organization_id),
  'bank_accounts', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.sort_order) FROM public.bank_accounts b WHERE b.organization_id = d.organization_id AND b.status = 'active' AND d.document_type = ANY(b.show_on)),'[]'::jsonb));
END $$;

-- Which of these addresses have not had a finance document for this client before. The address typed on
-- the document itself doesn't count as known: whoever writes the document chooses it.
CREATE FUNCTION public.list_new_document_recipients(p_organization_id uuid, p_document_id uuid, p_recipients text[]) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_client uuid;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'You cannot send finance documents' USING ERRCODE='42501'; END IF;
 SELECT d.client_organization_id INTO v_client FROM public.sales_documents d WHERE d.id = p_document_id AND d.organization_id = p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Document not found' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT array_agg(DISTINCT r.address) FROM unnest(p_recipients) AS r(address)
  WHERE NOT EXISTS (SELECT 1 FROM public.audit_logs l JOIN public.sales_documents sd ON sd.id = l.entity_id
     WHERE l.organization_id = p_organization_id AND l.action = 'finance.document_emailed' AND l.entity_type = 'sales_document'
      AND sd.client_organization_id = v_client AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(l.new_values->'to') AS t(address) WHERE lower(t.address) = lower(r.address)))
   AND NOT EXISTS (SELECT 1 FROM public.organization_members m JOIN public.profiles p ON p.id = m.user_id
     WHERE m.organization_id = v_client AND m.membership_status = 'active' AND lower(p.email) = lower(r.address))), '{}'::text[]);
END $$;

-- =============================================================================================
-- 6. Image addresses (finding 16): only https, or a file of this site. Checked when they change, so
--    existing rows keep working.
-- =============================================================================================
CREATE FUNCTION public.is_safe_image_address(p_address text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT p_address IS NULL OR p_address = '' OR (length(p_address) <= 2048 AND p_address ~ '^(https://[^\s"''<>\\/][^\s"''<>\\]*|/[^/\s"''<>\\][^\s"''<>\\]*)$');
$$;
CREATE FUNCTION public.check_image_addresses() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_new jsonb := to_jsonb(NEW)->TG_ARGV[0]; a text;
BEGIN
 IF v_new IS NULL OR v_new = 'null'::jsonb OR (TG_OP = 'UPDATE' AND v_new IS NOT DISTINCT FROM to_jsonb(OLD)->TG_ARGV[0]) THEN RETURN NEW; END IF;
 FOR a IN SELECT x FROM jsonb_array_elements_text(CASE jsonb_typeof(v_new) WHEN 'array' THEN v_new ELSE jsonb_build_array(v_new) END) AS t(x) LOOP
  IF NOT public.is_safe_image_address(a) THEN RAISE EXCEPTION 'Image addresses must start with https://' USING ERRCODE='22023'; END IF;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER products_image_addresses BEFORE INSERT OR UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION public.check_image_addresses('image_urls');
CREATE TRIGGER profiles_image_addresses BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.check_image_addresses('avatar_url');
CREATE TRIGGER company_branding_image_addresses BEFORE INSERT OR UPDATE ON public.company_branding FOR EACH ROW EXECUTE FUNCTION public.check_image_addresses('logo_public_url');

-- =============================================================================================
-- 7. Who may call what
-- =============================================================================================
REVOKE ALL ON FUNCTION public.usage_take(text,text,boolean), public.usage_require(text,text), public.usage_on_insert(), public.check_image_addresses(),
 public.use_address_limit(text,text), public.use_my_limit(text), public.list_usage_limits(), public.set_usage_limit(text,integer,integer,integer,text),
 public.set_member_identity(uuid,uuid,text,text,text), public.list_new_document_recipients(uuid,uuid,text[]), public.is_safe_image_address(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.use_address_limit(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.is_safe_image_address(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.use_my_limit(text), public.list_usage_limits(), public.set_usage_limit(text,integer,integer,integer,text),
 public.set_member_identity(uuid,uuid,text,text,text), public.list_new_document_recipients(uuid,uuid,text[]) TO authenticated, service_role;

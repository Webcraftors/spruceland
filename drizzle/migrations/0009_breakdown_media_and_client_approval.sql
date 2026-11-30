CREATE OR REPLACE FUNCTION public.can_access_breakdown_media(p_breakdown_id uuid, p_write boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.is_active_user() AND EXISTS (SELECT 1 FROM public.breakdowns b WHERE b.id=p_breakdown_id AND CASE WHEN p_write THEN b.reported_by=auth.uid() AND public.has_org_permission(b.organization_id,'breakdown.report') AND public.user_can_see_location(auth.uid(),b.organization_id,b.location_id) ELSE public.is_stgl('breakdown.manage') OR public.is_stgl('job.manage') OR EXISTS(SELECT 1 FROM public.jobs j WHERE j.breakdown_id=b.id AND j.assigned_technician_id=auth.uid() AND public.is_stgl('job.execute')) OR (public.has_org_permission(b.organization_id,'breakdown.view') AND public.user_can_see_location(auth.uid(),b.organization_id,b.location_id)) END);
$$;
CREATE OR REPLACE FUNCTION public.can_access_breakdown_media_path(p_name text,p_write boolean DEFAULT false) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$' THEN RETURN false; END IF;
 RETURN public.can_access_breakdown_media(split_part(p_name,'/',1)::uuid,p_write);
END $$;
REVOKE ALL ON FUNCTION public.can_access_breakdown_media(uuid,boolean),public.can_access_breakdown_media_path(text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_access_breakdown_media(uuid,boolean),public.can_access_breakdown_media_path(text,boolean) TO authenticated,service_role;
CREATE POLICY breakdown_media_read ON storage.objects FOR SELECT TO authenticated USING(bucket_id='breakdown-media' AND public.can_access_breakdown_media_path(name,false));
CREATE POLICY breakdown_media_upload ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='breakdown-media' AND public.can_access_breakdown_media_path(name,true));
CREATE TABLE public.job_card_client_approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job_card_id uuid NOT NULL UNIQUE REFERENCES public.job_cards(id), organization_id uuid NOT NULL REFERENCES public.organizations(id), approved_by uuid NOT NULL REFERENCES public.profiles(id), full_name text NOT NULL, employee_ref text NOT NULL, consent boolean NOT NULL CHECK(consent), approved_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.job_card_client_approvals TO service_role;
ALTER TABLE public.job_card_client_approvals ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.get_repair_card(p_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.job_cards%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO c FROM public.job_cards WHERE id=p_id OR job_id=p_id ORDER BY revision DESC,created_at DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Job card not found or access denied' USING ERRCODE='42501'; END IF;
 result:=public.get_job_card(c.id);
 RETURN result || jsonb_build_object('client_approval',(SELECT to_jsonb(a)-'approved_by' FROM public.job_card_client_approvals a WHERE a.job_card_id=c.id));
END $$;
CREATE OR REPLACE FUNCTION public.get_breakdown_record(p_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.breakdowns%ROWTYPE; j public.jobs%ROWTYPE; cards jsonb;
BEGIN
 IF NOT public.can_access_breakdown_media(p_id,false) THEN RAISE EXCEPTION 'Breakdown access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM public.breakdowns WHERE id=p_id;
 SELECT * INTO j FROM public.jobs WHERE breakdown_id=p_id ORDER BY created_at DESC LIMIT 1;
 SELECT coalesce(jsonb_agg(public.get_repair_card(c.id) ORDER BY c.created_at DESC),'[]'::jsonb) INTO cards FROM public.job_cards c JOIN public.jobs x ON x.id=c.job_id WHERE x.breakdown_id=p_id AND NOT EXISTS(SELECT 1 FROM public.job_cards newer WHERE newer.supersedes_job_card_id=c.id);
 RETURN (to_jsonb(b)-'client_request_key') || jsonb_build_object('status',public.breakdown_derived_status(b),'location_name',(SELECT name FROM public.locations WHERE id=b.location_id),'equipment_name',(SELECT equipment_name FROM public.equipment WHERE id=b.equipment_id),'latest_job',CASE WHEN j.id IS NOT NULL THEN jsonb_build_object('id',j.id,'reference',j.reference,'status',j.status,'technician_name',(SELECT full_name FROM public.profiles WHERE id=j.assigned_technician_id)) END,'job_cards',cards);
END $$;
CREATE OR REPLACE FUNCTION public.approve_repair_card(p_job_card_id uuid,p_full_name text,p_employee_ref text,p_consent boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.job_cards%ROWTYPE; j public.jobs%ROWTYPE; pr public.profiles%ROWTYPE; a public.job_card_client_approvals%ROWTYPE;
BEGIN
 SELECT * INTO c FROM public.job_cards WHERE id=p_job_card_id FOR UPDATE;
 SELECT * INTO j FROM public.jobs WHERE id=c.job_id;
 IF c.id IS NULL OR NOT public.is_active_user() OR NOT public.has_org_permission(j.organization_id,'breakdown.view') OR NOT public.user_can_see_location(auth.uid(),j.organization_id,j.location_id) OR NOT public.is_org_member(j.organization_id) THEN RAISE EXCEPTION 'Client approval access denied' USING ERRCODE='42501'; END IF;
 IF c.repair_outcome <> 'fully_resolved' OR EXISTS(SELECT 1 FROM public.job_cards n WHERE n.supersedes_job_card_id=c.id) THEN RAISE EXCEPTION 'Only the current fully resolved repair can be approved' USING ERRCODE='22023'; END IF;
 SELECT * INTO pr FROM public.profiles WHERE id=auth.uid();
 IF p_consent IS DISTINCT FROM true OR nullif(btrim(pr.employee_ref),'') IS NULL OR lower(btrim(p_full_name)) IS DISTINCT FROM lower(btrim(pr.full_name)) OR lower(btrim(p_employee_ref)) IS DISTINCT FROM lower(btrim(pr.employee_ref)) THEN RAISE EXCEPTION 'Consent, account name and registered Employee ID are required' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM public.job_card_client_approvals WHERE job_card_id=c.id;
 IF FOUND THEN RETURN to_jsonb(a)-'approved_by'; END IF;
 INSERT INTO public.job_card_client_approvals(job_card_id,organization_id,approved_by,full_name,employee_ref,consent) VALUES(c.id,j.organization_id,auth.uid(),pr.full_name,pr.employee_ref,true) RETURNING * INTO a;
 INSERT INTO public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,new_values) VALUES(j.organization_id,auth.uid(),'job_card.client_approved','job_card',c.id,to_jsonb(a)-'employee_ref');
 PERFORM public.notify_job_parties(j,'job.client_approved','Repair approved: '||j.reference,pr.full_name||' approved job card '||c.reference,true,false,false);
 RETURN to_jsonb(a)-'approved_by';
END $$;
REVOKE ALL ON FUNCTION public.get_repair_card(uuid),public.get_breakdown_record(uuid),public.approve_repair_card(uuid,text,text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_repair_card(uuid),public.get_breakdown_record(uuid),public.approve_repair_card(uuid,text,text,boolean) TO authenticated,service_role;
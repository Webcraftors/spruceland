-- 0011: internal knowledge base for STGL staff.
--
-- Holds calibration procedures, indicator manuals and SOPs broken into steps, with file
-- attachments and full-text search. Internal only: nothing here is exposed to client portals.
--
-- Access model (chosen to work on day one without changing the validated permission system):
--   read      — any active member of the STGL organization
--   write     — is_stgl('job.manage'), i.e. Owner / Administrator / Head of Tech
--   corrections — any active STGL member (technicians included) can flag an article as wrong or
--                 misleading; a manager resolves it. This is the same propose-then-approve idiom
--                 the configuration-suggestion functions already use.
-- If specific technicians should edit articles directly, that wants a new 'knowledge.manage'
-- permission code granted to chosen roles — a follow-up once the database is running, since
-- permission codes are data in the validated permission tables.
--
-- Search is Postgres full-text (tsvector + GIN). Semantic/RAG retrieval over the same table would
-- additionally need pgvector and an embedding step; the schema leaves room for it.
--
-- NOT APPLIED YET: the hosted database is paused. Apply with migration 0010 once it is resumed,
-- create the `knowledge-attachments` storage bucket (private), then regenerate
-- src/integrations/supabase/types.ts.

CREATE TABLE IF NOT EXISTS public.knowledge_articles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 title text NOT NULL,
 slug text NOT NULL,
 category text NOT NULL DEFAULT 'general',
 summary text,
 body text NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
 revision integer NOT NULL DEFAULT 1,
 created_by uuid REFERENCES public.profiles(id),
 updated_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 search_vector tsvector GENERATED ALWAYS AS (pg_catalog.to_tsvector('english'::regconfig, coalesce(title,'')||' '||coalesce(category,'')||' '||coalesce(summary,'')||' '||coalesce(body,''))) STORED,
 UNIQUE (organization_id, slug)
);
CREATE INDEX IF NOT EXISTS knowledge_articles_search_idx ON public.knowledge_articles USING gin (search_vector);
CREATE INDEX IF NOT EXISTS knowledge_articles_org_status_idx ON public.knowledge_articles (organization_id, status);

-- Append-only edit history: corrections never overwrite what an earlier author wrote.
CREATE TABLE IF NOT EXISTS public.knowledge_article_revisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 article_id uuid NOT NULL REFERENCES public.knowledge_articles(id),
 revision integer NOT NULL,
 title text NOT NULL,
 category text NOT NULL,
 summary text,
 body text NOT NULL,
 note text,
 edited_by uuid REFERENCES public.profiles(id),
 edited_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (article_id, revision)
);

CREATE TABLE IF NOT EXISTS public.knowledge_attachments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 article_id uuid NOT NULL REFERENCES public.knowledge_articles(id),
 object_key text NOT NULL UNIQUE,
 file_name text NOT NULL,
 mime_type text,
 size_bytes bigint,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 uploaded_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.knowledge_corrections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 article_id uuid NOT NULL REFERENCES public.knowledge_articles(id),
 note text NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','declined')),
 submitted_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 resolved_by uuid REFERENCES public.profiles(id),
 resolved_at timestamptz,
 resolution_note text
);

GRANT ALL ON public.knowledge_articles,public.knowledge_article_revisions,public.knowledge_attachments,public.knowledge_corrections TO service_role;
ALTER TABLE public.knowledge_articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_article_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_corrections ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.can_read_knowledge() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.is_active_user() AND public.is_org_member(public.stgl_organization_id());
$$;

CREATE OR REPLACE FUNCTION public.can_manage_knowledge() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.is_active_user() AND (public.is_platform_admin() OR public.is_stgl('job.manage'));
$$;

CREATE OR REPLACE FUNCTION public.list_knowledge_articles(p_search text DEFAULT NULL, p_category text DEFAULT NULL, p_status text DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.can_read_knowledge() THEN RAISE EXCEPTION 'Knowledge base access denied' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'slug',a.slug,'category',a.category,'summary',a.summary,'status',a.status,'revision',a.revision,'updated_at',a.updated_at,'updated_by_name',(SELECT pr.full_name FROM public.profiles pr WHERE pr.id=a.updated_by),'attachment_count',(SELECT count(*) FROM public.knowledge_attachments k WHERE k.article_id=a.id AND k.status='active'),'open_corrections',(SELECT count(*) FROM public.knowledge_corrections c WHERE c.article_id=a.id AND c.status='open')) ORDER BY a.updated_at DESC) FROM (SELECT * FROM public.knowledge_articles x WHERE x.organization_id=public.stgl_organization_id() AND (p_status IS NULL OR x.status=p_status) AND (p_status IS NOT NULL OR public.can_manage_knowledge() OR x.status='published') AND (p_category IS NULL OR x.category=p_category) AND (nullif(btrim(coalesce(p_search,'')),'') IS NULL OR x.search_vector @@ pg_catalog.plainto_tsquery('english'::regconfig,p_search)) ORDER BY CASE WHEN nullif(btrim(coalesce(p_search,'')),'') IS NULL THEN 0 ELSE pg_catalog.ts_rank(x.search_vector,pg_catalog.plainto_tsquery('english'::regconfig,p_search)) END DESC, x.updated_at DESC LIMIT LEAST(COALESCE(p_limit,100),200) OFFSET GREATEST(COALESCE(p_offset,0),0)) a),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.get_knowledge_article(p_article_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a public.knowledge_articles%ROWTYPE;
BEGIN
 IF NOT public.can_read_knowledge() THEN RAISE EXCEPTION 'Knowledge base access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.knowledge_articles WHERE id=p_article_id AND organization_id=public.stgl_organization_id();
 IF NOT FOUND THEN RAISE EXCEPTION 'Article not found' USING ERRCODE='42501'; END IF;
 IF a.status <> 'published' AND NOT public.can_manage_knowledge() THEN RAISE EXCEPTION 'Article not found' USING ERRCODE='42501'; END IF;
 RETURN to_jsonb(a) - 'search_vector' || jsonb_build_object(
  'updated_by_name',(SELECT pr.full_name FROM public.profiles pr WHERE pr.id=a.updated_by),
  'can_manage',public.can_manage_knowledge(),
  'attachments',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',k.id,'object_key',k.object_key,'file_name',k.file_name,'mime_type',k.mime_type,'size_bytes',k.size_bytes,'created_at',k.created_at) ORDER BY k.created_at) FROM public.knowledge_attachments k WHERE k.article_id=a.id AND k.status='active'),'[]'::jsonb),
  'revisions',COALESCE((SELECT jsonb_agg(jsonb_build_object('revision',r.revision,'note',r.note,'edited_at',r.edited_at,'edited_by_name',(SELECT pr.full_name FROM public.profiles pr WHERE pr.id=r.edited_by)) ORDER BY r.revision DESC) FROM public.knowledge_article_revisions r WHERE r.article_id=a.id),'[]'::jsonb),
  'corrections',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'note',c.note,'status',c.status,'created_at',c.created_at,'submitted_by_name',(SELECT pr.full_name FROM public.profiles pr WHERE pr.id=c.submitted_by),'resolution_note',c.resolution_note) ORDER BY c.created_at DESC) FROM public.knowledge_corrections c WHERE c.article_id=a.id),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.save_knowledge_article(p_article_id uuid, p_title text, p_category text, p_summary text, p_body text, p_status text, p_note text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a public.knowledge_articles%ROWTYPE; v_slug text; v_org uuid;
BEGIN
 IF NOT public.can_manage_knowledge() THEN RAISE EXCEPTION 'Only Owners, Administrators and Head of Tech can edit the knowledge base' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_title,'')),'') IS NULL THEN RAISE EXCEPTION 'A title is required' USING ERRCODE='22023'; END IF;
 IF p_status IS NOT NULL AND p_status NOT IN ('draft','published','archived') THEN RAISE EXCEPTION 'Unknown status' USING ERRCODE='22023'; END IF;
 v_org := public.stgl_organization_id();
 v_slug := btrim(regexp_replace(lower(p_title),'[^a-z0-9]+','-','g'),'-');
 IF p_article_id IS NULL THEN
  INSERT INTO public.knowledge_articles(organization_id,title,slug,category,summary,body,status,created_by,updated_by)
  VALUES(v_org,btrim(p_title),v_slug||'-'||substr(gen_random_uuid()::text,1,8),coalesce(nullif(btrim(coalesce(p_category,'')),''),'general'),p_summary,coalesce(p_body,''),coalesce(p_status,'draft'),auth.uid(),auth.uid())
  RETURNING * INTO a;
 ELSE
  SELECT * INTO a FROM public.knowledge_articles WHERE id=p_article_id AND organization_id=v_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article not found' USING ERRCODE='42501'; END IF;
  UPDATE public.knowledge_articles SET title=btrim(p_title),category=coalesce(nullif(btrim(coalesce(p_category,'')),''),'general'),summary=p_summary,body=coalesce(p_body,''),status=coalesce(p_status,status),revision=revision+1,updated_by=auth.uid(),updated_at=now() WHERE id=a.id RETURNING * INTO a;
 END IF;
 INSERT INTO public.knowledge_article_revisions(article_id,revision,title,category,summary,body,note,edited_by)
 VALUES(a.id,a.revision,a.title,a.category,a.summary,a.body,p_note,auth.uid());
 INSERT INTO public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,new_values)
 VALUES(v_org,auth.uid(),CASE WHEN p_article_id IS NULL THEN 'knowledge_article.created' ELSE 'knowledge_article.updated' END,'knowledge_article',a.id,jsonb_build_object('title',a.title,'status',a.status,'revision',a.revision));
 RETURN to_jsonb(a) - 'search_vector';
END $$;

CREATE OR REPLACE FUNCTION public.set_knowledge_article_status(p_article_id uuid, p_status text, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a public.knowledge_articles%ROWTYPE;
BEGIN
 IF NOT public.can_manage_knowledge() THEN RAISE EXCEPTION 'Knowledge base access denied' USING ERRCODE='42501'; END IF;
 IF p_status NOT IN ('draft','published','archived') THEN RAISE EXCEPTION 'Unknown status' USING ERRCODE='22023'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 UPDATE public.knowledge_articles SET status=p_status,updated_by=auth.uid(),updated_at=now() WHERE id=p_article_id AND organization_id=public.stgl_organization_id() RETURNING * INTO a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Article not found' USING ERRCODE='42501'; END IF;
 INSERT INTO public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,new_values,metadata)
 VALUES(a.organization_id,auth.uid(),'knowledge_article.status_changed','knowledge_article',a.id,jsonb_build_object('status',p_status),jsonb_build_object('reason',p_reason));
 RETURN to_jsonb(a) - 'search_vector';
END $$;

CREATE OR REPLACE FUNCTION public.register_knowledge_attachment(p_article_id uuid, p_object_key text, p_file_name text, p_mime_type text DEFAULT NULL, p_size_bytes bigint DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE k public.knowledge_attachments%ROWTYPE;
BEGIN
 IF NOT public.can_manage_knowledge() THEN RAISE EXCEPTION 'Knowledge base access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.knowledge_articles WHERE id=p_article_id AND organization_id=public.stgl_organization_id()) THEN RAISE EXCEPTION 'Article not found' USING ERRCODE='42501'; END IF;
 INSERT INTO public.knowledge_attachments(article_id,object_key,file_name,mime_type,size_bytes,uploaded_by)
 VALUES(p_article_id,p_object_key,p_file_name,p_mime_type,p_size_bytes,auth.uid()) RETURNING * INTO k;
 INSERT INTO public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,new_values)
 VALUES(public.stgl_organization_id(),auth.uid(),'knowledge_attachment.added','knowledge_article',p_article_id,jsonb_build_object('file_name',p_file_name));
 RETURN to_jsonb(k);
END $$;

CREATE OR REPLACE FUNCTION public.archive_knowledge_attachment(p_attachment_id uuid, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE k public.knowledge_attachments%ROWTYPE;
BEGIN
 IF NOT public.can_manage_knowledge() THEN RAISE EXCEPTION 'Knowledge base access denied' USING ERRCODE='42501'; END IF;
 UPDATE public.knowledge_attachments SET status='archived' WHERE id=p_attachment_id RETURNING * INTO k;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attachment not found' USING ERRCODE='42501'; END IF;
 INSERT INTO public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,metadata)
 VALUES(public.stgl_organization_id(),auth.uid(),'knowledge_attachment.archived','knowledge_article',k.article_id,jsonb_build_object('file_name',k.file_name,'reason',p_reason));
 RETURN to_jsonb(k);
END $$;

-- Any active STGL member — technicians included — can flag an article as wrong or misleading.
CREATE OR REPLACE FUNCTION public.submit_knowledge_correction(p_article_id uuid, p_note text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.knowledge_corrections%ROWTYPE;
BEGIN
 IF NOT public.can_read_knowledge() THEN RAISE EXCEPTION 'Knowledge base access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_note,'')),'') IS NULL THEN RAISE EXCEPTION 'Describe what is wrong' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.knowledge_articles WHERE id=p_article_id AND organization_id=public.stgl_organization_id()) THEN RAISE EXCEPTION 'Article not found' USING ERRCODE='42501'; END IF;
 INSERT INTO public.knowledge_corrections(article_id,note,submitted_by) VALUES(p_article_id,btrim(p_note),auth.uid()) RETURNING * INTO c;
 INSERT INTO public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,new_values)
 VALUES(public.stgl_organization_id(),auth.uid(),'knowledge_correction.submitted','knowledge_article',p_article_id,jsonb_build_object('note',c.note));
 RETURN to_jsonb(c);
END $$;

CREATE OR REPLACE FUNCTION public.resolve_knowledge_correction(p_correction_id uuid, p_decision text, p_note text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.knowledge_corrections%ROWTYPE;
BEGIN
 IF NOT public.can_manage_knowledge() THEN RAISE EXCEPTION 'Knowledge base access denied' USING ERRCODE='42501'; END IF;
 IF p_decision NOT IN ('accepted','declined') THEN RAISE EXCEPTION 'Decision must be accepted or declined' USING ERRCODE='22023'; END IF;
 UPDATE public.knowledge_corrections SET status=p_decision,resolved_by=auth.uid(),resolved_at=now(),resolution_note=p_note WHERE id=p_correction_id AND status='open' RETURNING * INTO c;
 IF NOT FOUND THEN RAISE EXCEPTION 'Correction not found or already resolved' USING ERRCODE='42501'; END IF;
 INSERT INTO public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,new_values)
 VALUES(public.stgl_organization_id(),auth.uid(),'knowledge_correction.'||p_decision,'knowledge_article',c.article_id,jsonb_build_object('note',p_note));
 RETURN to_jsonb(c);
END $$;

-- Private attachment storage, mirroring the breakdown-media policy pattern: <article_id>/<file>.
CREATE OR REPLACE FUNCTION public.can_access_knowledge_attachment_path(p_name text, p_write boolean DEFAULT false) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$' THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.knowledge_articles WHERE id=split_part(p_name,'/',1)::uuid AND organization_id=public.stgl_organization_id()) THEN RETURN false; END IF;
 RETURN CASE WHEN p_write THEN public.can_manage_knowledge() ELSE public.can_read_knowledge() END;
END $$;

REVOKE ALL ON FUNCTION public.can_read_knowledge(),public.can_manage_knowledge(),public.list_knowledge_articles(text,text,text,integer,integer),public.get_knowledge_article(uuid),public.save_knowledge_article(uuid,text,text,text,text,text,text),public.set_knowledge_article_status(uuid,text,text),public.register_knowledge_attachment(uuid,text,text,text,bigint),public.archive_knowledge_attachment(uuid,text),public.submit_knowledge_correction(uuid,text),public.resolve_knowledge_correction(uuid,text,text),public.can_access_knowledge_attachment_path(text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_read_knowledge(),public.can_manage_knowledge(),public.list_knowledge_articles(text,text,text,integer,integer),public.get_knowledge_article(uuid),public.save_knowledge_article(uuid,text,text,text,text,text,text),public.set_knowledge_article_status(uuid,text,text),public.register_knowledge_attachment(uuid,text,text,text,bigint),public.archive_knowledge_attachment(uuid,text),public.submit_knowledge_correction(uuid,text),public.resolve_knowledge_correction(uuid,text,text),public.can_access_knowledge_attachment_path(text,boolean) TO authenticated,service_role;

-- Run after creating the private `knowledge-attachments` bucket:
-- CREATE POLICY knowledge_attachment_read ON storage.objects FOR SELECT TO authenticated USING(bucket_id='knowledge-attachments' AND public.can_access_knowledge_attachment_path(name,false));
-- CREATE POLICY knowledge_attachment_upload ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='knowledge-attachments' AND public.can_access_knowledge_attachment_path(name,true));

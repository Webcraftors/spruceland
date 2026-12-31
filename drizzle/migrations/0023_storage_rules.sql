-- 0023: file storage rules (security plan findings 13 and 14). NOT APPLIED: the database is paused.
--
-- Until now the rules for three buckets existed only as comments, and file type and size were checked
-- only in the browser. Separate from 0022 because hosted projects sometimes allow storage changes only
-- from the dashboard: if this file is refused, create the same buckets and policies there.
-- Apply after 0022.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
 ('finance-files', 'finance-files', false, 10485760, ARRAY['application/pdf','image/png','image/jpeg','image/webp','image/heic','image/heif']),
 ('expense-receipts', 'expense-receipts', false, 10485760, ARRAY['application/pdf','image/png','image/jpeg','image/webp','image/heic','image/heif']),
 ('knowledge-attachments', 'knowledge-attachments', false, 20971520, ARRAY['image/png','image/jpeg','image/jpg','image/webp','image/heic','image/heif','application/pdf','text/plain','text/csv',
   'application/msword','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
   'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation']),
 ('equipment-documents', 'equipment-documents', false, 20971520, ARRAY['image/png','image/jpeg','image/jpg','image/webp','image/heic','image/heif','application/pdf','text/plain','text/csv',
   'application/msword','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
   'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation']),
 ('breakdown-media', 'breakdown-media', false, 20971520, ARRAY['image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- The company folder at the start of a file's path, or NULL when the path is malformed, so a bad path is
-- refused instead of raising an error.
CREATE FUNCTION public.storage_path_organization(p_name text) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT CASE WHEN p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+/[^/]+$' THEN split_part(p_name,'/',1)::uuid END;
$$;
REVOKE ALL ON FUNCTION public.storage_path_organization(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.storage_path_organization(text) TO authenticated, service_role;

-- No update or delete policy anywhere: files are never replaced or removed by a person.
CREATE POLICY finance_files_read ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id = 'finance-files' AND public.can_finance(public.storage_path_organization(name), 'finance.documents.view'));
CREATE POLICY finance_files_upload ON storage.objects FOR INSERT TO authenticated
 WITH CHECK (bucket_id = 'finance-files' AND public.storage_path_organization(name) IS NOT NULL
  AND CASE split_part(name,'/',2) WHEN 'samples' THEN public.can_finance(public.storage_path_organization(name), 'finance.settings.manage')
   WHEN 'bills' THEN public.can_finance(public.storage_path_organization(name), 'finance.purchases.manage')
   ELSE public.can_finance(public.storage_path_organization(name), 'finance.documents.manage') END);

CREATE POLICY expense_receipts_read ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id = 'expense-receipts' AND public.is_active_user() AND public.storage_path_organization(name) IS NOT NULL
  AND ((split_part(name,'/',2) = auth.uid()::text AND public.is_org_member(public.storage_path_organization(name)))
   OR public.can_finance(public.storage_path_organization(name), 'finance.expenses.approve')));
CREATE POLICY expense_receipts_upload ON storage.objects FOR INSERT TO authenticated
 WITH CHECK (bucket_id = 'expense-receipts' AND public.is_active_user() AND split_part(name,'/',2) = auth.uid()::text
  AND public.storage_path_organization(name) IS NOT NULL AND public.is_org_member(public.storage_path_organization(name)));

CREATE POLICY knowledge_attachment_read ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id = 'knowledge-attachments' AND public.can_access_knowledge_attachment_path(name, false));
CREATE POLICY knowledge_attachment_upload ON storage.objects FOR INSERT TO authenticated
 WITH CHECK (bucket_id = 'knowledge-attachments' AND public.can_access_knowledge_attachment_path(name, true));

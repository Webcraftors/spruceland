-- 0018: Centralized email threads ("STGL Mail"), phase M1 of docs/email-threads-plan-2026-12-17.md.
--
-- How mail arrives (M1): each STGL mailbox auto-forwards to its own address on a receiving domain
-- handled by Resend Receiving. Resend calls /api/public/mail-inbound (signature-checked); the server
-- fetches the message from Resend, stores attachments in the private `mail-files` bucket and calls
-- mail_ingest_message (service role only). The app never sends mail for this feature (owner decision).
--
-- Owner decisions (2026-12-17): every mailbox, shared and personal, is captured; threads are public to
-- staff with mail access by default; anyone may mark a conversation private (then only the owners of
-- the personal mailboxes involved, the person who marked it and holders of mail.view.private, the Owner
-- by default, see it); technicians see conversations linked to their own jobs; addresses at a client's
-- own domain link to that client and admins verify; nothing is deleted (archive / status / supersede).
--
-- Conventions: tables RLS on with no grants to signed-in users; every exposed function is SECURITY
-- DEFINER with search_path='' and checks the caller; messages, mailbox deliveries, notes and AI runs
-- are append-only (guarded by trigger); changes write audit_logs.
--
-- Uses existing functions from committed migrations: is_active_user, is_platform_admin,
-- has_org_permission, stgl_organization_id (core), user_has_org_permission and notify_user (0003).
--
-- NOT APPLIED YET (database paused). Apply after 0017; create the private `mail-files` storage bucket
-- and the policy at the foot of this file; set the server secrets listed in docs/integrations/mail.md.

-- ---------------------------------------------------------------------------------------------
-- Permissions and role defaults
-- ---------------------------------------------------------------------------------------------
INSERT INTO public.permissions(permission_code, module, description, is_delegable) VALUES
 ('mail.view','mail','Read every non-private email conversation in every captured mailbox',true),
 ('mail.view.private','mail','Also read conversations other people marked private',true),
 ('mail.view.linked','mail','Read non-private email conversations linked to jobs or breakdowns assigned to you',true),
 ('mail.link','mail','Link conversations to clients, jobs and documents; verify links; assign, set status, merge',true),
 ('mail.note','mail','Add internal notes and @mentions to conversations you can read',true),
 ('mail.settings.manage','mail','Manage mailboxes, forwarding addresses, client domains and email AI settings',true)
ON CONFLICT (permission_code) DO NOTHING;

INSERT INTO public.role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM public.roles r JOIN public.organizations o ON o.id = r.organization_id
JOIN public.permissions p ON p.permission_code = ANY (CASE
  WHEN o.organization_type = 'stgl' AND r.name = 'Owner' THEN ARRAY['mail.view','mail.view.private','mail.link','mail.note','mail.settings.manage']
  WHEN o.organization_type = 'stgl' AND r.name = 'Admin' THEN ARRAY['mail.view','mail.link','mail.note','mail.settings.manage']
  WHEN o.organization_type = 'stgl' AND r.name IN ('Manager','Accountant','Department Head') THEN ARRAY['mail.view','mail.link','mail.note']
  WHEN o.organization_type = 'stgl' AND r.name = 'Technician' THEN ARRAY['mail.view.linked','mail.note']
  ELSE ARRAY[]::text[] END)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mail_settings (
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
 enabled boolean NOT NULL DEFAULT false,
 inbound_domain text CHECK (inbound_domain IS NULL OR inbound_domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
 webmail_url text CHECK (webmail_url IS NULL OR webmail_url ~ '^https://'),
 max_attachment_mb integer NOT NULL DEFAULT 25 CHECK (max_attachment_mb BETWEEN 1 AND 100),
 thread_window_days integer NOT NULL DEFAULT 30 CHECK (thread_window_days BETWEEN 1 AND 365),
 public_domains text[] NOT NULL DEFAULT ARRAY['gmail.com','googlemail.com','yahoo.com','ymail.com','outlook.com','hotmail.com','live.com','msn.com','icloud.com','me.com','aol.com','proton.me','protonmail.com','gmx.com','mail.com','yandex.com','zoho.com'],
 ai jsonb NOT NULL DEFAULT '{}'::jsonb,
 updated_by uuid REFERENCES public.profiles(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.mail_accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 address text NOT NULL CHECK (address = lower(address) AND address ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
 display_name text,
 kind text NOT NULL CHECK (kind IN ('shared','personal')),
 owner_user_id uuid REFERENCES public.profiles(id),
 forward_local text NOT NULL UNIQUE CHECK (forward_local ~ '^[a-z0-9][a-z0-9.-]{0,40}-[a-f0-9]{8}$'),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
 last_received_at timestamptz,
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES public.profiles(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (kind = 'shared' OR owner_user_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_accounts_live_address ON public.mail_accounts (organization_id, address) WHERE status <> 'archived';

CREATE TABLE IF NOT EXISTS public.mail_client_domains (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 client_organization_id uuid NOT NULL REFERENCES public.organizations(id),
 domain text NOT NULL CHECK (domain = lower(domain) AND domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 archived_by uuid REFERENCES public.profiles(id),
 archived_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_client_domains_live ON public.mail_client_domains (organization_id, domain) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.mail_threads (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 subject text,
 normalized_subject text NOT NULL DEFAULT '',
 participants text[] NOT NULL DEFAULT '{}',
 first_message_at timestamptz,
 last_message_at timestamptz,
 last_inbound_at timestamptz,
 last_outbound_at timestamptz,
 message_count integer NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','waiting','done')),
 assignee_user_id uuid REFERENCES public.profiles(id),
 is_private boolean NOT NULL DEFAULT false,
 private_marked_by uuid REFERENCES public.profiles(id),
 private_marked_at timestamptz,
 merged_into_thread_id uuid REFERENCES public.mail_threads(id),
 ai_category text,
 ai_urgency text,
 ai_summary text,
 ai_flags jsonb NOT NULL DEFAULT '{}'::jsonb,
 ai_pending boolean NOT NULL DEFAULT true,
 ai_error text,
 ai_updated_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (merged_into_thread_id IS DISTINCT FROM id)
);
CREATE INDEX IF NOT EXISTS mail_threads_list_idx ON public.mail_threads (organization_id, last_message_at DESC) WHERE merged_into_thread_id IS NULL;
CREATE INDEX IF NOT EXISTS mail_threads_subject_idx ON public.mail_threads (organization_id, normalized_subject, last_message_at DESC);
CREATE INDEX IF NOT EXISTS mail_threads_ai_idx ON public.mail_threads (organization_id, updated_at) WHERE ai_pending;
CREATE INDEX IF NOT EXISTS mail_threads_merged_idx ON public.mail_threads (merged_into_thread_id) WHERE merged_into_thread_id IS NOT NULL;

-- Append-only. One row per distinct message (by RFC Message-ID) however many mailboxes received it.
CREATE TABLE IF NOT EXISTS public.mail_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 thread_id uuid NOT NULL REFERENCES public.mail_threads(id),
 provider text NOT NULL CHECK (provider IN ('resend','google','microsoft','imap','import')),
 provider_message_id text,
 message_id text NOT NULL CHECK (length(message_id) BETWEEN 1 AND 998),
 in_reply_to text,
 references_ids text[] NOT NULL DEFAULT '{}',
 from_address text NOT NULL,
 from_name text,
 to_addresses jsonb NOT NULL DEFAULT '[]'::jsonb,
 cc_addresses jsonb NOT NULL DEFAULT '[]'::jsonb,
 bcc_addresses jsonb NOT NULL DEFAULT '[]'::jsonb,
 reply_to jsonb NOT NULL DEFAULT '[]'::jsonb,
 subject text,
 sent_at timestamptz,
 received_at timestamptz NOT NULL DEFAULT now(),
 direction text NOT NULL CHECK (direction IN ('inbound','outbound')),
 text_body text,
 html_body text,
 clean_text text,
 snippet text,
 headers jsonb NOT NULL DEFAULT '{}'::jsonb,
 is_auto boolean NOT NULL DEFAULT false,
 is_bulk boolean NOT NULL DEFAULT false,
 raw_storage_path text,
 search tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(subject,'') || ' ' || coalesce(from_name,'') || ' ' || coalesce(from_address,'') || ' ' || coalesce(clean_text, text_body, ''))) STORED,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (organization_id, message_id)
);
CREATE INDEX IF NOT EXISTS mail_messages_thread_idx ON public.mail_messages (thread_id, coalesce(sent_at, received_at));
CREATE INDEX IF NOT EXISTS mail_messages_search_idx ON public.mail_messages USING gin (search);

CREATE TABLE IF NOT EXISTS public.mail_message_mailboxes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 message_id uuid NOT NULL REFERENCES public.mail_messages(id),
 account_id uuid NOT NULL REFERENCES public.mail_accounts(id),
 received_as text NOT NULL CHECK (received_as IN ('from','to','cc','bcc')),
 provider_message_id text,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (message_id, account_id)
);
CREATE INDEX IF NOT EXISTS mail_message_mailboxes_account_idx ON public.mail_message_mailboxes (account_id);

CREATE TABLE IF NOT EXISTS public.mail_attachments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 message_id uuid NOT NULL REFERENCES public.mail_messages(id),
 filename text,
 content_type text,
 size_bytes bigint,
 content_id text,
 disposition text,
 storage_path text UNIQUE,
 status text NOT NULL CHECK (status IN ('stored','too_large','failed')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_attachments_message_idx ON public.mail_attachments (message_id);

CREATE TABLE IF NOT EXISTS public.mail_links (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 thread_id uuid NOT NULL REFERENCES public.mail_threads(id),
 entity_type text NOT NULL CHECK (entity_type IN ('client','location','equipment','breakdown','job','sales_document')),
 entity_id uuid NOT NULL,
 source text NOT NULL CHECK (source IN ('domain','reference','mention','manual','ai')),
 status text NOT NULL CHECK (status IN ('linked','suggested','dismissed','removed')),
 confidence numeric(3,2) CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
 reason text,
 verified_by uuid REFERENCES public.profiles(id),
 verified_at timestamptz,
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 decided_by uuid REFERENCES public.profiles(id),
 decided_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_links_live ON public.mail_links (thread_id, entity_type, entity_id) WHERE status IN ('linked','suggested');
CREATE INDEX IF NOT EXISTS mail_links_entity_idx ON public.mail_links (entity_type, entity_id) WHERE status = 'linked';

-- Append-only; an edit is a new row that supersedes the old one.
CREATE TABLE IF NOT EXISTS public.mail_notes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 thread_id uuid NOT NULL REFERENCES public.mail_threads(id),
 author_user_id uuid NOT NULL REFERENCES public.profiles(id),
 body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 8000),
 mentions jsonb NOT NULL DEFAULT '[]'::jsonb,
 supersedes_note_id uuid REFERENCES public.mail_notes(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_notes_thread_idx ON public.mail_notes (thread_id, created_at);

CREATE TABLE IF NOT EXISTS public.mail_thread_reads (
 user_id uuid NOT NULL REFERENCES public.profiles(id),
 thread_id uuid NOT NULL REFERENCES public.mail_threads(id),
 last_read_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (user_id, thread_id)
);

-- Append-only log of every AI pass over a conversation (usage counts toward the assistant's monthly limit).
CREATE TABLE IF NOT EXISTS public.mail_ai_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 thread_id uuid NOT NULL REFERENCES public.mail_threads(id),
 model text,
 input_tokens bigint NOT NULL DEFAULT 0,
 output_tokens bigint NOT NULL DEFAULT 0,
 ok boolean NOT NULL,
 error text,
 result jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_ai_runs_month_idx ON public.mail_ai_runs (organization_id, created_at);

CREATE OR REPLACE FUNCTION public.guard_mail_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE='42501'; END $$;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['mail_messages','mail_message_mailboxes','mail_attachments','mail_notes','mail_ai_runs'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_append_only', t);
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_mail_append_only()', t || '_append_only', t);
 END LOOP;
END $$;

-- Nothing is hard-deleted anywhere else either.
CREATE OR REPLACE FUNCTION public.guard_mail_no_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'Mail records are archived, never deleted' USING ERRCODE='42501'; END $$;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['mail_settings','mail_accounts','mail_client_domains','mail_threads','mail_links'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_no_delete', t);
  EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_mail_no_delete()', t || '_no_delete', t);
 END LOOP;
END $$;

GRANT ALL ON public.mail_settings, public.mail_accounts, public.mail_client_domains, public.mail_threads, public.mail_messages,
 public.mail_message_mailboxes, public.mail_attachments, public.mail_links, public.mail_notes, public.mail_thread_reads, public.mail_ai_runs TO service_role;
ALTER TABLE public.mail_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_client_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_message_mailboxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_thread_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_ai_runs ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------------------------
-- Internal helpers (revoked from signed-in users)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_mail(p_organization_id uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.is_active_user() AND (public.is_platform_admin() OR public.has_org_permission(p_organization_id, p_permission));
$$;

CREATE OR REPLACE FUNCTION public.mail_audit(p_organization_id uuid, p_action text, p_entity_type text, p_entity_id uuid, p_old jsonb, p_new jsonb, p_meta jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
 INSERT INTO public.audit_logs(organization_id, actor_user_id, action, entity_type, entity_id, old_values, new_values, metadata)
 VALUES (p_organization_id, auth.uid(), p_action, p_entity_type, p_entity_id, p_old, p_new, coalesce(p_meta, '{}'::jsonb));
$$;

CREATE OR REPLACE FUNCTION public.mail_require_reason(p_reason text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
 IF p_reason IS NULL OR length(btrim(p_reason)) < 2 THEN RAISE EXCEPTION 'Give a short reason for this change' USING ERRCODE='22023'; END IF;
 RETURN btrim(p_reason);
END $$;

-- AI settings with defaults filled in.
CREATE OR REPLACE FUNCTION public.mail_ai_settings(p_ai jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT jsonb_build_object('enabled', false, 'sort', true, 'cleanup', true, 'summaries', true, 'linking', true, 'auto_labels', true,
  'include_private', false, 'model', 'claude-opus-5-5', 'effort', 'low', 'max_messages', 20) || coalesce(p_ai, '{}'::jsonb);
$$;

CREATE OR REPLACE FUNCTION public.mail_settings_row(p_organization_id uuid) RETURNS public.mail_settings
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.mail_settings%ROWTYPE;
BEGIN
 SELECT * INTO s FROM public.mail_settings WHERE organization_id = p_organization_id;
 IF NOT FOUND THEN
  s.organization_id := p_organization_id; s.enabled := false; s.max_attachment_mb := 25; s.thread_window_days := 30; s.ai := '{}'::jsonb;
  s.public_domains := ARRAY['gmail.com','googlemail.com','yahoo.com','ymail.com','outlook.com','hotmail.com','live.com','msn.com','icloud.com','me.com','aol.com','proton.me','protonmail.com','gmx.com','mail.com','yandex.com','zoho.com'];
 END IF;
 RETURN s;
END $$;

CREATE OR REPLACE FUNCTION public.mail_normalize_subject(p_subject text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT lower(btrim(regexp_replace(regexp_replace(coalesce(p_subject,''), '^\s*((re|fw|fwd|aw|sv|wg|tr)\s*(\[\d+\])?\s*:\s*)+', '', 'i'), '\s+', ' ', 'g')));
$$;

CREATE OR REPLACE FUNCTION public.mail_domain_of(p_address text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT nullif(lower(split_part(coalesce(p_address,''), '@', 2)), ''); $$;

-- The conversation plus every conversation merged into it (merges can chain).
CREATE OR REPLACE FUNCTION public.mail_thread_family(p_thread_id uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 WITH RECURSIVE f(id) AS (SELECT p_thread_id UNION SELECT t.id FROM public.mail_threads t JOIN f ON t.merged_into_thread_id = f.id)
 SELECT coalesce(array_agg(id), ARRAY[p_thread_id]) FROM f;
$$;

-- The top of a merge chain.
CREATE OR REPLACE FUNCTION public.mail_thread_root(p_thread_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 WITH RECURSIVE up(id, parent, depth) AS (SELECT t.id, t.merged_into_thread_id, 0 FROM public.mail_threads t WHERE t.id = p_thread_id
  UNION ALL SELECT t.id, t.merged_into_thread_id, up.depth + 1 FROM public.mail_threads t JOIN up ON t.id = up.parent WHERE up.depth < 50)
 SELECT id FROM up WHERE parent IS NULL LIMIT 1;
$$;

-- Who may read a conversation. Used for the caller and for @mention recipients.
CREATE OR REPLACE FUNCTION public.mail_user_can_view(p_user uuid, p_thread_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.mail_threads%ROWTYPE; fam uuid[]; v_has_box boolean; v_admin boolean;
BEGIN
 IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user AND p.status = 'active') THEN RETURN false; END IF;
 SELECT * INTO t FROM public.mail_threads WHERE id = public.mail_thread_root(p_thread_id);
 IF NOT FOUND THEN RETURN false; END IF;
 v_admin := EXISTS (SELECT 1 FROM public.platform_admins a WHERE a.user_id = p_user AND a.status = 'active');
 IF v_admin THEN RETURN true; END IF;
 fam := public.mail_thread_family(t.id);
 -- Owners of a personal mailbox in the conversation always see it, private or not.
 IF EXISTS (SELECT 1 FROM public.mail_messages m JOIN public.mail_message_mailboxes mb ON mb.message_id = m.id JOIN public.mail_accounts a ON a.id = mb.account_id
            WHERE m.thread_id = ANY (fam) AND a.kind = 'personal' AND a.owner_user_id = p_user) THEN RETURN true; END IF;
 IF t.is_private THEN
  RETURN t.private_marked_by = p_user OR public.user_has_org_permission(p_user, t.organization_id, 'mail.view.private');
 END IF;
 v_has_box := EXISTS (SELECT 1 FROM public.mail_messages m JOIN public.mail_message_mailboxes mb ON mb.message_id = m.id WHERE m.thread_id = ANY (fam));
 IF NOT v_has_box THEN
  -- Mail that reached the receiving domain but no known mailbox (e.g. a forwarding confirmation).
  RETURN public.user_has_org_permission(p_user, t.organization_id, 'mail.settings.manage');
 END IF;
 IF public.user_has_org_permission(p_user, t.organization_id, 'mail.view') THEN RETURN true; END IF;
 IF public.user_has_org_permission(p_user, t.organization_id, 'mail.view.linked') THEN
  RETURN EXISTS (SELECT 1 FROM public.mail_links l WHERE l.thread_id = ANY (fam) AND l.status = 'linked' AND (
    (l.entity_type = 'job' AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = l.entity_id AND j.assigned_technician_id = p_user))
    OR (l.entity_type = 'breakdown' AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.breakdown_id = l.entity_id AND j.assigned_technician_id = p_user))));
 END IF;
 RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.mail_can_view(p_thread_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT public.is_active_user() AND public.mail_user_can_view(auth.uid(), p_thread_id); $$;

-- The caller's thread in this organization, or an error that reveals nothing.
CREATE OR REPLACE FUNCTION public.mail_visible_thread(p_organization_id uuid, p_thread_id uuid) RETURNS public.mail_threads
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.mail_threads%ROWTYPE;
BEGIN
 SELECT * INTO t FROM public.mail_threads WHERE id = public.mail_thread_root(p_thread_id) AND organization_id = p_organization_id;
 IF NOT FOUND OR NOT public.mail_can_view(t.id) THEN RAISE EXCEPTION 'Conversation not found or access denied' USING ERRCODE='42501'; END IF;
 RETURN t;
END $$;

-- A short label for a linked record, or NULL when it does not exist.
CREATE OR REPLACE FUNCTION public.mail_entity_label(p_type text, p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT CASE p_type
  WHEN 'client' THEN (SELECT jsonb_build_object('label', o.name, 'client_id', o.id) FROM public.organizations o WHERE o.id = p_id AND o.organization_type = 'client')
  WHEN 'location' THEN (SELECT jsonb_build_object('label', l.name || ' (' || o.name || ')', 'client_id', l.organization_id) FROM public.locations l JOIN public.organizations o ON o.id = l.organization_id WHERE l.id = p_id)
  WHEN 'equipment' THEN (SELECT jsonb_build_object('label', e.equipment_name || coalesce(' · ' || e.serial_number, ''), 'client_id', e.organization_id) FROM public.equipment e WHERE e.id = p_id)
  WHEN 'breakdown' THEN (SELECT jsonb_build_object('label', b.reference, 'client_id', b.organization_id) FROM public.breakdowns b WHERE b.id = p_id)
  WHEN 'job' THEN (SELECT jsonb_build_object('label', j.reference, 'client_id', j.organization_id) FROM public.jobs j WHERE j.id = p_id)
  WHEN 'sales_document' THEN (SELECT jsonb_build_object('label', coalesce(d.number, 'Draft ' || d.document_type) || ' · ' || d.client_name, 'client_id', d.client_organization_id, 'document_type', d.document_type) FROM public.sales_documents d WHERE d.id = p_id)
 END;
$$;

-- Insert a link unless the same record is already linked or suggested (or was dismissed, for suggestions).
CREATE OR REPLACE FUNCTION public.mail_put_link(p_organization_id uuid, p_thread_id uuid, p_type text, p_id uuid, p_source text, p_status text,
 p_confidence numeric, p_reason text, p_verified boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_existing public.mail_links%ROWTYPE;
BEGIN
 IF public.mail_entity_label(p_type, p_id) IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO v_existing FROM public.mail_links WHERE thread_id = p_thread_id AND entity_type = p_type AND entity_id = p_id AND status IN ('linked','suggested');
 IF FOUND THEN
  -- An explicit link by a person upgrades a suggestion.
  IF v_existing.status = 'suggested' AND p_status = 'linked' THEN
   UPDATE public.mail_links SET status = 'linked', source = p_source, decided_by = auth.uid(), decided_at = now(),
    verified_by = CASE WHEN p_verified THEN auth.uid() END, verified_at = CASE WHEN p_verified THEN now() END WHERE id = v_existing.id;
  END IF;
  RETURN v_existing.id;
 END IF;
 IF p_status = 'suggested' AND EXISTS (SELECT 1 FROM public.mail_links WHERE thread_id = p_thread_id AND entity_type = p_type AND entity_id = p_id AND status IN ('dismissed','removed')) THEN
  RETURN NULL;
 END IF;
 INSERT INTO public.mail_links(organization_id, thread_id, entity_type, entity_id, source, status, confidence, reason, verified_by, verified_at, created_by)
 VALUES (p_organization_id, p_thread_id, p_type, p_id, p_source, p_status, p_confidence, left(p_reason, 500),
  CASE WHEN p_verified THEN auth.uid() END, CASE WHEN p_verified THEN now() END, auth.uid())
 RETURNING id INTO v_id;
 RETURN v_id;
END $$;

-- Automatic links: client domains among the participants, and reference numbers quoted in the mail.
CREATE OR REPLACE FUNCTION public.mail_auto_link(p_organization_id uuid, p_thread_id uuid, p_refs text[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n integer := 0; r record; v_parts text[];
BEGIN
 SELECT participants INTO v_parts FROM public.mail_threads WHERE id = p_thread_id;
 FOR r IN SELECT DISTINCT d.client_organization_id FROM public.mail_client_domains d
   WHERE d.organization_id = p_organization_id AND d.status = 'active' AND d.domain IN (SELECT public.mail_domain_of(x) FROM unnest(v_parts) x) LOOP
  IF public.mail_put_link(p_organization_id, p_thread_id, 'client', r.client_organization_id, 'domain', 'linked', NULL, 'Address at the client''s domain', false) IS NOT NULL THEN n := n + 1; END IF;
 END LOOP;
 IF coalesce(cardinality(p_refs), 0) > 0 THEN
  FOR r IN
   SELECT 'job'::text t, j.id, j.organization_id cid, j.reference ref FROM public.jobs j WHERE upper(j.reference) = ANY (p_refs)
   UNION ALL SELECT 'breakdown', b.id, b.organization_id, b.reference FROM public.breakdowns b WHERE upper(b.reference) = ANY (p_refs)
   UNION ALL SELECT 'sales_document', d.id, d.client_organization_id, d.number FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.number IS NOT NULL AND upper(d.number) = ANY (p_refs)
  LOOP
   IF public.mail_put_link(p_organization_id, p_thread_id, r.t, r.id, 'reference', 'linked', NULL, 'Mentions ' || r.ref, false) IS NOT NULL THEN n := n + 1; END IF;
   PERFORM public.mail_put_link(p_organization_id, p_thread_id, 'client', r.cid, 'reference', 'linked', NULL, 'Via ' || r.ref, false);
  END LOOP;
 END IF;
 RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.mail_account_json(a public.mail_accounts, p_inbound_domain text, p_show_forward boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT jsonb_build_object('id', a.id, 'address', a.address, 'display_name', a.display_name, 'kind', a.kind, 'owner_user_id', a.owner_user_id,
  'owner_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = a.owner_user_id), 'status', a.status, 'last_received_at', a.last_received_at,
  'forward_address', CASE WHEN p_show_forward AND p_inbound_domain IS NOT NULL THEN a.forward_local || '@' || p_inbound_domain END,
  'messages', (SELECT count(*) FROM public.mail_message_mailboxes mb WHERE mb.account_id = a.id));
$$;

-- ---------------------------------------------------------------------------------------------
-- Settings, mailboxes and client domains (signed-in users)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_mail_permissions(p_organization_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(jsonb_agg(code ORDER BY code), '[]'::jsonb) FROM unnest(ARRAY['mail.view','mail.view.private','mail.view.linked','mail.link','mail.note','mail.settings.manage']) AS code
 WHERE public.can_mail(p_organization_id, code);
$$;

CREATE OR REPLACE FUNCTION public.get_mail_settings(p_organization_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.mail_settings%ROWTYPE; v_manage boolean;
BEGIN
 v_manage := public.can_mail(p_organization_id, 'mail.settings.manage');
 IF NOT (v_manage OR public.can_mail(p_organization_id, 'mail.view') OR public.can_mail(p_organization_id, 'mail.view.linked') OR public.can_mail(p_organization_id, 'mail.note')) THEN
  RAISE EXCEPTION 'Mail access denied' USING ERRCODE='42501';
 END IF;
 s := public.mail_settings_row(p_organization_id);
 RETURN jsonb_build_object(
  'settings', jsonb_build_object('enabled', s.enabled, 'inbound_domain', s.inbound_domain, 'webmail_url', s.webmail_url, 'max_attachment_mb', s.max_attachment_mb,
     'thread_window_days', s.thread_window_days, 'public_domains', to_jsonb(s.public_domains), 'ai', public.mail_ai_settings(s.ai), 'updated_at', s.updated_at),
  'permissions', public.get_my_mail_permissions(p_organization_id),
  'accounts', coalesce((SELECT jsonb_agg(public.mail_account_json(a, s.inbound_domain, v_manage OR a.owner_user_id = auth.uid()) ORDER BY a.status, a.kind, a.address)
     FROM public.mail_accounts a WHERE a.organization_id = p_organization_id AND (v_manage OR a.status <> 'archived')), '[]'::jsonb),
  'client_domains', CASE WHEN v_manage OR public.can_mail(p_organization_id, 'mail.link') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'domain', d.domain, 'client_organization_id', d.client_organization_id,
     'client_name', o.name, 'status', d.status, 'created_at', d.created_at) ORDER BY o.name, d.domain)
     FROM public.mail_client_domains d JOIN public.organizations o ON o.id = d.client_organization_id WHERE d.organization_id = p_organization_id AND (v_manage OR d.status = 'active')), '[]'::jsonb) ELSE '[]'::jsonb END,
  'ai_month_tokens', CASE WHEN v_manage THEN (SELECT coalesce(sum(r.input_tokens + r.output_tokens), 0) FROM public.mail_ai_runs r WHERE r.organization_id = p_organization_id AND r.created_at >= date_trunc('month', now())) END);
END $$;

CREATE OR REPLACE FUNCTION public.save_mail_settings(p_organization_id uuid, p_settings jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old public.mail_settings%ROWTYPE; v_ai jsonb; k text; v_domains text[];
BEGIN
 IF NOT public.can_mail(p_organization_id, 'mail.settings.manage') THEN RAISE EXCEPTION 'Mail settings access denied' USING ERRCODE='42501'; END IF;
 PERFORM public.mail_require_reason(p_reason);
 IF (SELECT organization_type FROM public.organizations WHERE id = p_organization_id) IS DISTINCT FROM 'stgl' THEN RAISE EXCEPTION 'Mail is only for the STGL organization' USING ERRCODE='22023'; END IF;
 FOR k IN SELECT jsonb_object_keys(coalesce(p_settings, '{}'::jsonb)) LOOP
  IF k NOT IN ('enabled','inbound_domain','webmail_url','max_attachment_mb','thread_window_days','public_domains','ai') THEN RAISE EXCEPTION 'Unknown mail setting: %', k USING ERRCODE='22023'; END IF;
 END LOOP;
 v_ai := coalesce(p_settings->'ai', '{}'::jsonb);
 IF jsonb_typeof(v_ai) <> 'object' THEN RAISE EXCEPTION 'AI settings must be an object' USING ERRCODE='22023'; END IF;
 FOR k IN SELECT jsonb_object_keys(v_ai) LOOP
  IF k NOT IN ('enabled','sort','cleanup','summaries','linking','auto_labels','include_private','model','effort','max_messages') THEN RAISE EXCEPTION 'Unknown AI setting: %', k USING ERRCODE='22023'; END IF;
  IF k IN ('enabled','sort','cleanup','summaries','linking','auto_labels','include_private') AND jsonb_typeof(v_ai->k) <> 'boolean' THEN RAISE EXCEPTION 'AI setting % must be on or off', k USING ERRCODE='22023'; END IF;
 END LOOP;
 IF v_ai ? 'effort' AND v_ai->>'effort' NOT IN ('low','medium','high') THEN RAISE EXCEPTION 'Effort must be low, medium or high' USING ERRCODE='22023'; END IF;
 IF v_ai ? 'model' AND (v_ai->>'model') !~ '^claude-[a-z0-9.-]{3,60}$' THEN RAISE EXCEPTION 'Unknown model name' USING ERRCODE='22023'; END IF;
 IF v_ai ? 'max_messages' AND ((v_ai->>'max_messages')::int NOT BETWEEN 1 AND 100) THEN RAISE EXCEPTION 'Messages per AI pass must be 1 to 100' USING ERRCODE='22023'; END IF;
 IF p_settings ? 'public_domains' THEN
  SELECT coalesce(array_agg(DISTINCT lower(btrim(x))) FILTER (WHERE btrim(x) <> ''), '{}') INTO v_domains FROM jsonb_array_elements_text(p_settings->'public_domains') x;
 END IF;
 old := public.mail_settings_row(p_organization_id);
 INSERT INTO public.mail_settings AS t(organization_id, enabled, inbound_domain, webmail_url, max_attachment_mb, thread_window_days, public_domains, ai, updated_by, updated_at)
 VALUES (p_organization_id,
  coalesce((p_settings->>'enabled')::boolean, old.enabled),
  CASE WHEN p_settings ? 'inbound_domain' THEN nullif(lower(btrim(p_settings->>'inbound_domain')), '') ELSE old.inbound_domain END,
  CASE WHEN p_settings ? 'webmail_url' THEN nullif(btrim(p_settings->>'webmail_url'), '') ELSE old.webmail_url END,
  coalesce((p_settings->>'max_attachment_mb')::int, old.max_attachment_mb),
  coalesce((p_settings->>'thread_window_days')::int, old.thread_window_days),
  coalesce(v_domains, old.public_domains),
  coalesce(old.ai, '{}'::jsonb) || v_ai, auth.uid(), now())
 ON CONFLICT (organization_id) DO UPDATE SET enabled = excluded.enabled, inbound_domain = excluded.inbound_domain, webmail_url = excluded.webmail_url,
  max_attachment_mb = excluded.max_attachment_mb, thread_window_days = excluded.thread_window_days, public_domains = excluded.public_domains,
  ai = excluded.ai, updated_by = excluded.updated_by, updated_at = now();
 PERFORM public.mail_audit(p_organization_id, 'mail.settings_saved', 'mail_settings', p_organization_id, to_jsonb(old), to_jsonb(public.mail_settings_row(p_organization_id)), jsonb_build_object('reason', p_reason));
 RETURN public.get_mail_settings(p_organization_id);
END $$;

CREATE OR REPLACE FUNCTION public.save_mail_account(p_organization_id uuid, p_account_id uuid, p_fields jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old public.mail_accounts%ROWTYPE; v_new public.mail_accounts%ROWTYPE; v_addr text; v_kind text; v_owner uuid; v_local text; k text;
BEGIN
 IF NOT public.can_mail(p_organization_id, 'mail.settings.manage') THEN RAISE EXCEPTION 'Mail settings access denied' USING ERRCODE='42501'; END IF;
 PERFORM public.mail_require_reason(p_reason);
 FOR k IN SELECT jsonb_object_keys(coalesce(p_fields, '{}'::jsonb)) LOOP
  IF k NOT IN ('address','display_name','kind','owner_user_id') THEN RAISE EXCEPTION 'Unknown mailbox field: %', k USING ERRCODE='22023'; END IF;
 END LOOP;
 IF p_account_id IS NOT NULL THEN
  SELECT * INTO old FROM public.mail_accounts WHERE id = p_account_id AND organization_id = p_organization_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Mailbox not found' USING ERRCODE='42501'; END IF;
  IF old.status = 'archived' THEN RAISE EXCEPTION 'This mailbox is archived' USING ERRCODE='22023'; END IF;
 END IF;
 v_addr := lower(btrim(coalesce(p_fields->>'address', old.address)));
 IF v_addr IS NULL OR v_addr !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Enter a valid email address' USING ERRCODE='22023'; END IF;
 v_kind := coalesce(p_fields->>'kind', old.kind, 'shared');
 IF v_kind NOT IN ('shared','personal') THEN RAISE EXCEPTION 'A mailbox is shared or personal' USING ERRCODE='22023'; END IF;
 v_owner := CASE WHEN p_fields ? 'owner_user_id' THEN nullif(p_fields->>'owner_user_id','')::uuid ELSE old.owner_user_id END;
 IF v_kind = 'personal' AND v_owner IS NULL THEN RAISE EXCEPTION 'Choose who owns this personal mailbox' USING ERRCODE='22023'; END IF;
 IF v_owner IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.organization_id = p_organization_id AND m.user_id = v_owner AND m.membership_status = 'active') THEN
  RAISE EXCEPTION 'The owner must be an active staff member' USING ERRCODE='22023';
 END IF;
 IF EXISTS (SELECT 1 FROM public.mail_accounts a WHERE a.organization_id = p_organization_id AND a.address = v_addr AND a.status <> 'archived' AND a.id IS DISTINCT FROM p_account_id) THEN
  RAISE EXCEPTION 'That address is already set up' USING ERRCODE='23505';
 END IF;
 IF p_account_id IS NULL THEN
  v_local := left(regexp_replace(split_part(v_addr, '@', 1), '[^a-z0-9.-]+', '-', 'g'), 30);
  v_local := regexp_replace(v_local, '^[^a-z0-9]+', '', 'g');
  IF v_local = '' THEN v_local := 'box'; END IF;
  v_local := v_local || '-' || substr(md5(gen_random_uuid()::text), 1, 8);
  INSERT INTO public.mail_accounts(organization_id, address, display_name, kind, owner_user_id, forward_local, status, created_by, updated_by)
  VALUES (p_organization_id, v_addr, nullif(btrim(p_fields->>'display_name'), ''), v_kind, CASE WHEN v_kind = 'personal' THEN v_owner END, v_local, 'active', auth.uid(), auth.uid())
  RETURNING * INTO v_new;
 ELSE
  UPDATE public.mail_accounts SET address = v_addr, display_name = CASE WHEN p_fields ? 'display_name' THEN nullif(btrim(p_fields->>'display_name'), '') ELSE display_name END,
   kind = v_kind, owner_user_id = CASE WHEN v_kind = 'personal' THEN v_owner END, updated_by = auth.uid(), updated_at = now()
  WHERE id = p_account_id RETURNING * INTO v_new;
 END IF;
 PERFORM public.mail_audit(p_organization_id, CASE WHEN p_account_id IS NULL THEN 'mail.account_added' ELSE 'mail.account_changed' END, 'mail_account', v_new.id,
  CASE WHEN p_account_id IS NULL THEN NULL ELSE to_jsonb(old) END, to_jsonb(v_new), jsonb_build_object('reason', p_reason));
 RETURN public.mail_account_json(v_new, (public.mail_settings_row(p_organization_id)).inbound_domain, true);
END $$;

CREATE OR REPLACE FUNCTION public.set_mail_account_status(p_organization_id uuid, p_account_id uuid, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old public.mail_accounts%ROWTYPE; v_new public.mail_accounts%ROWTYPE;
BEGIN
 IF NOT public.can_mail(p_organization_id, 'mail.settings.manage') THEN RAISE EXCEPTION 'Mail settings access denied' USING ERRCODE='42501'; END IF;
 PERFORM public.mail_require_reason(p_reason);
 IF p_status NOT IN ('active','paused','archived') THEN RAISE EXCEPTION 'Status must be active, paused or archived' USING ERRCODE='22023'; END IF;
 SELECT * INTO old FROM public.mail_accounts WHERE id = p_account_id AND organization_id = p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Mailbox not found' USING ERRCODE='42501'; END IF;
 IF old.status = 'archived' THEN RAISE EXCEPTION 'An archived mailbox stays archived; add it again if needed' USING ERRCODE='22023'; END IF;
 UPDATE public.mail_accounts SET status = p_status, updated_by = auth.uid(), updated_at = now() WHERE id = p_account_id RETURNING * INTO v_new;
 PERFORM public.mail_audit(p_organization_id, 'mail.account_' || p_status, 'mail_account', p_account_id, to_jsonb(old), to_jsonb(v_new), jsonb_build_object('reason', p_reason));
 RETURN public.mail_account_json(v_new, (public.mail_settings_row(p_organization_id)).inbound_domain, true);
END $$;

CREATE OR REPLACE FUNCTION public.save_mail_client_domain(p_organization_id uuid, p_client_organization_id uuid, p_domain text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_domain text; v_id uuid; r record; n integer := 0; s public.mail_settings%ROWTYPE;
BEGIN
 IF NOT public.can_mail(p_organization_id, 'mail.settings.manage') THEN RAISE EXCEPTION 'Mail settings access denied' USING ERRCODE='42501'; END IF;
 PERFORM public.mail_require_reason(p_reason);
 v_domain := lower(btrim(regexp_replace(coalesce(p_domain,''), '^.*@', '')));
 IF v_domain !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' THEN RAISE EXCEPTION 'Enter a domain such as yalelo.com' USING ERRCODE='22023'; END IF;
 s := public.mail_settings_row(p_organization_id);
 IF v_domain = ANY (s.public_domains) THEN RAISE EXCEPTION '% is a public email service; link those senders by hand instead', v_domain USING ERRCODE='22023'; END IF;
 IF v_domain = s.inbound_domain OR EXISTS (SELECT 1 FROM public.mail_accounts a WHERE a.organization_id = p_organization_id AND public.mail_domain_of(a.address) = v_domain) THEN
  RAISE EXCEPTION '% is one of STGL''s own domains', v_domain USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_client_organization_id AND o.organization_type = 'client') THEN RAISE EXCEPTION 'Choose a client' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM public.mail_client_domains d WHERE d.organization_id = p_organization_id AND d.domain = v_domain AND d.status = 'active') THEN
  RAISE EXCEPTION '% is already linked to a client' , v_domain USING ERRCODE='23505';
 END IF;
 INSERT INTO public.mail_client_domains(organization_id, client_organization_id, domain, created_by) VALUES (p_organization_id, p_client_organization_id, v_domain, auth.uid()) RETURNING id INTO v_id;
 -- Link conversations that already arrived from this domain (unverified, like any automatic link).
 FOR r IN SELECT t.id FROM public.mail_threads t WHERE t.organization_id = p_organization_id AND t.merged_into_thread_id IS NULL
   AND EXISTS (SELECT 1 FROM unnest(t.participants) x WHERE public.mail_domain_of(x) = v_domain) LOOP
  IF public.mail_put_link(p_organization_id, r.id, 'client', p_client_organization_id, 'domain', 'linked', NULL, 'Address at the client''s domain', false) IS NOT NULL THEN n := n + 1; END IF;
 END LOOP;
 PERFORM public.mail_audit(p_organization_id, 'mail.client_domain_added', 'mail_client_domain', v_id, NULL,
  jsonb_build_object('domain', v_domain, 'client_organization_id', p_client_organization_id), jsonb_build_object('reason', p_reason, 'linked_existing', n));
 RETURN jsonb_build_object('id', v_id, 'domain', v_domain, 'linked_existing', n);
END $$;

CREATE OR REPLACE FUNCTION public.archive_mail_client_domain(p_organization_id uuid, p_domain_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old public.mail_client_domains%ROWTYPE;
BEGIN
 IF NOT public.can_mail(p_organization_id, 'mail.settings.manage') THEN RAISE EXCEPTION 'Mail settings access denied' USING ERRCODE='42501'; END IF;
 PERFORM public.mail_require_reason(p_reason);
 SELECT * INTO old FROM public.mail_client_domains WHERE id = p_domain_id AND organization_id = p_organization_id AND status = 'active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Domain not found' USING ERRCODE='42501'; END IF;
 UPDATE public.mail_client_domains SET status = 'archived', archived_by = auth.uid(), archived_at = now() WHERE id = p_domain_id;
 PERFORM public.mail_audit(p_organization_id, 'mail.client_domain_archived', 'mail_client_domain', p_domain_id, to_jsonb(old), NULL, jsonb_build_object('reason', p_reason));
 RETURN jsonb_build_object('id', p_domain_id, 'status', 'archived');
END $$;

-- ---------------------------------------------------------------------------------------------
-- Reading conversations
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mail_links_json(p_thread_id uuid, p_include_suggested boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'entity_type', l.entity_type, 'entity_id', l.entity_id, 'source', l.source, 'status', l.status,
  'confidence', l.confidence, 'reason', l.reason, 'verified', l.verified_at IS NOT NULL, 'verified_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = l.verified_by),
  'created_at', l.created_at) || coalesce(public.mail_entity_label(l.entity_type, l.entity_id), '{}'::jsonb) ORDER BY l.status, l.entity_type, l.created_at), '[]'::jsonb)
 FROM public.mail_links l WHERE l.thread_id = ANY (public.mail_thread_family(p_thread_id)) AND (l.status = 'linked' OR (p_include_suggested AND l.status = 'suggested'));
$$;

-- p_filters: box (all|mine|private|unmatched), account_id, status, category, urgency, client_id,
-- entity_type + entity_id, assigned (me|<uuid>), unlinked (bool), has_attachment (bool), search (text).
CREATE OR REPLACE FUNCTION public.list_mail_threads(p_organization_id uuid, p_filters jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_q tsquery; out jsonb;
BEGIN
 IF NOT (public.can_mail(p_organization_id, 'mail.view') OR public.can_mail(p_organization_id, 'mail.view.linked') OR public.can_mail(p_organization_id, 'mail.view.private')
         OR public.can_mail(p_organization_id, 'mail.settings.manage') OR EXISTS (SELECT 1 FROM public.mail_accounts a WHERE a.organization_id = p_organization_id AND a.owner_user_id = auth.uid())) THEN
  RAISE EXCEPTION 'Mail access denied' USING ERRCODE='42501';
 END IF;
 IF nullif(btrim(f->>'search'), '') IS NOT NULL THEN v_q := websearch_to_tsquery('simple', left(f->>'search', 300)); END IF;
 WITH base AS (
  SELECT t.* FROM public.mail_threads t
  WHERE t.organization_id = p_organization_id AND t.merged_into_thread_id IS NULL
   AND (f->>'status' IS NULL OR t.status = f->>'status')
   AND (f->>'category' IS NULL OR t.ai_category = f->>'category')
   AND (f->>'urgency' IS NULL OR t.ai_urgency = f->>'urgency')
   AND (f->>'assigned' IS NULL OR t.assignee_user_id = CASE WHEN f->>'assigned' = 'me' THEN auth.uid() ELSE (f->>'assigned')::uuid END)
   AND (coalesce(f->>'box','all') <> 'private' OR t.is_private)
   AND (f->>'account_id' IS NULL OR EXISTS (SELECT 1 FROM public.mail_messages m JOIN public.mail_message_mailboxes mb ON mb.message_id = m.id WHERE m.thread_id = ANY (public.mail_thread_family(t.id)) AND mb.account_id = (f->>'account_id')::uuid))
   AND (coalesce(f->>'box','all') <> 'mine' OR EXISTS (SELECT 1 FROM public.mail_messages m JOIN public.mail_message_mailboxes mb ON mb.message_id = m.id JOIN public.mail_accounts a ON a.id = mb.account_id WHERE m.thread_id = ANY (public.mail_thread_family(t.id)) AND a.owner_user_id = auth.uid()) OR t.assignee_user_id = auth.uid())
   AND (coalesce(f->>'box','all') <> 'unmatched' OR NOT EXISTS (SELECT 1 FROM public.mail_messages m JOIN public.mail_message_mailboxes mb ON mb.message_id = m.id WHERE m.thread_id = ANY (public.mail_thread_family(t.id))))
   AND (f->>'client_id' IS NULL OR EXISTS (SELECT 1 FROM public.mail_links l WHERE l.thread_id = ANY (public.mail_thread_family(t.id)) AND l.status = 'linked' AND l.entity_type = 'client' AND l.entity_id = (f->>'client_id')::uuid))
   AND (f->>'entity_id' IS NULL OR EXISTS (SELECT 1 FROM public.mail_links l WHERE l.thread_id = ANY (public.mail_thread_family(t.id)) AND l.status = 'linked' AND l.entity_type = f->>'entity_type' AND l.entity_id = (f->>'entity_id')::uuid))
   AND (coalesce((f->>'unlinked')::boolean, false) = false OR NOT EXISTS (SELECT 1 FROM public.mail_links l WHERE l.thread_id = ANY (public.mail_thread_family(t.id)) AND l.status = 'linked'))
   AND (coalesce((f->>'has_attachment')::boolean, false) = false OR EXISTS (SELECT 1 FROM public.mail_messages m JOIN public.mail_attachments a ON a.message_id = m.id WHERE m.thread_id = ANY (public.mail_thread_family(t.id))))
   AND (v_q IS NULL OR EXISTS (SELECT 1 FROM public.mail_messages m WHERE m.thread_id = ANY (public.mail_thread_family(t.id)) AND m.search @@ v_q))
   AND public.mail_can_view(t.id)
  ORDER BY t.last_message_at DESC NULLS LAST
  LIMIT v_limit OFFSET greatest(coalesce(p_offset, 0), 0)
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id', b.id, 'subject', b.subject, 'participants', to_jsonb(b.participants), 'last_message_at', b.last_message_at, 'message_count', b.message_count,
   'status', b.status, 'assignee_user_id', b.assignee_user_id, 'assignee_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = b.assignee_user_id),
   'is_private', b.is_private, 'ai_category', b.ai_category, 'ai_urgency', b.ai_urgency, 'ai_summary', b.ai_summary, 'ai_flags', b.ai_flags,
   'last_inbound_at', b.last_inbound_at, 'last_outbound_at', b.last_outbound_at,
   'snippet', (SELECT m.snippet FROM public.mail_messages m WHERE m.thread_id = ANY (public.mail_thread_family(b.id)) ORDER BY coalesce(m.sent_at, m.received_at) DESC LIMIT 1),
   'last_from', (SELECT coalesce(m.from_name, m.from_address) FROM public.mail_messages m WHERE m.thread_id = ANY (public.mail_thread_family(b.id)) ORDER BY coalesce(m.sent_at, m.received_at) DESC LIMIT 1),
   'has_attachment', EXISTS (SELECT 1 FROM public.mail_messages m JOIN public.mail_attachments a ON a.message_id = m.id WHERE m.thread_id = ANY (public.mail_thread_family(b.id))),
   'unread', NOT EXISTS (SELECT 1 FROM public.mail_thread_reads r WHERE r.user_id = auth.uid() AND r.thread_id = b.id AND r.last_read_at >= b.last_message_at),
   'links', public.mail_links_json(b.id, false),
   'suggestions', (SELECT count(*) FROM public.mail_links l WHERE l.thread_id = ANY (public.mail_thread_family(b.id)) AND l.status = 'suggested'),
   'unverified', (SELECT count(*) FROM public.mail_links l WHERE l.thread_id = ANY (public.mail_thread_family(b.id)) AND l.status = 'linked' AND l.verified_at IS NULL)
  ) ORDER BY b.last_message_at DESC NULLS LAST), '[]'::jsonb) INTO out FROM base b;
 RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.get_mail_thread(p_organization_id uuid, p_thread_id uuid, p_mark_read boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.mail_threads%ROWTYPE; fam uuid[]; v_last_read timestamptz; v_can_private boolean;
BEGIN
 t := public.mail_visible_thread(p_organization_id, p_thread_id);
 fam := public.mail_thread_family(t.id);
 SELECT last_read_at INTO v_last_read FROM public.mail_thread_reads WHERE user_id = auth.uid() AND thread_id = t.id;
 v_can_private := public.can_mail(p_organization_id, 'mail.view.private') OR EXISTS (SELECT 1 FROM public.mail_messages m JOIN public.mail_message_mailboxes mb ON mb.message_id = m.id
   JOIN public.mail_accounts a ON a.id = mb.account_id WHERE m.thread_id = ANY (fam) AND a.kind = 'personal' AND a.owner_user_id = auth.uid()) OR t.private_marked_by = auth.uid();
 IF p_mark_read THEN
  INSERT INTO public.mail_thread_reads(user_id, thread_id, last_read_at) VALUES (auth.uid(), t.id, now())
  ON CONFLICT (user_id, thread_id) DO UPDATE SET last_read_at = now();
 END IF;
 RETURN jsonb_build_object(
  'thread', to_jsonb(t) || jsonb_build_object('assignee_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = t.assignee_user_id),
     'private_marked_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = t.private_marked_by)),
  'last_read_at', v_last_read,
  'messages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'message_id', m.message_id, 'from_address', m.from_address, 'from_name', m.from_name,
     'to', m.to_addresses, 'cc', m.cc_addresses, 'bcc', m.bcc_addresses, 'reply_to', m.reply_to, 'subject', m.subject, 'sent_at', m.sent_at, 'received_at', m.received_at,
     'direction', m.direction, 'text_body', m.text_body, 'html_body', m.html_body, 'clean_text', m.clean_text, 'is_auto', m.is_auto, 'is_bulk', m.is_bulk,
     'has_raw', m.raw_storage_path IS NOT NULL, 'raw_path', m.raw_storage_path, 'merged_from', CASE WHEN m.thread_id <> t.id THEN m.thread_id END,
     'mailboxes', coalesce((SELECT jsonb_agg(jsonb_build_object('address', a.address, 'kind', a.kind, 'received_as', mb.received_as)) FROM public.mail_message_mailboxes mb JOIN public.mail_accounts a ON a.id = mb.account_id WHERE mb.message_id = m.id), '[]'::jsonb),
     'attachments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'filename', x.filename, 'content_type', x.content_type, 'size_bytes', x.size_bytes, 'status', x.status, 'storage_path', x.storage_path, 'content_id', x.content_id, 'disposition', x.disposition) ORDER BY x.created_at) FROM public.mail_attachments x WHERE x.message_id = m.id), '[]'::jsonb)
    ) ORDER BY coalesce(m.sent_at, m.received_at)) FROM public.mail_messages m WHERE m.thread_id = ANY (fam)), '[]'::jsonb),
  'links', public.mail_links_json(t.id, true),
  'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'mentions', n.mentions, 'author_user_id', n.author_user_id,
     'author_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = n.author_user_id), 'created_at', n.created_at, 'edited', n.supersedes_note_id IS NOT NULL) ORDER BY n.created_at)
    FROM public.mail_notes n WHERE n.thread_id = ANY (fam) AND NOT EXISTS (SELECT 1 FROM public.mail_notes n2 WHERE n2.supersedes_note_id = n.id)), '[]'::jsonb),
  'merged', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'subject', c.subject)) FROM public.mail_threads c WHERE c.merged_into_thread_id = t.id), '[]'::jsonb),
  'can', jsonb_build_object('link', public.can_mail(p_organization_id, 'mail.link'), 'note', public.can_mail(p_organization_id, 'mail.note'), 'private', v_can_private),
  'permissions', public.get_my_mail_permissions(p_organization_id));
END $$;

-- Conversations linked to one record (Client 360, ticket, job, quote/invoice "Emails" tabs).
CREATE OR REPLACE FUNCTION public.list_entity_mail(p_organization_id uuid, p_entity_type text, p_entity_id uuid, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.list_mail_threads(p_organization_id, CASE WHEN p_entity_type = 'client' THEN jsonb_build_object('client_id', p_entity_id)
   ELSE jsonb_build_object('entity_type', p_entity_type, 'entity_id', p_entity_id) END, p_limit, 0);
$$;

-- Records an @mention can point at.
CREATE OR REPLACE FUNCTION public.mail_mention_targets(p_organization_id uuid, p_query text, p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE q text := '%' || lower(btrim(coalesce(p_query, ''))) || '%'; v_all boolean; v_docs boolean; n integer := least(greatest(coalesce(p_limit, 20), 1), 50);
BEGIN
 IF NOT (public.can_mail(p_organization_id, 'mail.note') OR public.can_mail(p_organization_id, 'mail.link')) THEN RAISE EXCEPTION 'Mail access denied' USING ERRCODE='42501'; END IF;
 v_all := public.can_mail(p_organization_id, 'mail.view') OR public.can_mail(p_organization_id, 'mail.link');
 v_docs := public.is_active_user() AND (public.is_platform_admin() OR public.has_org_permission(p_organization_id, 'finance.documents.view'));
 RETURN coalesce((SELECT jsonb_agg(x) FROM (
  (SELECT jsonb_build_object('type','staff','id', p.id, 'label', p.full_name, 'detail', p.email) x FROM public.organization_members m JOIN public.profiles p ON p.id = m.user_id
    WHERE m.organization_id = p_organization_id AND m.membership_status = 'active' AND p.status = 'active' AND lower(coalesce(p.full_name,'') || ' ' || coalesce(p.email,'')) LIKE q ORDER BY p.full_name LIMIT n)
  UNION ALL
  (SELECT jsonb_build_object('type','client','id', o.id, 'label', o.name, 'detail', o.slug) FROM public.organizations o
    WHERE o.organization_type = 'client' AND o.status = 'active' AND lower(o.name || ' ' || o.slug) LIKE q ORDER BY o.name LIMIT n)
  UNION ALL
  (SELECT jsonb_build_object('type','job','id', j.id, 'label', j.reference, 'detail', o.name) FROM public.jobs j JOIN public.organizations o ON o.id = j.organization_id
    WHERE (v_all OR j.assigned_technician_id = auth.uid()) AND lower(j.reference || ' ' || o.name) LIKE q ORDER BY j.created_at DESC LIMIT n)
  UNION ALL
  (SELECT jsonb_build_object('type','breakdown','id', b.id, 'label', b.reference, 'detail', o.name) FROM public.breakdowns b JOIN public.organizations o ON o.id = b.organization_id
    WHERE (v_all OR EXISTS (SELECT 1 FROM public.jobs j WHERE j.breakdown_id = b.id AND j.assigned_technician_id = auth.uid())) AND lower(b.reference || ' ' || o.name) LIKE q ORDER BY b.reported_at DESC LIMIT n)
  UNION ALL
  (SELECT jsonb_build_object('type','sales_document','id', d.id, 'label', d.number, 'detail', d.client_name) FROM public.sales_documents d
    WHERE v_docs AND d.organization_id = p_organization_id AND d.number IS NOT NULL AND lower(d.number || ' ' || d.client_name) LIKE q ORDER BY d.created_at DESC LIMIT n)
 ) s), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Acting on conversations
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mail_link(p_organization_id uuid, p_thread_id uuid, p_entity_type text, p_entity_id uuid, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.mail_threads%ROWTYPE; v_id uuid;
BEGIN
 IF NOT public.can_mail(p_organization_id, 'mail.link') THEN RAISE EXCEPTION 'Only people who can link email may do this' USING ERRCODE='42501'; END IF;
 t := public.mail_visible_thread(p_organization_id, p_thread_id);
 IF p_entity_type NOT IN ('client','location','equipment','breakdown','job','sales_document') THEN RAISE EXCEPTION 'Unknown record type' USING ERRCODE='22023'; END IF;
 IF p_entity_type = 'sales_document' AND NOT EXISTS (SELECT 1 FROM public.sales_documents d WHERE d.id = p_entity_id AND d.organization_id = p_organization_id) THEN RAISE EXCEPTION 'Document not found' USING ERRCODE='22023'; END IF;
 v_id := public.mail_put_link(p_organization_id, t.id, p_entity_type, p_entity_id, 'manual', 'linked', NULL, nullif(btrim(p_reason), ''), true);
 IF v_id IS NULL THEN RAISE EXCEPTION 'That record was not found' USING ERRCODE='22023'; END IF;
 PERFORM public.mail_audit(p_organization_id, 'mail.linked', 'mail_thread', t.id, NULL, jsonb_build_object('entity_type', p_entity_type, 'entity_id', p_entity_id, 'link_id', v_id), jsonb_build_object('reason', p_reason));
 RETURN public.mail_links_json(t.id, true);
END $$;

-- confirm (suggestion → link), dismiss (suggestion), verify (automatic link), remove (link).
CREATE OR REPLACE FUNCTION public.mail_decide_link(p_organization_id uuid, p_link_id uuid, p_decision text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE l public.mail_links%ROWTYPE; v_new public.mail_links%ROWTYPE;
BEGIN
 IF NOT public.can_mail(p_organization_id, 'mail.link') THEN RAISE EXCEPTION 'Only people who can link email may do this' USING ERRCODE='42501'; END IF;
 SELECT * INTO l FROM public.mail_links WHERE id = p_link_id AND organization_id = p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Link not found' USING ERRCODE='42501'; END IF;
 PERFORM public.mail_visible_thread(p_organization_id, l.thread_id);
 IF p_decision = 'confirm' AND l.status = 'suggested' THEN
  UPDATE public.mail_links SET status = 'linked', decided_by = auth.uid(), decided_at = now(), verified_by = auth.uid(), verified_at = now() WHERE id = l.id RETURNING * INTO v_new;
 ELSIF p_decision = 'dismiss' AND l.status = 'suggested' THEN
  UPDATE public.mail_links SET status = 'dismissed', decided_by = auth.uid(), decided_at = now() WHERE id = l.id RETURNING * INTO v_new;
 ELSIF p_decision = 'verify' AND l.status = 'linked' THEN
  UPDATE public.mail_links SET verified_by = auth.uid(), verified_at = now() WHERE id = l.id RETURNING * INTO v_new;
 ELSIF p_decision = 'remove' AND l.status = 'linked' THEN
  PERFORM public.mail_require_reason(p_reason);
  UPDATE public.mail_links SET status = 'removed', decided_by = auth.uid(), decided_at = now() WHERE id = l.id RETURNING * INTO v_new;
 ELSE
  RAISE EXCEPTION 'That can''t be done to a % link', l.status USING ERRCODE='22023';
 END IF;
 PERFORM public.mail_audit(p_organization_id, 'mail.link_' || p_decision, 'mail_link', l.id, to_jsonb(l), to_jsonb(v_new), jsonb_build_object('reason', p_reason));
 RETURN public.mail_links_json(public.mail_thread_root(l.thread_id), true);
END $$;

-- p_mentions: [{type: staff|client|location|equipment|breakdown|job|sales_document, id}]
CREATE OR REPLACE FUNCTION public.mail_add_note(p_organization_id uuid, p_thread_id uuid, p_body text, p_mentions jsonb DEFAULT '[]'::jsonb, p_supersedes_note_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.mail_threads%ROWTYPE; v_id uuid; m jsonb; v_type text; v_mid uuid; v_link boolean; v_author text; v_old public.mail_notes%ROWTYPE; v_clean jsonb := '[]'::jsonb;
BEGIN
 IF NOT public.can_mail(p_organization_id, 'mail.note') THEN RAISE EXCEPTION 'Notes access denied' USING ERRCODE='42501'; END IF;
 t := public.mail_visible_thread(p_organization_id, p_thread_id);
 IF p_body IS NULL OR length(btrim(p_body)) = 0 THEN RAISE EXCEPTION 'Write a note first' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(coalesce(p_mentions, '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(p_mentions, '[]'::jsonb)) > 20 THEN RAISE EXCEPTION 'Up to 20 mentions per note' USING ERRCODE='22023'; END IF;
 IF p_supersedes_note_id IS NOT NULL THEN
  SELECT * INTO v_old FROM public.mail_notes WHERE id = p_supersedes_note_id AND thread_id = ANY (public.mail_thread_family(t.id));
  IF NOT FOUND OR v_old.author_user_id <> auth.uid() THEN RAISE EXCEPTION 'You can only edit your own notes' USING ERRCODE='42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.mail_notes WHERE supersedes_note_id = p_supersedes_note_id) THEN RAISE EXCEPTION 'That note was already edited' USING ERRCODE='22023'; END IF;
 END IF;
 FOR m IN SELECT * FROM jsonb_array_elements(coalesce(p_mentions, '[]'::jsonb)) LOOP
  v_type := m->>'type'; v_mid := (m->>'id')::uuid;
  IF v_type NOT IN ('staff','client','location','equipment','breakdown','job','sales_document') THEN RAISE EXCEPTION 'Unknown mention type %', v_type USING ERRCODE='22023'; END IF;
  v_clean := v_clean || jsonb_build_array(jsonb_build_object('type', v_type, 'id', v_mid));
 END LOOP;
 INSERT INTO public.mail_notes(organization_id, thread_id, author_user_id, body, mentions, supersedes_note_id)
 VALUES (p_organization_id, t.id, auth.uid(), btrim(p_body), v_clean, p_supersedes_note_id) RETURNING id INTO v_id;
 v_link := public.can_mail(p_organization_id, 'mail.link');
 SELECT full_name INTO v_author FROM public.profiles WHERE id = auth.uid();
 FOR m IN SELECT * FROM jsonb_array_elements(v_clean) LOOP
  v_type := m->>'type'; v_mid := (m->>'id')::uuid;
  IF v_type = 'staff' THEN
   -- Only people who can read the conversation are told about it; nothing leaks to anyone else.
   IF v_mid <> auth.uid() AND public.mail_user_can_view(v_mid, t.id) THEN
    PERFORM public.notify_user(v_mid, p_organization_id, 'mail.mention', coalesce(v_author, 'A colleague') || ' mentioned you on an email',
     left(coalesce(t.subject, '(no subject)'), 200), 'mail_thread', t.id, '/mail?thread=' || t.id::text);
   END IF;
  ELSIF NOT (v_type = 'sales_document' AND NOT (public.is_platform_admin() OR public.has_org_permission(p_organization_id, 'finance.documents.view'))) THEN
   -- People who can link create a link; others (e.g. technicians) leave a suggestion for someone who can.
   PERFORM public.mail_put_link(p_organization_id, t.id, v_type, v_mid, 'mention', CASE WHEN v_link THEN 'linked' ELSE 'suggested' END, NULL, 'Mentioned in a note', v_link);
  END IF;
 END LOOP;
 PERFORM public.mail_audit(p_organization_id, 'mail.note_added', 'mail_thread', t.id, NULL, jsonb_build_object('note_id', v_id, 'mentions', v_clean, 'supersedes', p_supersedes_note_id));
 RETURN public.get_mail_thread(p_organization_id, t.id, false);
END $$;

-- p_changes: {status, assignee_user_id}
CREATE OR REPLACE FUNCTION public.mail_update_thread(p_organization_id uuid, p_thread_id uuid, p_changes jsonb, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.mail_threads%ROWTYPE; v_new public.mail_threads%ROWTYPE; k text; v_assignee uuid;
BEGIN
 IF NOT public.can_mail(p_organization_id, 'mail.link') THEN RAISE EXCEPTION 'Only people who can manage email may do this' USING ERRCODE='42501'; END IF;
 t := public.mail_visible_thread(p_organization_id, p_thread_id);
 FOR k IN SELECT jsonb_object_keys(coalesce(p_changes, '{}'::jsonb)) LOOP
  IF k NOT IN ('status','assignee_user_id') THEN RAISE EXCEPTION 'Unknown change: %', k USING ERRCODE='22023'; END IF;
 END LOOP;
 IF p_changes ? 'status' AND p_changes->>'status' NOT IN ('open','waiting','done') THEN RAISE EXCEPTION 'Status must be open, waiting or done' USING ERRCODE='22023'; END IF;
 v_assignee := CASE WHEN p_changes ? 'assignee_user_id' THEN nullif(p_changes->>'assignee_user_id','')::uuid ELSE t.assignee_user_id END;
 IF v_assignee IS DISTINCT FROM t.assignee_user_id AND v_assignee IS NOT NULL AND NOT public.mail_user_can_view(v_assignee, t.id) THEN
  RAISE EXCEPTION 'That person cannot read this conversation' USING ERRCODE='22023';
 END IF;
 UPDATE public.mail_threads SET status = coalesce(p_changes->>'status', status), assignee_user_id = v_assignee, updated_at = now() WHERE id = t.id RETURNING * INTO v_new;
 IF v_assignee IS DISTINCT FROM t.assignee_user_id AND v_assignee IS NOT NULL AND v_assignee <> auth.uid() THEN
  PERFORM public.notify_user(v_assignee, p_organization_id, 'mail.assigned', 'An email conversation was assigned to you', left(coalesce(t.subject, '(no subject)'), 200), 'mail_thread', t.id, '/mail?thread=' || t.id::text);
 END IF;
 PERFORM public.mail_audit(p_organization_id, 'mail.thread_updated', 'mail_thread', t.id, jsonb_build_object('status', t.status, 'assignee_user_id', t.assignee_user_id),
  jsonb_build_object('status', v_new.status, 'assignee_user_id', v_new.assignee_user_id), jsonb_build_object('reason', p_reason));
 RETURN to_jsonb(v_new);
END $$;

CREATE OR REPLACE FUNCTION public.mail_set_private(p_organization_id uuid, p_thread_id uuid, p_private boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.mail_threads%ROWTYPE; v_new public.mail_threads%ROWTYPE; v_owner boolean;
BEGIN
 t := public.mail_visible_thread(p_organization_id, p_thread_id);
 PERFORM public.mail_require_reason(p_reason);
 v_owner := EXISTS (SELECT 1 FROM public.mail_messages m JOIN public.mail_message_mailboxes mb ON mb.message_id = m.id JOIN public.mail_accounts a ON a.id = mb.account_id
   WHERE m.thread_id = ANY (public.mail_thread_family(t.id)) AND a.kind = 'personal' AND a.owner_user_id = auth.uid());
 IF NOT (v_owner OR public.can_mail(p_organization_id, 'mail.view.private') OR (NOT p_private AND t.private_marked_by = auth.uid())) THEN
  RAISE EXCEPTION 'Only the owner of a mailbox in this conversation (or the Owner) can change its privacy' USING ERRCODE='42501';
 END IF;
 UPDATE public.mail_threads SET is_private = p_private, private_marked_by = CASE WHEN p_private THEN auth.uid() END, private_marked_at = CASE WHEN p_private THEN now() END, updated_at = now()
 WHERE id = t.id RETURNING * INTO v_new;
 PERFORM public.mail_audit(p_organization_id, CASE WHEN p_private THEN 'mail.marked_private' ELSE 'mail.marked_public' END, 'mail_thread', t.id,
  jsonb_build_object('is_private', t.is_private), jsonb_build_object('is_private', p_private), jsonb_build_object('reason', p_reason));
 RETURN to_jsonb(v_new);
END $$;

-- Merge keeps every message where it is; the merged conversation just points at the one it joined.
CREATE OR REPLACE FUNCTION public.mail_merge_threads(p_organization_id uuid, p_thread_id uuid, p_into_thread_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a public.mail_threads%ROWTYPE; b public.mail_threads%ROWTYPE;
BEGIN
 IF NOT public.can_mail(p_organization_id, 'mail.link') THEN RAISE EXCEPTION 'Only people who can manage email may do this' USING ERRCODE='42501'; END IF;
 PERFORM public.mail_require_reason(p_reason);
 a := public.mail_visible_thread(p_organization_id, p_thread_id);
 b := public.mail_visible_thread(p_organization_id, p_into_thread_id);
 IF a.id = b.id THEN RAISE EXCEPTION 'These are already one conversation' USING ERRCODE='22023'; END IF;
 IF a.is_private <> b.is_private THEN RAISE EXCEPTION 'Make both conversations private (or both public) before merging' USING ERRCODE='22023'; END IF;
 UPDATE public.mail_threads SET merged_into_thread_id = b.id, updated_at = now() WHERE id = a.id;
 UPDATE public.mail_threads SET first_message_at = least(b.first_message_at, a.first_message_at), last_message_at = greatest(b.last_message_at, a.last_message_at),
  message_count = b.message_count + a.message_count, participants = ARRAY(SELECT DISTINCT x FROM unnest(b.participants || a.participants) x ORDER BY 1), ai_pending = true, updated_at = now()
 WHERE id = b.id;
 PERFORM public.mail_audit(p_organization_id, 'mail.threads_merged', 'mail_thread', b.id, NULL, jsonb_build_object('merged', a.id), jsonb_build_object('reason', p_reason));
 RETURN jsonb_build_object('thread_id', b.id);
END $$;

CREATE OR REPLACE FUNCTION public.mail_unmerge_thread(p_organization_id uuid, p_thread_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.mail_threads%ROWTYPE; v_parent uuid;
BEGIN
 IF NOT public.can_mail(p_organization_id, 'mail.link') THEN RAISE EXCEPTION 'Only people who can manage email may do this' USING ERRCODE='42501'; END IF;
 PERFORM public.mail_require_reason(p_reason);
 SELECT * INTO c FROM public.mail_threads WHERE id = p_thread_id AND organization_id = p_organization_id AND merged_into_thread_id IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'That conversation is not merged' USING ERRCODE='22023'; END IF;
 v_parent := c.merged_into_thread_id;
 PERFORM public.mail_visible_thread(p_organization_id, v_parent);
 UPDATE public.mail_threads SET merged_into_thread_id = NULL, ai_pending = true, updated_at = now() WHERE id = c.id;
 -- Recount the conversation it left.
 UPDATE public.mail_threads p SET message_count = (SELECT count(*) FROM public.mail_messages m WHERE m.thread_id = ANY (public.mail_thread_family(p.id))),
  first_message_at = (SELECT min(coalesce(m.sent_at, m.received_at)) FROM public.mail_messages m WHERE m.thread_id = ANY (public.mail_thread_family(p.id))),
  last_message_at = (SELECT max(coalesce(m.sent_at, m.received_at)) FROM public.mail_messages m WHERE m.thread_id = ANY (public.mail_thread_family(p.id))), ai_pending = true, updated_at = now()
 WHERE p.id = public.mail_thread_root(v_parent);
 PERFORM public.mail_audit(p_organization_id, 'mail.thread_unmerged', 'mail_thread', c.id, jsonb_build_object('merged_into', v_parent), NULL, jsonb_build_object('reason', p_reason));
 RETURN jsonb_build_object('thread_id', c.id);
END $$;

-- "Summarise again": queue a conversation for the next AI pass.
CREATE OR REPLACE FUNCTION public.mail_request_ai(p_organization_id uuid, p_thread_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.mail_threads%ROWTYPE;
BEGIN
 t := public.mail_visible_thread(p_organization_id, p_thread_id);
 UPDATE public.mail_threads SET ai_pending = true, ai_error = NULL WHERE id = t.id;
 RETURN jsonb_build_object('thread_id', t.id, 'queued', true);
END $$;

-- Storage policy helper: may the caller read this object in the mail-files bucket?
CREATE OR REPLACE FUNCTION public.mail_can_read_object(p_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.mail_attachments a JOIN public.mail_messages m ON m.id = a.message_id WHERE a.storage_path = p_name AND public.mail_can_view(m.thread_id))
  OR EXISTS (SELECT 1 FROM public.mail_messages m WHERE m.raw_storage_path = p_name AND public.mail_can_view(m.thread_id));
$$;

-- ---------------------------------------------------------------------------------------------
-- Service role only: ingestion and the AI pass
-- ---------------------------------------------------------------------------------------------
-- p_message: {provider, provider_message_id, message_id, in_reply_to, references[], from{address,name}, to[], cc[], bcc[], reply_to[]
--   ({address,name}), subject, sent_at, received_at, text, html, clean_text, snippet, headers{}, is_auto, is_bulk, delivered_to[],
--   refs[], raw_storage_path, attachments[{filename, content_type, size, content_id, disposition, storage_path, status}]}
CREATE OR REPLACE FUNCTION public.mail_ingest_message(p_message jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid := public.stgl_organization_id(); s public.mail_settings%ROWTYPE; v_mid text; v_existing public.mail_messages%ROWTYPE;
 v_from text; v_to text[]; v_cc text[]; v_bcc text[]; v_parts text[]; v_delivered text[]; v_stgl text[]; v_dir text; v_thread uuid; v_msg uuid;
 v_when timestamptz; v_norm text; v_refs text[]; a public.mail_accounts%ROWTYPE; v_boxes jsonb := '[]'::jsonb; v_new_boxes integer := 0; v_as text; x jsonb;
BEGIN
 IF v_org IS NULL THEN RAISE EXCEPTION 'No STGL organization' USING ERRCODE='22023'; END IF;
 s := public.mail_settings_row(v_org);
 IF NOT s.enabled THEN RAISE EXCEPTION 'Mail capture is switched off' USING ERRCODE='22023'; END IF;
 v_mid := trim(both '<>' from btrim(coalesce(p_message->>'message_id', '')));
 IF v_mid = '' THEN v_mid := 'no-id-' || coalesce(p_message->>'provider', 'x') || '-' || coalesce(p_message->>'provider_message_id', gen_random_uuid()::text); END IF;
 v_from := lower(btrim(coalesce(p_message->'from'->>'address', '')));
 IF v_from = '' THEN RAISE EXCEPTION 'Message has no sender' USING ERRCODE='22023'; END IF;
 SELECT coalesce(array_agg(lower(btrim(e->>'address'))) FILTER (WHERE coalesce(e->>'address','') <> ''), '{}') INTO v_to FROM jsonb_array_elements(coalesce(p_message->'to', '[]'::jsonb)) e;
 SELECT coalesce(array_agg(lower(btrim(e->>'address'))) FILTER (WHERE coalesce(e->>'address','') <> ''), '{}') INTO v_cc FROM jsonb_array_elements(coalesce(p_message->'cc', '[]'::jsonb)) e;
 SELECT coalesce(array_agg(lower(btrim(e->>'address'))) FILTER (WHERE coalesce(e->>'address','') <> ''), '{}') INTO v_bcc FROM jsonb_array_elements(coalesce(p_message->'bcc', '[]'::jsonb)) e;
 SELECT coalesce(array_agg(lower(btrim(e))), '{}') INTO v_delivered FROM jsonb_array_elements_text(coalesce(p_message->'delivered_to', '[]'::jsonb)) e;
 SELECT coalesce(array_agg(DISTINCT upper(btrim(e))) FILTER (WHERE btrim(e) <> ''), '{}') INTO v_refs FROM (SELECT e FROM jsonb_array_elements_text(coalesce(p_message->'refs', '[]'::jsonb)) e LIMIT 50) z;

 -- Which STGL mailboxes received it: by their forwarding address (envelope), else by appearing in the headers.
 FOR a IN SELECT * FROM public.mail_accounts WHERE organization_id = v_org AND status = 'active'
   AND ((s.inbound_domain IS NOT NULL AND (forward_local || '@' || s.inbound_domain) = ANY (v_delivered || v_to || v_cc || v_bcc))) LOOP
  v_as := CASE WHEN a.address = v_from THEN 'from' WHEN a.address = ANY (v_to) THEN 'to' WHEN a.address = ANY (v_cc) THEN 'cc' ELSE 'bcc' END;
  v_boxes := v_boxes || jsonb_build_array(jsonb_build_object('id', a.id, 'as', v_as));
 END LOOP;
 SELECT coalesce(array_agg(address), '{}') INTO v_stgl FROM public.mail_accounts WHERE organization_id = v_org AND status <> 'archived';

 SELECT * INTO v_existing FROM public.mail_messages WHERE organization_id = v_org AND message_id = v_mid;
 IF FOUND THEN
  -- The same message reached another mailbox: record that delivery only.
  FOR x IN SELECT * FROM jsonb_array_elements(v_boxes) LOOP
   INSERT INTO public.mail_message_mailboxes(message_id, account_id, received_as, provider_message_id)
   VALUES (v_existing.id, (x->>'id')::uuid, x->>'as', p_message->>'provider_message_id') ON CONFLICT (message_id, account_id) DO NOTHING;
   IF FOUND THEN v_new_boxes := v_new_boxes + 1; UPDATE public.mail_accounts SET last_received_at = now() WHERE id = (x->>'id')::uuid; END IF;
  END LOOP;
  RETURN jsonb_build_object('thread_id', public.mail_thread_root(v_existing.thread_id), 'message_id', v_existing.id, 'duplicate', true, 'new_mailboxes', v_new_boxes);
 END IF;

 v_dir := CASE WHEN v_from = ANY (v_stgl) THEN 'outbound' ELSE 'inbound' END;
 v_when := coalesce(nullif(p_message->>'sent_at','')::timestamptz, nullif(p_message->>'received_at','')::timestamptz, now());
 -- Participants exclude our own receiving addresses.
 SELECT coalesce(array_agg(DISTINCT p ORDER BY p), '{}') INTO v_parts FROM unnest(ARRAY[v_from] || v_to || v_cc || v_bcc) p
 WHERE p <> '' AND (s.inbound_domain IS NULL OR public.mail_domain_of(p) <> s.inbound_domain);
 v_norm := public.mail_normalize_subject(p_message->>'subject');

 -- Threading: reply headers first, then same subject + shared participant inside the window.
 SELECT public.mail_thread_root(m.thread_id) INTO v_thread FROM public.mail_messages m
 WHERE m.organization_id = v_org AND m.message_id IN (SELECT trim(both '<>' from btrim(r)) FROM jsonb_array_elements_text(coalesce(p_message->'references', '[]'::jsonb) || coalesce(to_jsonb(p_message->>'in_reply_to'), '[]'::jsonb)) r WHERE r IS NOT NULL)
 ORDER BY m.received_at DESC LIMIT 1;
 -- Messages that quote one of ours as a reference (replies that arrived first) join too.
 IF v_thread IS NULL THEN
  SELECT public.mail_thread_root(m.thread_id) INTO v_thread FROM public.mail_messages m WHERE m.organization_id = v_org AND (v_mid = m.in_reply_to OR v_mid = ANY (m.references_ids)) LIMIT 1;
 END IF;
 IF v_thread IS NULL AND v_norm <> '' THEN
  SELECT t.id INTO v_thread FROM public.mail_threads t
  WHERE t.organization_id = v_org AND t.merged_into_thread_id IS NULL AND t.normalized_subject = v_norm
    AND t.last_message_at > v_when - make_interval(days => s.thread_window_days) AND t.participants && v_parts
  ORDER BY t.last_message_at DESC LIMIT 1;
 END IF;
 IF v_thread IS NULL THEN
  INSERT INTO public.mail_threads(organization_id, subject, normalized_subject, participants, first_message_at, last_message_at)
  VALUES (v_org, left(p_message->>'subject', 500), v_norm, v_parts, v_when, v_when) RETURNING id INTO v_thread;
 END IF;

 INSERT INTO public.mail_messages(organization_id, thread_id, provider, provider_message_id, message_id, in_reply_to, references_ids, from_address, from_name,
  to_addresses, cc_addresses, bcc_addresses, reply_to, subject, sent_at, received_at, direction, text_body, html_body, clean_text, snippet, headers, is_auto, is_bulk, raw_storage_path)
 VALUES (v_org, v_thread, coalesce(p_message->>'provider', 'resend'), p_message->>'provider_message_id', v_mid,
  nullif(trim(both '<>' from btrim(coalesce(p_message->>'in_reply_to',''))), ''),
  coalesce((SELECT array_agg(trim(both '<>' from btrim(r))) FROM jsonb_array_elements_text(coalesce(p_message->'references', '[]'::jsonb)) r), '{}'),
  v_from, nullif(btrim(p_message->'from'->>'name'), ''),
  coalesce(p_message->'to', '[]'::jsonb), coalesce(p_message->'cc', '[]'::jsonb), coalesce(p_message->'bcc', '[]'::jsonb), coalesce(p_message->'reply_to', '[]'::jsonb),
  left(p_message->>'subject', 998), nullif(p_message->>'sent_at','')::timestamptz, coalesce(nullif(p_message->>'received_at','')::timestamptz, now()), v_dir,
  p_message->>'text', p_message->>'html', p_message->>'clean_text', left(p_message->>'snippet', 300), coalesce(p_message->'headers', '{}'::jsonb),
  coalesce((p_message->>'is_auto')::boolean, false), coalesce((p_message->>'is_bulk')::boolean, false), p_message->>'raw_storage_path')
 RETURNING id INTO v_msg;

 FOR x IN SELECT * FROM jsonb_array_elements(v_boxes) LOOP
  INSERT INTO public.mail_message_mailboxes(message_id, account_id, received_as, provider_message_id) VALUES (v_msg, (x->>'id')::uuid, x->>'as', p_message->>'provider_message_id');
  UPDATE public.mail_accounts SET last_received_at = now() WHERE id = (x->>'id')::uuid;
 END LOOP;
 FOR x IN SELECT * FROM jsonb_array_elements(coalesce(p_message->'attachments', '[]'::jsonb)) LOOP
  INSERT INTO public.mail_attachments(organization_id, message_id, filename, content_type, size_bytes, content_id, disposition, storage_path, status)
  VALUES (v_org, v_msg, left(x->>'filename', 300), left(x->>'content_type', 200), nullif(x->>'size','')::bigint, x->>'content_id', x->>'disposition', x->>'storage_path',
   coalesce(x->>'status', CASE WHEN x->>'storage_path' IS NULL THEN 'failed' ELSE 'stored' END));
 END LOOP;

 UPDATE public.mail_threads t SET
  subject = coalesce(t.subject, left(p_message->>'subject', 500)),
  participants = ARRAY(SELECT DISTINCT p FROM unnest(t.participants || v_parts) p ORDER BY 1),
  first_message_at = least(coalesce(t.first_message_at, v_when), v_when), last_message_at = greatest(coalesce(t.last_message_at, v_when), v_when),
  last_inbound_at = CASE WHEN v_dir = 'inbound' THEN greatest(coalesce(t.last_inbound_at, v_when), v_when) ELSE t.last_inbound_at END,
  last_outbound_at = CASE WHEN v_dir = 'outbound' THEN greatest(coalesce(t.last_outbound_at, v_when), v_when) ELSE t.last_outbound_at END,
  message_count = t.message_count + 1,
  -- A new message from outside reopens the conversation; one from STGL leaves it waiting on the other side.
  status = CASE WHEN coalesce((p_message->>'is_auto')::boolean, false) OR coalesce((p_message->>'is_bulk')::boolean, false) THEN t.status
                WHEN v_dir = 'inbound' THEN 'open' WHEN t.status = 'open' THEN 'waiting' ELSE t.status END,
  ai_pending = true, updated_at = now()
 WHERE t.id = v_thread;
 PERFORM public.mail_auto_link(v_org, v_thread, v_refs);
 RETURN jsonb_build_object('thread_id', v_thread, 'message_id', v_msg, 'duplicate', false, 'direction', v_dir, 'mailboxes', jsonb_array_length(v_boxes));
END $$;

CREATE OR REPLACE FUNCTION public.mail_ai_month_usage(p_organization_id uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(sum(r.input_tokens + r.output_tokens), 0)::bigint FROM public.mail_ai_runs r WHERE r.organization_id = p_organization_id AND r.created_at >= date_trunc('month', now());
$$;

-- Conversations waiting for the AI pass, with what the model needs. Respects: assistant on, mail AI on,
-- the shared monthly limit (assistant + mail), and private conversations (skipped unless allowed).
CREATE OR REPLACE FUNCTION public.mail_ai_queue(p_limit integer DEFAULT 10, p_thread_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid := public.stgl_organization_id(); s public.mail_settings%ROWTYPE; v_ai jsonb; a public.assistant_settings%ROWTYPE; v_used bigint; v_n integer := least(greatest(coalesce(p_limit, 10), 1), 50);
BEGIN
 s := public.mail_settings_row(v_org);
 v_ai := public.mail_ai_settings(s.ai);
 a := public.effective_assistant_settings(v_org);
 v_used := public.assistant_month_usage(v_org) + public.mail_ai_month_usage(v_org);
 IF NOT s.enabled OR NOT (v_ai->>'enabled')::boolean OR NOT a.enabled THEN RETURN jsonb_build_object('settings', v_ai, 'items', '[]'::jsonb, 'reason', 'off'); END IF;
 IF a.monthly_token_limit > 0 AND v_used >= a.monthly_token_limit THEN RETURN jsonb_build_object('settings', v_ai, 'items', '[]'::jsonb, 'reason', 'limit'); END IF;
 RETURN jsonb_build_object('settings', v_ai, 'organization_id', v_org, 'monthly_token_limit', a.monthly_token_limit, 'month_usage', v_used, 'reason', null,
  'items', coalesce((SELECT jsonb_agg(public.mail_ai_context(t.id, (v_ai->>'max_messages')::int)) FROM (
    SELECT t.id FROM public.mail_threads t WHERE t.organization_id = v_org AND t.ai_pending AND t.merged_into_thread_id IS NULL
     AND (p_thread_id IS NULL OR t.id = public.mail_thread_root(p_thread_id))
     AND (NOT t.is_private OR (v_ai->>'include_private')::boolean) ORDER BY t.last_message_at DESC LIMIT v_n) t), '[]'::jsonb));
END $$;

-- What the AI sees for one conversation: recent cleaned messages and records it may link to.
CREATE OR REPLACE FUNCTION public.mail_ai_context(p_thread_id uuid, p_max_messages integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.mail_threads%ROWTYPE; fam uuid[]; v_clients uuid[];
BEGIN
 SELECT * INTO t FROM public.mail_threads WHERE id = p_thread_id;
 fam := public.mail_thread_family(t.id);
 -- Candidate clients: already linked, or whose name appears in the conversation, or at a participant's domain.
 SELECT coalesce(array_agg(DISTINCT c), '{}') INTO v_clients FROM (
  SELECT l.entity_id c FROM public.mail_links l WHERE l.thread_id = ANY (fam) AND l.entity_type = 'client' AND l.status IN ('linked','suggested')
  UNION SELECT o.id FROM public.organizations o WHERE o.organization_type = 'client' AND o.status = 'active' AND length(o.name) >= 3
    AND EXISTS (SELECT 1 FROM public.mail_messages m WHERE m.thread_id = ANY (fam) AND (strpos(lower(coalesce(m.subject,'') || ' ' || coalesce(m.clean_text, m.text_body, '')), lower(o.name)) > 0))
  UNION SELECT d.client_organization_id FROM public.mail_client_domains d WHERE d.status = 'active' AND d.domain IN (SELECT public.mail_domain_of(x) FROM unnest(t.participants) x)
 ) z;
 RETURN jsonb_build_object(
  'thread', jsonb_build_object('id', t.id, 'subject', t.subject, 'status', t.status, 'is_private', t.is_private, 'participants', to_jsonb(t.participants),
     'current', jsonb_build_object('category', t.ai_category, 'urgency', t.ai_urgency, 'summary', t.ai_summary)),
  'messages', coalesce((SELECT jsonb_agg(x ORDER BY x->>'at') FROM (SELECT jsonb_build_object('id', m.id, 'at', coalesce(m.sent_at, m.received_at), 'from', coalesce(m.from_name || ' <' || m.from_address || '>', m.from_address),
     'to', m.to_addresses, 'cc', m.cc_addresses, 'direction', m.direction, 'subject', m.subject, 'is_auto', m.is_auto, 'is_bulk', m.is_bulk,
     'text', left(coalesce(m.clean_text, m.text_body, ''), 6000),
     'attachments', (SELECT coalesce(jsonb_agg(a.filename), '[]'::jsonb) FROM public.mail_attachments a WHERE a.message_id = m.id)) x
    FROM public.mail_messages m WHERE m.thread_id = ANY (fam) ORDER BY coalesce(m.sent_at, m.received_at) DESC LIMIT greatest(coalesce(p_max_messages, 20), 1)) q), '[]'::jsonb),
  'links', public.mail_links_json(t.id, true),
  'candidates', jsonb_build_object(
    'clients', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name)) FROM public.organizations o WHERE o.id = ANY (v_clients)), '[]'::jsonb),
    'client_names', coalesce((SELECT jsonb_agg(o.name ORDER BY o.name) FROM (SELECT o.name FROM public.organizations o WHERE o.organization_type = 'client' AND o.status = 'active' ORDER BY o.name LIMIT 300) o), '[]'::jsonb),
    'locations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'client_id', l.organization_id)) FROM (SELECT * FROM public.locations l WHERE l.organization_id = ANY (v_clients) AND l.status = 'active' LIMIT 200) l), '[]'::jsonb),
    'equipment', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'name', e.equipment_name, 'serial', e.serial_number, 'location_id', e.location_id)) FROM (SELECT * FROM public.equipment e WHERE e.organization_id = ANY (v_clients) LIMIT 200) e), '[]'::jsonb),
    'breakdowns', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'location_id', b.location_id, 'equipment_id', b.equipment_id, 'fault', left(b.fault_description, 200), 'reported_at', b.reported_at))
      FROM (SELECT * FROM public.breakdowns b WHERE b.organization_id = ANY (v_clients) ORDER BY b.reported_at DESC LIMIT 50) b), '[]'::jsonb),
    'jobs', coalesce((SELECT jsonb_agg(jsonb_build_object('id', j.id, 'reference', j.reference, 'status', j.status, 'location_id', j.location_id, 'equipment_id', j.equipment_id, 'description', left(j.description, 200)))
      FROM (SELECT * FROM public.jobs j WHERE j.organization_id = ANY (v_clients) ORDER BY j.created_at DESC LIMIT 50) j), '[]'::jsonb),
    'documents', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'number', d.number, 'type', d.document_type, 'status', d.status))
      FROM (SELECT * FROM public.sales_documents d WHERE d.organization_id = t.organization_id AND d.client_organization_id = ANY (v_clients) AND d.number IS NOT NULL ORDER BY d.created_at DESC LIMIT 50) d), '[]'::jsonb)),
  'recent_threads', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'subject', o.subject, 'last_message_at', o.last_message_at)) FROM (
    SELECT o.id, o.subject, o.last_message_at FROM public.mail_threads o WHERE o.organization_id = t.organization_id AND o.id <> t.id AND o.merged_into_thread_id IS NULL
     AND o.is_private = t.is_private AND o.participants && t.participants AND o.last_message_at > coalesce(t.last_message_at, now()) - interval '60 days' ORDER BY o.last_message_at DESC LIMIT 10) o), '[]'::jsonb));
END $$;

-- Store one AI pass. Every id the model returns must be one of the candidates it was given;
-- anything else is dropped. Labels apply directly only when auto_labels is on; links are suggestions.
-- p_result: {category, urgency, summary, flags{auto_reply, newsletter, needs_reply, ...}, links[{type,id,confidence,reason}], merge_with, merge_reason}
-- p_run: {model, input_tokens, output_tokens}
CREATE OR REPLACE FUNCTION public.mail_ai_record(p_thread_id uuid, p_result jsonb, p_run jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.mail_threads%ROWTYPE; ctx jsonb; v_ai jsonb; l jsonb; v_ok boolean; v_added integer := 0; v_flags jsonb; v_merge uuid;
BEGIN
 SELECT * INTO t FROM public.mail_threads WHERE id = p_thread_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found' USING ERRCODE='22023'; END IF;
 v_ai := public.mail_ai_settings((public.mail_settings_row(t.organization_id)).ai);
 ctx := public.mail_ai_context(t.id, 1);
 IF p_result->>'category' IS NOT NULL AND p_result->>'category' NOT IN ('breakdown','quote_request','order','payment','complaint','supplier','internal','newsletter','spam','other') THEN
  RAISE EXCEPTION 'Unknown category %', p_result->>'category' USING ERRCODE='22023';
 END IF;
 IF p_result->>'urgency' IS NOT NULL AND p_result->>'urgency' NOT IN ('urgent','high','normal','low') THEN RAISE EXCEPTION 'Unknown urgency %', p_result->>'urgency' USING ERRCODE='22023'; END IF;
 v_flags := jsonb_strip_nulls(jsonb_build_object(
  'auto_reply', (p_result->'flags'->>'auto_reply')::boolean, 'newsletter', (p_result->'flags'->>'newsletter')::boolean,
  'needs_reply', (p_result->'flags'->>'needs_reply')::boolean, 'duplicate_of', NULL));
 IF NOT (v_ai->>'auto_labels')::boolean THEN
  v_flags := v_flags || jsonb_strip_nulls(jsonb_build_object('suggested_category', p_result->>'category', 'suggested_urgency', p_result->>'urgency'));
 END IF;
 -- Merge suggestion: only a recent conversation the model was shown.
 v_merge := nullif(p_result->>'merge_with','')::uuid;
 IF v_merge IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.mail_ai_context(t.id, 1)->'recent_threads') r WHERE (r->>'id')::uuid = v_merge) THEN
  v_flags := v_flags || jsonb_build_object('merge_with', v_merge, 'merge_reason', left(p_result->>'merge_reason', 300));
 END IF;
 UPDATE public.mail_threads SET
  ai_category = CASE WHEN (v_ai->>'sort')::boolean AND (v_ai->>'auto_labels')::boolean THEN coalesce(p_result->>'category', ai_category) ELSE ai_category END,
  ai_urgency = CASE WHEN (v_ai->>'sort')::boolean AND (v_ai->>'auto_labels')::boolean THEN coalesce(p_result->>'urgency', ai_urgency) ELSE ai_urgency END,
  ai_summary = CASE WHEN (v_ai->>'summaries')::boolean THEN coalesce(left(p_result->>'summary', 1200), ai_summary) ELSE ai_summary END,
  ai_flags = v_flags, ai_pending = false, ai_error = NULL, ai_updated_at = now()
 WHERE id = t.id;
 IF (v_ai->>'linking')::boolean THEN
  FOR l IN SELECT * FROM jsonb_array_elements(coalesce(p_result->'links', '[]'::jsonb)) LOOP
   v_ok := CASE l->>'type'
    WHEN 'client' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(ctx->'candidates'->'clients') c WHERE c->>'id' = l->>'id')
    WHEN 'location' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(ctx->'candidates'->'locations') c WHERE c->>'id' = l->>'id')
    WHEN 'equipment' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(ctx->'candidates'->'equipment') c WHERE c->>'id' = l->>'id')
    WHEN 'breakdown' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(ctx->'candidates'->'breakdowns') c WHERE c->>'id' = l->>'id')
    WHEN 'job' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(ctx->'candidates'->'jobs') c WHERE c->>'id' = l->>'id')
    WHEN 'sales_document' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(ctx->'candidates'->'documents') c WHERE c->>'id' = l->>'id')
    ELSE false END;
   IF v_ok AND public.mail_put_link(t.organization_id, t.id, l->>'type', (l->>'id')::uuid, 'ai', 'suggested',
        least(greatest(coalesce((l->>'confidence')::numeric, 0.5), 0), 1), left(l->>'reason', 300), false) IS NOT NULL THEN v_added := v_added + 1; END IF;
  END LOOP;
 END IF;
 INSERT INTO public.mail_ai_runs(organization_id, thread_id, model, input_tokens, output_tokens, ok, result)
 VALUES (t.organization_id, t.id, p_run->>'model', coalesce((p_run->>'input_tokens')::bigint, 0), coalesce((p_run->>'output_tokens')::bigint, 0), true,
  jsonb_build_object('category', p_result->>'category', 'urgency', p_result->>'urgency', 'suggested_links', v_added));
 RETURN jsonb_build_object('thread_id', t.id, 'suggested_links', v_added);
END $$;

CREATE OR REPLACE FUNCTION public.mail_ai_fail(p_thread_id uuid, p_error text, p_run jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.mail_threads%ROWTYPE;
BEGIN
 SELECT * INTO t FROM public.mail_threads WHERE id = p_thread_id;
 IF NOT FOUND THEN RETURN; END IF;
 -- Stop retrying this conversation until a new message arrives or someone asks again.
 UPDATE public.mail_threads SET ai_pending = false, ai_error = left(p_error, 500) WHERE id = t.id;
 INSERT INTO public.mail_ai_runs(organization_id, thread_id, model, input_tokens, output_tokens, ok, error)
 VALUES (t.organization_id, t.id, p_run->>'model', coalesce((p_run->>'input_tokens')::bigint, 0), coalesce((p_run->>'output_tokens')::bigint, 0), false, left(p_error, 500));
END $$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY[
  'public.get_my_mail_permissions(uuid)','public.get_mail_settings(uuid)','public.save_mail_settings(uuid,jsonb,text)',
  'public.save_mail_account(uuid,uuid,jsonb,text)','public.set_mail_account_status(uuid,uuid,text,text)',
  'public.save_mail_client_domain(uuid,uuid,text,text)','public.archive_mail_client_domain(uuid,uuid,text)',
  'public.list_mail_threads(uuid,jsonb,integer,integer)','public.get_mail_thread(uuid,uuid,boolean)','public.list_entity_mail(uuid,text,uuid,integer)',
  'public.mail_mention_targets(uuid,text,integer)','public.mail_link(uuid,uuid,text,uuid,text)','public.mail_decide_link(uuid,uuid,text,text)',
  'public.mail_add_note(uuid,uuid,text,jsonb,uuid)','public.mail_update_thread(uuid,uuid,jsonb,text)','public.mail_set_private(uuid,uuid,boolean,text)',
  'public.mail_merge_threads(uuid,uuid,uuid,text)','public.mail_unmerge_thread(uuid,uuid,text)','public.mail_request_ai(uuid,uuid)']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY[
  'public.can_mail(uuid,text)','public.mail_audit(uuid,text,text,uuid,jsonb,jsonb,jsonb)','public.mail_settings_row(uuid)',
  'public.mail_thread_family(uuid)','public.mail_thread_root(uuid)','public.mail_user_can_view(uuid,uuid)','public.mail_can_view(uuid)',
  'public.mail_visible_thread(uuid,uuid)','public.mail_entity_label(text,uuid)','public.mail_put_link(uuid,uuid,text,uuid,text,text,numeric,text,boolean)',
  'public.mail_auto_link(uuid,uuid,text[])','public.mail_account_json(public.mail_accounts,text,boolean)','public.mail_links_json(uuid,boolean)',
  'public.mail_ingest_message(jsonb)','public.mail_ai_month_usage(uuid)','public.mail_ai_queue(integer,uuid)','public.mail_ai_context(uuid,integer)',
  'public.mail_ai_record(uuid,jsonb,jsonb)','public.mail_ai_fail(uuid,text,jsonb)']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
 END LOOP;
 -- The storage policy runs as the signed-in user.
 REVOKE ALL ON FUNCTION public.mail_can_read_object(text) FROM PUBLIC, anon;
 GRANT EXECUTE ON FUNCTION public.mail_can_read_object(text) TO authenticated, service_role;
END $$;

-- ---------------------------------------------------------------------------------------------
-- Storage: private `mail-files` bucket for attachments and original messages. Create the bucket
-- (private) in the dashboard, then apply this policy. Only the server (service role) writes.
-- ---------------------------------------------------------------------------------------------
-- CREATE POLICY "mail files read" ON storage.objects FOR SELECT TO authenticated
--  USING (bucket_id = 'mail-files' AND public.mail_can_read_object(name));

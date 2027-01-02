-- 0024: support questions, guide feedback and support contact details (Help Centre, Part 2).
--
-- Approved by the owner on 2026-12-31: Owner, Admin and Super Admin answer; at most 5 open questions and
-- 10 new ones a day per person; deleting an account wipes that person's question text, name and email.
-- Threat table and evidence: docs/backend-implementation/16-help-and-support.md.
--
--  * A question is readable by the person who asked and by people who answer support. Not by the asker's
--    colleagues, manager or company administrator, so nothing about it goes into audit_logs, which company
--    administrators can read. Notifications carry the reference only, never the text.
--  * Who is asking, their name, email, role and company are read from the session and our own records.
--  * "Not found" and "not yours" are the same answer.
--  * Internal notes, and the fact that there are any, never reach the asker.
--
-- NOT APPLIED (database paused). Apply after 0022, which provides usage_limits and usage_require, then
-- regenerate src/integrations/supabase/types.ts and delete this file's line in src/lib/help/pending.ts.

-- Row-level security is forced below, so the owner of these functions must be able to bypass it.
-- Better to stop here than to install a support desk that shows everybody nothing.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND (rolbypassrls OR rolsuper)) THEN
  RAISE EXCEPTION '0024 must be applied by a role that bypasses row-level security (this one, %, does not)', current_user;
 END IF;
END $$;

-- =============================================================================================
-- 1. Permissions, limits and notification settings
-- =============================================================================================
INSERT INTO public.permissions(permission_code, module, description, is_delegable) VALUES
 ('support.answer','support','STGL: read and answer support questions',true),
 ('support.contact.manage','support','STGL: edit the support contact details',true)
ON CONFLICT (permission_code) DO NOTHING;
INSERT INTO public.role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM public.roles r JOIN public.organizations o ON o.id = r.organization_id
JOIN public.permissions p ON p.permission_code IN ('support.answer','support.contact.manage')
WHERE o.organization_type = 'stgl' AND r.name IN ('Owner','Admin') ON CONFLICT DO NOTHING;

INSERT INTO public.usage_limits(action, label, max_uses, staff_max_uses, window_seconds) VALUES
 ('support_request', 'Support questions asked', 10, 10, 86400),
 ('support_message', 'Messages added to own support questions', 20, 20, 3600),
 ('support_answer', 'Support answers and notes written', 200, 200, 3600),
 ('guide_feedback', 'Guide feedback sent', 60, 60, 3600)
ON CONFLICT (action) DO NOTHING;

INSERT INTO public.notification_settings(organization_id, event_type, push_enabled, email_enabled)
SELECT o.id, e.ev, true, false FROM public.organizations o CROSS JOIN (VALUES ('support.asked'),('support.answered')) e(ev)
WHERE o.organization_type = 'stgl' ON CONFLICT DO NOTHING;

-- =============================================================================================
-- 2. Tables
-- =============================================================================================
CREATE SEQUENCE public.support_reference_seq;

CREATE TABLE public.support_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 reference text NOT NULL UNIQUE DEFAULT 'SUP-' || lpad(nextval('public.support_reference_seq')::text, 5, '0'),
 -- NULL only after the asker's account has been erased.
 asked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 asker_name text NOT NULL,
 asker_email text,
 asker_role text,
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 portal text NOT NULL CHECK (portal IN ('staff','client')),
 topic text NOT NULL CHECK (topic IN ('signing_in','breakdowns','equipment','money','people','app_problem','idea','other')),
 subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 3 AND 120),
 screen text CHECK (screen ~ '^/[A-Za-z0-9/_.$-]*$' AND length(screen) <= 200),
 -- open: waiting for support. answered: waiting for the asker. closed: finished; writing again opens it.
 status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
 asker_read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_message_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 closed_at timestamptz,
 erased_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_requests_asker_idx ON public.support_requests(asked_by, last_message_at DESC);
CREATE INDEX support_requests_status_idx ON public.support_requests(status, last_message_at);

CREATE TABLE public.support_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id uuid NOT NULL REFERENCES public.support_requests(id),
 from_support boolean NOT NULL,
 internal boolean NOT NULL DEFAULT false CHECK (NOT internal OR from_support),
 author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 author_name text,
 body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 4000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_messages_request_idx ON public.support_messages(request_id, created_at);

CREATE TABLE public.help_feedback (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 guide text NOT NULL CHECK (guide ~ '^[a-z][a-z0-9-]{1,79}$'),
 user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 useful boolean NOT NULL,
 missing text CHECK (length(missing) <= 500),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (guide, user_id)
);

-- One row. It starts with the address the owner confirmed on 2026-12-31. Phone and hours stay empty, and the
-- screens show only what is filled in.
CREATE TABLE public.support_contact (
 only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
 email text CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND length(email) <= 254),
 phone text CHECK (phone ~ '^\+?[0-9][0-9 ()-]{5,24}$'),
 hours text CHECK (length(btrim(hours)) BETWEEN 3 AND 160),
 updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.support_contact(email) VALUES ('support@afritechsystemsltd.com');

-- Function-only: security on and forced, and no grants to anybody, the server's own key included.
ALTER TABLE public.support_requests ENABLE ROW LEVEL SECURITY; ALTER TABLE public.support_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY; ALTER TABLE public.support_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE public.help_feedback ENABLE ROW LEVEL SECURITY; ALTER TABLE public.help_feedback FORCE ROW LEVEL SECURITY;
ALTER TABLE public.support_contact ENABLE ROW LEVEL SECURITY; ALTER TABLE public.support_contact FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_requests, public.support_messages, public.help_feedback, public.support_contact FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.support_reference_seq FROM PUBLIC, anon, authenticated, service_role;

-- What was said stays as it was said. The one change allowed is erasing a person.
CREATE FUNCTION public.guard_support_messages() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND NEW.author_id IS NULL AND NEW.author_name IS NULL AND NEW.body IN (OLD.body, 'Removed')
  AND (NEW.id, NEW.request_id, NEW.from_support, NEW.internal, NEW.created_at) = (OLD.id, OLD.request_id, OLD.from_support, OLD.internal, OLD.created_at)
 THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Support messages are append-only' USING ERRCODE='22023';
END $$;
CREATE TRIGGER support_messages_append_only BEFORE UPDATE OR DELETE ON public.support_messages FOR EACH ROW EXECUTE FUNCTION public.guard_support_messages();

-- =============================================================================================
-- 3. Internal helpers
-- =============================================================================================
CREATE FUNCTION public.may_answer_support() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(public.is_active_user() AND (public.is_platform_admin() OR public.has_org_permission(public.stgl_organization_id(), 'support.answer')), false) $$;
CREATE FUNCTION public.may_edit_support_contact() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(public.is_active_user() AND (public.is_platform_admin() OR public.has_org_permission(public.stgl_organization_id(), 'support.contact.manage')), false) $$;

-- The question, locked, if the caller asked it or answers support. Anything else is one identical refusal.
CREATE FUNCTION public.visible_support_request(p_request_id uuid) RETURNS public.support_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.support_requests%ROWTYPE;
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.support_requests q WHERE q.id = p_request_id AND (q.asked_by = auth.uid() OR public.may_answer_support()) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'That question was not found' USING ERRCODE='P0002'; END IF;
 RETURN r;
END $$;

CREATE FUNCTION public.support_text(p_text text, p_max integer, p_what text) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE v text := btrim(coalesce(p_text, ''), E' \t\r\n');
BEGIN
 IF v = '' THEN RAISE EXCEPTION 'Write %', p_what USING ERRCODE='22023'; END IF;
 IF length(v) > p_max THEN RAISE EXCEPTION 'Keep % under % characters', p_what, p_max USING ERRCODE='22023'; END IF;
 RETURN v;
END $$;

-- Tells everybody who answers, Super Admins included, without repeating what was asked.
CREATE FUNCTION public.notify_support_team(p_id uuid, p_reference text, p_title text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid := public.stgl_organization_id(); v_admin uuid;
BEGIN
 PERFORM public.notify_members(v_org, 'support.answer', NULL, false, 'support.asked', p_title, p_reference, 'support_request', p_id, '/admin/support/' || p_id, auth.uid());
 FOR v_admin IN SELECT a.user_id FROM public.platform_admins a JOIN public.profiles p ON p.id = a.user_id AND p.status = 'active'
  WHERE a.status = 'active' AND a.user_id <> auth.uid() AND NOT public.user_has_org_permission(a.user_id, v_org, 'support.answer') LOOP
  PERFORM public.notify_user(v_admin, v_org, 'support.asked', p_title, p_reference, 'support_request', p_id, '/admin/support/' || p_id);
 END LOOP;
END $$;

-- =============================================================================================
-- 4. Asking and answering
-- =============================================================================================
CREATE FUNCTION public.open_support_request(p_organization_id uuid, p_topic text, p_subject text, p_body text, p_screen text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.support_requests%ROWTYPE; me public.profiles%ROWTYPE; v_type text; v_subject text; v_body text;
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 -- The company only says which of the caller's own workspaces they are in; it must be one of theirs.
 IF NOT (public.is_org_member(p_organization_id) OR public.is_platform_admin()) THEN RAISE EXCEPTION 'Support access denied' USING ERRCODE='42501'; END IF;
 SELECT organization_type INTO v_type FROM public.organizations WHERE id = p_organization_id;
 IF v_type IS NULL THEN RAISE EXCEPTION 'Support access denied' USING ERRCODE='42501'; END IF;
 v_subject := public.support_text(p_subject, 120, 'a short title');
 IF length(v_subject) < 3 THEN RAISE EXCEPTION 'Write a longer title' USING ERRCODE='22023'; END IF;
 v_body := public.support_text(p_body, 4000, 'your question');
 -- One at a time per person, so two requests at once cannot slip past the limit.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('support|' || auth.uid()::text, 0));
 IF (SELECT count(*) FROM public.support_requests WHERE asked_by = auth.uid() AND status = 'open') >= 5 THEN
  RAISE EXCEPTION 'You have 5 questions waiting for an answer. Add to one of them, or close one first.' USING ERRCODE='22023';
 END IF;
 PERFORM public.usage_require('support_request', 'questions a day');
 SELECT * INTO me FROM public.profiles WHERE id = auth.uid();
 INSERT INTO public.support_requests(asked_by, asker_name, asker_email, asker_role, organization_id, portal, topic, subject, screen)
 VALUES (me.id, coalesce(nullif(btrim(me.full_name), ''), 'No name on file'), me.email,
  CASE WHEN public.is_platform_admin() THEN 'Super Admin' ELSE (SELECT string_agg(DISTINCT ro.name, ', ' ORDER BY ro.name) FROM public.organization_members m
   JOIN public.member_roles mr ON mr.member_id = m.id JOIN public.roles ro ON ro.id = mr.role_id WHERE m.user_id = me.id AND m.organization_id = p_organization_id) END,
  p_organization_id, CASE WHEN v_type = 'stgl' THEN 'staff' ELSE 'client' END, p_topic, v_subject, nullif(p_screen, '')) RETURNING * INTO r;
 INSERT INTO public.support_messages(request_id, from_support, author_id, author_name, body) VALUES (r.id, false, me.id, r.asker_name, v_body);
 PERFORM public.notify_support_team(r.id, r.reference, 'New support question');
 RETURN jsonb_build_object('id', r.id, 'reference', r.reference);
END $$;

-- Whose turn it is follows from who wrote. Somebody who answers support is still the asker on their own question.
CREATE FUNCTION public.add_support_message(p_request_id uuid, p_body text, p_internal boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.support_requests%ROWTYPE; v_mine boolean; v_note boolean; v_body text; v_name text;
BEGIN
 r := public.visible_support_request(p_request_id);
 v_mine := coalesce(r.asked_by = auth.uid(), false); v_note := NOT v_mine AND coalesce(p_internal, false);
 IF r.erased_at IS NOT NULL THEN RAISE EXCEPTION 'This person''s account was deleted, so there is nobody to answer' USING ERRCODE='22023'; END IF;
 v_body := public.support_text(p_body, 4000, 'a message');
 IF v_mine THEN PERFORM public.usage_require('support_message', 'messages an hour'); ELSE PERFORM public.usage_require('support_answer', 'answers an hour'); END IF;
 SELECT coalesce(nullif(btrim(full_name), ''), 'Support') INTO v_name FROM public.profiles WHERE id = auth.uid();
 INSERT INTO public.support_messages(request_id, from_support, internal, author_id, author_name, body)
 VALUES (r.id, NOT v_mine, v_note, auth.uid(), CASE WHEN v_mine THEN r.asker_name ELSE v_name END, v_body);
 -- A note moves nothing the asker can see.
 IF v_note THEN RETURN jsonb_build_object('status', r.status); END IF;
 UPDATE public.support_requests SET status = CASE WHEN v_mine THEN 'open' ELSE 'answered' END, closed_at = NULL, last_message_at = clock_timestamp(),
  asker_read_at = CASE WHEN v_mine THEN clock_timestamp() ELSE asker_read_at END WHERE id = r.id RETURNING * INTO r;
 IF v_mine THEN PERFORM public.notify_support_team(r.id, r.reference, 'New message on a support question');
 ELSE PERFORM public.notify_user(r.asked_by, r.organization_id, 'support.answered', 'Your question has an answer', r.reference, 'support_request', r.id,
  CASE WHEN r.portal = 'client' THEN '/client/app/help/questions/' ELSE '/help/questions/' END || r.id); END IF;
 RETURN jsonb_build_object('status', r.status);
END $$;

CREATE FUNCTION public.close_support_request(p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.support_requests%ROWTYPE;
BEGIN
 r := public.visible_support_request(p_request_id);
 UPDATE public.support_requests SET status = 'closed', closed_at = coalesce(closed_at, now()) WHERE id = r.id;
 RETURN jsonb_build_object('status', 'closed');
END $$;

-- =============================================================================================
-- 5. Reading
-- =============================================================================================
-- What the menus and the ask page need: unread answers, who may do what, and how to reach support.
CREATE FUNCTION public.support_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_answer boolean := public.may_answer_support();
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
  'unread', (SELECT count(*) FROM public.support_requests r WHERE r.asked_by = auth.uid()
    AND EXISTS (SELECT 1 FROM public.support_messages m WHERE m.request_id = r.id AND m.from_support AND NOT m.internal AND m.created_at > r.asker_read_at)),
  'can_answer', v_answer, 'can_edit_contact', public.may_edit_support_contact(),
  'waiting', CASE WHEN v_answer THEN (SELECT count(*) FROM public.support_requests WHERE status = 'open') END,
  'contact', (SELECT jsonb_build_object('email', c.email, 'phone', c.phone, 'hours', c.hours) FROM public.support_contact c));
END $$;

CREATE FUNCTION public.list_my_support_requests() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'reference', r.reference, 'subject', r.subject, 'status', r.status, 'last_message_at', r.last_message_at,
   'unread', EXISTS (SELECT 1 FROM public.support_messages m WHERE m.request_id = r.id AND m.from_support AND NOT m.internal AND m.created_at > r.asker_read_at)) ORDER BY r.last_message_at DESC)
  FROM (SELECT * FROM public.support_requests WHERE asked_by = auth.uid() ORDER BY last_message_at DESC LIMIT 50) r), '[]'::jsonb);
END $$;

-- One conversation. Opening it marks the answers read for the person who asked.
CREATE FUNCTION public.get_support_request(p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.support_requests%ROWTYPE; v_mine boolean;
BEGIN
 r := public.visible_support_request(p_request_id);
 v_mine := coalesce(r.asked_by = auth.uid(), false);
 IF v_mine THEN UPDATE public.support_requests SET asker_read_at = clock_timestamp() WHERE id = r.id; END IF;
 RETURN jsonb_build_object('id', r.id, 'reference', r.reference, 'subject', r.subject, 'topic', r.topic, 'status', r.status, 'created_at', r.created_at, 'mine', v_mine, 'erased', r.erased_at IS NOT NULL,
  'asker', CASE WHEN NOT v_mine THEN jsonb_build_object('name', r.asker_name, 'email', r.asker_email, 'role', r.asker_role, 'portal', r.portal, 'screen', r.screen,
    'organization', (SELECT o.name FROM public.organizations o WHERE o.id = r.organization_id)) END,
  'messages', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'from_support', m.from_support, 'author', m.author_name, 'body', m.body, 'created_at', m.created_at)
     || CASE WHEN v_mine THEN '{}'::jsonb ELSE jsonb_build_object('internal', m.internal) END ORDER BY m.created_at), '[]'::jsonb)
    FROM public.support_messages m WHERE m.request_id = r.id AND NOT (v_mine AND m.internal)));
END $$;

CREATE FUNCTION public.list_support_requests(p_status text DEFAULT 'open', p_search text DEFAULT NULL, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_find text := lower(btrim(left(coalesce(p_search, ''), 100)));
BEGIN
 IF NOT public.may_answer_support() THEN RAISE EXCEPTION 'Support access denied' USING ERRCODE='42501'; END IF;
 RETURN (WITH hits AS (
   SELECT r.*, o.name AS organization FROM public.support_requests r JOIN public.organizations o ON o.id = r.organization_id
   WHERE v_find = '' OR strpos(lower(concat_ws(' ', r.reference, r.subject, r.asker_name, r.asker_email, o.name)), v_find) > 0
  ), shown AS (
   -- Whoever has waited longest first; finished ones newest first.
   SELECT h.*, row_number() OVER (ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, CASE WHEN status = 'open' THEN last_message_at END, last_message_at DESC) AS place
   FROM hits h WHERE p_status IS NULL OR status = p_status ORDER BY place LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
  ) SELECT jsonb_build_object(
   'counts', (SELECT jsonb_build_object('open', count(*) FILTER (WHERE status = 'open'), 'answered', count(*) FILTER (WHERE status = 'answered'), 'closed', count(*) FILTER (WHERE status = 'closed'), 'all', count(*)) FROM hits),
   'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'reference', reference, 'subject', subject, 'topic', topic, 'status', status, 'portal', portal,
     'name', asker_name, 'organization', organization, 'last_message_at', last_message_at) ORDER BY place), '[]'::jsonb) FROM shown)));
END $$;

-- =============================================================================================
-- 6. Contact details and guide feedback
-- =============================================================================================
CREATE FUNCTION public.set_support_contact(p_email text, p_phone text, p_hours text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o public.support_contact%ROWTYPE; n public.support_contact%ROWTYPE;
BEGIN
 IF NOT public.may_edit_support_contact() THEN RAISE EXCEPTION 'Support contact access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM public.support_contact FOR UPDATE;
 BEGIN
  UPDATE public.support_contact SET email = nullif(lower(btrim(p_email)), ''), phone = nullif(btrim(p_phone), ''), hours = nullif(btrim(p_hours), ''), updated_by = auth.uid(), updated_at = now() RETURNING * INTO n;
 EXCEPTION WHEN check_violation THEN RAISE EXCEPTION 'Check the email address, phone number and hours' USING ERRCODE='22023'; END;
 INSERT INTO public.audit_logs(organization_id, actor_user_id, action, entity_type, old_values, new_values)
 VALUES (public.stgl_organization_id(), auth.uid(), 'support_contact.changed', 'support_contact', to_jsonb(o), to_jsonb(n));
 RETURN jsonb_build_object('email', n.email, 'phone', n.phone, 'hours', n.hours);
END $$;

CREATE FUNCTION public.rate_guide(p_guide text, p_useful boolean, p_missing text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.is_active_user() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 IF p_useful IS NULL THEN RAISE EXCEPTION 'Say yes or no' USING ERRCODE='22023'; END IF;
 PERFORM public.usage_require('guide_feedback', 'answers an hour');
 INSERT INTO public.help_feedback(guide, user_id, useful, missing) VALUES (p_guide, auth.uid(), p_useful, nullif(btrim(left(p_missing, 500)), ''))
 ON CONFLICT (guide, user_id) DO UPDATE SET useful = EXCLUDED.useful, missing = EXCLUDED.missing, updated_at = now();
END $$;

-- Totals and what people said was missing, never who said it.
CREATE FUNCTION public.list_guide_feedback() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.may_answer_support() THEN RAISE EXCEPTION 'Support access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('guide', g.guide, 'yes', g.yes, 'no', g.no,
   'missing', (SELECT coalesce(jsonb_agg(x.missing ORDER BY x.updated_at DESC), '[]'::jsonb) FROM (SELECT f.missing, f.updated_at FROM public.help_feedback f WHERE f.guide = g.guide AND f.missing IS NOT NULL ORDER BY f.updated_at DESC LIMIT 20) x)) ORDER BY g.no DESC, g.guide)
  FROM (SELECT guide, count(*) FILTER (WHERE useful) AS yes, count(*) FILTER (WHERE NOT useful) AS no FROM public.help_feedback GROUP BY guide) g), '[]'::jsonb);
END $$;

-- =============================================================================================
-- 7. Erasing a person
-- =============================================================================================
-- Wipes everything a person asked, including the replies and notes about it, and takes their name off
-- anything they answered. The emptied rows stay so counts and references still add up. The app has no
-- account deletion today; when a profile is deleted, this runs by itself first.
CREATE FUNCTION public.erase_support_history(p_user_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 UPDATE public.support_messages m SET body = 'Removed', author_id = NULL, author_name = NULL FROM public.support_requests r WHERE r.id = m.request_id AND r.asked_by = p_user_id;
 UPDATE public.support_messages SET author_id = NULL, author_name = NULL WHERE author_id = p_user_id;
 UPDATE public.support_requests SET subject = 'Removed', asker_name = 'Deleted account', asker_email = NULL, asker_role = NULL, screen = NULL, status = 'closed',
  closed_at = coalesce(closed_at, now()), erased_at = now(), asked_by = NULL WHERE asked_by = p_user_id;
 UPDATE public.help_feedback SET missing = NULL, user_id = NULL WHERE user_id = p_user_id;
END $$;
CREATE FUNCTION public.erase_support_on_profile_delete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN PERFORM public.erase_support_history(OLD.id); RETURN OLD; END $$;
CREATE TRIGGER profiles_erase_support BEFORE DELETE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.erase_support_on_profile_delete();

-- =============================================================================================
-- 8. Who may call what
-- =============================================================================================
REVOKE ALL ON FUNCTION public.guard_support_messages(), public.may_answer_support(), public.may_edit_support_contact(), public.visible_support_request(uuid), public.support_text(text,integer,text),
 public.notify_support_team(uuid,text,text), public.erase_support_on_profile_delete(), public.erase_support_history(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.erase_support_history(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.open_support_request(uuid,text,text,text,text), public.add_support_message(uuid,text,boolean), public.close_support_request(uuid), public.support_overview(),
 public.list_my_support_requests(), public.get_support_request(uuid), public.list_support_requests(text,text,integer), public.set_support_contact(text,text,text), public.rate_guide(text,boolean,text), public.list_guide_feedback() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_support_request(uuid,text,text,text,text), public.add_support_message(uuid,text,boolean), public.close_support_request(uuid), public.support_overview(),
 public.list_my_support_requests(), public.get_support_request(uuid), public.list_support_requests(text,text,integer), public.set_support_contact(text,text,text), public.rate_guide(text,boolean,text), public.list_guide_feedback() TO authenticated;

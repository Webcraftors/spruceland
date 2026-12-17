-- 0013: finance foundation — configurable settings, reference data, numbering, templates, permissions.
--
-- Everything a business may want to change is data, not code (owner rule, 2026-12-17):
-- VAT registration on/off, tax codes and effective-dated rates, document numbering (prefix, pattern,
-- starting number, reset period), currencies, bank accounts, payment terms, payment methods, price
-- list, document templates and footers, ZRA Smart Invoice connection (off by default).
--
-- Settings belong to the ISSUING organization (STGL today; any organization a Super Admin configures).
--
-- Permission keys (new; assigned with the existing Permissions screen / set_role_permissions):
--   finance.documents.view    see quotes, invoices, credit notes, payments and their amounts
--   finance.documents.manage  create/edit drafts, send quotes
--   finance.documents.issue   issue invoices and credit notes (final, numbered)
--   finance.payments.record   record and allocate payments
--   finance.revenue.view      company-wide totals, dashboard, aged debtors, VAT summary, exports
--   finance.settings.manage   everything in this migration's settings
--   jobs.completed.view       completed jobs and job cards for billing
--
-- An "Accountant" role is created in the STGL organization with all of the above. Because the staff
-- console's sign-in maps base roles (Owner/Admin/Department Head/Technician/Manager) to a staff
-- session, an accountant account is given the Manager base role plus the Accountant role.
-- Admins get everything except finance.revenue.view (owner decision: hide only revenue aggregates).
--
-- Conventions: RLS on, no table grants to authenticated, SECURITY DEFINER functions with
-- search_path='', caller checked, nothing hard-deleted (status = 'archived'), audit_logs on change.
--
-- NOT APPLIED YET: the hosted database is paused. Apply after 0010–0012, create the private
-- `finance-files` storage bucket (policies at the foot of this file), then regenerate types.

-- ---------------------------------------------------------------------------------------------
-- Permissions and roles
-- ---------------------------------------------------------------------------------------------
INSERT INTO public.permissions(permission_code, module, description, is_delegable) VALUES
 ('finance.documents.view','finance','View quotes, invoices, credit notes and payments',true),
 ('finance.documents.manage','finance','Create and edit draft quotes and invoices; send quotes',true),
 ('finance.documents.issue','finance','Issue invoices and credit notes (final and numbered)',true),
 ('finance.payments.record','finance','Record and allocate payments',true),
 ('finance.revenue.view','finance','View company-wide revenue, dashboards, debtors and tax reports',true),
 ('finance.settings.manage','finance','Manage finance settings, numbering, templates and integrations',true),
 ('jobs.completed.view','jobs','View completed jobs and job cards for billing',true)
ON CONFLICT (permission_code) DO NOTHING;

INSERT INTO public.roles(organization_id, name, description, is_system_role, is_protected)
SELECT o.id, 'Accountant', 'Finance: quotes, invoices, payments, revenue and completed jobs. Pair with the Manager base role for console sign-in.', false, false
FROM public.organizations o
WHERE o.organization_type = 'stgl' AND NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.organization_id = o.id AND r.name = 'Accountant');

INSERT INTO public.role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM public.roles r JOIN public.organizations o ON o.id = r.organization_id
JOIN public.permissions p ON p.permission_code = ANY (CASE
  WHEN o.organization_type = 'stgl' AND r.name IN ('Owner','Accountant') THEN ARRAY['finance.documents.view','finance.documents.manage','finance.documents.issue','finance.payments.record','finance.revenue.view','finance.settings.manage','jobs.completed.view']
  WHEN o.organization_type = 'stgl' AND r.name = 'Admin' THEN ARRAY['finance.documents.view','finance.documents.manage','finance.documents.issue','finance.payments.record','jobs.completed.view']
  ELSE ARRAY[]::text[] END)
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.can_finance(p_organization_id uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.is_active_user() AND (public.is_platform_admin() OR public.has_org_permission(p_organization_id, p_permission));
$$;

-- The finance permissions the caller holds in an organization (drives what the UI offers; every
-- function still checks server-side).
CREATE OR REPLACE FUNCTION public.get_my_finance_permissions(p_organization_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(jsonb_agg(code ORDER BY code), '[]'::jsonb) FROM unnest(ARRAY['finance.documents.view','finance.documents.manage','finance.documents.issue','finance.payments.record','finance.revenue.view','finance.settings.manage','jobs.completed.view']) AS code
 WHERE public.can_finance(p_organization_id, code);
$$;

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_settings (
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
 vat_registered boolean NOT NULL DEFAULT false,
 tpin text,
 base_currency text NOT NULL DEFAULT 'ZMW',
 enabled_currencies text[] NOT NULL DEFAULT ARRAY['ZMW'],
 default_payment_term_id uuid,
 quote_validity_days integer NOT NULL DEFAULT 30 CHECK (quote_validity_days BETWEEN 1 AND 365),
 approval_threshold numeric(14,2),
 footers jsonb NOT NULL DEFAULT '{}'::jsonb,
 zra_enabled boolean NOT NULL DEFAULT false,
 zra_vsdc_url text,
 zra_branch_id text,
 zra_device_serial text,
 reminder_days integer[] NOT NULL DEFAULT '{}',
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES public.profiles(id)
);

CREATE TABLE IF NOT EXISTS public.tax_codes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 code text NOT NULL,
 label text NOT NULL,
 is_default boolean NOT NULL DEFAULT false,
 zra_category text,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (organization_id, code)
);

-- Rates are effective-dated so a rate change never alters documents already issued.
CREATE TABLE IF NOT EXISTS public.tax_code_rates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tax_code_id uuid NOT NULL REFERENCES public.tax_codes(id),
 rate numeric(6,3) NOT NULL CHECK (rate >= 0 AND rate <= 100),
 effective_from date NOT NULL,
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (tax_code_id, effective_from)
);

CREATE TABLE IF NOT EXISTS public.bank_accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 label text NOT NULL,
 bank_name text,
 branch text,
 account_name text,
 account_number text,
 swift_code text,
 mobile_money_number text,
 currency text NOT NULL DEFAULT 'ZMW',
 show_on text[] NOT NULL DEFAULT ARRAY['quote','proforma','invoice'],
 sort_order integer NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payment_terms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 name text NOT NULL,
 days integer NOT NULL DEFAULT 0 CHECK (days BETWEEN 0 AND 365),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (organization_id, name)
);

CREATE TABLE IF NOT EXISTS public.payment_methods (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 name text NOT NULL,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (organization_id, name)
);

CREATE TABLE IF NOT EXISTS public.price_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 code text NOT NULL,
 name text NOT NULL,
 description text,
 category text NOT NULL DEFAULT 'service',
 unit text NOT NULL DEFAULT 'each',
 unit_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
 currency text NOT NULL DEFAULT 'ZMW',
 tax_code_id uuid REFERENCES public.tax_codes(id),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (organization_id, code)
);

-- document_type: quote | proforma | invoice | credit_note | debit_note | receipt
CREATE TABLE IF NOT EXISTS public.document_sequences (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 document_type text NOT NULL CHECK (document_type IN ('quote','proforma','invoice','credit_note','debit_note','receipt')),
 prefix text NOT NULL,
 pattern text NOT NULL DEFAULT '{PREFIX}-{YYYY}-{SEQ:4}',
 next_number bigint NOT NULL DEFAULT 1 CHECK (next_number >= 1),
 reset_period text NOT NULL DEFAULT 'yearly' CHECK (reset_period IN ('yearly','never')),
 current_period text,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (organization_id, document_type)
);

CREATE TABLE IF NOT EXISTS public.document_templates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 name text NOT NULL,
 document_type text NOT NULL DEFAULT 'all' CHECK (document_type IN ('all','quote','proforma','invoice','credit_note','debit_note','receipt','statement')),
 layout jsonb NOT NULL DEFAULT '{}'::jsonb,
 sample_object_key text,
 is_default boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.finance_settings, public.tax_codes, public.tax_code_rates, public.bank_accounts, public.payment_terms,
 public.payment_methods, public.price_items, public.document_sequences, public.document_templates TO service_role;
ALTER TABLE public.finance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tax_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tax_code_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_templates ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------------------------
-- Defaults for every STGL-type organization (editable afterwards; VAT starts OFF)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_finance_defaults(p_organization_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 INSERT INTO public.finance_settings(organization_id, footers) VALUES (p_organization_id,
  jsonb_build_object('quote','Prices valid for the period shown. Thank you for your business.','invoice','Please quote the invoice number with your payment.'))
 ON CONFLICT DO NOTHING;
 INSERT INTO public.tax_codes(organization_id, code, label, is_default, zra_category) VALUES
  (p_organization_id,'STD','Standard rate',true,'A'),
  (p_organization_id,'ZERO','Zero rated',false,'C'),
  (p_organization_id,'EXEMPT','Exempt',false,'D')
 ON CONFLICT DO NOTHING;
 INSERT INTO public.tax_code_rates(tax_code_id, rate, effective_from)
 SELECT t.id, CASE t.code WHEN 'STD' THEN 16 ELSE 0 END, DATE '2000-01-01' FROM public.tax_codes t
 WHERE t.organization_id = p_organization_id AND t.code IN ('STD','ZERO','EXEMPT')
 ON CONFLICT DO NOTHING;
 INSERT INTO public.payment_terms(organization_id, name, days) VALUES
  (p_organization_id,'Due on receipt',0),(p_organization_id,'14 days',14),(p_organization_id,'30 days',30)
 ON CONFLICT DO NOTHING;
 INSERT INTO public.payment_methods(organization_id, name) VALUES
  (p_organization_id,'Cash'),(p_organization_id,'Bank transfer'),(p_organization_id,'Mobile money'),(p_organization_id,'Cheque'),(p_organization_id,'Card')
 ON CONFLICT DO NOTHING;
 INSERT INTO public.document_sequences(organization_id, document_type, prefix) VALUES
  (p_organization_id,'quote','QT'),(p_organization_id,'proforma','PF'),(p_organization_id,'invoice','INV'),
  (p_organization_id,'credit_note','CN'),(p_organization_id,'debit_note','DN'),(p_organization_id,'receipt','RCT')
 ON CONFLICT DO NOTHING;
 INSERT INTO public.document_templates(organization_id, name, document_type, is_default, layout)
 SELECT p_organization_id, 'Standard', 'all', true, '{"accent":"#166534","logo":"left","showBankDetails":true,"showSignature":false,"columns":["description","quantity","unit_price","tax","amount"]}'::jsonb
 WHERE NOT EXISTS (SELECT 1 FROM public.document_templates d WHERE d.organization_id = p_organization_id);
 UPDATE public.finance_settings fs SET default_payment_term_id = (SELECT id FROM public.payment_terms WHERE organization_id = p_organization_id AND name = '30 days')
 WHERE fs.organization_id = p_organization_id AND fs.default_payment_term_id IS NULL;
END $$;
REVOKE ALL ON FUNCTION public.ensure_finance_defaults(uuid) FROM PUBLIC, anon, authenticated;

SELECT public.ensure_finance_defaults(o.id) FROM public.organizations o WHERE o.organization_type = 'stgl';

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------
-- Rate in force for a tax code on a date.
CREATE OR REPLACE FUNCTION public.tax_rate_on(p_tax_code_id uuid, p_on date) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT r.rate FROM public.tax_code_rates r WHERE r.tax_code_id = p_tax_code_id AND r.effective_from <= p_on ORDER BY r.effective_from DESC LIMIT 1;
$$;

-- Same algorithm as src/lib/finance/numbering.ts (unit-tested there): {PREFIX} {YYYY} {YY} {MM} {SEQ} {SEQ:n}.
CREATE OR REPLACE FUNCTION public.format_document_number(p_pattern text, p_prefix text, p_seq bigint, p_on date) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE v text := p_pattern; m text[]; w int;
BEGIN
 v := replace(v, '{PREFIX}', p_prefix);
 v := replace(v, '{YYYY}', to_char(p_on, 'YYYY'));
 v := replace(v, '{YY}', to_char(p_on, 'YY'));
 v := replace(v, '{MM}', to_char(p_on, 'MM'));
 m := regexp_match(v, '\{SEQ:(\d+)\}');
 IF m IS NOT NULL THEN
  w := least(m[1]::int, 12);
  v := regexp_replace(v, '\{SEQ:\d+\}', lpad(p_seq::text, greatest(w, length(p_seq::text)), '0'));
 END IF;
 v := replace(v, '{SEQ}', p_seq::text);
 RETURN v;
END $$;

-- Gapless next number: row lock on the sequence, period reset, returned inside the caller's
-- transaction so a failed issue rolls the number back too. Internal: not callable by clients.
CREATE OR REPLACE FUNCTION public.next_document_number(p_organization_id uuid, p_document_type text, p_on date DEFAULT current_date) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.document_sequences%ROWTYPE; v_period text; v_seq bigint;
BEGIN
 SELECT * INTO s FROM public.document_sequences WHERE organization_id = p_organization_id AND document_type = p_document_type FOR UPDATE;
 IF NOT FOUND THEN
  PERFORM public.ensure_finance_defaults(p_organization_id);
  SELECT * INTO s FROM public.document_sequences WHERE organization_id = p_organization_id AND document_type = p_document_type FOR UPDATE;
 END IF;
 v_period := CASE s.reset_period WHEN 'yearly' THEN to_char(p_on, 'YYYY') ELSE 'all' END;
 -- Yearly reset moves forward only. A backdated document in an earlier year after the new year's
 -- numbering has started would repeat numbers, so it is refused rather than guessed.
 IF s.reset_period = 'yearly' AND s.current_period IS NOT NULL AND v_period < s.current_period THEN
  RAISE EXCEPTION 'Numbering for % has already started; % documents cannot be dated in %', s.current_period, p_document_type, v_period USING ERRCODE='22023';
 END IF;
 v_seq := CASE WHEN s.current_period IS DISTINCT FROM v_period AND s.current_period IS NOT NULL AND s.reset_period = 'yearly' THEN 1 ELSE s.next_number END;
 UPDATE public.document_sequences SET next_number = v_seq + 1, current_period = v_period, updated_at = now()
 WHERE organization_id = p_organization_id AND document_type = p_document_type;
 RETURN public.format_document_number(s.pattern, s.prefix, v_seq, p_on);
END $$;
REVOKE ALL ON FUNCTION public.next_document_number(uuid,text,date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.finance_audit(p_organization_id uuid, p_action text, p_entity_type text, p_entity_id uuid, p_old jsonb, p_new jsonb, p_meta jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
 INSERT INTO public.audit_logs(organization_id, actor_user_id, action, entity_type, entity_id, old_values, new_values, metadata)
 VALUES (p_organization_id, auth.uid(), p_action, p_entity_type, p_entity_id, p_old, p_new, coalesce(p_meta, '{}'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.finance_audit(uuid,text,text,uuid,jsonb,jsonb,jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Read: everything the settings screen and document editor need in one call
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_finance_settings(p_organization_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_settings jsonb;
BEGIN
 IF NOT (public.can_finance(p_organization_id,'finance.documents.view') OR public.can_finance(p_organization_id,'finance.settings.manage')) THEN
  RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.finance_settings WHERE organization_id = p_organization_id) THEN PERFORM public.ensure_finance_defaults(p_organization_id); END IF;
 SELECT to_jsonb(fs) INTO v_settings FROM public.finance_settings fs WHERE fs.organization_id = p_organization_id;
 RETURN jsonb_build_object(
  'settings', v_settings,
  'permissions', public.get_my_finance_permissions(p_organization_id),
  'tax_codes', coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'code',t.code,'label',t.label,'is_default',t.is_default,'zra_category',t.zra_category,'status',t.status,
     'rate', public.tax_rate_on(t.id, current_date),
     'rates', (SELECT coalesce(jsonb_agg(jsonb_build_object('rate',r.rate,'effective_from',r.effective_from) ORDER BY r.effective_from DESC),'[]'::jsonb) FROM public.tax_code_rates r WHERE r.tax_code_id = t.id)) ORDER BY t.code)
    FROM public.tax_codes t WHERE t.organization_id = p_organization_id), '[]'::jsonb),
  'bank_accounts', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.sort_order, b.label) FROM public.bank_accounts b WHERE b.organization_id = p_organization_id), '[]'::jsonb),
  'payment_terms', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.days, t.name) FROM public.payment_terms t WHERE t.organization_id = p_organization_id), '[]'::jsonb),
  'payment_methods', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.name) FROM public.payment_methods m WHERE m.organization_id = p_organization_id), '[]'::jsonb),
  'sequences', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.document_type) FROM public.document_sequences s WHERE s.organization_id = p_organization_id), '[]'::jsonb),
  'templates', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.is_default DESC, d.name) FROM public.document_templates d WHERE d.organization_id = p_organization_id), '[]'::jsonb),
  'company', (SELECT to_jsonb(cb) FROM public.company_branding cb WHERE cb.organization_id = p_organization_id)
 );
END $$;

CREATE OR REPLACE FUNCTION public.list_price_items(p_organization_id uuid, p_search text DEFAULT NULL, p_include_archived boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT (public.can_finance(p_organization_id,'finance.documents.view') OR public.can_finance(p_organization_id,'finance.settings.manage')) THEN
  RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object('tax_code',(SELECT t.code FROM public.tax_codes t WHERE t.id = p.tax_code_id)) ORDER BY p.category, p.name)
  FROM public.price_items p WHERE p.organization_id = p_organization_id AND (p_include_archived OR p.status = 'active')
   AND (nullif(btrim(coalesce(p_search,'')),'') IS NULL OR p.name ILIKE '%'||p_search||'%' OR p.code ILIKE '%'||p_search||'%')), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Writes (finance.settings.manage)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_finance_settings(p_organization_id uuid, p_settings jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_old public.finance_settings%ROWTYPE; v_new public.finance_settings%ROWTYPE; v_currencies text[];
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Finance settings access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 PERFORM public.ensure_finance_defaults(p_organization_id);
 SELECT * INTO v_old FROM public.finance_settings WHERE organization_id = p_organization_id FOR UPDATE;
 IF p_settings ? 'enabled_currencies' THEN
  SELECT coalesce(array_agg(DISTINCT upper(btrim(x))), '{}') INTO v_currencies FROM jsonb_array_elements_text(p_settings->'enabled_currencies') AS x WHERE btrim(x) ~ '^[A-Za-z]{3}$';
  IF coalesce(array_length(v_currencies,1),0) = 0 THEN RAISE EXCEPTION 'At least one currency is required' USING ERRCODE='22023'; END IF;
 END IF;
 IF coalesce((p_settings->>'vat_registered')::boolean, v_old.vat_registered) AND nullif(btrim(coalesce(p_settings->>'tpin', v_old.tpin, '')),'') IS NULL THEN
  RAISE EXCEPTION 'A TPIN is required when VAT registration is on' USING ERRCODE='22023'; END IF;
 IF coalesce((p_settings->>'zra_enabled')::boolean, v_old.zra_enabled) AND NOT coalesce((p_settings->>'vat_registered')::boolean, v_old.vat_registered) THEN
  RAISE EXCEPTION 'ZRA Smart Invoice needs VAT registration switched on' USING ERRCODE='22023'; END IF;
 UPDATE public.finance_settings SET
  vat_registered = coalesce((p_settings->>'vat_registered')::boolean, vat_registered),
  tpin = CASE WHEN p_settings ? 'tpin' THEN nullif(btrim(p_settings->>'tpin'),'') ELSE tpin END,
  base_currency = coalesce(upper(nullif(btrim(p_settings->>'base_currency'),'')), base_currency),
  enabled_currencies = coalesce(v_currencies, enabled_currencies),
  default_payment_term_id = CASE WHEN p_settings ? 'default_payment_term_id' THEN nullif(p_settings->>'default_payment_term_id','')::uuid ELSE default_payment_term_id END,
  quote_validity_days = coalesce((p_settings->>'quote_validity_days')::int, quote_validity_days),
  approval_threshold = CASE WHEN p_settings ? 'approval_threshold' THEN nullif(p_settings->>'approval_threshold','')::numeric ELSE approval_threshold END,
  footers = CASE WHEN p_settings ? 'footers' THEN footers || (p_settings->'footers') ELSE footers END,
  zra_enabled = coalesce((p_settings->>'zra_enabled')::boolean, zra_enabled),
  zra_vsdc_url = CASE WHEN p_settings ? 'zra_vsdc_url' THEN nullif(btrim(p_settings->>'zra_vsdc_url'),'') ELSE zra_vsdc_url END,
  zra_branch_id = CASE WHEN p_settings ? 'zra_branch_id' THEN nullif(btrim(p_settings->>'zra_branch_id'),'') ELSE zra_branch_id END,
  zra_device_serial = CASE WHEN p_settings ? 'zra_device_serial' THEN nullif(btrim(p_settings->>'zra_device_serial'),'') ELSE zra_device_serial END,
  reminder_days = CASE WHEN p_settings ? 'reminder_days' THEN ARRAY(SELECT (x)::int FROM jsonb_array_elements_text(p_settings->'reminder_days') x) ELSE reminder_days END,
  updated_at = now(), updated_by = auth.uid()
 WHERE organization_id = p_organization_id RETURNING * INTO v_new;
 IF NOT (v_new.base_currency = ANY(v_new.enabled_currencies)) THEN RAISE EXCEPTION 'The base currency must be one of the enabled currencies' USING ERRCODE='22023'; END IF;
 PERFORM public.finance_audit(p_organization_id,'finance.settings_saved','finance_settings',p_organization_id,to_jsonb(v_old),to_jsonb(v_new),jsonb_build_object('reason',p_reason));
 RETURN to_jsonb(v_new);
END $$;

CREATE OR REPLACE FUNCTION public.save_tax_code(p_organization_id uuid, p_tax_code_id uuid, p_code text, p_label text, p_rate numeric, p_effective_from date, p_is_default boolean DEFAULT false, p_zra_category text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.tax_codes%ROWTYPE; v_old_rate numeric;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Finance settings access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_code,'')),'') IS NULL OR nullif(btrim(coalesce(p_label,'')),'') IS NULL THEN RAISE EXCEPTION 'Code and label are required' USING ERRCODE='22023'; END IF;
 IF p_rate IS NULL OR p_rate < 0 OR p_rate > 100 THEN RAISE EXCEPTION 'Rate must be between 0 and 100' USING ERRCODE='22023'; END IF;
 IF p_tax_code_id IS NULL THEN
  INSERT INTO public.tax_codes(organization_id, code, label, is_default, zra_category) VALUES (p_organization_id, upper(btrim(p_code)), btrim(p_label), coalesce(p_is_default,false), p_zra_category) RETURNING * INTO t;
 ELSE
  UPDATE public.tax_codes SET label = btrim(p_label), is_default = coalesce(p_is_default, is_default), zra_category = coalesce(p_zra_category, zra_category)
  WHERE id = p_tax_code_id AND organization_id = p_organization_id RETURNING * INTO t;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tax code not found' USING ERRCODE='42501'; END IF;
 END IF;
 IF t.is_default THEN UPDATE public.tax_codes SET is_default = false WHERE organization_id = p_organization_id AND id <> t.id; END IF;
 v_old_rate := public.tax_rate_on(t.id, coalesce(p_effective_from, current_date));
 IF v_old_rate IS DISTINCT FROM p_rate THEN
  INSERT INTO public.tax_code_rates(tax_code_id, rate, effective_from, created_by) VALUES (t.id, p_rate, coalesce(p_effective_from, current_date), auth.uid())
  ON CONFLICT (tax_code_id, effective_from) DO UPDATE SET rate = excluded.rate, created_by = excluded.created_by, created_at = now();
 END IF;
 PERFORM public.finance_audit(p_organization_id,'finance.tax_code_saved','tax_code',t.id,jsonb_build_object('rate',v_old_rate),jsonb_build_object('code',t.code,'label',t.label,'rate',p_rate,'effective_from',coalesce(p_effective_from,current_date)));
 RETURN to_jsonb(t) || jsonb_build_object('rate', p_rate);
END $$;

CREATE OR REPLACE FUNCTION public.save_bank_account(p_organization_id uuid, p_bank_account_id uuid, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE b public.bank_accounts%ROWTYPE; v_old jsonb;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Finance settings access denied' USING ERRCODE='42501'; END IF;
 IF p_bank_account_id IS NULL THEN
  IF nullif(btrim(coalesce(p_fields->>'label','')),'') IS NULL THEN RAISE EXCEPTION 'A label is required' USING ERRCODE='22023'; END IF;
  INSERT INTO public.bank_accounts(organization_id, label) VALUES (p_organization_id, btrim(p_fields->>'label')) RETURNING * INTO b;
 ELSE
  SELECT * INTO b FROM public.bank_accounts WHERE id = p_bank_account_id AND organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bank account not found' USING ERRCODE='42501'; END IF;
 END IF;
 v_old := to_jsonb(b);
 UPDATE public.bank_accounts SET
  label = coalesce(nullif(btrim(p_fields->>'label'),''), label),
  bank_name = CASE WHEN p_fields ? 'bank_name' THEN p_fields->>'bank_name' ELSE bank_name END,
  branch = CASE WHEN p_fields ? 'branch' THEN p_fields->>'branch' ELSE branch END,
  account_name = CASE WHEN p_fields ? 'account_name' THEN p_fields->>'account_name' ELSE account_name END,
  account_number = CASE WHEN p_fields ? 'account_number' THEN p_fields->>'account_number' ELSE account_number END,
  swift_code = CASE WHEN p_fields ? 'swift_code' THEN p_fields->>'swift_code' ELSE swift_code END,
  mobile_money_number = CASE WHEN p_fields ? 'mobile_money_number' THEN p_fields->>'mobile_money_number' ELSE mobile_money_number END,
  currency = coalesce(upper(nullif(btrim(p_fields->>'currency'),'')), currency),
  show_on = CASE WHEN p_fields ? 'show_on' THEN ARRAY(SELECT jsonb_array_elements_text(p_fields->'show_on')) ELSE show_on END,
  sort_order = coalesce((p_fields->>'sort_order')::int, sort_order),
  updated_at = now()
 WHERE id = b.id RETURNING * INTO b;
 PERFORM public.finance_audit(p_organization_id,'finance.bank_account_saved','bank_account',b.id,v_old,to_jsonb(b));
 RETURN to_jsonb(b);
END $$;

CREATE OR REPLACE FUNCTION public.save_payment_term(p_organization_id uuid, p_payment_term_id uuid, p_name text, p_days integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.payment_terms%ROWTYPE;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Finance settings access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_name,'')),'') IS NULL OR p_days IS NULL OR p_days < 0 OR p_days > 365 THEN RAISE EXCEPTION 'Name and 0–365 days are required' USING ERRCODE='22023'; END IF;
 IF p_payment_term_id IS NULL THEN
  INSERT INTO public.payment_terms(organization_id, name, days) VALUES (p_organization_id, btrim(p_name), p_days) RETURNING * INTO t;
 ELSE
  UPDATE public.payment_terms SET name = btrim(p_name), days = p_days WHERE id = p_payment_term_id AND organization_id = p_organization_id RETURNING * INTO t;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment term not found' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM public.finance_audit(p_organization_id,'finance.payment_term_saved','payment_term',t.id,NULL,to_jsonb(t));
 RETURN to_jsonb(t);
END $$;

CREATE OR REPLACE FUNCTION public.save_payment_method(p_organization_id uuid, p_payment_method_id uuid, p_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE m public.payment_methods%ROWTYPE;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Finance settings access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_name,'')),'') IS NULL THEN RAISE EXCEPTION 'A name is required' USING ERRCODE='22023'; END IF;
 IF p_payment_method_id IS NULL THEN
  INSERT INTO public.payment_methods(organization_id, name) VALUES (p_organization_id, btrim(p_name)) RETURNING * INTO m;
 ELSE
  UPDATE public.payment_methods SET name = btrim(p_name) WHERE id = p_payment_method_id AND organization_id = p_organization_id RETURNING * INTO m;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment method not found' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM public.finance_audit(p_organization_id,'finance.payment_method_saved','payment_method',m.id,NULL,to_jsonb(m));
 RETURN to_jsonb(m);
END $$;

CREATE OR REPLACE FUNCTION public.save_price_item(p_organization_id uuid, p_price_item_id uuid, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p public.price_items%ROWTYPE; v_old jsonb;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Finance settings access denied' USING ERRCODE='42501'; END IF;
 IF p_price_item_id IS NULL THEN
  IF nullif(btrim(coalesce(p_fields->>'code','')),'') IS NULL OR nullif(btrim(coalesce(p_fields->>'name','')),'') IS NULL THEN RAISE EXCEPTION 'Code and name are required' USING ERRCODE='22023'; END IF;
  INSERT INTO public.price_items(organization_id, code, name) VALUES (p_organization_id, upper(btrim(p_fields->>'code')), btrim(p_fields->>'name')) RETURNING * INTO p;
 ELSE
  SELECT * INTO p FROM public.price_items WHERE id = p_price_item_id AND organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Price item not found' USING ERRCODE='42501'; END IF;
 END IF;
 v_old := to_jsonb(p);
 IF (p_fields->>'unit_price') IS NOT NULL AND (p_fields->>'unit_price')::numeric < 0 THEN RAISE EXCEPTION 'Price cannot be negative' USING ERRCODE='22023'; END IF;
 IF (p_fields->>'tax_code_id') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.tax_codes WHERE id = (p_fields->>'tax_code_id')::uuid AND organization_id = p_organization_id) THEN
  RAISE EXCEPTION 'Unknown tax code' USING ERRCODE='22023'; END IF;
 UPDATE public.price_items SET
  name = coalesce(nullif(btrim(p_fields->>'name'),''), name),
  description = CASE WHEN p_fields ? 'description' THEN p_fields->>'description' ELSE description END,
  category = coalesce(nullif(btrim(p_fields->>'category'),''), category),
  unit = coalesce(nullif(btrim(p_fields->>'unit'),''), unit),
  unit_price = coalesce((p_fields->>'unit_price')::numeric, unit_price),
  currency = coalesce(upper(nullif(btrim(p_fields->>'currency'),'')), currency),
  tax_code_id = CASE WHEN p_fields ? 'tax_code_id' THEN nullif(p_fields->>'tax_code_id','')::uuid ELSE tax_code_id END,
  updated_at = now()
 WHERE id = p.id RETURNING * INTO p;
 PERFORM public.finance_audit(p_organization_id,'finance.price_item_saved','price_item',p.id,v_old,to_jsonb(p));
 RETURN to_jsonb(p);
END $$;

CREATE OR REPLACE FUNCTION public.save_document_sequence(p_organization_id uuid, p_document_type text, p_prefix text, p_pattern text, p_next_number bigint, p_reset_period text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.document_sequences%ROWTYPE; v_old jsonb;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Finance settings access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 IF p_pattern IS NULL OR position('{SEQ' IN p_pattern) = 0 THEN RAISE EXCEPTION 'The pattern must contain {SEQ} or {SEQ:n}' USING ERRCODE='22023'; END IF;
 IF p_next_number IS NULL OR p_next_number < 1 THEN RAISE EXCEPTION 'The next number must be 1 or more' USING ERRCODE='22023'; END IF;
 PERFORM public.ensure_finance_defaults(p_organization_id);
 SELECT * INTO s FROM public.document_sequences WHERE organization_id = p_organization_id AND document_type = p_document_type FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown document type' USING ERRCODE='22023'; END IF;
 v_old := to_jsonb(s);
 -- Moving the counter backwards could reuse an issued number; only forwards (or unchanged) is allowed.
 IF p_next_number < s.next_number AND s.current_period IS NOT NULL THEN RAISE EXCEPTION 'The next number cannot go backwards (currently %)', s.next_number USING ERRCODE='22023'; END IF;
 UPDATE public.document_sequences SET prefix = btrim(coalesce(p_prefix, prefix)), pattern = btrim(p_pattern), next_number = p_next_number,
  reset_period = coalesce(p_reset_period, reset_period), updated_at = now()
 WHERE organization_id = p_organization_id AND document_type = p_document_type RETURNING * INTO s;
 PERFORM public.finance_audit(p_organization_id,'finance.numbering_saved','document_sequence',NULL,v_old,to_jsonb(s),jsonb_build_object('reason',p_reason,'document_type',p_document_type));
 RETURN to_jsonb(s) || jsonb_build_object('preview', public.format_document_number(s.pattern, s.prefix, s.next_number, current_date));
END $$;

CREATE OR REPLACE FUNCTION public.save_document_template(p_organization_id uuid, p_template_id uuid, p_name text, p_document_type text, p_layout jsonb, p_sample_object_key text DEFAULT NULL, p_is_default boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.document_templates%ROWTYPE;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Finance settings access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_name,'')),'') IS NULL THEN RAISE EXCEPTION 'A name is required' USING ERRCODE='22023'; END IF;
 IF p_layout IS NULL OR jsonb_typeof(p_layout) <> 'object' THEN RAISE EXCEPTION 'Layout must be an object' USING ERRCODE='22023'; END IF;
 IF p_template_id IS NULL THEN
  INSERT INTO public.document_templates(organization_id, name, document_type, layout, sample_object_key, is_default, created_by)
  VALUES (p_organization_id, btrim(p_name), coalesce(p_document_type,'all'), p_layout, p_sample_object_key, coalesce(p_is_default,false), auth.uid()) RETURNING * INTO d;
 ELSE
  UPDATE public.document_templates SET name = btrim(p_name), document_type = coalesce(p_document_type, document_type), layout = p_layout,
   sample_object_key = coalesce(p_sample_object_key, sample_object_key), is_default = coalesce(p_is_default, is_default), updated_at = now()
  WHERE id = p_template_id AND organization_id = p_organization_id RETURNING * INTO d;
  IF NOT FOUND THEN RAISE EXCEPTION 'Template not found' USING ERRCODE='42501'; END IF;
 END IF;
 IF d.is_default THEN UPDATE public.document_templates SET is_default = false WHERE organization_id = p_organization_id AND document_type = d.document_type AND id <> d.id; END IF;
 PERFORM public.finance_audit(p_organization_id,'finance.template_saved','document_template',d.id,NULL,jsonb_build_object('name',d.name,'document_type',d.document_type,'is_default',d.is_default));
 RETURN to_jsonb(d);
END $$;

-- Archive / restore for every finance reference record. Nothing is hard-deleted.
CREATE OR REPLACE FUNCTION public.set_finance_record_status(p_organization_id uuid, p_kind text, p_id uuid, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_table text; v_count int;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Finance settings access denied' USING ERRCODE='42501'; END IF;
 IF p_status NOT IN ('active','archived') THEN RAISE EXCEPTION 'Status must be active or archived' USING ERRCODE='22023'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 v_table := CASE p_kind WHEN 'tax_code' THEN 'tax_codes' WHEN 'bank_account' THEN 'bank_accounts' WHEN 'payment_term' THEN 'payment_terms'
  WHEN 'payment_method' THEN 'payment_methods' WHEN 'price_item' THEN 'price_items' WHEN 'document_template' THEN 'document_templates' END;
 IF v_table IS NULL THEN RAISE EXCEPTION 'Unknown record type' USING ERRCODE='22023'; END IF;
 EXECUTE format('UPDATE public.%I SET status = $1 WHERE id = $2 AND organization_id = $3', v_table) USING p_status, p_id, p_organization_id;
 GET DIAGNOSTICS v_count = ROW_COUNT;
 IF v_count = 0 THEN RAISE EXCEPTION 'Record not found' USING ERRCODE='42501'; END IF;
 PERFORM public.finance_audit(p_organization_id,'finance.'||p_kind||'_'||p_status,p_kind,p_id,NULL,jsonb_build_object('status',p_status),jsonb_build_object('reason',p_reason));
 RETURN jsonb_build_object('id',p_id,'kind',p_kind,'status',p_status);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY[
  'public.can_finance(uuid,text)','public.get_my_finance_permissions(uuid)','public.tax_rate_on(uuid,date)',
  'public.format_document_number(text,text,bigint,date)',
  'public.get_finance_settings(uuid)','public.list_price_items(uuid,text,boolean)',
  'public.save_finance_settings(uuid,jsonb,text)','public.save_tax_code(uuid,uuid,text,text,numeric,date,boolean,text)',
  'public.save_bank_account(uuid,uuid,jsonb)','public.save_payment_term(uuid,uuid,text,integer)','public.save_payment_method(uuid,uuid,text)',
  'public.save_price_item(uuid,uuid,jsonb)','public.save_document_sequence(uuid,text,text,text,bigint,text,text)',
  'public.save_document_template(uuid,uuid,text,text,jsonb,text,boolean)','public.set_finance_record_status(uuid,text,uuid,text,text)']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
 END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------
-- Storage: private `finance-files` bucket for uploaded sample documents and generated PDFs.
-- Create the bucket (private) in the dashboard, then apply these policies. Object keys are
-- `<organization_id>/<kind>/<uuid>-<file name>`; access follows finance permissions.
-- ---------------------------------------------------------------------------------------------
-- CREATE POLICY "finance files read" ON storage.objects FOR SELECT TO authenticated
--  USING (bucket_id = 'finance-files' AND public.can_finance((storage.foldername(name))[1]::uuid, 'finance.documents.view'));
-- CREATE POLICY "finance files write" ON storage.objects FOR INSERT TO authenticated
--  WITH CHECK (bucket_id = 'finance-files' AND (public.can_finance((storage.foldername(name))[1]::uuid, 'finance.settings.manage') OR public.can_finance((storage.foldername(name))[1]::uuid, 'finance.documents.manage')));

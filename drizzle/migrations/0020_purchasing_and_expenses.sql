-- 0020: money out — suppliers, purchase orders and goods received, supplier bills and payments,
-- aged creditors, staff expense claims with receipt photos, and a Sage landing area so suppliers and
-- supplier invoices captured in Sage have somewhere to land and can be compared with the app.
--
-- Owner decision 2026-12-17: build build-plan items C1–C4 so Sage purchase data "has where to land
-- and [can be] compared to or reflect in the application".
--
-- Permission keys (new; assigned with the Permissions screen):
--   finance.purchases.manage  suppliers, purchase orders, receiving, supplier bills and payments
--   finance.expenses.approve  see everyone's expense claims, approve/reject, mark paid, set categories
-- Any active member of the organization can submit and withdraw their OWN expense claims.
-- Owner and Accountant get both keys; Admin gets finance.purchases.manage.
--
-- Receiving goods against a purchase order line that names a stock product calls the existing
-- public.record_stock_movement(product, 'receipt', qty, reason, reference, supplier_reference) from
-- migration 0005 (contract read from that file), so it also needs the caller's inventory.manage.
--
-- Sage (Business Cloud, South Africa API 2.0.0). Confirmed from Sage's published help pages:
-- Supplier/Save fields (Name, TaxReference, ContactName, Telephone, Mobile, Email, Active,
-- PostalAddress01..05, Balance read-only) and SupplierPayment/Save fields (SupplierId, Date,
-- DocumentNumber, Reference, Description, Total, BankAccountId). The SupplierInvoice list shape is NOT
-- confirmed: pulled supplier invoices are stored as raw rows plus defensively read fields, used only
-- for display/comparison and for an explicit "import" by a person; nothing is written to Sage for
-- supplier invoices. Switches live in the connection's settings under "purchasing" (saved with
-- save_purchasing_sync_settings, so 0017's validated save function is left as is): suppliers push (default
-- on), supplier_payments push (default OFF, to avoid double entry), pull (default on).
--
-- Conventions: RLS on, no table grants to authenticated, SECURITY DEFINER with search_path='',
-- caller checked, nothing hard-deleted (archive / void with reason), audit_logs on every change,
-- goods receipts append-only.
--
-- NOT APPLIED YET (database paused). Apply after 0019. Create the private `expense-receipts` bucket
-- (policies at the foot of this file), then regenerate types.

-- ---------------------------------------------------------------------------------------------
-- Permissions and roles
-- ---------------------------------------------------------------------------------------------
INSERT INTO public.permissions(permission_code, module, description, is_delegable) VALUES
 ('finance.purchases.manage','finance','Manage suppliers, purchase orders, goods received, supplier bills and payments',true),
 ('finance.expenses.approve','finance','See all expense claims, approve or reject them and mark them paid',true)
ON CONFLICT (permission_code) DO NOTHING;

INSERT INTO public.role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM public.roles r JOIN public.organizations o ON o.id = r.organization_id
JOIN public.permissions p ON p.permission_code = ANY (CASE
  WHEN o.organization_type = 'stgl' AND r.name IN ('Owner','Accountant') THEN ARRAY['finance.purchases.manage','finance.expenses.approve']
  WHEN o.organization_type = 'stgl' AND r.name = 'Admin' THEN ARRAY['finance.purchases.manage']
  ELSE ARRAY[]::text[] END)
ON CONFLICT DO NOTHING;

-- Numbering for the new document types (editable in Settings → Finance → Numbering).
ALTER TABLE public.document_sequences DROP CONSTRAINT IF EXISTS document_sequences_document_type_check;
ALTER TABLE public.document_sequences ADD CONSTRAINT document_sequences_document_type_check
 CHECK (document_type IN ('quote','proforma','invoice','credit_note','debit_note','receipt','purchase_order','supplier_payment','expense_claim'));

-- Sage links for the new record types.
ALTER TABLE public.integration_external_ids DROP CONSTRAINT IF EXISTS integration_external_ids_entity_type_check;
ALTER TABLE public.integration_external_ids ADD CONSTRAINT integration_external_ids_entity_type_check
 CHECK (entity_type IN ('customer','item','invoice','credit_note','payment','supplier','supplier_bill','supplier_payment'));

-- Expense categories are settings, not code.
ALTER TABLE public.finance_settings ADD COLUMN IF NOT EXISTS expense_categories text[] NOT NULL
 DEFAULT ARRAY['Fuel','Travel','Accommodation','Meals','Tools & parts','Airtime & data','Other'];

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.suppliers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
 tpin text, email text, phone text, contact_name text, address text,
 currency text NOT NULL DEFAULT 'ZMW' CHECK (currency ~ '^[A-Z]{3}$'),
 payment_term_days integer NOT NULL DEFAULT 30 CHECK (payment_term_days BETWEEN 0 AND 365),
 notes text,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 created_via text NOT NULL DEFAULT 'app' CHECK (created_via IN ('app','sage')),
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_name_uq ON public.suppliers (organization_id, lower(btrim(name))) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.purchase_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 number text,
 supplier_id uuid NOT NULL REFERENCES public.suppliers(id),
 status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','part_received','received','closed','cancelled')),
 order_date date NOT NULL DEFAULT current_date,
 expected_date date,
 currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
 reference text, notes text, delivery_address text,
 subtotal numeric(14,2) NOT NULL DEFAULT 0, tax_total numeric(14,2) NOT NULL DEFAULT 0, total numeric(14,2) NOT NULL DEFAULT 0,
 status_reason text,
 created_by uuid REFERENCES public.profiles(id),
 sent_at timestamptz, closed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_number_uq ON public.purchase_orders (organization_id, number) WHERE number IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.purchase_order_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 purchase_order_id uuid NOT NULL REFERENCES public.purchase_orders(id),
 position integer NOT NULL,
 description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 500),
 product_id uuid REFERENCES public.products(id),
 quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
 unit_cost numeric(14,2) NOT NULL CHECK (unit_cost >= 0),
 tax_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
 line_net numeric(14,2) NOT NULL, line_tax numeric(14,2) NOT NULL, line_total numeric(14,2) NOT NULL,
 received_quantity numeric(14,3) NOT NULL DEFAULT 0 CHECK (received_quantity >= 0)
);
CREATE INDEX IF NOT EXISTS purchase_order_lines_po_idx ON public.purchase_order_lines (purchase_order_id, position);

-- Append-only: one row per delivery per line.
CREATE TABLE IF NOT EXISTS public.goods_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 purchase_order_id uuid NOT NULL REFERENCES public.purchase_orders(id),
 line_id uuid NOT NULL REFERENCES public.purchase_order_lines(id),
 quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
 delivery_note text, note text,
 stock_movement_id uuid,
 received_by uuid REFERENCES public.profiles(id),
 received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS goods_receipts_po_idx ON public.goods_receipts (purchase_order_id, received_at);

CREATE TABLE IF NOT EXISTS public.supplier_bills (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 supplier_id uuid NOT NULL REFERENCES public.suppliers(id),
 purchase_order_id uuid REFERENCES public.purchase_orders(id),
 supplier_reference text NOT NULL CHECK (length(btrim(supplier_reference)) BETWEEN 1 AND 100),
 bill_date date NOT NULL, due_date date NOT NULL,
 currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
 subtotal numeric(14,2) NOT NULL CHECK (subtotal >= 0),
 tax_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
 total numeric(14,2) NOT NULL CHECK (total >= 0),
 description text, attachment_key text,
 status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','void')),
 void_reason text,
 created_via text NOT NULL DEFAULT 'app' CHECK (created_via IN ('app','sage')),
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (due_date >= bill_date)
);
CREATE UNIQUE INDEX IF NOT EXISTS supplier_bills_ref_uq ON public.supplier_bills (organization_id, supplier_id, lower(btrim(supplier_reference))) WHERE status <> 'void';

CREATE TABLE IF NOT EXISTS public.supplier_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 supplier_id uuid NOT NULL REFERENCES public.suppliers(id),
 bill_id uuid REFERENCES public.supplier_bills(id),
 payment_number text NOT NULL,
 payment_date date NOT NULL,
 amount numeric(14,2) NOT NULL CHECK (amount > 0),
 currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
 method_name text, reference text, notes text,
 status text NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded','void')),
 void_reason text,
 created_via text NOT NULL DEFAULT 'app' CHECK (created_via IN ('app','sage')),
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (organization_id, payment_number)
);

CREATE TABLE IF NOT EXISTS public.expense_claims (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 claim_number text NOT NULL,
 claimant_id uuid NOT NULL REFERENCES public.profiles(id),
 expense_date date NOT NULL,
 category text NOT NULL,
 description text NOT NULL CHECK (length(btrim(description)) BETWEEN 3 AND 500),
 amount numeric(14,2) NOT NULL CHECK (amount > 0),
 tax_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
 currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
 job_id uuid REFERENCES public.jobs(id),
 supplier_name text,
 receipt_object_key text,
 status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected','paid','withdrawn')),
 decided_by uuid REFERENCES public.profiles(id), decided_at timestamptz, decision_note text,
 paid_by uuid REFERENCES public.profiles(id), paid_at date, paid_reference text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (organization_id, claim_number),
 CHECK (tax_amount <= amount)
);
CREATE INDEX IF NOT EXISTS expense_claims_claimant_idx ON public.expense_claims (organization_id, claimant_id, created_at DESC);

-- What Sage last told us (a mirror refreshed on each pull; history of the pulls is in integration_sync_log).
CREATE TABLE IF NOT EXISTS public.integration_sage_records (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 connection_id uuid NOT NULL REFERENCES public.integration_connections(id),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 entity_type text NOT NULL CHECK (entity_type IN ('supplier','supplier_invoice')),
 external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 100),
 data jsonb NOT NULL,
 raw jsonb NOT NULL DEFAULT '{}'::jsonb,
 first_seen_at timestamptz NOT NULL DEFAULT now(),
 pulled_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (connection_id, entity_type, external_id)
);

CREATE OR REPLACE FUNCTION public.guard_goods_receipts() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'Goods receipts are append-only' USING ERRCODE='42501'; END $$;
DROP TRIGGER IF EXISTS goods_receipts_append_only ON public.goods_receipts;
CREATE TRIGGER goods_receipts_append_only BEFORE UPDATE OR DELETE ON public.goods_receipts FOR EACH ROW EXECUTE FUNCTION public.guard_goods_receipts();

GRANT ALL ON public.suppliers, public.purchase_orders, public.purchase_order_lines, public.goods_receipts, public.supplier_bills,
 public.supplier_payments, public.expense_claims, public.integration_sage_records TO service_role;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goods_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_sage_records ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_purchasing_defaults(p_organization_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM public.ensure_finance_defaults(p_organization_id);
 INSERT INTO public.document_sequences(organization_id, document_type, prefix) VALUES
  (p_organization_id,'purchase_order','PO'),(p_organization_id,'supplier_payment','SP'),(p_organization_id,'expense_claim','EXP')
 ON CONFLICT DO NOTHING;
END $$;
SELECT public.ensure_purchasing_defaults(o.id) FROM public.organizations o WHERE o.organization_type = 'stgl';

CREATE OR REPLACE FUNCTION public.can_purchases(p_organization_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT public.can_finance(p_organization_id,'finance.purchases.manage'); $$;

CREATE OR REPLACE FUNCTION public.require_purchases(p_organization_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN IF NOT public.can_purchases(p_organization_id) THEN RAISE EXCEPTION 'Purchasing access denied' USING ERRCODE='42501'; END IF; END $$;

CREATE OR REPLACE FUNCTION public.base_currency_of(p_organization_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce((SELECT base_currency FROM public.finance_settings WHERE organization_id = p_organization_id), 'ZMW');
$$;

CREATE OR REPLACE FUNCTION public.supplier_bill_paid(p_bill_id uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(sum(amount),0) FROM public.supplier_payments WHERE bill_id = p_bill_id AND status = 'recorded';
$$;

CREATE OR REPLACE FUNCTION public.supplier_bill_json(b public.supplier_bills) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT to_jsonb(b) || jsonb_build_object(
  'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.id = b.supplier_id),
  'po_number', (SELECT po.number FROM public.purchase_orders po WHERE po.id = b.purchase_order_id),
  'amount_paid', public.supplier_bill_paid(b.id),
  'balance_due', CASE WHEN b.status = 'void' THEN 0 ELSE b.total - public.supplier_bill_paid(b.id) END,
  'payment_state', CASE WHEN b.status = 'void' THEN NULL
    WHEN b.total - public.supplier_bill_paid(b.id) <= 0 THEN 'paid'
    WHEN b.due_date < current_date THEN 'overdue'
    WHEN public.supplier_bill_paid(b.id) > 0 THEN 'partially_paid' ELSE 'unpaid' END);
$$;

CREATE OR REPLACE FUNCTION public.supplier_json(s public.suppliers) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT to_jsonb(s) || jsonb_build_object(
  'outstanding', coalesce((SELECT sum(b.total - public.supplier_bill_paid(b.id)) FROM public.supplier_bills b WHERE b.supplier_id = s.id AND b.status = 'open'), 0),
  'open_bills', (SELECT count(*) FROM public.supplier_bills b WHERE b.supplier_id = s.id AND b.status = 'open' AND b.total - public.supplier_bill_paid(b.id) > 0),
  'open_orders', (SELECT count(*) FROM public.purchase_orders po WHERE po.supplier_id = s.id AND po.status IN ('sent','part_received')));
$$;

CREATE OR REPLACE FUNCTION public.purchase_order_json(po public.purchase_orders, p_full boolean DEFAULT false) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT to_jsonb(po) || jsonb_build_object(
  'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.id = po.supplier_id),
  'created_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = po.created_by),
  'billed', coalesce((SELECT sum(b.total) FROM public.supplier_bills b WHERE b.purchase_order_id = po.id AND b.status = 'open'), 0))
  || CASE WHEN p_full THEN jsonb_build_object(
  'lines', coalesce((SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object('product_name', (SELECT pr.name FROM public.products pr WHERE pr.id = l.product_id)) ORDER BY l.position)
     FROM public.purchase_order_lines l WHERE l.purchase_order_id = po.id), '[]'::jsonb),
  'receipts', coalesce((SELECT jsonb_agg(to_jsonb(g) || jsonb_build_object('description', l.description, 'received_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = g.received_by)) ORDER BY g.received_at)
     FROM public.goods_receipts g JOIN public.purchase_order_lines l ON l.id = g.line_id WHERE g.purchase_order_id = po.id), '[]'::jsonb),
  'bills', coalesce((SELECT jsonb_agg(public.supplier_bill_json(b) ORDER BY b.bill_date) FROM public.supplier_bills b WHERE b.purchase_order_id = po.id), '[]'::jsonb))
  ELSE '{}'::jsonb END;
$$;

CREATE OR REPLACE FUNCTION public.expense_claim_json(e public.expense_claims) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT to_jsonb(e) || jsonb_build_object(
  'claimant_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = e.claimant_id),
  'decided_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = e.decided_by),
  'job_reference', (SELECT j.reference FROM public.jobs j WHERE j.id = e.job_id),
  'is_mine', e.claimant_id = auth.uid());
$$;

-- ---------------------------------------------------------------------------------------------
-- What the caller may do (drives what the UI offers; every function checks again)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_purchasing_permissions(p_organization_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(jsonb_agg(code ORDER BY code), '[]'::jsonb) FROM (
  SELECT code FROM unnest(ARRAY['finance.purchases.manage','finance.expenses.approve']) code WHERE public.can_finance(p_organization_id, code)
  UNION ALL SELECT 'expenses.submit' WHERE public.is_active_user() AND (public.is_org_member(p_organization_id) OR public.is_platform_admin())) x;
$$;

-- ---------------------------------------------------------------------------------------------
-- Suppliers
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_suppliers(p_organization_id uuid, p_search text DEFAULT NULL, p_include_archived boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 RETURN coalesce((SELECT jsonb_agg(public.supplier_json(s) ORDER BY lower(s.name)) FROM public.suppliers s
  WHERE s.organization_id = p_organization_id AND (coalesce(p_include_archived,false) OR s.status = 'active')
    AND (nullif(btrim(coalesce(p_search,'')),'') IS NULL OR s.name ILIKE '%'||btrim(p_search)||'%' OR coalesce(s.tpin,'') ILIKE '%'||btrim(p_search)||'%')), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.save_supplier(p_organization_id uuid, p_supplier_id uuid, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.suppliers%ROWTYPE; v_old jsonb; f jsonb := coalesce(p_fields,'{}'::jsonb);
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 IF nullif(btrim(coalesce(f->>'name','')),'') IS NULL AND p_supplier_id IS NULL THEN RAISE EXCEPTION 'Enter the supplier name' USING ERRCODE='22023'; END IF;
 IF p_supplier_id IS NULL THEN
  INSERT INTO public.suppliers(organization_id, name, tpin, email, phone, contact_name, address, currency, payment_term_days, notes, created_by)
  VALUES (p_organization_id, btrim(f->>'name'), nullif(btrim(f->>'tpin'),''), nullif(btrim(f->>'email'),''), nullif(btrim(f->>'phone'),''),
   nullif(btrim(f->>'contact_name'),''), nullif(btrim(f->>'address'),''), upper(coalesce(nullif(btrim(f->>'currency'),''), public.base_currency_of(p_organization_id))),
   coalesce((f->>'payment_term_days')::integer, 30), nullif(btrim(f->>'notes'),''), auth.uid())
  RETURNING * INTO s;
  PERFORM public.finance_audit(p_organization_id,'purchases.supplier_created','supplier',s.id,NULL,to_jsonb(s));
 ELSE
  SELECT * INTO s FROM public.suppliers WHERE id = p_supplier_id AND organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Supplier not found' USING ERRCODE='42501'; END IF;
  v_old := to_jsonb(s);
  UPDATE public.suppliers SET
   name = CASE WHEN f ? 'name' THEN btrim(f->>'name') ELSE name END,
   tpin = CASE WHEN f ? 'tpin' THEN nullif(btrim(f->>'tpin'),'') ELSE tpin END,
   email = CASE WHEN f ? 'email' THEN nullif(btrim(f->>'email'),'') ELSE email END,
   phone = CASE WHEN f ? 'phone' THEN nullif(btrim(f->>'phone'),'') ELSE phone END,
   contact_name = CASE WHEN f ? 'contact_name' THEN nullif(btrim(f->>'contact_name'),'') ELSE contact_name END,
   address = CASE WHEN f ? 'address' THEN nullif(btrim(f->>'address'),'') ELSE address END,
   currency = CASE WHEN f ? 'currency' THEN upper(btrim(f->>'currency')) ELSE currency END,
   payment_term_days = CASE WHEN f ? 'payment_term_days' THEN (f->>'payment_term_days')::integer ELSE payment_term_days END,
   notes = CASE WHEN f ? 'notes' THEN nullif(btrim(f->>'notes'),'') ELSE notes END,
   updated_at = now()
  WHERE id = s.id RETURNING * INTO s;
  PERFORM public.finance_audit(p_organization_id,'purchases.supplier_updated','supplier',s.id,v_old,to_jsonb(s));
 END IF;
 RETURN public.supplier_json(s);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'A supplier with this name already exists' USING ERRCODE='23505';
END $$;

CREATE OR REPLACE FUNCTION public.set_supplier_status(p_organization_id uuid, p_supplier_id uuid, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.suppliers%ROWTYPE; v_old jsonb;
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 IF p_status NOT IN ('active','archived') THEN RAISE EXCEPTION 'Unknown status' USING ERRCODE='22023'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM public.suppliers WHERE id = p_supplier_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Supplier not found' USING ERRCODE='42501'; END IF;
 IF p_status = 'archived' AND EXISTS (SELECT 1 FROM public.purchase_orders po WHERE po.supplier_id = s.id AND po.status IN ('draft','sent','part_received')) THEN
  RAISE EXCEPTION 'Close or cancel this supplier''s open purchase orders first' USING ERRCODE='22023';
 END IF;
 v_old := to_jsonb(s);
 UPDATE public.suppliers SET status = p_status, updated_at = now() WHERE id = s.id RETURNING * INTO s;
 PERFORM public.finance_audit(p_organization_id,'purchases.supplier_'||p_status,'supplier',s.id,v_old,to_jsonb(s),jsonb_build_object('reason',p_reason));
 RETURN public.supplier_json(s);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'An active supplier already has this name' USING ERRCODE='23505';
END $$;

-- ---------------------------------------------------------------------------------------------
-- Purchase orders
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_purchase_orders(p_organization_id uuid, p_status text DEFAULT NULL, p_supplier_id uuid DEFAULT NULL, p_search text DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.created_at DESC) FROM (
  SELECT po.created_at, public.purchase_order_json(po) j FROM public.purchase_orders po
  WHERE po.organization_id = p_organization_id
   AND (p_status IS NULL OR po.status = p_status OR (p_status = 'open' AND po.status IN ('sent','part_received')))
   AND (p_supplier_id IS NULL OR po.supplier_id = p_supplier_id)
   AND (nullif(btrim(coalesce(p_search,'')),'') IS NULL OR coalesce(po.number,'') ILIKE '%'||btrim(p_search)||'%' OR coalesce(po.reference,'') ILIKE '%'||btrim(p_search)||'%'
        OR EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = po.supplier_id AND s.name ILIKE '%'||btrim(p_search)||'%'))
  ORDER BY po.created_at DESC LIMIT least(greatest(coalesce(p_limit,100),1),500) OFFSET greatest(coalesce(p_offset,0),0)) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.get_purchase_order(p_organization_id uuid, p_purchase_order_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE po public.purchase_orders%ROWTYPE;
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 SELECT * INTO po FROM public.purchase_orders WHERE id = p_purchase_order_id AND organization_id = p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found' USING ERRCODE='42501'; END IF;
 RETURN public.purchase_order_json(po, true);
END $$;

-- Create or edit a DRAFT order. p_lines: [{description, product_id?, quantity, unit_cost, tax_rate?}]
CREATE OR REPLACE FUNCTION public.save_purchase_order(p_organization_id uuid, p_purchase_order_id uuid, p_header jsonb, p_lines jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE po public.purchase_orders%ROWTYPE; h jsonb := coalesce(p_header,'{}'::jsonb); l jsonb; i integer := 0;
 v_q numeric; v_c numeric; v_r numeric; v_net numeric; v_tax numeric; v_sup public.suppliers%ROWTYPE; v_old jsonb;
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 IF jsonb_typeof(coalesce(p_lines,'null'::jsonb)) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN RAISE EXCEPTION 'Add at least one line' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_lines) > 200 THEN RAISE EXCEPTION 'At most 200 lines' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_sup FROM public.suppliers WHERE id = (h->>'supplier_id')::uuid AND organization_id = p_organization_id AND status = 'active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active supplier' USING ERRCODE='22023'; END IF;
 IF p_purchase_order_id IS NULL THEN
  PERFORM public.ensure_purchasing_defaults(p_organization_id);
  INSERT INTO public.purchase_orders(organization_id, supplier_id, order_date, expected_date, currency, reference, notes, delivery_address, created_by)
  VALUES (p_organization_id, v_sup.id, coalesce((h->>'order_date')::date, current_date), (h->>'expected_date')::date,
   upper(coalesce(nullif(btrim(h->>'currency'),''), v_sup.currency)), nullif(btrim(h->>'reference'),''), nullif(btrim(h->>'notes'),''), nullif(btrim(h->>'delivery_address'),''), auth.uid())
  RETURNING * INTO po;
 ELSE
  SELECT * INTO po FROM public.purchase_orders WHERE id = p_purchase_order_id AND organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found' USING ERRCODE='42501'; END IF;
  IF po.status <> 'draft' THEN RAISE EXCEPTION 'Only draft purchase orders can be edited' USING ERRCODE='22023'; END IF;
  v_old := public.purchase_order_json(po, true);
  UPDATE public.purchase_orders SET supplier_id = v_sup.id, order_date = coalesce((h->>'order_date')::date, order_date), expected_date = (h->>'expected_date')::date,
   currency = upper(coalesce(nullif(btrim(h->>'currency'),''), currency)), reference = nullif(btrim(h->>'reference'),''), notes = nullif(btrim(h->>'notes'),''),
   delivery_address = nullif(btrim(h->>'delivery_address'),''), updated_at = now()
  WHERE id = po.id RETURNING * INTO po;
  DELETE FROM public.purchase_order_lines WHERE purchase_order_id = po.id; -- draft lines only (checked above); nothing received yet
 END IF;
 IF po.expected_date IS NOT NULL AND po.expected_date < po.order_date THEN RAISE EXCEPTION 'The expected date is before the order date' USING ERRCODE='22023'; END IF;
 FOR l IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
  i := i + 1;
  v_q := (l->>'quantity')::numeric; v_c := (l->>'unit_cost')::numeric; v_r := coalesce((l->>'tax_rate')::numeric, 0);
  IF nullif(btrim(coalesce(l->>'description','')),'') IS NULL THEN RAISE EXCEPTION 'Line %: enter a description', i USING ERRCODE='22023'; END IF;
  IF v_q IS NULL OR v_q <= 0 THEN RAISE EXCEPTION 'Line %: quantity must be above zero', i USING ERRCODE='22023'; END IF;
  IF v_c IS NULL OR v_c < 0 THEN RAISE EXCEPTION 'Line %: enter the unit cost', i USING ERRCODE='22023'; END IF;
  IF nullif(l->>'product_id','') IS NOT NULL THEN
   IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = (l->>'product_id')::uuid) THEN RAISE EXCEPTION 'Line %: stock item not found', i USING ERRCODE='22023'; END IF;
   IF v_q <> trunc(v_q) THEN RAISE EXCEPTION 'Line %: stock items are ordered in whole units', i USING ERRCODE='22023'; END IF;
  END IF;
  v_net := round(v_q * v_c, 2); v_tax := round(v_net * v_r / 100, 2);
  INSERT INTO public.purchase_order_lines(purchase_order_id, position, description, product_id, quantity, unit_cost, tax_rate, line_net, line_tax, line_total)
  VALUES (po.id, i, btrim(l->>'description'), nullif(l->>'product_id','')::uuid, v_q, v_c, v_r, v_net, v_tax, v_net + v_tax);
 END LOOP;
 UPDATE public.purchase_orders SET subtotal = (SELECT sum(line_net) FROM public.purchase_order_lines WHERE purchase_order_id = po.id),
  tax_total = (SELECT sum(line_tax) FROM public.purchase_order_lines WHERE purchase_order_id = po.id),
  total = (SELECT sum(line_total) FROM public.purchase_order_lines WHERE purchase_order_id = po.id)
 WHERE id = po.id RETURNING * INTO po;
 PERFORM public.finance_audit(p_organization_id, CASE WHEN v_old IS NULL THEN 'purchases.order_created' ELSE 'purchases.order_updated' END,'purchase_order',po.id,v_old,public.purchase_order_json(po,true));
 RETURN public.purchase_order_json(po, true);
END $$;

-- send: numbers the order and locks it; cancel (no deliveries yet) and close (stop waiting for the
-- rest) need a reason.
CREATE OR REPLACE FUNCTION public.purchase_order_action(p_organization_id uuid, p_purchase_order_id uuid, p_action text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE po public.purchase_orders%ROWTYPE; v_old jsonb;
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 SELECT * INTO po FROM public.purchase_orders WHERE id = p_purchase_order_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found' USING ERRCODE='42501'; END IF;
 v_old := to_jsonb(po);
 IF p_action = 'send' THEN
  IF po.status <> 'draft' THEN RAISE EXCEPTION 'This order has already been sent' USING ERRCODE='22023'; END IF;
  UPDATE public.purchase_orders SET status = 'sent', number = public.next_document_number(p_organization_id,'purchase_order',po.order_date), sent_at = now(), updated_at = now()
  WHERE id = po.id RETURNING * INTO po;
 ELSIF p_action IN ('cancel','close') THEN
  IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
  IF p_action = 'cancel' AND (po.status NOT IN ('draft','sent') OR EXISTS (SELECT 1 FROM public.goods_receipts g WHERE g.purchase_order_id = po.id)) THEN
   RAISE EXCEPTION 'Only orders with nothing received can be cancelled; close it instead' USING ERRCODE='22023';
  END IF;
  IF p_action = 'close' AND po.status NOT IN ('sent','part_received','received') THEN RAISE EXCEPTION 'Only sent or received orders can be closed' USING ERRCODE='22023'; END IF;
  UPDATE public.purchase_orders SET status = CASE p_action WHEN 'cancel' THEN 'cancelled' ELSE 'closed' END, status_reason = btrim(p_reason), closed_at = now(), updated_at = now()
  WHERE id = po.id RETURNING * INTO po;
 ELSE RAISE EXCEPTION 'Unknown action' USING ERRCODE='22023'; END IF;
 PERFORM public.finance_audit(p_organization_id,'purchases.order_'||p_action,'purchase_order',po.id,v_old,to_jsonb(po),jsonb_build_object('reason',p_reason));
 RETURN public.purchase_order_json(po, true);
END $$;

-- Record a delivery. p_lines: [{line_id, quantity}]. Stock items go into stock through the existing
-- record_stock_movement (needs inventory.manage). Over-delivery is refused.
CREATE OR REPLACE FUNCTION public.receive_purchase_order(p_organization_id uuid, p_purchase_order_id uuid, p_lines jsonb, p_delivery_note text DEFAULT NULL, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE po public.purchase_orders%ROWTYPE; l jsonb; ln public.purchase_order_lines%ROWTYPE; v_q numeric; v_mv jsonb; v_sup text; v_n integer := 0;
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 SELECT * INTO po FROM public.purchase_orders WHERE id = p_purchase_order_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found' USING ERRCODE='42501'; END IF;
 IF po.status NOT IN ('sent','part_received') THEN RAISE EXCEPTION 'Send the order before receiving goods' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(coalesce(p_lines,'null'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'Nothing to receive' USING ERRCODE='22023'; END IF;
 SELECT name INTO v_sup FROM public.suppliers WHERE id = po.supplier_id;
 FOR l IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
  v_q := (l->>'quantity')::numeric;
  CONTINUE WHEN v_q IS NULL OR v_q = 0;
  IF v_q < 0 THEN RAISE EXCEPTION 'Received quantities must be positive' USING ERRCODE='22023'; END IF;
  SELECT * INTO ln FROM public.purchase_order_lines WHERE id = (l->>'line_id')::uuid AND purchase_order_id = po.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Line not on this order' USING ERRCODE='22023'; END IF;
  IF ln.received_quantity + v_q > ln.quantity THEN RAISE EXCEPTION '"%": only % still to receive', ln.description, ln.quantity - ln.received_quantity USING ERRCODE='22023'; END IF;
  v_mv := NULL;
  IF ln.product_id IS NOT NULL THEN
   IF v_q <> trunc(v_q) THEN RAISE EXCEPTION '"%": stock items are received in whole units', ln.description USING ERRCODE='22023'; END IF;
   v_mv := public.record_stock_movement(ln.product_id, 'receipt', v_q::integer, 'Received on '||po.number, po.number, left(coalesce(nullif(btrim(p_delivery_note),''), v_sup),200));
  END IF;
  UPDATE public.purchase_order_lines SET received_quantity = received_quantity + v_q WHERE id = ln.id;
  INSERT INTO public.goods_receipts(organization_id, purchase_order_id, line_id, quantity, delivery_note, note, stock_movement_id, received_by)
  VALUES (p_organization_id, po.id, ln.id, v_q, nullif(btrim(p_delivery_note),''), nullif(btrim(p_note),''), nullif(v_mv->>'id','')::uuid, auth.uid());
  v_n := v_n + 1;
 END LOOP;
 IF v_n = 0 THEN RAISE EXCEPTION 'Enter at least one received quantity' USING ERRCODE='22023'; END IF;
 UPDATE public.purchase_orders SET status = CASE WHEN NOT EXISTS (SELECT 1 FROM public.purchase_order_lines x WHERE x.purchase_order_id = po.id AND x.received_quantity < x.quantity)
   THEN 'received' ELSE 'part_received' END, updated_at = now() WHERE id = po.id RETURNING * INTO po;
 PERFORM public.finance_audit(p_organization_id,'purchases.goods_received','purchase_order',po.id,NULL,jsonb_build_object('lines',p_lines,'status',po.status),jsonb_build_object('delivery_note',p_delivery_note));
 RETURN public.purchase_order_json(po, true);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Supplier bills and payments
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_supplier_bills(p_organization_id uuid, p_state text DEFAULT NULL, p_supplier_id uuid DEFAULT NULL, p_search text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.bill_date DESC, x.created_at DESC) FROM (
  SELECT b.bill_date, b.created_at, public.supplier_bill_json(b) j FROM public.supplier_bills b
  WHERE b.organization_id = p_organization_id AND (p_supplier_id IS NULL OR b.supplier_id = p_supplier_id)
   AND (nullif(btrim(coalesce(p_search,'')),'') IS NULL OR b.supplier_reference ILIKE '%'||btrim(p_search)||'%' OR coalesce(b.description,'') ILIKE '%'||btrim(p_search)||'%'
        OR EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = b.supplier_id AND s.name ILIKE '%'||btrim(p_search)||'%'))) x
  WHERE p_state IS NULL OR (p_state = 'void' AND x.j->>'status' = 'void') OR (p_state = 'open' AND x.j->>'status' = 'open' AND (x.j->>'balance_due')::numeric > 0)
     OR (x.j->>'payment_state') = p_state), '[]'::jsonb);
END $$;

-- Create, or edit while nothing has been paid. Fields: supplier_id, purchase_order_id, supplier_reference,
-- bill_date, due_date (default from the supplier's terms), currency, subtotal, tax_total, description, attachment_key.
CREATE OR REPLACE FUNCTION public.save_supplier_bill(p_organization_id uuid, p_bill_id uuid, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE b public.supplier_bills%ROWTYPE; f jsonb := coalesce(p_fields,'{}'::jsonb); s public.suppliers%ROWTYPE; v_po uuid; v_date date; v_sub numeric; v_tax numeric; v_old jsonb;
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 SELECT * INTO s FROM public.suppliers WHERE id = (f->>'supplier_id')::uuid AND organization_id = p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Choose the supplier' USING ERRCODE='22023'; END IF;
 v_po := nullif(f->>'purchase_order_id','')::uuid;
 IF v_po IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.purchase_orders po WHERE po.id = v_po AND po.organization_id = p_organization_id AND po.supplier_id = s.id AND po.status <> 'draft' AND po.status <> 'cancelled') THEN
  RAISE EXCEPTION 'That purchase order is not a sent order from this supplier' USING ERRCODE='22023';
 END IF;
 IF nullif(btrim(coalesce(f->>'supplier_reference','')),'') IS NULL THEN RAISE EXCEPTION 'Enter the supplier''s invoice number' USING ERRCODE='22023'; END IF;
 v_date := coalesce((f->>'bill_date')::date, current_date);
 v_sub := round((f->>'subtotal')::numeric, 2); v_tax := round(coalesce((f->>'tax_total')::numeric, 0), 2);
 IF v_sub IS NULL OR v_sub < 0 OR v_tax < 0 THEN RAISE EXCEPTION 'Enter the amounts' USING ERRCODE='22023'; END IF;
 IF p_bill_id IS NULL THEN
  INSERT INTO public.supplier_bills(organization_id, supplier_id, purchase_order_id, supplier_reference, bill_date, due_date, currency, subtotal, tax_total, total, description, attachment_key, created_by)
  VALUES (p_organization_id, s.id, v_po, btrim(f->>'supplier_reference'), v_date, coalesce((f->>'due_date')::date, v_date + s.payment_term_days),
   upper(coalesce(nullif(btrim(f->>'currency'),''), s.currency)), v_sub, v_tax, v_sub + v_tax, nullif(btrim(f->>'description'),''), nullif(btrim(f->>'attachment_key'),''), auth.uid())
  RETURNING * INTO b;
 ELSE
  SELECT * INTO b FROM public.supplier_bills WHERE id = p_bill_id AND organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bill not found' USING ERRCODE='42501'; END IF;
  IF b.status = 'void' THEN RAISE EXCEPTION 'This bill is void' USING ERRCODE='22023'; END IF;
  IF public.supplier_bill_paid(b.id) > 0 THEN RAISE EXCEPTION 'Payments are recorded against this bill; void them first to change it' USING ERRCODE='22023'; END IF;
  v_old := to_jsonb(b);
  UPDATE public.supplier_bills SET supplier_id = s.id, purchase_order_id = v_po, supplier_reference = btrim(f->>'supplier_reference'), bill_date = v_date,
   due_date = coalesce((f->>'due_date')::date, v_date + s.payment_term_days), currency = upper(coalesce(nullif(btrim(f->>'currency'),''), currency)),
   subtotal = v_sub, tax_total = v_tax, total = v_sub + v_tax, description = nullif(btrim(f->>'description'),''),
   attachment_key = coalesce(nullif(btrim(f->>'attachment_key'),''), attachment_key), updated_at = now()
  WHERE id = b.id RETURNING * INTO b;
 END IF;
 PERFORM public.finance_audit(p_organization_id, CASE WHEN v_old IS NULL THEN 'purchases.bill_recorded' ELSE 'purchases.bill_updated' END,'supplier_bill',b.id,v_old,to_jsonb(b));
 RETURN public.supplier_bill_json(b);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'This supplier invoice number is already recorded' USING ERRCODE='23505';
 WHEN check_violation THEN RAISE EXCEPTION 'The due date cannot be before the bill date' USING ERRCODE='22023';
END $$;

CREATE OR REPLACE FUNCTION public.void_supplier_bill(p_organization_id uuid, p_bill_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE b public.supplier_bills%ROWTYPE; v_old jsonb;
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 SELECT * INTO b FROM public.supplier_bills WHERE id = p_bill_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Bill not found' USING ERRCODE='42501'; END IF;
 IF b.status = 'void' THEN RETURN public.supplier_bill_json(b); END IF;
 IF public.supplier_bill_paid(b.id) > 0 THEN RAISE EXCEPTION 'Void the payments on this bill first' USING ERRCODE='22023'; END IF;
 v_old := to_jsonb(b);
 UPDATE public.supplier_bills SET status = 'void', void_reason = btrim(p_reason), updated_at = now() WHERE id = b.id RETURNING * INTO b;
 PERFORM public.finance_audit(p_organization_id,'purchases.bill_voided','supplier_bill',b.id,v_old,to_jsonb(b),jsonb_build_object('reason',p_reason));
 RETURN public.supplier_bill_json(b);
END $$;

CREATE OR REPLACE FUNCTION public.record_supplier_payment(p_organization_id uuid, p_supplier_id uuid, p_bill_id uuid, p_payment_date date, p_amount numeric, p_currency text DEFAULT NULL, p_method_name text DEFAULT NULL, p_reference text DEFAULT NULL, p_notes text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.suppliers%ROWTYPE; b public.supplier_bills%ROWTYPE; p public.supplier_payments%ROWTYPE; v_cur text; v_date date := coalesce(p_payment_date, current_date);
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 SELECT * INTO s FROM public.suppliers WHERE id = p_supplier_id AND organization_id = p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Supplier not found' USING ERRCODE='42501'; END IF;
 IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'The amount must be above zero' USING ERRCODE='22023'; END IF;
 v_cur := upper(coalesce(nullif(btrim(p_currency),''), s.currency));
 IF p_bill_id IS NOT NULL THEN
  SELECT * INTO b FROM public.supplier_bills WHERE id = p_bill_id AND organization_id = p_organization_id AND supplier_id = s.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That bill is not from this supplier' USING ERRCODE='22023'; END IF;
  IF b.status = 'void' THEN RAISE EXCEPTION 'That bill is void' USING ERRCODE='22023'; END IF;
  IF b.currency <> v_cur THEN RAISE EXCEPTION 'The bill is in %', b.currency USING ERRCODE='22023'; END IF;
  IF round(p_amount,2) > b.total - public.supplier_bill_paid(b.id) THEN RAISE EXCEPTION 'More than the % still owed on this bill', b.total - public.supplier_bill_paid(b.id) USING ERRCODE='22023'; END IF;
 END IF;
 PERFORM public.ensure_purchasing_defaults(p_organization_id);
 INSERT INTO public.supplier_payments(organization_id, supplier_id, bill_id, payment_number, payment_date, amount, currency, method_name, reference, notes, created_by)
 VALUES (p_organization_id, s.id, p_bill_id, public.next_document_number(p_organization_id,'supplier_payment',v_date), v_date, round(p_amount,2), v_cur,
  nullif(btrim(coalesce(p_method_name,'')),''), nullif(btrim(coalesce(p_reference,'')),''), nullif(btrim(coalesce(p_notes,'')),''), auth.uid())
 RETURNING * INTO p;
 PERFORM public.finance_audit(p_organization_id,'purchases.payment_recorded','supplier_payment',p.id,NULL,to_jsonb(p));
 RETURN to_jsonb(p) || jsonb_build_object('supplier_name', s.name, 'bill_reference', b.supplier_reference);
END $$;

CREATE OR REPLACE FUNCTION public.void_supplier_payment(p_organization_id uuid, p_payment_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p public.supplier_payments%ROWTYPE; v_old jsonb;
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 SELECT * INTO p FROM public.supplier_payments WHERE id = p_payment_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found' USING ERRCODE='42501'; END IF;
 IF p.status = 'void' THEN RETURN to_jsonb(p); END IF;
 v_old := to_jsonb(p);
 UPDATE public.supplier_payments SET status = 'void', void_reason = btrim(p_reason) WHERE id = p.id RETURNING * INTO p;
 PERFORM public.finance_audit(p_organization_id,'purchases.payment_voided','supplier_payment',p.id,v_old,to_jsonb(p),jsonb_build_object('reason',p_reason));
 RETURN to_jsonb(p);
END $$;

CREATE OR REPLACE FUNCTION public.list_supplier_payments(p_organization_id uuid, p_supplier_id uuid DEFAULT NULL, p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.payment_date DESC, x.created_at DESC) FROM (
  SELECT p.payment_date, p.created_at, to_jsonb(p) || jsonb_build_object('supplier_name', s.name,
    'bill_reference', (SELECT b.supplier_reference FROM public.supplier_bills b WHERE b.id = p.bill_id)) j
  FROM public.supplier_payments p JOIN public.suppliers s ON s.id = p.supplier_id
  WHERE p.organization_id = p_organization_id AND (p_supplier_id IS NULL OR p.supplier_id = p_supplier_id)
  ORDER BY p.payment_date DESC LIMIT least(greatest(coalesce(p_limit,200),1),1000)) x), '[]'::jsonb);
END $$;

-- Aged creditors: open bill balances by days past due, per supplier and currency. Unallocated
-- supplier payments (no bill) reduce the "current" column so the total matches what is owed.
CREATE OR REPLACE FUNCTION public.get_aged_creditors(p_organization_id uuid, p_as_of date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_on date := coalesce(p_as_of, current_date);
BEGIN
 PERFORM public.require_purchases(p_organization_id);
 RETURN jsonb_build_object('as_of', v_on, 'rows', coalesce((SELECT jsonb_agg(r ORDER BY r->>'supplier_name') FROM (
  SELECT jsonb_build_object('supplier_id', x.supplier_id, 'supplier_name', s.name, 'currency', x.currency,
    'current', round(sum(x.cur),2), 'days_1_30', round(sum(x.d30),2), 'days_31_60', round(sum(x.d60),2), 'days_61_90', round(sum(x.d90),2),
    'days_90_plus', round(sum(x.d90p),2), 'total', round(sum(x.cur + x.d30 + x.d60 + x.d90 + x.d90p),2), 'oldest_due_date', min(x.due)) r
  FROM (
   SELECT b.supplier_id, b.currency, b.due_date due,
    CASE WHEN v_on - b.due_date <= 0 THEN bal ELSE 0 END cur,
    CASE WHEN v_on - b.due_date BETWEEN 1 AND 30 THEN bal ELSE 0 END d30,
    CASE WHEN v_on - b.due_date BETWEEN 31 AND 60 THEN bal ELSE 0 END d60,
    CASE WHEN v_on - b.due_date BETWEEN 61 AND 90 THEN bal ELSE 0 END d90,
    CASE WHEN v_on - b.due_date > 90 THEN bal ELSE 0 END d90p
   FROM (SELECT b.*, b.total - coalesce((SELECT sum(p.amount) FROM public.supplier_payments p WHERE p.bill_id = b.id AND p.status = 'recorded' AND p.payment_date <= v_on), 0) bal
         FROM public.supplier_bills b WHERE b.organization_id = p_organization_id AND b.status = 'open' AND b.bill_date <= v_on) b
   WHERE b.bal <> 0
   UNION ALL
   SELECT p.supplier_id, p.currency, NULL, -p.amount, 0, 0, 0, 0 FROM public.supplier_payments p
   WHERE p.organization_id = p_organization_id AND p.status = 'recorded' AND p.bill_id IS NULL AND p.payment_date <= v_on
  ) x JOIN public.suppliers s ON s.id = x.supplier_id
  GROUP BY x.supplier_id, s.name, x.currency
  HAVING round(sum(x.cur + x.d30 + x.d60 + x.d90 + x.d90p),2) <> 0) q(r)), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------------------------------------
-- Expense claims
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_expense_categories(p_organization_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT (public.is_active_user() AND (public.is_org_member(p_organization_id) OR public.is_platform_admin())) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM public.ensure_finance_defaults(p_organization_id);
 RETURN jsonb_build_object('categories', to_jsonb((SELECT expense_categories FROM public.finance_settings WHERE organization_id = p_organization_id)),
  'base_currency', public.base_currency_of(p_organization_id));
END $$;

CREATE OR REPLACE FUNCTION public.save_expense_categories(p_organization_id uuid, p_categories text[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_old text[]; v_new text[];
BEGIN
 IF NOT (public.can_finance(p_organization_id,'finance.expenses.approve') OR public.can_finance(p_organization_id,'finance.settings.manage')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 SELECT array_agg(DISTINCT btrim(c)) INTO v_new FROM unnest(p_categories) c WHERE nullif(btrim(c),'') IS NOT NULL;
 IF coalesce(array_length(v_new,1),0) = 0 THEN RAISE EXCEPTION 'Keep at least one category' USING ERRCODE='22023'; END IF;
 PERFORM public.ensure_finance_defaults(p_organization_id);
 SELECT expense_categories INTO v_old FROM public.finance_settings WHERE organization_id = p_organization_id FOR UPDATE;
 UPDATE public.finance_settings SET expense_categories = v_new WHERE organization_id = p_organization_id;
 PERFORM public.finance_audit(p_organization_id,'finance.expense_categories_saved','finance_settings',NULL,to_jsonb(v_old),to_jsonb(v_new),jsonb_build_object('reason',p_reason));
 RETURN to_jsonb(v_new);
END $$;

CREATE OR REPLACE FUNCTION public.submit_expense_claim(p_organization_id uuid, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE f jsonb := coalesce(p_fields,'{}'::jsonb); e public.expense_claims%ROWTYPE; v_date date; v_cat text; v_amt numeric; v_tax numeric; v_job uuid; v_key text;
BEGIN
 IF NOT (public.is_active_user() AND public.is_org_member(p_organization_id)) THEN RAISE EXCEPTION 'Only members of this organization can claim expenses' USING ERRCODE='42501'; END IF;
 v_date := coalesce((f->>'expense_date')::date, current_date);
 IF v_date > current_date THEN RAISE EXCEPTION 'The expense date is in the future' USING ERRCODE='22023'; END IF;
 v_cat := btrim(coalesce(f->>'category',''));
 PERFORM public.ensure_purchasing_defaults(p_organization_id);
 IF NOT EXISTS (SELECT 1 FROM public.finance_settings fs WHERE fs.organization_id = p_organization_id AND v_cat = ANY (fs.expense_categories)) THEN RAISE EXCEPTION 'Choose a category from the list' USING ERRCODE='22023'; END IF;
 v_amt := round((f->>'amount')::numeric, 2); v_tax := round(coalesce((f->>'tax_amount')::numeric, 0), 2);
 IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter the amount' USING ERRCODE='22023'; END IF;
 IF v_tax < 0 OR v_tax > v_amt THEN RAISE EXCEPTION 'The VAT cannot be more than the amount' USING ERRCODE='22023'; END IF;
 v_job := nullif(f->>'job_id','')::uuid;
 IF v_job IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = v_job) THEN RAISE EXCEPTION 'Job not found' USING ERRCODE='22023'; END IF;
 -- Receipts live under <organization>/<claimant>/… in the expense-receipts bucket; anything else is refused.
 v_key := nullif(btrim(coalesce(f->>'receipt_object_key','')),'');
 IF v_key IS NOT NULL AND v_key NOT LIKE p_organization_id::text || '/' || auth.uid()::text || '/%' THEN RAISE EXCEPTION 'Upload the receipt again' USING ERRCODE='22023'; END IF;
 INSERT INTO public.expense_claims(organization_id, claim_number, claimant_id, expense_date, category, description, amount, tax_amount, currency, job_id, supplier_name, receipt_object_key)
 VALUES (p_organization_id, public.next_document_number(p_organization_id,'expense_claim',current_date), auth.uid(), v_date, v_cat, btrim(coalesce(f->>'description','')), v_amt, v_tax,
  upper(coalesce(nullif(btrim(f->>'currency'),''), public.base_currency_of(p_organization_id))), v_job, nullif(btrim(f->>'supplier_name'),''), v_key)
 RETURNING * INTO e;
 PERFORM public.finance_audit(p_organization_id,'expenses.claim_submitted','expense_claim',e.id,NULL,to_jsonb(e));
 RETURN public.expense_claim_json(e);
END $$;

CREATE OR REPLACE FUNCTION public.list_expense_claims(p_organization_id uuid, p_scope text DEFAULT 'mine', p_status text DEFAULT NULL, p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF p_scope = 'all' THEN
  IF NOT public.can_finance(p_organization_id,'finance.expenses.approve') THEN RAISE EXCEPTION 'Only expense approvers see everyone''s claims' USING ERRCODE='42501'; END IF;
 ELSIF NOT (public.is_active_user() AND public.is_org_member(p_organization_id)) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.created_at DESC) FROM (
  SELECT e.created_at, public.expense_claim_json(e) j FROM public.expense_claims e
  WHERE e.organization_id = p_organization_id AND (p_scope = 'all' OR e.claimant_id = auth.uid()) AND (p_status IS NULL OR e.status = p_status)
  ORDER BY e.created_at DESC LIMIT least(greatest(coalesce(p_limit,200),1),1000)) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.withdraw_expense_claim(p_organization_id uuid, p_claim_id uuid, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE e public.expense_claims%ROWTYPE; v_old jsonb;
BEGIN
 SELECT * INTO e FROM public.expense_claims WHERE id = p_claim_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND OR e.claimant_id IS DISTINCT FROM auth.uid() OR NOT public.is_active_user() THEN RAISE EXCEPTION 'Claim not found' USING ERRCODE='42501'; END IF;
 IF e.status <> 'submitted' THEN RAISE EXCEPTION 'Only claims still waiting for a decision can be withdrawn' USING ERRCODE='22023'; END IF;
 v_old := to_jsonb(e);
 UPDATE public.expense_claims SET status = 'withdrawn', decision_note = nullif(btrim(coalesce(p_reason,'')),''), updated_at = now() WHERE id = e.id RETURNING * INTO e;
 PERFORM public.finance_audit(p_organization_id,'expenses.claim_withdrawn','expense_claim',e.id,v_old,to_jsonb(e));
 RETURN public.expense_claim_json(e);
END $$;

-- approve / reject (reason required to reject). Approvers cannot decide their own claims.
CREATE OR REPLACE FUNCTION public.decide_expense_claim(p_organization_id uuid, p_claim_id uuid, p_decision text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE e public.expense_claims%ROWTYPE; v_old jsonb;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.expenses.approve') THEN RAISE EXCEPTION 'Expense approval denied' USING ERRCODE='42501'; END IF;
 IF p_decision NOT IN ('approve','reject') THEN RAISE EXCEPTION 'Unknown decision' USING ERRCODE='22023'; END IF;
 IF p_decision = 'reject' AND nullif(btrim(coalesce(p_note,'')),'') IS NULL THEN RAISE EXCEPTION 'Say why the claim is rejected' USING ERRCODE='22023'; END IF;
 SELECT * INTO e FROM public.expense_claims WHERE id = p_claim_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Claim not found' USING ERRCODE='42501'; END IF;
 IF e.claimant_id = auth.uid() THEN RAISE EXCEPTION 'Someone else must decide your own claim' USING ERRCODE='42501'; END IF;
 IF e.status <> 'submitted' THEN RAISE EXCEPTION 'This claim has already been decided' USING ERRCODE='22023'; END IF;
 v_old := to_jsonb(e);
 UPDATE public.expense_claims SET status = CASE p_decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END, decided_by = auth.uid(), decided_at = now(),
  decision_note = nullif(btrim(coalesce(p_note,'')),''), updated_at = now() WHERE id = e.id RETURNING * INTO e;
 PERFORM public.finance_audit(p_organization_id,'expenses.claim_'||e.status,'expense_claim',e.id,v_old,to_jsonb(e));
 RETURN public.expense_claim_json(e);
END $$;

CREATE OR REPLACE FUNCTION public.mark_expense_claim_paid(p_organization_id uuid, p_claim_id uuid, p_paid_on date DEFAULT NULL, p_reference text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE e public.expense_claims%ROWTYPE; v_old jsonb;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.expenses.approve') THEN RAISE EXCEPTION 'Expense approval denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO e FROM public.expense_claims WHERE id = p_claim_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Claim not found' USING ERRCODE='42501'; END IF;
 IF e.status <> 'approved' THEN RAISE EXCEPTION 'Only approved claims can be paid' USING ERRCODE='22023'; END IF;
 v_old := to_jsonb(e);
 UPDATE public.expense_claims SET status = 'paid', paid_by = auth.uid(), paid_at = coalesce(p_paid_on, current_date), paid_reference = nullif(btrim(coalesce(p_reference,'')),''), updated_at = now()
 WHERE id = e.id RETURNING * INTO e;
 PERFORM public.finance_audit(p_organization_id,'expenses.claim_paid','expense_claim',e.id,v_old,to_jsonb(e));
 RETURN public.expense_claim_json(e);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Sage: send suppliers (and, when switched on, supplier payments); land Sage suppliers and
-- supplier invoices; compare.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.integration_purchasing_pending_impl(p_connection_id uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; v_from date; v_limit integer := least(greatest(coalesce(p_limit,50),1),200);
BEGIN
 SELECT * INTO c FROM public.integration_connections WHERE id = p_connection_id;
 v_from := coalesce(nullif(c.settings->>'start_date','')::date, date '1900-01-01');
 RETURN coalesce((SELECT jsonb_agg(x.j) FROM (
  (SELECT jsonb_build_object('entity_type','supplier','local_id',s.id,'payload',jsonb_build_object('name',s.name,'tpin',s.tpin,'email',s.email,'phone',s.phone,'contact_name',s.contact_name,'address',s.address,'currency',s.currency),
     'last_error', (SELECT l.message FROM public.integration_sync_log l WHERE l.connection_id = c.id AND l.local_id = s.id AND NOT l.ok ORDER BY l.created_at DESC LIMIT 1)) j
   FROM public.suppliers s
   WHERE s.organization_id = c.organization_id AND s.status = 'active' AND coalesce(c.settings->'purchasing'->>'suppliers','push') = 'push'
     AND public.integration_external_id(c.id,'supplier',s.id) IS NULL
   ORDER BY s.created_at LIMIT v_limit)
  UNION ALL
  (SELECT jsonb_build_object('entity_type','supplier_payment','local_id',p.id,'payload',jsonb_build_object('payment_number',p.payment_number,'payment_date',p.payment_date,'amount',p.amount,'currency',p.currency,
     'reference',p.reference,'bill_reference',(SELECT b.supplier_reference FROM public.supplier_bills b WHERE b.id = p.bill_id),'supplier_external_id',public.integration_external_id(c.id,'supplier',p.supplier_id)),
     'last_error', (SELECT l.message FROM public.integration_sync_log l WHERE l.connection_id = c.id AND l.local_id = p.id AND NOT l.ok ORDER BY l.created_at DESC LIMIT 1)) j
   FROM public.supplier_payments p
   WHERE p.organization_id = c.organization_id AND p.status = 'recorded' AND p.created_via = 'app' AND p.payment_date >= v_from
     AND coalesce(c.settings->'purchasing'->>'supplier_payments','off') = 'push'
     AND public.integration_external_id(c.id,'supplier',p.supplier_id) IS NOT NULL
     AND public.integration_external_id(c.id,'supplier_payment',p.id) IS NULL
   ORDER BY p.payment_date, p.created_at LIMIT v_limit)) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.integration_purchasing_result_impl(p_connection_id uuid, p_via text, p_entity_type text, p_local_id uuid, p_ok boolean, p_external_id text, p_message text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; v_ext text := nullif(btrim(coalesce(p_external_id,'')),''); v_existing text; v_found boolean;
BEGIN
 SELECT * INTO c FROM public.integration_connections WHERE id = p_connection_id;
 IF p_entity_type NOT IN ('supplier','supplier_payment') THEN RAISE EXCEPTION 'Unknown record type' USING ERRCODE='22023'; END IF;
 v_found := CASE p_entity_type WHEN 'supplier' THEN EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = p_local_id AND s.organization_id = c.organization_id)
   ELSE EXISTS (SELECT 1 FROM public.supplier_payments p WHERE p.id = p_local_id AND p.organization_id = c.organization_id) END;
 IF NOT coalesce(v_found,false) THEN RAISE EXCEPTION 'Record not found' USING ERRCODE='42501'; END IF;
 IF p_ok THEN
  IF v_ext IS NULL THEN RAISE EXCEPTION 'A successful sync needs the Sage id' USING ERRCODE='22023'; END IF;
  v_existing := public.integration_external_id(c.id, p_entity_type, p_local_id);
  IF v_existing IS NOT NULL AND v_existing <> v_ext THEN RAISE EXCEPTION 'This record is already linked to Sage id %', v_existing USING ERRCODE='23505'; END IF;
  IF v_existing IS NULL THEN INSERT INTO public.integration_external_ids(connection_id, entity_type, local_id, external_id, source, created_by) VALUES (c.id, p_entity_type, p_local_id, v_ext, 'push', auth.uid()); END IF;
 END IF;
 INSERT INTO public.integration_sync_log(connection_id, organization_id, direction, entity_type, local_id, external_id, ok, message, via, actor_user_id)
 VALUES (c.id, c.organization_id, 'push', p_entity_type, p_local_id, v_ext, p_ok, left(p_message,2000), p_via, auth.uid());
 UPDATE public.integration_connections SET last_push_at = now() WHERE id = c.id;
 RETURN jsonb_build_object('entity_type', p_entity_type, 'local_id', p_local_id, 'external_id', v_ext, 'ok', p_ok);
END $$;

-- Store what Sage returned. p_rows: [{external_id, data:{…normalised…}, raw:{…}}]. Suppliers whose
-- name matches exactly one unlinked active supplier here are NOT linked automatically (a person
-- confirms the link); the comparison screen suggests the match.
CREATE OR REPLACE FUNCTION public.integration_store_sage_records_impl(p_connection_id uuid, p_via text, p_entity_type text, p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; r jsonb; v_new integer := 0; v_seen integer := 0; v_ext text; v_inserted boolean;
BEGIN
 SELECT * INTO c FROM public.integration_connections WHERE id = p_connection_id;
 IF p_entity_type NOT IN ('supplier','supplier_invoice') THEN RAISE EXCEPTION 'Unknown record type' USING ERRCODE='22023'; END IF;
 IF coalesce(c.settings->'purchasing'->>'pull','on') <> 'on' THEN RAISE EXCEPTION 'Pulling suppliers and supplier invoices from Sage is switched off for this connection' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(coalesce(p_rows,'null'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'Rows must be a list' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_rows) > 1000 THEN RAISE EXCEPTION 'At most 1000 rows at a time' USING ERRCODE='22023'; END IF;
 FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
  v_ext := nullif(btrim(coalesce(r->>'external_id','')),'');
  CONTINUE WHEN v_ext IS NULL OR length(v_ext) > 100;
  v_seen := v_seen + 1;
  INSERT INTO public.integration_sage_records(connection_id, organization_id, entity_type, external_id, data, raw)
  VALUES (c.id, c.organization_id, p_entity_type, v_ext, coalesce(r->'data','{}'::jsonb), coalesce(r->'raw','{}'::jsonb))
  ON CONFLICT (connection_id, entity_type, external_id) DO UPDATE SET data = EXCLUDED.data, raw = EXCLUDED.raw, pulled_at = now()
  RETURNING (xmax = 0) INTO v_inserted;
  IF v_inserted THEN v_new := v_new + 1; END IF;
 END LOOP;
 INSERT INTO public.integration_sync_log(connection_id, organization_id, direction, entity_type, ok, message, details, via, actor_user_id)
 VALUES (c.id, c.organization_id, 'pull', p_entity_type, true, format('%s %s read from Sage (%s new)', v_seen, replace(p_entity_type,'_',' ')||'s', v_new), jsonb_build_object('seen',v_seen,'new',v_new), p_via, auth.uid());
 UPDATE public.integration_connections SET last_pull_at = now() WHERE id = c.id;
 RETURN jsonb_build_object('entity_type', p_entity_type, 'seen', v_seen, 'new', v_new);
END $$;

CREATE OR REPLACE FUNCTION public.integration_purchasing_pending(p_organization_id uuid, p_connection_id uuid, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 IF NOT public.can_run_integration(p_organization_id) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 RETURN public.integration_purchasing_pending_impl(c.id, p_limit);
END $$;

CREATE OR REPLACE FUNCTION public.integration_purchasing_result(p_organization_id uuid, p_connection_id uuid, p_entity_type text, p_local_id uuid, p_ok boolean, p_external_id text, p_message text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 IF NOT public.can_run_integration(p_organization_id) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 IF c.status <> 'active' THEN RAISE EXCEPTION 'Turn the connection on before syncing' USING ERRCODE='22023'; END IF;
 RETURN public.integration_purchasing_result_impl(c.id, 'app', p_entity_type, p_local_id, p_ok, p_external_id, p_message);
END $$;

CREATE OR REPLACE FUNCTION public.integration_store_sage_records(p_organization_id uuid, p_connection_id uuid, p_entity_type text, p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 IF NOT public.can_run_integration(p_organization_id) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 IF c.status <> 'active' THEN RAISE EXCEPTION 'Turn the connection on before syncing' USING ERRCODE='22023'; END IF;
 RETURN public.integration_store_sage_records_impl(c.id, 'app', p_entity_type, p_rows);
END $$;

-- Purchasing switches for a connection: {"suppliers":"push|off","supplier_payments":"push|off","pull":"on|off"}.
CREATE OR REPLACE FUNCTION public.save_purchasing_sync_settings(p_organization_id uuid, p_connection_id uuid, p_settings jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; k text; v text; v_old jsonb;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.settings.manage') THEN RAISE EXCEPTION 'Only finance settings managers can change Sage connections' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(coalesce(p_settings,'null'::jsonb)) <> 'object' THEN RAISE EXCEPTION 'Settings must be an object' USING ERRCODE='22023'; END IF;
 FOR k, v IN SELECT key, value #>> '{}' FROM jsonb_each(p_settings) LOOP
  IF NOT ((k IN ('suppliers','supplier_payments') AND v IN ('push','off')) OR (k = 'pull' AND v IN ('on','off'))) THEN
   RAISE EXCEPTION 'Unknown purchasing sync setting %=%', k, v USING ERRCODE='22023';
  END IF;
 END LOOP;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 IF c.status = 'archived' THEN RAISE EXCEPTION 'This connection is archived' USING ERRCODE='22023'; END IF;
 v_old := c.settings->'purchasing';
 UPDATE public.integration_connections SET settings = jsonb_set(settings, '{purchasing}', coalesce(settings->'purchasing','{}'::jsonb) || p_settings), updated_by = auth.uid(), updated_at = now()
 WHERE id = c.id RETURNING * INTO c;
 PERFORM public.finance_audit(p_organization_id,'integration.purchasing_sync_saved','integration_connection',c.id,v_old,c.settings->'purchasing',jsonb_build_object('reason',p_reason));
 RETURN public.integration_connection_json(c.id);
END $$;

-- Link a supplier here to a Sage supplier by hand (previous link kept as 'replaced').
CREATE OR REPLACE FUNCTION public.link_sage_supplier(p_organization_id uuid, p_connection_id uuid, p_supplier_id uuid, p_external_id text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; v_ext text := nullif(btrim(coalesce(p_external_id,'')),''); v_old text;
BEGIN
 IF NOT (public.can_purchases(p_organization_id) AND public.can_run_integration(p_organization_id)) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 IF v_ext IS NULL THEN RAISE EXCEPTION 'Enter the Sage id' USING ERRCODE='22023'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 IF NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = p_supplier_id AND s.organization_id = p_organization_id) THEN RAISE EXCEPTION 'Supplier not found' USING ERRCODE='42501'; END IF;
 IF EXISTS (SELECT 1 FROM public.integration_external_ids e WHERE e.connection_id = c.id AND e.entity_type = 'supplier' AND e.external_id = v_ext AND e.status = 'active' AND e.local_id <> p_supplier_id) THEN
  RAISE EXCEPTION 'Sage supplier % is already linked to another supplier', v_ext USING ERRCODE='23505';
 END IF;
 v_old := public.integration_external_id(c.id,'supplier',p_supplier_id);
 IF v_old = v_ext THEN RETURN jsonb_build_object('supplier_id',p_supplier_id,'external_id',v_ext,'unchanged',true); END IF;
 UPDATE public.integration_external_ids SET status = 'replaced' WHERE connection_id = c.id AND entity_type = 'supplier' AND local_id = p_supplier_id AND status = 'active';
 INSERT INTO public.integration_external_ids(connection_id, entity_type, local_id, external_id, source, created_by) VALUES (c.id,'supplier',p_supplier_id,v_ext,'manual',auth.uid());
 INSERT INTO public.integration_sync_log(connection_id, organization_id, direction, entity_type, local_id, external_id, ok, message, details, via, actor_user_id)
 VALUES (c.id, c.organization_id, 'map', 'supplier', p_supplier_id, v_ext, true, 'Linked by hand', jsonb_build_object('previous', v_old, 'reason', p_reason), 'app', auth.uid());
 PERFORM public.finance_audit(p_organization_id,'integration.record_linked','supplier',p_supplier_id,jsonb_build_object('external_id',v_old),jsonb_build_object('external_id',v_ext),jsonb_build_object('reason',p_reason,'connection',c.id));
 RETURN jsonb_build_object('supplier_id',p_supplier_id,'external_id',v_ext,'previous',v_old);
END $$;

-- Create a supplier here from a Sage supplier, and link them.
CREATE OR REPLACE FUNCTION public.import_sage_supplier(p_organization_id uuid, p_connection_id uuid, p_external_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; r public.integration_sage_records%ROWTYPE; s public.suppliers%ROWTYPE; d jsonb;
BEGIN
 IF NOT (public.can_purchases(p_organization_id) AND public.can_run_integration(p_organization_id)) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 SELECT * INTO r FROM public.integration_sage_records WHERE connection_id = c.id AND entity_type = 'supplier' AND external_id = btrim(p_external_id);
 IF NOT FOUND THEN RAISE EXCEPTION 'Pull suppliers from Sage first' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM public.integration_external_ids e WHERE e.connection_id = c.id AND e.entity_type = 'supplier' AND e.external_id = r.external_id AND e.status = 'active') THEN
  RAISE EXCEPTION 'This Sage supplier is already linked' USING ERRCODE='22023';
 END IF;
 d := r.data;
 IF nullif(btrim(coalesce(d->>'name','')),'') IS NULL THEN RAISE EXCEPTION 'The Sage supplier has no name' USING ERRCODE='22023'; END IF;
 INSERT INTO public.suppliers(organization_id, name, tpin, email, phone, contact_name, address, currency, created_via, created_by)
 VALUES (p_organization_id, left(btrim(d->>'name'),100), nullif(btrim(d->>'tax_reference'),''), nullif(btrim(d->>'email'),''), nullif(btrim(d->>'phone'),''),
  nullif(btrim(d->>'contact_name'),''), nullif(btrim(d->>'address'),''), public.base_currency_of(p_organization_id), 'sage', auth.uid())
 RETURNING * INTO s;
 INSERT INTO public.integration_external_ids(connection_id, entity_type, local_id, external_id, source, created_by) VALUES (c.id,'supplier',s.id,r.external_id,'pull',auth.uid());
 INSERT INTO public.integration_sync_log(connection_id, organization_id, direction, entity_type, local_id, external_id, ok, message, via, actor_user_id)
 VALUES (c.id, c.organization_id, 'pull', 'supplier', s.id, r.external_id, true, 'Supplier created from Sage', 'app', auth.uid());
 PERFORM public.finance_audit(p_organization_id,'purchases.supplier_created','supplier',s.id,NULL,to_jsonb(s),jsonb_build_object('via','sage','sage_id',r.external_id));
 RETURN public.supplier_json(s);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'A supplier with this name already exists here; link it instead' USING ERRCODE='23505';
END $$;

-- Record a Sage supplier invoice as a bill here (the supplier must be linked first).
CREATE OR REPLACE FUNCTION public.import_sage_supplier_invoice(p_organization_id uuid, p_connection_id uuid, p_external_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE; r public.integration_sage_records%ROWTYPE; d jsonb; v_sup uuid; b public.supplier_bills%ROWTYPE; v_total numeric; v_tax numeric; v_date date;
BEGIN
 IF NOT (public.can_purchases(p_organization_id) AND public.can_run_integration(p_organization_id)) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 SELECT * INTO r FROM public.integration_sage_records WHERE connection_id = c.id AND entity_type = 'supplier_invoice' AND external_id = btrim(p_external_id);
 IF NOT FOUND THEN RAISE EXCEPTION 'Pull supplier invoices from Sage first' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM public.integration_external_ids e WHERE e.connection_id = c.id AND e.entity_type = 'supplier_bill' AND e.external_id = r.external_id AND e.status = 'active') THEN
  RAISE EXCEPTION 'This Sage invoice is already recorded here' USING ERRCODE='22023';
 END IF;
 d := r.data;
 SELECT e.local_id INTO v_sup FROM public.integration_external_ids e WHERE e.connection_id = c.id AND e.entity_type = 'supplier' AND e.external_id = d->>'supplier_external_id' AND e.status = 'active';
 IF v_sup IS NULL THEN RAISE EXCEPTION 'Link or import this invoice''s supplier first' USING ERRCODE='22023'; END IF;
 v_total := (d->>'total')::numeric; v_tax := coalesce((d->>'tax')::numeric, 0); v_date := (d->>'date')::date;
 IF v_total IS NULL OR v_date IS NULL OR nullif(btrim(coalesce(d->>'document_number','')),'') IS NULL THEN
  RAISE EXCEPTION 'Sage did not give a number, date and total for this invoice; record it by hand' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.supplier_bills(organization_id, supplier_id, supplier_reference, bill_date, due_date, currency, subtotal, tax_total, total, description, created_via, created_by)
 VALUES (p_organization_id, v_sup, left(btrim(d->>'document_number'),100), v_date, greatest(coalesce((d->>'due_date')::date, v_date), v_date), public.base_currency_of(p_organization_id),
  v_total - v_tax, v_tax, v_total, nullif(left(coalesce(d->>'reference',''),500),''), 'sage', auth.uid())
 RETURNING * INTO b;
 INSERT INTO public.integration_external_ids(connection_id, entity_type, local_id, external_id, source, created_by) VALUES (c.id,'supplier_bill',b.id,r.external_id,'pull',auth.uid());
 INSERT INTO public.integration_sync_log(connection_id, organization_id, direction, entity_type, local_id, external_id, ok, message, via, actor_user_id)
 VALUES (c.id, c.organization_id, 'pull', 'supplier_bill', b.id, r.external_id, true, 'Bill '||b.supplier_reference||' recorded from Sage', 'app', auth.uid());
 PERFORM public.finance_audit(p_organization_id,'purchases.bill_recorded','supplier_bill',b.id,NULL,to_jsonb(b),jsonb_build_object('via','sage','sage_id',r.external_id));
 RETURN public.supplier_bill_json(b);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'This supplier invoice number is already recorded here' USING ERRCODE='23505';
END $$;

-- Side-by-side: Sage's view vs the app's, for suppliers (balance) and supplier invoices (total and
-- what is still owed). Matches a Sage invoice to a bill by link first, then by supplier + number.
CREATE OR REPLACE FUNCTION public.get_sage_purchasing_comparison(p_organization_id uuid, p_connection_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN
 IF NOT (public.can_purchases(p_organization_id) AND public.can_run_integration(p_organization_id)) THEN RAISE EXCEPTION 'Integration access denied' USING ERRCODE='42501'; END IF;
 c := public.integration_connection_row(p_organization_id, p_connection_id);
 RETURN jsonb_build_object(
  'last_pulled', (SELECT max(pulled_at) FROM public.integration_sage_records WHERE connection_id = c.id),
  'suppliers', coalesce((SELECT jsonb_agg(x.j ORDER BY x.j->>'sage_name') FROM (
    SELECT jsonb_build_object('external_id', r.external_id, 'sage_name', r.data->>'name', 'sage_balance', (r.data->>'balance')::numeric, 'sage_active', r.data->'active',
     'supplier_id', s.id, 'supplier_name', s.name,
     'local_outstanding', CASE WHEN s.id IS NULL THEN NULL ELSE (public.supplier_json(s)->>'outstanding')::numeric END,
     'suggested_supplier_id', CASE WHEN s.id IS NULL THEN (SELECT min(s2.id::text)::uuid FROM public.suppliers s2 WHERE s2.organization_id = p_organization_id AND s2.status = 'active'
        AND lower(btrim(s2.name)) = lower(btrim(r.data->>'name')) AND public.integration_external_id(c.id,'supplier',s2.id) IS NULL) END,
     'state', CASE WHEN s.id IS NULL THEN 'not_linked'
       WHEN (r.data->>'balance') IS NULL THEN 'linked'
       WHEN abs((r.data->>'balance')::numeric - (public.supplier_json(s)->>'outstanding')::numeric) < 0.005 THEN 'matches' ELSE 'differs' END) j
    FROM public.integration_sage_records r
    LEFT JOIN public.integration_external_ids e ON e.connection_id = c.id AND e.entity_type = 'supplier' AND e.external_id = r.external_id AND e.status = 'active'
    LEFT JOIN public.suppliers s ON s.id = e.local_id
    WHERE r.connection_id = c.id AND r.entity_type = 'supplier') x), '[]'::jsonb),
  'local_suppliers_not_in_sage', coalesce((SELECT jsonb_agg(jsonb_build_object('supplier_id', s.id, 'name', s.name) ORDER BY s.name) FROM public.suppliers s
    WHERE s.organization_id = p_organization_id AND s.status = 'active' AND public.integration_external_id(c.id,'supplier',s.id) IS NULL), '[]'::jsonb),
  'invoices', coalesce((SELECT jsonb_agg(x.j ORDER BY x.j->>'date' DESC) FROM (
    SELECT jsonb_build_object('external_id', r.external_id, 'document_number', r.data->>'document_number', 'date', r.data->>'date', 'due_date', r.data->>'due_date',
     'sage_supplier_name', coalesce(r.data->>'supplier_name', (SELECT r2.data->>'name' FROM public.integration_sage_records r2 WHERE r2.connection_id = c.id AND r2.entity_type = 'supplier' AND r2.external_id = r.data->>'supplier_external_id')),
     'sage_total', (r.data->>'total')::numeric, 'sage_amount_due', (r.data->>'amount_due')::numeric,
     'bill_id', b.id, 'bill_total', b.total, 'bill_balance', CASE WHEN b.id IS NULL THEN NULL ELSE b.total - public.supplier_bill_paid(b.id) END,
     'supplier_linked', sl.local_id IS NOT NULL,
     'state', CASE WHEN b.id IS NULL THEN 'missing_here'
       WHEN abs(coalesce((r.data->>'total')::numeric, b.total) - b.total) >= 0.005 THEN 'total_differs'
       WHEN (r.data->>'amount_due') IS NOT NULL AND abs((r.data->>'amount_due')::numeric - (b.total - public.supplier_bill_paid(b.id))) >= 0.005 THEN 'balance_differs'
       ELSE 'matches' END) j
    FROM public.integration_sage_records r
    LEFT JOIN public.integration_external_ids sl ON sl.connection_id = c.id AND sl.entity_type = 'supplier' AND sl.external_id = r.data->>'supplier_external_id' AND sl.status = 'active'
    LEFT JOIN LATERAL (
      SELECT bb.* FROM public.supplier_bills bb WHERE bb.organization_id = p_organization_id AND bb.status = 'open' AND (
        bb.id = (SELECT e.local_id FROM public.integration_external_ids e WHERE e.connection_id = c.id AND e.entity_type = 'supplier_bill' AND e.external_id = r.external_id AND e.status = 'active')
        OR (sl.local_id IS NOT NULL AND bb.supplier_id = sl.local_id AND lower(btrim(bb.supplier_reference)) = lower(btrim(coalesce(r.data->>'document_number','')))))
      ORDER BY bb.created_at LIMIT 1) b ON true
    WHERE r.connection_id = c.id AND r.entity_type = 'supplier_invoice') x), '[]'::jsonb),
  'local_bills_not_in_sage', coalesce((SELECT jsonb_agg(jsonb_build_object('bill_id', b.id, 'supplier_name', s.name, 'supplier_reference', b.supplier_reference, 'bill_date', b.bill_date, 'total', b.total) ORDER BY b.bill_date DESC)
    FROM public.supplier_bills b JOIN public.suppliers s ON s.id = b.supplier_id
    WHERE b.organization_id = p_organization_id AND b.status = 'open'
      AND NOT EXISTS (SELECT 1 FROM public.integration_external_ids e WHERE e.connection_id = c.id AND e.entity_type = 'supplier_bill' AND e.local_id = b.id AND e.status = 'active')
      AND NOT EXISTS (SELECT 1 FROM public.integration_sage_records r JOIN public.integration_external_ids sl ON sl.connection_id = c.id AND sl.entity_type = 'supplier' AND sl.external_id = r.data->>'supplier_external_id' AND sl.status = 'active'
        WHERE r.connection_id = c.id AND r.entity_type = 'supplier_invoice' AND sl.local_id = b.supplier_id AND lower(btrim(coalesce(r.data->>'document_number',''))) = lower(btrim(b.supplier_reference)))), '[]'::jsonb));
END $$;

-- Scheduled sync (service role only, same switch as 0019).
CREATE OR REPLACE FUNCTION public.cron_purchasing_pending(p_connection_id uuid, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN c := public.cron_integration_connection(p_connection_id); RETURN public.integration_purchasing_pending_impl(c.id, p_limit); END $$;

CREATE OR REPLACE FUNCTION public.cron_purchasing_result(p_connection_id uuid, p_entity_type text, p_local_id uuid, p_ok boolean, p_external_id text, p_message text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN c := public.cron_integration_connection(p_connection_id); RETURN public.integration_purchasing_result_impl(c.id, 'schedule', p_entity_type, p_local_id, p_ok, p_external_id, p_message); END $$;

CREATE OR REPLACE FUNCTION public.cron_store_sage_records(p_connection_id uuid, p_entity_type text, p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.integration_connections%ROWTYPE;
BEGIN c := public.cron_integration_connection(p_connection_id); RETURN public.integration_store_sage_records_impl(c.id, 'schedule', p_entity_type, p_rows); END $$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.ensure_purchasing_defaults(uuid)','public.can_purchases(uuid)','public.require_purchases(uuid)','public.base_currency_of(uuid)',
  'public.supplier_bill_paid(uuid)','public.supplier_bill_json(public.supplier_bills)','public.supplier_json(public.suppliers)',
  'public.purchase_order_json(public.purchase_orders,boolean)','public.expense_claim_json(public.expense_claims)','public.guard_goods_receipts()',
  'public.integration_purchasing_pending_impl(uuid,integer)','public.integration_purchasing_result_impl(uuid,text,text,uuid,boolean,text,text)',
  'public.integration_store_sage_records_impl(uuid,text,text,jsonb)']
 LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f); END LOOP;
 FOREACH f IN ARRAY ARRAY['public.cron_purchasing_pending(uuid,integer)','public.cron_purchasing_result(uuid,text,uuid,boolean,text,text)','public.cron_store_sage_records(uuid,text,jsonb)']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY['public.get_my_purchasing_permissions(uuid)','public.list_suppliers(uuid,text,boolean)','public.save_supplier(uuid,uuid,jsonb)',
  'public.set_supplier_status(uuid,uuid,text,text)','public.list_purchase_orders(uuid,text,uuid,text,integer,integer)','public.get_purchase_order(uuid,uuid)',
  'public.save_purchase_order(uuid,uuid,jsonb,jsonb)','public.purchase_order_action(uuid,uuid,text,text)','public.receive_purchase_order(uuid,uuid,jsonb,text,text)',
  'public.list_supplier_bills(uuid,text,uuid,text)','public.save_supplier_bill(uuid,uuid,jsonb)','public.void_supplier_bill(uuid,uuid,text)',
  'public.record_supplier_payment(uuid,uuid,uuid,date,numeric,text,text,text,text)','public.void_supplier_payment(uuid,uuid,text)',
  'public.list_supplier_payments(uuid,uuid,integer)','public.get_aged_creditors(uuid,date)',
  'public.get_expense_categories(uuid)','public.save_expense_categories(uuid,text[],text)','public.submit_expense_claim(uuid,jsonb)',
  'public.list_expense_claims(uuid,text,text,integer)','public.withdraw_expense_claim(uuid,uuid,text)','public.decide_expense_claim(uuid,uuid,text,text)',
  'public.mark_expense_claim_paid(uuid,uuid,date,text)',
  'public.integration_purchasing_pending(uuid,uuid,integer)','public.integration_purchasing_result(uuid,uuid,text,uuid,boolean,text,text)',
  'public.integration_store_sage_records(uuid,uuid,text,jsonb)','public.save_purchasing_sync_settings(uuid,uuid,jsonb,text)','public.link_sage_supplier(uuid,uuid,uuid,text,text)','public.import_sage_supplier(uuid,uuid,text)',
  'public.import_sage_supplier_invoice(uuid,uuid,text)','public.get_sage_purchasing_comparison(uuid,uuid)']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
 END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------
-- Storage: private `expense-receipts` bucket, path <organization>/<claimant user id>/<time>-<name>.
-- Create the bucket in the dashboard, then these policies:
-- CREATE POLICY "expense receipts read" ON storage.objects FOR SELECT TO authenticated
--  USING (bucket_id = 'expense-receipts' AND ((storage.foldername(name))[2] = auth.uid()::text
--   OR public.can_finance((storage.foldername(name))[1]::uuid, 'finance.expenses.approve')));
-- CREATE POLICY "expense receipts write" ON storage.objects FOR INSERT TO authenticated
--  WITH CHECK (bucket_id = 'expense-receipts' AND (storage.foldername(name))[2] = auth.uid()::text
--   AND public.is_org_member((storage.foldername(name))[1]::uuid));
-- Supplier bill copies go in the existing private `finance-files` bucket under <organization>/bills/….
-- ---------------------------------------------------------------------------------------------

-- 0014: quotations, pro-formas, invoices, credit/debit notes, payments and client-portal access.
--
-- Rules (see docs/remaining-build-plan-2026-12-16.md sections 2, 4, 5, 8):
--  * Drafts are freely editable. Quotes and pro-formas are numbered when sent and can be revised
--    (each revision is kept). Invoices, credit notes and debit notes are numbered when ISSUED and are
--    then final: no edits, no void — a mistake is corrected with a credit (or debit) note.
--  * Every total is computed here, never trusted from the browser. Same rounding as
--    src/lib/finance/money.ts: line net and line tax each rounded to 2 dp; totals are sums of those.
--  * VAT registration off => every line's tax is 0 and invoices print as "Invoice".
--  * Gapless numbering from document_sequences (0013), inside the issuing transaction.
--  * Optional second approval above finance_settings.approval_threshold (approver ≠ preparer).
--  * Payments get receipt numbers, are allocated to issued invoices/debit notes, and are voided (never
--    deleted). Balances are derived (total − allocations − issued credit notes), so they cannot drift.
--  * ZRA Smart Invoice: when finance_settings.zra_enabled, issued invoices/credit notes are marked
--    zra_status='pending'; the server route (src/routes/api/public/finance.zra.ts) fiscalises them with
--    the service role and records the result via record_zra_result.
--  * Client portal: members of the client organization with finance.client.view see their own sent
--    quotes and issued invoices; finance.client.accept can accept or decline a quote.
--
-- NOT APPLIED YET (database paused). Apply after 0013, then regenerate types.

INSERT INTO public.permissions(permission_code, module, description, is_delegable) VALUES
 ('finance.client.view','finance','Client: view own quotations, invoices, payments and statements',true),
 ('finance.client.accept','finance','Client: accept or decline quotations',true)
ON CONFLICT (permission_code) DO NOTHING;

INSERT INTO public.role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM public.roles r JOIN public.organizations o ON o.id = r.organization_id
JOIN public.permissions p ON p.permission_code = ANY (CASE
  WHEN o.organization_type = 'client' AND r.name = 'Client Admin' THEN ARRAY['finance.client.view','finance.client.accept']
  WHEN o.organization_type = 'client' AND r.name IN ('Manager','Department Head') THEN ARRAY['finance.client.view']
  ELSE ARRAY[]::text[] END)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.sales_documents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 document_type text NOT NULL CHECK (document_type IN ('quote','proforma','invoice','credit_note','debit_note')),
 number text,
 status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','declined','converted','issued','void','cancelled')),
 revision integer NOT NULL DEFAULT 1,
 client_organization_id uuid NOT NULL REFERENCES public.organizations(id),
 client_location_id uuid REFERENCES public.locations(id),
 client_name text NOT NULL,
 client_address text,
 client_tpin text,
 client_email text,
 currency text NOT NULL,
 exchange_rate numeric(18,6) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
 issue_date date,
 due_date date,
 expiry_date date,
 payment_term_id uuid REFERENCES public.payment_terms(id),
 template_id uuid REFERENCES public.document_templates(id),
 reference text,
 customer_po text,
 notes text,
 terms text,
 footer text,
 subtotal numeric(14,2) NOT NULL DEFAULT 0,
 discount_total numeric(14,2) NOT NULL DEFAULT 0,
 tax_total numeric(14,2) NOT NULL DEFAULT 0,
 total numeric(14,2) NOT NULL DEFAULT 0,
 vat_registered boolean NOT NULL DEFAULT false,
 seller_tpin text,
 source_quote_id uuid REFERENCES public.sales_documents(id),
 original_document_id uuid REFERENCES public.sales_documents(id),
 job_id uuid REFERENCES public.jobs(id),
 store_order_id uuid REFERENCES public.store_orders(id),
 approval_status text NOT NULL DEFAULT 'not_required' CHECK (approval_status IN ('not_required','pending','approved')),
 approved_by uuid REFERENCES public.profiles(id),
 approved_at timestamptz,
 sent_at timestamptz,
 responded_at timestamptz,
 responded_by uuid REFERENCES public.profiles(id),
 response_name text,
 response_reason text,
 status_reason text,
 zra_status text NOT NULL DEFAULT 'not_applicable' CHECK (zra_status IN ('not_applicable','pending','fiscalised','failed')),
 zra_receipt_number text,
 zra_signature text,
 zra_qr_payload text,
 zra_fiscalised_at timestamptz,
 zra_error text,
 created_via text NOT NULL DEFAULT 'app' CHECK (created_via IN ('app','assistant','sage','import')),
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES public.profiles(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 issued_by uuid REFERENCES public.profiles(id),
 issued_at timestamptz,
 UNIQUE (organization_id, document_type, number)
);
CREATE INDEX IF NOT EXISTS sales_documents_org_type_idx ON public.sales_documents (organization_id, document_type, status);
CREATE INDEX IF NOT EXISTS sales_documents_client_idx ON public.sales_documents (client_organization_id);
CREATE INDEX IF NOT EXISTS sales_documents_job_idx ON public.sales_documents (job_id) WHERE job_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.sales_document_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 document_id uuid NOT NULL REFERENCES public.sales_documents(id),
 position integer NOT NULL,
 price_item_id uuid REFERENCES public.price_items(id),
 product_id uuid REFERENCES public.products(id),
 description text NOT NULL,
 quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
 unit text NOT NULL DEFAULT 'each',
 unit_price numeric(14,4) NOT NULL CHECK (unit_price >= 0),
 discount_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
 tax_code_id uuid REFERENCES public.tax_codes(id),
 tax_code text,
 tax_rate numeric(6,3) NOT NULL DEFAULT 0,
 line_discount numeric(14,2) NOT NULL DEFAULT 0,
 line_net numeric(14,2) NOT NULL DEFAULT 0,
 line_tax numeric(14,2) NOT NULL DEFAULT 0,
 line_total numeric(14,2) NOT NULL DEFAULT 0,
 UNIQUE (document_id, position)
);

-- Append-only: one row per saved revision and one at issue. Never updated.
CREATE TABLE IF NOT EXISTS public.sales_document_revisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 document_id uuid NOT NULL REFERENCES public.sales_documents(id),
 revision integer NOT NULL,
 event text NOT NULL,
 snapshot jsonb NOT NULL,
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 client_organization_id uuid NOT NULL REFERENCES public.organizations(id),
 receipt_number text NOT NULL,
 payment_date date NOT NULL,
 amount numeric(14,2) NOT NULL CHECK (amount > 0),
 currency text NOT NULL,
 payment_method_id uuid REFERENCES public.payment_methods(id),
 method_name text,
 reference text,
 notes text,
 status text NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded','void')),
 void_reason text,
 created_via text NOT NULL DEFAULT 'app' CHECK (created_via IN ('app','assistant','sage','import')),
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 voided_by uuid REFERENCES public.profiles(id),
 voided_at timestamptz,
 UNIQUE (organization_id, receipt_number)
);

CREATE TABLE IF NOT EXISTS public.payment_allocations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 payment_id uuid NOT NULL REFERENCES public.payments(id),
 document_id uuid NOT NULL REFERENCES public.sales_documents(id),
 amount numeric(14,2) NOT NULL CHECK (amount > 0),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','reversed')),
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_allocations_doc_idx ON public.payment_allocations (document_id) WHERE status = 'active';

GRANT ALL ON public.sales_documents, public.sales_document_lines, public.sales_document_revisions, public.payments, public.payment_allocations TO service_role;
ALTER TABLE public.sales_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_document_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_document_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_allocations ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sales_document_balance(p_document_id uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT d.total
  - coalesce((SELECT sum(a.amount) FROM public.payment_allocations a JOIN public.payments p ON p.id = a.payment_id WHERE a.document_id = d.id AND a.status = 'active' AND p.status = 'recorded'), 0)
  - coalesce((SELECT sum(c.total) FROM public.sales_documents c WHERE c.original_document_id = d.id AND c.document_type = 'credit_note' AND c.status = 'issued'), 0)
 FROM public.sales_documents d WHERE d.id = p_document_id;
$$;

CREATE OR REPLACE FUNCTION public.sales_document_payment_state(p_document_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT CASE WHEN d.document_type NOT IN ('invoice','debit_note') OR d.status <> 'issued' THEN NULL
  WHEN public.sales_document_balance(d.id) <= 0 THEN 'paid'
  WHEN public.sales_document_balance(d.id) < d.total THEN 'partially_paid'
  WHEN d.due_date IS NOT NULL AND d.due_date < current_date THEN 'overdue'
  ELSE 'unpaid' END
 FROM public.sales_documents d WHERE d.id = p_document_id;
$$;

CREATE OR REPLACE FUNCTION public.sales_document_json(p_document_id uuid, p_with_lines boolean DEFAULT false) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT to_jsonb(d) || jsonb_build_object(
  'balance_due', CASE WHEN d.document_type IN ('invoice','debit_note') AND d.status = 'issued' THEN public.sales_document_balance(d.id) END,
  'amount_paid', CASE WHEN d.document_type IN ('invoice','debit_note') AND d.status = 'issued' THEN d.total - public.sales_document_balance(d.id) END,
  'payment_state', public.sales_document_payment_state(d.id),
  'is_expired', d.document_type = 'quote' AND d.status = 'sent' AND d.expiry_date IS NOT NULL AND d.expiry_date < current_date,
  'original_number', (SELECT o.number FROM public.sales_documents o WHERE o.id = d.original_document_id),
  'source_quote_number', (SELECT o.number FROM public.sales_documents o WHERE o.id = d.source_quote_id),
  'job_reference', (SELECT j.reference FROM public.jobs j WHERE j.id = d.job_id),
  'order_reference', (SELECT s.reference FROM public.store_orders s WHERE s.id = d.store_order_id),
  'site_name', (SELECT l.name FROM public.locations l WHERE l.id = d.client_location_id),
  'created_by_name', (SELECT pr.full_name FROM public.profiles pr WHERE pr.id = d.created_by),
  'lines', CASE WHEN p_with_lines THEN coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.position) FROM public.sales_document_lines l WHERE l.document_id = d.id), '[]'::jsonb) END,
  'tax_breakdown', CASE WHEN p_with_lines THEN coalesce((SELECT jsonb_agg(jsonb_build_object('rate', x.rate, 'net', x.net, 'tax', x.tax) ORDER BY x.rate DESC)
     FROM (SELECT l.tax_rate AS rate, sum(l.line_net) AS net, sum(l.line_tax) AS tax FROM public.sales_document_lines l WHERE l.document_id = d.id GROUP BY l.tax_rate) x), '[]'::jsonb) END)
 FROM public.sales_documents d WHERE d.id = p_document_id;
$$;

-- Recalculates and stores lines + totals for a draft from a jsonb array of line inputs.
-- p_on: date whose tax rates apply (issue date when issuing, today while drafting).
CREATE OR REPLACE FUNCTION public.write_sales_document_lines(p_document_id uuid, p_lines jsonb, p_on date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE; l jsonb; i int := 0; v_qty numeric; v_price numeric; v_disc numeric; v_rate numeric; v_tax_id uuid; v_code text;
 v_before numeric; v_ldisc numeric; v_net numeric; v_tax numeric;
BEGIN
 SELECT * INTO d FROM public.sales_documents WHERE id = p_document_id;
 IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN RAISE EXCEPTION 'Add at least one line' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_lines) > 500 THEN RAISE EXCEPTION 'Too many lines' USING ERRCODE='22023'; END IF;
 DELETE FROM public.sales_document_lines WHERE document_id = p_document_id; -- draft lines only; callers guarantee draft
 FOR l IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
  i := i + 1;
  IF nullif(btrim(coalesce(l->>'description','')),'') IS NULL THEN RAISE EXCEPTION 'Line % needs a description', i USING ERRCODE='22023'; END IF;
  v_qty := coalesce((l->>'quantity')::numeric, 0);
  v_price := coalesce((l->>'unit_price')::numeric, -1);
  v_disc := coalesce((l->>'discount_percent')::numeric, 0);
  IF v_qty <= 0 THEN RAISE EXCEPTION 'Line % needs a quantity above zero', i USING ERRCODE='22023'; END IF;
  IF v_price < 0 THEN RAISE EXCEPTION 'Line % needs a price of zero or more', i USING ERRCODE='22023'; END IF;
  IF v_disc < 0 OR v_disc > 100 THEN RAISE EXCEPTION 'Line % discount must be 0–100%%', i USING ERRCODE='22023'; END IF;
  v_tax_id := nullif(l->>'tax_code_id','')::uuid;
  IF v_tax_id IS NULL THEN SELECT t.id INTO v_tax_id FROM public.tax_codes t WHERE t.organization_id = d.organization_id AND t.is_default AND t.status = 'active' LIMIT 1; END IF;
  IF v_tax_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.tax_codes t WHERE t.id = v_tax_id AND t.organization_id = d.organization_id) THEN RAISE EXCEPTION 'Line % has an unknown tax code', i USING ERRCODE='22023'; END IF;
  SELECT t.code INTO v_code FROM public.tax_codes t WHERE t.id = v_tax_id;
  v_rate := CASE WHEN d.vat_registered AND v_tax_id IS NOT NULL THEN coalesce(public.tax_rate_on(v_tax_id, p_on), 0) ELSE 0 END;
  v_before := round(v_qty * v_price, 2);
  v_ldisc := round(v_before * v_disc / 100, 2);
  v_net := v_before - v_ldisc;
  v_tax := round(v_net * v_rate / 100, 2);
  INSERT INTO public.sales_document_lines(document_id, position, price_item_id, product_id, description, quantity, unit, unit_price, discount_percent, tax_code_id, tax_code, tax_rate, line_discount, line_net, line_tax, line_total)
  VALUES (p_document_id, i, nullif(l->>'price_item_id','')::uuid, nullif(l->>'product_id','')::uuid, btrim(l->>'description'), v_qty, coalesce(nullif(btrim(l->>'unit'),''),'each'), v_price, v_disc,
   v_tax_id, CASE WHEN d.vat_registered THEN v_code END, v_rate, v_ldisc, v_net, v_tax, v_net + v_tax);
 END LOOP;
 UPDATE public.sales_documents s SET
  subtotal = (SELECT coalesce(sum(line_net + line_discount),0) FROM public.sales_document_lines WHERE document_id = s.id),
  discount_total = (SELECT coalesce(sum(line_discount),0) FROM public.sales_document_lines WHERE document_id = s.id),
  tax_total = (SELECT coalesce(sum(line_tax),0) FROM public.sales_document_lines WHERE document_id = s.id),
  total = (SELECT coalesce(sum(line_total),0) FROM public.sales_document_lines WHERE document_id = s.id)
 WHERE s.id = p_document_id;
END $$;
REVOKE ALL ON FUNCTION public.write_sales_document_lines(uuid,jsonb,date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.snapshot_sales_document(p_document_id uuid, p_event text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
 INSERT INTO public.sales_document_revisions(document_id, revision, event, snapshot, created_by)
 SELECT d.id, d.revision, p_event, public.sales_document_json(d.id, true), auth.uid() FROM public.sales_documents d WHERE d.id = p_document_id;
$$;
REVOKE ALL ON FUNCTION public.snapshot_sales_document(uuid,text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Create / edit drafts
-- ---------------------------------------------------------------------------------------------
-- p_header keys: client_organization_id, client_location_id, client_tpin, client_email, client_address,
--   currency, exchange_rate, payment_term_id, template_id, reference, customer_po, notes, terms,
--   original_document_id (credit/debit notes), job_id, store_order_id, created_via
-- p_lines: [{description, quantity, unit, unit_price, discount_percent, tax_code_id, price_item_id, product_id}]
CREATE OR REPLACE FUNCTION public.save_sales_document(p_organization_id uuid, p_document_id uuid, p_document_type text, p_header jsonb, p_lines jsonb, p_expected_revision integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE; fs public.finance_settings%ROWTYPE; v_client public.organizations%ROWTYPE; v_orig public.sales_documents%ROWTYPE; v_currency text; v_via text;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'You cannot prepare finance documents' USING ERRCODE='42501'; END IF;
 PERFORM public.ensure_finance_defaults(p_organization_id);
 SELECT * INTO fs FROM public.finance_settings WHERE organization_id = p_organization_id;
 v_via := coalesce(nullif(p_header->>'created_via',''),'app');
 IF v_via NOT IN ('app','assistant','sage','import') THEN v_via := 'app'; END IF;

 IF p_document_id IS NULL THEN
  IF p_document_type NOT IN ('quote','proforma','invoice','credit_note','debit_note') THEN RAISE EXCEPTION 'Unknown document type' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_client FROM public.organizations WHERE id = nullif(p_header->>'client_organization_id','')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose a client' USING ERRCODE='22023'; END IF;
  IF v_client.id = p_organization_id THEN RAISE EXCEPTION 'A document cannot be addressed to your own organization' USING ERRCODE='22023'; END IF;
  IF p_document_type IN ('credit_note','debit_note') THEN
   SELECT * INTO v_orig FROM public.sales_documents WHERE id = nullif(p_header->>'original_document_id','')::uuid AND organization_id = p_organization_id;
   IF NOT FOUND OR v_orig.document_type <> 'invoice' OR v_orig.status <> 'issued' THEN RAISE EXCEPTION 'Credit and debit notes must reference an issued invoice' USING ERRCODE='22023'; END IF;
   IF v_orig.client_organization_id <> v_client.id THEN RAISE EXCEPTION 'The note must be for the same client as the invoice' USING ERRCODE='22023'; END IF;
  END IF;
  v_currency := upper(coalesce(nullif(btrim(p_header->>'currency'),''), v_orig.currency, fs.base_currency));
  IF NOT (v_currency = ANY(fs.enabled_currencies)) THEN RAISE EXCEPTION 'Currency % is not enabled in finance settings', v_currency USING ERRCODE='22023'; END IF;
  IF v_orig.id IS NOT NULL AND v_currency <> v_orig.currency THEN RAISE EXCEPTION 'The note must use the invoice currency' USING ERRCODE='22023'; END IF;
  INSERT INTO public.sales_documents(organization_id, document_type, client_organization_id, client_name, currency, vat_registered, seller_tpin, payment_term_id, template_id, terms, footer, created_by, updated_by, created_via, original_document_id)
  VALUES (p_organization_id, p_document_type, v_client.id, v_client.name, v_currency, fs.vat_registered, fs.tpin, fs.default_payment_term_id,
   (SELECT t.id FROM public.document_templates t WHERE t.organization_id = p_organization_id AND t.status = 'active' AND t.document_type IN (p_document_type,'all') ORDER BY (t.document_type = p_document_type) DESC, t.is_default DESC LIMIT 1),
   NULL, fs.footers->>(CASE WHEN p_document_type IN ('quote','proforma') THEN 'quote' ELSE 'invoice' END), auth.uid(), auth.uid(), v_via, v_orig.id)
  RETURNING * INTO d;
 ELSE
  SELECT * INTO d FROM public.sales_documents WHERE id = p_document_id AND organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document not found' USING ERRCODE='42501'; END IF;
  IF p_expected_revision IS NOT NULL AND p_expected_revision <> d.revision THEN RAISE EXCEPTION 'This document changed while you were editing it. Reload and try again.' USING ERRCODE='40001'; END IF;
  IF NOT (d.status = 'draft' OR (d.document_type IN ('quote','proforma') AND d.status = 'sent')) THEN
   RAISE EXCEPTION 'Only drafts can be edited. Issued documents are corrected with a credit or debit note.' USING ERRCODE='22023'; END IF;
  -- Editing a sent quote creates a new revision that must be sent again.
  UPDATE public.sales_documents SET revision = revision + 1, status = 'draft', approval_status = 'not_required', updated_by = auth.uid(), updated_at = now() WHERE id = d.id RETURNING * INTO d;
  IF p_header ? 'client_organization_id' AND nullif(p_header->>'client_organization_id','')::uuid IS DISTINCT FROM d.client_organization_id THEN
   SELECT * INTO v_client FROM public.organizations WHERE id = (p_header->>'client_organization_id')::uuid;
   IF NOT FOUND OR v_client.id = p_organization_id THEN RAISE EXCEPTION 'Choose a valid client' USING ERRCODE='22023'; END IF;
   IF d.original_document_id IS NOT NULL THEN RAISE EXCEPTION 'A note''s client follows its invoice' USING ERRCODE='22023'; END IF;
   UPDATE public.sales_documents SET client_organization_id = v_client.id, client_name = v_client.name, client_location_id = NULL WHERE id = d.id;
  END IF;
  IF p_header ? 'currency' AND upper(p_header->>'currency') <> d.currency THEN
   IF NOT (upper(p_header->>'currency') = ANY(fs.enabled_currencies)) THEN RAISE EXCEPTION 'Currency is not enabled' USING ERRCODE='22023'; END IF;
   IF d.original_document_id IS NOT NULL THEN RAISE EXCEPTION 'A note must use the invoice currency' USING ERRCODE='22023'; END IF;
   UPDATE public.sales_documents SET currency = upper(p_header->>'currency') WHERE id = d.id;
  END IF;
  -- VAT status follows current settings while a document is still a draft.
  UPDATE public.sales_documents SET vat_registered = fs.vat_registered, seller_tpin = fs.tpin WHERE id = d.id;
 END IF;

 IF (p_header ? 'client_location_id') AND nullif(p_header->>'client_location_id','') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.locations l WHERE l.id = (p_header->>'client_location_id')::uuid AND l.organization_id = (SELECT client_organization_id FROM public.sales_documents WHERE id = d.id)) THEN
  RAISE EXCEPTION 'That site does not belong to the client' USING ERRCODE='22023'; END IF;
 IF (p_header ? 'payment_term_id') AND nullif(p_header->>'payment_term_id','') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.payment_terms t WHERE t.id = (p_header->>'payment_term_id')::uuid AND t.organization_id = p_organization_id) THEN
  RAISE EXCEPTION 'Unknown payment term' USING ERRCODE='22023'; END IF;
 IF (p_header ? 'template_id') AND nullif(p_header->>'template_id','') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.document_templates t WHERE t.id = (p_header->>'template_id')::uuid AND t.organization_id = p_organization_id) THEN
  RAISE EXCEPTION 'Unknown template' USING ERRCODE='22023'; END IF;
 IF (p_header ? 'job_id') AND nullif(p_header->>'job_id','') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = (p_header->>'job_id')::uuid) THEN RAISE EXCEPTION 'Unknown job' USING ERRCODE='22023'; END IF;
 IF (p_header ? 'store_order_id') AND nullif(p_header->>'store_order_id','') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.store_orders o WHERE o.id = (p_header->>'store_order_id')::uuid) THEN RAISE EXCEPTION 'Unknown order' USING ERRCODE='22023'; END IF;

 UPDATE public.sales_documents SET
  client_location_id = CASE WHEN p_header ? 'client_location_id' THEN nullif(p_header->>'client_location_id','')::uuid ELSE client_location_id END,
  client_tpin = CASE WHEN p_header ? 'client_tpin' THEN nullif(btrim(p_header->>'client_tpin'),'') ELSE client_tpin END,
  client_email = CASE WHEN p_header ? 'client_email' THEN nullif(btrim(p_header->>'client_email'),'') ELSE client_email END,
  client_address = CASE WHEN p_header ? 'client_address' THEN nullif(btrim(p_header->>'client_address'),'') ELSE client_address END,
  exchange_rate = coalesce(nullif(p_header->>'exchange_rate','')::numeric, exchange_rate),
  payment_term_id = CASE WHEN p_header ? 'payment_term_id' THEN nullif(p_header->>'payment_term_id','')::uuid ELSE payment_term_id END,
  template_id = CASE WHEN p_header ? 'template_id' THEN nullif(p_header->>'template_id','')::uuid ELSE template_id END,
  reference = CASE WHEN p_header ? 'reference' THEN nullif(btrim(p_header->>'reference'),'') ELSE reference END,
  customer_po = CASE WHEN p_header ? 'customer_po' THEN nullif(btrim(p_header->>'customer_po'),'') ELSE customer_po END,
  notes = CASE WHEN p_header ? 'notes' THEN nullif(p_header->>'notes','') ELSE notes END,
  terms = CASE WHEN p_header ? 'terms' THEN nullif(p_header->>'terms','') ELSE terms END,
  footer = CASE WHEN p_header ? 'footer' THEN nullif(p_header->>'footer','') ELSE footer END,
  job_id = CASE WHEN p_header ? 'job_id' THEN nullif(p_header->>'job_id','')::uuid ELSE job_id END,
  store_order_id = CASE WHEN p_header ? 'store_order_id' THEN nullif(p_header->>'store_order_id','')::uuid ELSE store_order_id END,
  expiry_date = CASE WHEN p_header ? 'expiry_date' THEN nullif(p_header->>'expiry_date','')::date ELSE expiry_date END
 WHERE id = d.id;

 PERFORM public.write_sales_document_lines(d.id, p_lines, current_date);
 PERFORM public.snapshot_sales_document(d.id, CASE WHEN p_document_id IS NULL THEN 'created' ELSE 'revised' END);
 PERFORM public.finance_audit(p_organization_id, 'finance.document_'||CASE WHEN p_document_id IS NULL THEN 'created' ELSE 'revised' END, 'sales_document', d.id, NULL,
  jsonb_build_object('document_type', d.document_type, 'revision', (SELECT revision FROM public.sales_documents WHERE id = d.id), 'total', (SELECT total FROM public.sales_documents WHERE id = d.id)), jsonb_build_object('via', v_via));
 RETURN public.sales_document_json(d.id, true);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Approval, send / issue
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.request_sales_document_approval(p_organization_id uuid, p_document_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 UPDATE public.sales_documents SET approval_status = 'pending', updated_at = now() WHERE id = p_document_id AND organization_id = p_organization_id AND status = 'draft' RETURNING * INTO d;
 IF NOT FOUND THEN RAISE EXCEPTION 'Only drafts can be sent for approval' USING ERRCODE='22023'; END IF;
 PERFORM public.finance_audit(p_organization_id,'finance.document_approval_requested','sales_document',d.id,NULL,jsonb_build_object('total',d.total));
 RETURN public.sales_document_json(d.id);
END $$;

CREATE OR REPLACE FUNCTION public.approve_sales_document(p_organization_id uuid, p_document_id uuid, p_expected_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.issue') THEN RAISE EXCEPTION 'Only people who can issue documents can approve them' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM public.sales_documents WHERE id = p_document_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND OR d.status <> 'draft' THEN RAISE EXCEPTION 'Only drafts can be approved' USING ERRCODE='22023'; END IF;
 IF d.revision <> p_expected_revision THEN RAISE EXCEPTION 'This document changed. Reload and review it again.' USING ERRCODE='40001'; END IF;
 IF d.updated_by = auth.uid() OR d.created_by = auth.uid() THEN RAISE EXCEPTION 'A second person must approve a document they did not prepare' USING ERRCODE='42501'; END IF;
 UPDATE public.sales_documents SET approval_status = 'approved', approved_by = auth.uid(), approved_at = now() WHERE id = d.id;
 PERFORM public.finance_audit(p_organization_id,'finance.document_approved','sales_document',d.id,NULL,jsonb_build_object('revision',d.revision,'total',d.total));
 RETURN public.sales_document_json(d.id);
END $$;

-- Quotes/pro-formas: numbered and marked sent. Invoices/notes: numbered, dated, locked (issued).
CREATE OR REPLACE FUNCTION public.issue_sales_document(p_organization_id uuid, p_document_id uuid, p_expected_revision integer, p_issue_date date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE; fs public.finance_settings%ROWTYPE; v_on date := coalesce(p_issue_date, current_date); v_days int; v_lines jsonb; v_orig public.sales_documents%ROWTYPE; v_credited numeric; v_number text;
BEGIN
 SELECT * INTO d FROM public.sales_documents WHERE id = p_document_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Document not found' USING ERRCODE='42501'; END IF;
 IF d.document_type IN ('quote','proforma') THEN
  IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'You cannot send quotations' USING ERRCODE='42501'; END IF;
 ELSIF NOT public.can_finance(p_organization_id,'finance.documents.issue') THEN RAISE EXCEPTION 'You cannot issue invoices or notes' USING ERRCODE='42501'; END IF;
 IF d.status <> 'draft' THEN RAISE EXCEPTION 'Only drafts can be sent or issued' USING ERRCODE='22023'; END IF;
 IF d.revision <> p_expected_revision THEN RAISE EXCEPTION 'This document changed. Reload and review it again.' USING ERRCODE='40001'; END IF;
 IF v_on > current_date + 1 OR v_on < current_date - 31 THEN RAISE EXCEPTION 'The issue date must be within the last 31 days' USING ERRCODE='22023'; END IF;
 SELECT * INTO fs FROM public.finance_settings WHERE organization_id = p_organization_id;
 IF fs.approval_threshold IS NOT NULL AND d.total >= fs.approval_threshold AND d.approval_status <> 'approved' THEN
  RAISE EXCEPTION 'Documents of % or more need a second person''s approval first', fs.approval_threshold USING ERRCODE='22023'; END IF;
 IF fs.vat_registered AND d.document_type IN ('invoice','credit_note','debit_note') AND nullif(btrim(coalesce(fs.tpin,'')),'') IS NULL THEN
  RAISE EXCEPTION 'Add your TPIN in finance settings before issuing tax invoices' USING ERRCODE='22023'; END IF;

 -- Re-price at the issue date so the rate in force on that day is the one printed.
 SELECT jsonb_agg(jsonb_build_object('description',l.description,'quantity',l.quantity,'unit',l.unit,'unit_price',l.unit_price,'discount_percent',l.discount_percent,'tax_code_id',l.tax_code_id,'price_item_id',l.price_item_id,'product_id',l.product_id) ORDER BY l.position)
 INTO v_lines FROM public.sales_document_lines l WHERE l.document_id = d.id;
 UPDATE public.sales_documents SET vat_registered = fs.vat_registered, seller_tpin = fs.tpin WHERE id = d.id;
 PERFORM public.write_sales_document_lines(d.id, v_lines, v_on);
 SELECT * INTO d FROM public.sales_documents WHERE id = d.id;

 IF d.document_type = 'credit_note' THEN
  SELECT * INTO v_orig FROM public.sales_documents WHERE id = d.original_document_id FOR UPDATE;
  SELECT coalesce(sum(total),0) INTO v_credited FROM public.sales_documents WHERE original_document_id = v_orig.id AND document_type = 'credit_note' AND status = 'issued';
  IF v_credited + d.total > v_orig.total THEN RAISE EXCEPTION 'Credit notes cannot exceed the invoice total (% already credited of %)', v_credited, v_orig.total USING ERRCODE='22023'; END IF;
 END IF;

 SELECT t.days INTO v_days FROM public.payment_terms t WHERE t.id = d.payment_term_id;
 -- A quote re-sent after a revision keeps its number; only draw from the sequence when there is none,
 -- so the counter never skips.
 IF d.number IS NULL THEN v_number := public.next_document_number(p_organization_id, d.document_type, v_on); ELSE v_number := d.number; END IF;
 UPDATE public.sales_documents SET
  number = v_number,
  status = CASE WHEN d.document_type IN ('quote','proforma') THEN 'sent' ELSE 'issued' END,
  issue_date = v_on,
  due_date = CASE WHEN d.document_type IN ('invoice','debit_note','proforma') THEN v_on + coalesce(v_days, 0) END,
  expiry_date = CASE WHEN d.document_type = 'quote' THEN coalesce(d.expiry_date, v_on + fs.quote_validity_days) END,
  sent_at = CASE WHEN d.document_type IN ('quote','proforma') THEN now() ELSE sent_at END,
  issued_at = now(), issued_by = auth.uid(),
  zra_status = CASE WHEN fs.zra_enabled AND d.document_type IN ('invoice','credit_note','debit_note') THEN 'pending' ELSE 'not_applicable' END
 WHERE id = d.id
 RETURNING * INTO d;
 PERFORM public.snapshot_sales_document(d.id, CASE WHEN d.document_type IN ('quote','proforma') THEN 'sent' ELSE 'issued' END);

 IF d.store_order_id IS NOT NULL AND d.document_type = 'invoice' THEN
  UPDATE public.store_orders SET invoice_reference = d.number, payment_status = CASE WHEN payment_status = 'unpaid' THEN 'invoiced' ELSE payment_status END, updated_at = now() WHERE id = d.store_order_id;
 END IF;
 IF d.source_quote_id IS NOT NULL AND d.document_type = 'invoice' THEN
  UPDATE public.sales_documents SET status = 'converted', updated_at = now() WHERE id = d.source_quote_id AND status IN ('sent','accepted');
 END IF;

 PERFORM public.finance_audit(p_organization_id,'finance.document_'||CASE WHEN d.document_type IN ('quote','proforma') THEN 'sent' ELSE 'issued' END,'sales_document',d.id,NULL,
  jsonb_build_object('number',d.number,'document_type',d.document_type,'total',d.total,'currency',d.currency,'client',d.client_name));
 RETURN public.sales_document_json(d.id, true);
END $$;

-- Keep a quote's number across revisions: issue assigns a new number only when none exists.
CREATE OR REPLACE FUNCTION public.keep_quote_number() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF OLD.number IS NOT NULL AND NEW.number IS DISTINCT FROM OLD.number THEN
  IF OLD.document_type IN ('quote','proforma') THEN
   -- issue_sales_document only draws a number when there is none; this is a safety net.
   NEW.number := OLD.number;
  ELSE
   RAISE EXCEPTION 'Issued document numbers cannot change' USING ERRCODE='22023';
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sales_documents_keep_number ON public.sales_documents;
CREATE TRIGGER sales_documents_keep_number BEFORE UPDATE OF number ON public.sales_documents FOR EACH ROW EXECUTE FUNCTION public.keep_quote_number();

-- Issued invoices/notes are immutable apart from ZRA results (set by the service role) and the
-- status of the quote they came from.
CREATE OR REPLACE FUNCTION public.guard_issued_sales_document() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF OLD.status = 'issued' AND (NEW.total, NEW.tax_total, NEW.subtotal, NEW.client_organization_id, NEW.currency, NEW.issue_date, NEW.status, NEW.number)
    IS DISTINCT FROM (OLD.total, OLD.tax_total, OLD.subtotal, OLD.client_organization_id, OLD.currency, OLD.issue_date, OLD.status, OLD.number) THEN
  RAISE EXCEPTION 'Issued documents are final. Use a credit or debit note.' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sales_documents_guard_issued ON public.sales_documents;
CREATE TRIGGER sales_documents_guard_issued BEFORE UPDATE ON public.sales_documents FOR EACH ROW EXECUTE FUNCTION public.guard_issued_sales_document();

CREATE OR REPLACE FUNCTION public.guard_issued_sales_lines() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_status text;
BEGIN
 SELECT status INTO v_status FROM public.sales_documents WHERE id = coalesce(OLD.document_id, NEW.document_id);
 IF v_status NOT IN ('draft') THEN RAISE EXCEPTION 'Lines of a sent or issued document cannot change' USING ERRCODE='22023'; END IF;
 RETURN coalesce(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS sales_document_lines_guard ON public.sales_document_lines;
CREATE TRIGGER sales_document_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON public.sales_document_lines FOR EACH ROW EXECUTE FUNCTION public.guard_issued_sales_lines();

-- Staff record a client's answer to a quote (e.g. by phone or email).
CREATE OR REPLACE FUNCTION public.set_quote_outcome(p_organization_id uuid, p_document_id uuid, p_outcome text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 IF p_outcome NOT IN ('accepted','declined') THEN RAISE EXCEPTION 'Outcome must be accepted or declined' USING ERRCODE='22023'; END IF;
 UPDATE public.sales_documents SET status = p_outcome, responded_at = now(), responded_by = auth.uid(), response_reason = p_reason, updated_at = now()
 WHERE id = p_document_id AND organization_id = p_organization_id AND document_type IN ('quote','proforma') AND status = 'sent' RETURNING * INTO d;
 IF NOT FOUND THEN RAISE EXCEPTION 'Only sent quotations can be accepted or declined' USING ERRCODE='22023'; END IF;
 PERFORM public.finance_audit(p_organization_id,'finance.quote_'||p_outcome,'sales_document',d.id,NULL,jsonb_build_object('number',d.number),jsonb_build_object('reason',p_reason,'by','staff'));
 RETURN public.sales_document_json(d.id);
END $$;

-- Drafts and unsent/sent quotes can be cancelled; issued documents never.
CREATE OR REPLACE FUNCTION public.cancel_sales_document(p_organization_id uuid, p_document_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 SELECT * INTO d FROM public.sales_documents WHERE id = p_document_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Document not found' USING ERRCODE='42501'; END IF;
 IF d.status = 'issued' THEN RAISE EXCEPTION 'Issued documents cannot be cancelled. Issue a credit note instead.' USING ERRCODE='22023'; END IF;
 IF d.status NOT IN ('draft','sent','accepted','declined') THEN RAISE EXCEPTION 'This document cannot be cancelled' USING ERRCODE='22023'; END IF;
 UPDATE public.sales_documents SET status = CASE WHEN d.number IS NULL THEN 'void' ELSE 'cancelled' END, status_reason = p_reason, updated_by = auth.uid(), updated_at = now() WHERE id = d.id RETURNING * INTO d;
 PERFORM public.finance_audit(p_organization_id,'finance.document_cancelled','sales_document',d.id,NULL,jsonb_build_object('status',d.status,'number',d.number),jsonb_build_object('reason',p_reason));
 RETURN public.sales_document_json(d.id);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Conversions
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.convert_quote_to_invoice(p_organization_id uuid, p_quote_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE q public.sales_documents%ROWTYPE; v_lines jsonb; v_new jsonb;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO q FROM public.sales_documents WHERE id = p_quote_id AND organization_id = p_organization_id;
 IF NOT FOUND OR q.document_type NOT IN ('quote','proforma') OR q.status NOT IN ('sent','accepted') THEN RAISE EXCEPTION 'Only sent or accepted quotations can be invoiced' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM public.sales_documents i WHERE i.source_quote_id = q.id AND i.status IN ('draft','issued')) THEN RAISE EXCEPTION 'This quotation already has an invoice' USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(jsonb_build_object('description',l.description,'quantity',l.quantity,'unit',l.unit,'unit_price',l.unit_price,'discount_percent',l.discount_percent,'tax_code_id',l.tax_code_id,'price_item_id',l.price_item_id,'product_id',l.product_id) ORDER BY l.position)
 INTO v_lines FROM public.sales_document_lines l WHERE l.document_id = q.id;
 v_new := public.save_sales_document(p_organization_id, NULL, 'invoice', jsonb_build_object('client_organization_id',q.client_organization_id,'client_location_id',q.client_location_id,'client_tpin',q.client_tpin,'client_email',q.client_email,'client_address',q.client_address,'currency',q.currency,'exchange_rate',q.exchange_rate,'reference',coalesce(q.reference,q.number),'customer_po',q.customer_po,'notes',q.notes,'job_id',q.job_id,'store_order_id',q.store_order_id), v_lines);
 UPDATE public.sales_documents SET source_quote_id = q.id WHERE id = (v_new->>'id')::uuid;
 RETURN public.sales_document_json((v_new->>'id')::uuid, true);
END $$;

-- A credit note for the full invoice (p_lines NULL) or for given lines.
CREATE OR REPLACE FUNCTION public.create_credit_note(p_organization_id uuid, p_invoice_id uuid, p_reason text, p_lines jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE i public.sales_documents%ROWTYPE; v_lines jsonb;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 SELECT * INTO i FROM public.sales_documents WHERE id = p_invoice_id AND organization_id = p_organization_id;
 IF NOT FOUND OR i.document_type <> 'invoice' OR i.status <> 'issued' THEN RAISE EXCEPTION 'Credit notes are raised against issued invoices' USING ERRCODE='22023'; END IF;
 v_lines := coalesce(p_lines, (SELECT jsonb_agg(jsonb_build_object('description',l.description,'quantity',l.quantity,'unit',l.unit,'unit_price',l.unit_price,'discount_percent',l.discount_percent,'tax_code_id',l.tax_code_id,'price_item_id',l.price_item_id,'product_id',l.product_id) ORDER BY l.position) FROM public.sales_document_lines l WHERE l.document_id = i.id));
 RETURN public.save_sales_document(p_organization_id, NULL, 'credit_note', jsonb_build_object('client_organization_id',i.client_organization_id,'client_location_id',i.client_location_id,'client_tpin',i.client_tpin,'client_email',i.client_email,'client_address',i.client_address,'currency',i.currency,'original_document_id',i.id,'reference',i.number,'notes',p_reason), v_lines);
END $$;

-- Completed jobs available for billing (jobs.completed.view). Issuer = the org whose staff did the work.
CREATE OR REPLACE FUNCTION public.list_billable_jobs(p_organization_id uuid, p_client_organization_id uuid DEFAULT NULL, p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_unbilled_only boolean DEFAULT true, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT (public.can_finance(p_organization_id,'jobs.completed.view') OR public.can_finance(p_organization_id,'finance.documents.manage')) THEN RAISE EXCEPTION 'Billing access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(x ORDER BY x->>'completed_at' DESC) FROM (
  SELECT jsonb_build_object('id',j.id,'reference',j.reference,'job_type',j.job_type,'status',j.status,'description',j.description,'completed_at',coalesce(j.completed_at,j.closed_at),
   'client_organization_id',j.organization_id,'client_name',o.name,'location_id',j.location_id,'site_name',l.name,'repair_outcome',j.repair_outcome,
   'job_card',(SELECT jsonb_build_object('id',c.id,'reference',c.reference,'revision',c.revision,'work_carried_out',c.work_carried_out,'fault_identified',c.fault_identified,'service_date',c.service_date) FROM public.job_cards c WHERE c.job_id = j.id ORDER BY c.revision DESC LIMIT 1),
   'invoices',coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.id,'number',d.number,'status',d.status,'document_type',d.document_type)) FROM public.sales_documents d WHERE d.job_id = j.id AND d.organization_id = p_organization_id AND d.status NOT IN ('void','cancelled')),'[]'::jsonb)) AS x
  FROM public.jobs j JOIN public.organizations o ON o.id = j.organization_id LEFT JOIN public.locations l ON l.id = j.location_id
  WHERE j.status IN ('completed','closed') AND j.organization_id <> p_organization_id
   AND (p_client_organization_id IS NULL OR j.organization_id = p_client_organization_id)
   AND (p_from IS NULL OR coalesce(j.completed_at,j.closed_at)::date >= p_from) AND (p_to IS NULL OR coalesce(j.completed_at,j.closed_at)::date <= p_to)
   AND (NOT p_unbilled_only OR NOT EXISTS (SELECT 1 FROM public.sales_documents d WHERE d.job_id = j.id AND d.organization_id = p_organization_id AND d.document_type IN ('invoice','quote','proforma') AND d.status NOT IN ('void','cancelled','declined')))
  ORDER BY coalesce(j.completed_at,j.closed_at) DESC NULLS LAST LIMIT least(coalesce(p_limit,100),500) OFFSET greatest(coalesce(p_offset,0),0)) s), '[]'::jsonb);
END $$;

-- Draft invoice (or quote) from a completed job. Lines: the job card's work as the first line at 0
-- (to be priced) plus any price items chosen; everything stays editable until issued.
CREATE OR REPLACE FUNCTION public.create_document_from_job(p_organization_id uuid, p_job_id uuid, p_document_type text DEFAULT 'invoice', p_price_item_ids uuid[] DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE j public.jobs%ROWTYPE; c public.job_cards%ROWTYPE; v_lines jsonb := '[]'::jsonb;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 IF p_document_type NOT IN ('invoice','quote','proforma') THEN RAISE EXCEPTION 'Jobs can become invoices or quotations' USING ERRCODE='22023'; END IF;
 SELECT * INTO j FROM public.jobs WHERE id = p_job_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Job not found' USING ERRCODE='42501'; END IF;
 IF p_document_type = 'invoice' AND j.status NOT IN ('completed','closed') THEN RAISE EXCEPTION 'Only completed jobs can be invoiced' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM public.sales_documents d WHERE d.job_id = j.id AND d.organization_id = p_organization_id AND d.document_type = p_document_type AND d.status IN ('draft','sent','accepted','issued')) THEN
  RAISE EXCEPTION 'This job already has a % in progress', replace(p_document_type,'_',' ') USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM public.job_cards WHERE job_id = j.id ORDER BY revision DESC LIMIT 1;
 v_lines := v_lines || jsonb_build_array(jsonb_build_object('description', 'Job '||j.reference||coalesce(' / card '||c.reference,'')||': '||coalesce(c.work_carried_out, j.description), 'quantity', 1, 'unit_price', 0));
 SELECT v_lines || coalesce(jsonb_agg(jsonb_build_object('description',p.name,'quantity',1,'unit',p.unit,'unit_price',p.unit_price,'tax_code_id',p.tax_code_id,'price_item_id',p.id) ORDER BY array_position(p_price_item_ids, p.id)),'[]'::jsonb)
 INTO v_lines FROM public.price_items p WHERE p.organization_id = p_organization_id AND p.id = ANY(coalesce(p_price_item_ids,'{}')) AND p.status = 'active';
 RETURN public.save_sales_document(p_organization_id, NULL, p_document_type, jsonb_build_object('client_organization_id', j.organization_id, 'client_location_id', j.location_id, 'job_id', j.id, 'reference', j.reference), v_lines);
END $$;

CREATE OR REPLACE FUNCTION public.create_invoice_from_order(p_organization_id uuid, p_order_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o public.store_orders%ROWTYPE; v_lines jsonb; v_tax uuid;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM public.store_orders WHERE id = p_order_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Order not found' USING ERRCODE='42501'; END IF;
 IF o.status IN ('cancelled','rejected') THEN RAISE EXCEPTION 'Cancelled orders cannot be invoiced' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM public.sales_documents d WHERE d.store_order_id = o.id AND d.document_type = 'invoice' AND d.status IN ('draft','issued')) THEN RAISE EXCEPTION 'This order already has an invoice' USING ERRCODE='22023'; END IF;
 SELECT t.id INTO v_tax FROM public.tax_codes t WHERE t.organization_id = p_organization_id AND t.is_default AND t.status = 'active' LIMIT 1;
 SELECT jsonb_agg(jsonb_build_object('description', l.product_name||' ('||l.sku||')', 'quantity', l.quantity, 'unit', l.unit, 'unit_price', l.unit_price, 'product_id', l.product_id, 'tax_code_id', v_tax) ORDER BY l.product_name)
 INTO v_lines FROM public.store_order_lines l WHERE l.order_id = o.id;
 RETURN public.save_sales_document(p_organization_id, NULL, 'invoice', jsonb_build_object('client_organization_id', o.organization_id, 'client_location_id', o.delivery_location_id, 'store_order_id', o.id, 'currency', o.currency, 'reference', o.reference, 'customer_po', o.purchase_order_reference), v_lines);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_sales_documents(p_organization_id uuid, p_document_type text DEFAULT NULL, p_status text DEFAULT NULL, p_client_organization_id uuid DEFAULT NULL, p_search text DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.view') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(public.sales_document_json(d.id) ORDER BY d.created_at DESC) FROM (
  SELECT x.id, x.created_at FROM public.sales_documents x
  WHERE x.organization_id = p_organization_id AND (p_document_type IS NULL OR x.document_type = p_document_type OR (p_document_type = 'quote' AND x.document_type = 'proforma'))
   AND (p_status IS NULL OR x.status = p_status OR (p_status = 'unpaid' AND public.sales_document_payment_state(x.id) IN ('unpaid','partially_paid','overdue')) OR (p_status = 'overdue' AND public.sales_document_payment_state(x.id) = 'overdue'))
   AND (p_client_organization_id IS NULL OR x.client_organization_id = p_client_organization_id)
   AND (nullif(btrim(coalesce(p_search,'')),'') IS NULL OR x.number ILIKE '%'||p_search||'%' OR x.client_name ILIKE '%'||p_search||'%' OR x.reference ILIKE '%'||p_search||'%')
  ORDER BY x.created_at DESC LIMIT least(coalesce(p_limit,100),500) OFFSET greatest(coalesce(p_offset,0),0)) d), '[]'::jsonb);
END $$;

-- Clients a document can be addressed to, with their sites and the details last used on a document
-- (so the editor can prefill TPIN, email and address).
CREATE OR REPLACE FUNCTION public.list_finance_clients(p_organization_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.view') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'status',o.status,
   'locations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'city',l.city) ORDER BY l.name) FROM public.locations l WHERE l.organization_id = o.id AND l.status = 'active'),'[]'::jsonb),
   'last_details',(SELECT jsonb_build_object('client_tpin',d.client_tpin,'client_email',d.client_email,'client_address',d.client_address,'currency',d.currency) FROM public.sales_documents d
      WHERE d.organization_id = p_organization_id AND d.client_organization_id = o.id ORDER BY d.created_at DESC LIMIT 1)) ORDER BY o.name)
  FROM public.organizations o WHERE o.organization_type = 'client' AND o.status <> 'archived' AND o.id <> p_organization_id), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.get_sales_document(p_organization_id uuid, p_document_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.view') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM public.sales_documents WHERE id = p_document_id AND organization_id = p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Document not found' USING ERRCODE='42501'; END IF;
 RETURN public.sales_document_json(d.id, true) || jsonb_build_object(
  'template', (SELECT to_jsonb(t) FROM public.document_templates t WHERE t.id = d.template_id),
  'revisions', coalesce((SELECT jsonb_agg(jsonb_build_object('revision',r.revision,'event',r.event,'created_at',r.created_at,'by',(SELECT pr.full_name FROM public.profiles pr WHERE pr.id = r.created_by)) ORDER BY r.created_at DESC) FROM public.sales_document_revisions r WHERE r.document_id = d.id),'[]'::jsonb),
  'allocations', coalesce((SELECT jsonb_agg(jsonb_build_object('payment_id',p.id,'receipt_number',p.receipt_number,'payment_date',p.payment_date,'amount',a.amount,'method',p.method_name,'status',CASE WHEN p.status = 'void' THEN 'void' ELSE a.status END) ORDER BY p.payment_date) FROM public.payment_allocations a JOIN public.payments p ON p.id = a.payment_id WHERE a.document_id = d.id),'[]'::jsonb),
  'related', coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'number',r.number,'document_type',r.document_type,'status',r.status,'total',r.total) ORDER BY r.created_at) FROM public.sales_documents r WHERE r.original_document_id = d.id OR r.source_quote_id = d.id OR r.id = d.source_quote_id OR r.id = d.original_document_id),'[]'::jsonb),
  'can_approve', public.can_finance(p_organization_id,'finance.documents.issue') AND d.created_by IS DISTINCT FROM auth.uid() AND d.updated_by IS DISTINCT FROM auth.uid());
END $$;

-- Called by the email server route (src/routes/api/public/finance-send.ts) with the user's own
-- session BEFORE it sends: checks the sender may send this document, records who it went to, audits.
CREATE OR REPLACE FUNCTION public.record_document_email(p_organization_id uuid, p_document_id uuid, p_recipients text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE; r text;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.manage') THEN RAISE EXCEPTION 'You cannot send finance documents' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM public.sales_documents WHERE id = p_document_id AND organization_id = p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Document not found' USING ERRCODE='42501'; END IF;
 IF NOT ((d.document_type IN ('quote','proforma') AND d.status IN ('sent','accepted')) OR d.status = 'issued') THEN
  RAISE EXCEPTION 'Send or issue the document before emailing it' USING ERRCODE='22023'; END IF;
 IF p_recipients IS NULL OR array_length(p_recipients,1) IS NULL OR array_length(p_recipients,1) > 10 THEN RAISE EXCEPTION 'Give between 1 and 10 email addresses' USING ERRCODE='22023'; END IF;
 FOREACH r IN ARRAY p_recipients LOOP
  IF r !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Not an email address: %', r USING ERRCODE='22023'; END IF;
 END LOOP;
 PERFORM public.finance_audit(p_organization_id,'finance.document_emailed','sales_document',d.id,NULL,jsonb_build_object('number',d.number,'to',to_jsonb(p_recipients)));
 RETURN public.sales_document_json(d.id, true) || jsonb_build_object(
  'company', (SELECT to_jsonb(cb) FROM public.company_branding cb WHERE cb.organization_id = d.organization_id),
  'bank_accounts', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.sort_order) FROM public.bank_accounts b WHERE b.organization_id = d.organization_id AND b.status = 'active' AND d.document_type = ANY(b.show_on)),'[]'::jsonb));
END $$;

-- ---------------------------------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------------------------------
-- p_allocations: [{document_id, amount}]. Anything not allocated stays as client credit.
CREATE OR REPLACE FUNCTION public.record_payment(p_organization_id uuid, p_client_organization_id uuid, p_payment_date date, p_amount numeric, p_currency text, p_payment_method_id uuid, p_reference text, p_notes text, p_allocations jsonb DEFAULT '[]'::jsonb, p_created_via text DEFAULT 'app') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p public.payments%ROWTYPE; fs public.finance_settings%ROWTYPE;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.payments.record') THEN RAISE EXCEPTION 'You cannot record payments' USING ERRCODE='42501'; END IF;
 IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter an amount above zero' USING ERRCODE='22023'; END IF;
 IF p_payment_date IS NULL OR p_payment_date > current_date + 1 THEN RAISE EXCEPTION 'Enter a payment date that is not in the future' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_client_organization_id) OR p_client_organization_id = p_organization_id THEN RAISE EXCEPTION 'Choose a client' USING ERRCODE='22023'; END IF;
 SELECT * INTO fs FROM public.finance_settings WHERE organization_id = p_organization_id;
 IF NOT (upper(p_currency) = ANY(fs.enabled_currencies)) THEN RAISE EXCEPTION 'Currency is not enabled' USING ERRCODE='22023'; END IF;
 IF p_payment_method_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.payment_methods m WHERE m.id = p_payment_method_id AND m.organization_id = p_organization_id) THEN RAISE EXCEPTION 'Unknown payment method' USING ERRCODE='22023'; END IF;
 INSERT INTO public.payments(organization_id, client_organization_id, receipt_number, payment_date, amount, currency, payment_method_id, method_name, reference, notes, created_by, created_via)
 VALUES (p_organization_id, p_client_organization_id, public.next_document_number(p_organization_id,'receipt',p_payment_date), p_payment_date, round(p_amount,2), upper(p_currency), p_payment_method_id,
  (SELECT m.name FROM public.payment_methods m WHERE m.id = p_payment_method_id), nullif(btrim(coalesce(p_reference,'')),''), nullif(btrim(coalesce(p_notes,'')),''), auth.uid(),
  CASE WHEN p_created_via IN ('app','assistant','sage','import') THEN p_created_via ELSE 'app' END)
 RETURNING * INTO p;
 PERFORM public.finance_audit(p_organization_id,'finance.payment_recorded','payment',p.id,NULL,jsonb_build_object('receipt_number',p.receipt_number,'amount',p.amount,'currency',p.currency),jsonb_build_object('via',p.created_via));
 IF p_allocations IS NOT NULL AND jsonb_array_length(p_allocations) > 0 THEN PERFORM public.allocate_payment(p_organization_id, p.id, p_allocations); END IF;
 RETURN public.payment_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.payment_json(p_payment_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT to_jsonb(p) || jsonb_build_object(
  'client_name', (SELECT o.name FROM public.organizations o WHERE o.id = p.client_organization_id),
  'allocated', coalesce((SELECT sum(a.amount) FROM public.payment_allocations a WHERE a.payment_id = p.id AND a.status = 'active'),0),
  'unallocated', CASE WHEN p.status = 'void' THEN 0 ELSE p.amount - coalesce((SELECT sum(a.amount) FROM public.payment_allocations a WHERE a.payment_id = p.id AND a.status = 'active'),0) END,
  'allocations', coalesce((SELECT jsonb_agg(jsonb_build_object('document_id',a.document_id,'number',d.number,'amount',a.amount,'status',a.status)) FROM public.payment_allocations a JOIN public.sales_documents d ON d.id = a.document_id WHERE a.payment_id = p.id),'[]'::jsonb))
 FROM public.payments p WHERE p.id = p_payment_id;
$$;

CREATE OR REPLACE FUNCTION public.allocate_payment(p_organization_id uuid, p_payment_id uuid, p_allocations jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p public.payments%ROWTYPE; a jsonb; d public.sales_documents%ROWTYPE; v_amt numeric; v_left numeric;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.payments.record') THEN RAISE EXCEPTION 'You cannot allocate payments' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.payments WHERE id = p_payment_id AND organization_id = p_organization_id FOR UPDATE;
 IF NOT FOUND OR p.status <> 'recorded' THEN RAISE EXCEPTION 'Payment not found or void' USING ERRCODE='22023'; END IF;
 FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p_allocations,'[]'::jsonb)) LOOP
  v_amt := round(coalesce((a->>'amount')::numeric,0),2);
  IF v_amt <= 0 THEN CONTINUE; END IF;
  SELECT * INTO d FROM public.sales_documents WHERE id = (a->>'document_id')::uuid AND organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND OR d.document_type NOT IN ('invoice','debit_note') OR d.status <> 'issued' THEN RAISE EXCEPTION 'Payments can only be allocated to issued invoices or debit notes' USING ERRCODE='22023'; END IF;
  IF d.client_organization_id <> p.client_organization_id THEN RAISE EXCEPTION 'Invoice % belongs to a different client', d.number USING ERRCODE='22023'; END IF;
  IF d.currency <> p.currency THEN RAISE EXCEPTION 'Invoice % is in %, the payment is in %', d.number, d.currency, p.currency USING ERRCODE='22023'; END IF;
  IF v_amt > public.sales_document_balance(d.id) THEN RAISE EXCEPTION 'Allocation to % exceeds its balance of %', d.number, public.sales_document_balance(d.id) USING ERRCODE='22023'; END IF;
  v_left := p.amount - coalesce((SELECT sum(x.amount) FROM public.payment_allocations x WHERE x.payment_id = p.id AND x.status = 'active'),0);
  IF v_amt > v_left THEN RAISE EXCEPTION 'Allocations exceed the payment (only % left)', v_left USING ERRCODE='22023'; END IF;
  INSERT INTO public.payment_allocations(payment_id, document_id, amount, created_by) VALUES (p.id, d.id, v_amt, auth.uid());
  IF d.store_order_id IS NOT NULL THEN
   UPDATE public.store_orders SET payment_status = CASE WHEN public.sales_document_balance(d.id) <= 0 THEN 'paid' ELSE 'partially_paid' END, updated_at = now() WHERE id = d.store_order_id;
  END IF;
  PERFORM public.finance_audit(p_organization_id,'finance.payment_allocated','sales_document',d.id,NULL,jsonb_build_object('receipt_number',p.receipt_number,'amount',v_amt,'balance',public.sales_document_balance(d.id)));
 END LOOP;
 RETURN public.payment_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.void_payment(p_organization_id uuid, p_payment_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p public.payments%ROWTYPE;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.payments.record') THEN RAISE EXCEPTION 'You cannot void payments' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 UPDATE public.payments SET status = 'void', void_reason = p_reason, voided_by = auth.uid(), voided_at = now() WHERE id = p_payment_id AND organization_id = p_organization_id AND status = 'recorded' RETURNING * INTO p;
 IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found or already void' USING ERRCODE='22023'; END IF;
 UPDATE public.payment_allocations SET status = 'reversed' WHERE payment_id = p.id AND status = 'active';
 PERFORM public.finance_audit(p_organization_id,'finance.payment_voided','payment',p.id,jsonb_build_object('status','recorded'),jsonb_build_object('status','void'),jsonb_build_object('reason',p_reason,'receipt_number',p.receipt_number));
 RETURN public.payment_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.list_payments(p_organization_id uuid, p_client_organization_id uuid DEFAULT NULL, p_search text DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.view') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(public.payment_json(x.id) ORDER BY x.payment_date DESC, x.created_at DESC) FROM (
  SELECT p.id, p.payment_date, p.created_at FROM public.payments p WHERE p.organization_id = p_organization_id
   AND (p_client_organization_id IS NULL OR p.client_organization_id = p_client_organization_id)
   AND (nullif(btrim(coalesce(p_search,'')),'') IS NULL OR p.receipt_number ILIKE '%'||p_search||'%' OR p.reference ILIKE '%'||p_search||'%')
  ORDER BY p.payment_date DESC, p.created_at DESC LIMIT least(coalesce(p_limit,100),500) OFFSET greatest(coalesce(p_offset,0),0)) x), '[]'::jsonb);
END $$;

-- Open invoices for a client, for the payment allocation screen.
CREATE OR REPLACE FUNCTION public.list_open_invoices(p_organization_id uuid, p_client_organization_id uuid, p_currency text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.payments.record') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.id,'number',d.number,'issue_date',d.issue_date,'due_date',d.due_date,'currency',d.currency,'total',d.total,'balance_due',public.sales_document_balance(d.id)) ORDER BY d.issue_date, d.number)
  FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.client_organization_id = p_client_organization_id AND d.document_type IN ('invoice','debit_note') AND d.status = 'issued'
   AND (p_currency IS NULL OR d.currency = upper(p_currency)) AND public.sales_document_balance(d.id) > 0), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------
-- ZRA results (service role only — called by the server route after the VSDC answers)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_zra_result(p_document_id uuid, p_ok boolean, p_receipt_number text, p_signature text, p_qr_payload text, p_error text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE;
BEGIN
 UPDATE public.sales_documents SET zra_status = CASE WHEN p_ok THEN 'fiscalised' ELSE 'failed' END, zra_receipt_number = CASE WHEN p_ok THEN p_receipt_number ELSE zra_receipt_number END,
  zra_signature = CASE WHEN p_ok THEN p_signature ELSE zra_signature END, zra_qr_payload = CASE WHEN p_ok THEN p_qr_payload ELSE zra_qr_payload END,
  zra_fiscalised_at = CASE WHEN p_ok THEN now() ELSE zra_fiscalised_at END, zra_error = CASE WHEN p_ok THEN NULL ELSE left(p_error, 2000) END
 WHERE id = p_document_id AND zra_status IN ('pending','failed') RETURNING * INTO d;
 IF NOT FOUND THEN RAISE EXCEPTION 'Document is not waiting for ZRA' USING ERRCODE='22023'; END IF;
 INSERT INTO public.audit_logs(organization_id, actor_user_id, action, entity_type, entity_id, new_values)
 VALUES (d.organization_id, NULL, 'finance.zra_'||d.zra_status, 'sales_document', d.id, jsonb_build_object('receipt_number', d.zra_receipt_number, 'error', d.zra_error));
 RETURN jsonb_build_object('id', d.id, 'zra_status', d.zra_status);
END $$;
REVOKE ALL ON FUNCTION public.record_zra_result(uuid,boolean,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_zra_result(uuid,boolean,text,text,text,text) TO service_role;

-- Retry a failed fiscalisation (sets it back to pending for the server route).
CREATE OR REPLACE FUNCTION public.retry_zra(p_organization_id uuid, p_document_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.issue') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 UPDATE public.sales_documents SET zra_status = 'pending' WHERE id = p_document_id AND organization_id = p_organization_id AND zra_status = 'failed';
 IF NOT FOUND THEN RAISE EXCEPTION 'Only failed submissions can be retried' USING ERRCODE='22023'; END IF;
 RETURN public.sales_document_json(p_document_id);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Client portal
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.client_list_finance_documents(p_client_organization_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT (public.is_active_user() AND public.has_org_permission(p_client_organization_id,'finance.client.view')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.id,'document_type',d.document_type,'number',d.number,'status',d.status,'issue_date',d.issue_date,'due_date',d.due_date,'expiry_date',d.expiry_date,
   'currency',d.currency,'total',d.total,'balance_due',CASE WHEN d.document_type IN ('invoice','debit_note') THEN public.sales_document_balance(d.id) END,'payment_state',public.sales_document_payment_state(d.id),
   'issuer',(SELECT o.name FROM public.organizations o WHERE o.id = d.organization_id),'reference',d.reference) ORDER BY d.issue_date DESC NULLS LAST, d.created_at DESC)
  FROM public.sales_documents d WHERE d.client_organization_id = p_client_organization_id
   AND ((d.document_type IN ('quote','proforma') AND d.status IN ('sent','accepted','declined','converted')) OR (d.document_type IN ('invoice','credit_note','debit_note') AND d.status = 'issued'))), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.client_get_finance_document(p_document_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE;
BEGIN
 SELECT * INTO d FROM public.sales_documents WHERE id = p_document_id;
 IF NOT FOUND OR NOT (public.is_active_user() AND public.has_org_permission(d.client_organization_id,'finance.client.view'))
  OR NOT ((d.document_type IN ('quote','proforma') AND d.status IN ('sent','accepted','declined','converted')) OR (d.document_type IN ('invoice','credit_note','debit_note') AND d.status = 'issued')) THEN
  RAISE EXCEPTION 'Document not found' USING ERRCODE='42501'; END IF;
 RETURN (public.sales_document_json(d.id, true) - 'created_by' - 'updated_by' - 'issued_by' - 'approved_by' - 'created_by_name' - 'approval_status' - 'created_via') || jsonb_build_object(
  'company', (SELECT to_jsonb(cb) FROM public.company_branding cb WHERE cb.organization_id = d.organization_id),
  'bank_accounts', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.sort_order) FROM public.bank_accounts b WHERE b.organization_id = d.organization_id AND b.status = 'active'),'[]'::jsonb),
  'template', (SELECT to_jsonb(t) FROM public.document_templates t WHERE t.id = d.template_id),
  'can_respond', d.document_type IN ('quote','proforma') AND d.status = 'sent' AND public.has_org_permission(d.client_organization_id,'finance.client.accept'));
END $$;

CREATE OR REPLACE FUNCTION public.client_respond_to_quote(p_document_id uuid, p_outcome text, p_name text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.sales_documents%ROWTYPE;
BEGIN
 SELECT * INTO d FROM public.sales_documents WHERE id = p_document_id FOR UPDATE;
 IF NOT FOUND OR NOT (public.is_active_user() AND public.has_org_permission(d.client_organization_id,'finance.client.accept')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF p_outcome NOT IN ('accepted','declined') THEN RAISE EXCEPTION 'Choose accept or decline' USING ERRCODE='22023'; END IF;
 IF nullif(btrim(coalesce(p_name,'')),'') IS NULL THEN RAISE EXCEPTION 'Type your full name' USING ERRCODE='22023'; END IF;
 IF d.document_type NOT IN ('quote','proforma') OR d.status <> 'sent' THEN RAISE EXCEPTION 'This quotation can no longer be answered' USING ERRCODE='22023'; END IF;
 IF d.expiry_date IS NOT NULL AND d.expiry_date < current_date THEN RAISE EXCEPTION 'This quotation has expired. Ask for an updated one.' USING ERRCODE='22023'; END IF;
 UPDATE public.sales_documents SET status = p_outcome, responded_at = now(), responded_by = auth.uid(), response_name = btrim(p_name), response_reason = p_reason, updated_at = now() WHERE id = d.id;
 INSERT INTO public.audit_logs(organization_id, actor_user_id, action, entity_type, entity_id, new_values, metadata)
 VALUES (d.organization_id, auth.uid(), 'finance.quote_'||p_outcome, 'sales_document', d.id, jsonb_build_object('number', d.number), jsonb_build_object('by','client','name',btrim(p_name),'reason',p_reason));
 RETURN jsonb_build_object('id', d.id, 'status', p_outcome);
END $$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY[
  'public.sales_document_balance(uuid)','public.sales_document_payment_state(uuid)',
  'public.save_sales_document(uuid,uuid,text,jsonb,jsonb,integer)','public.request_sales_document_approval(uuid,uuid)','public.approve_sales_document(uuid,uuid,integer)',
  'public.issue_sales_document(uuid,uuid,integer,date)','public.set_quote_outcome(uuid,uuid,text,text)','public.cancel_sales_document(uuid,uuid,text)',
  'public.convert_quote_to_invoice(uuid,uuid)','public.create_credit_note(uuid,uuid,text,jsonb)','public.list_billable_jobs(uuid,uuid,date,date,boolean,integer,integer)',
  'public.create_document_from_job(uuid,uuid,text,uuid[])','public.create_invoice_from_order(uuid,uuid)','public.list_sales_documents(uuid,text,text,uuid,text,integer,integer)',
  'public.get_sales_document(uuid,uuid)','public.record_payment(uuid,uuid,date,numeric,text,uuid,text,text,jsonb,text)','public.allocate_payment(uuid,uuid,jsonb)',
  'public.void_payment(uuid,uuid,text)','public.list_payments(uuid,uuid,text,integer,integer)','public.list_open_invoices(uuid,uuid,text)','public.retry_zra(uuid,uuid)',
  'public.list_finance_clients(uuid)','public.record_document_email(uuid,uuid,text[])','public.client_list_finance_documents(uuid)','public.client_get_finance_document(uuid)','public.client_respond_to_quote(uuid,text,text,text)']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
 END LOOP;
 -- internal JSON builders: not directly callable
 REVOKE ALL ON FUNCTION public.sales_document_json(uuid,boolean) FROM PUBLIC, anon, authenticated;
 REVOKE ALL ON FUNCTION public.payment_json(uuid) FROM PUBLIC, anon, authenticated;
 REVOKE ALL ON FUNCTION public.sales_document_balance(uuid) FROM PUBLIC, anon, authenticated;
 REVOKE ALL ON FUNCTION public.sales_document_payment_state(uuid) FROM PUBLIC, anon, authenticated;
END $$;

-- 0015: finance reports. Dashboard, aged debtors, client statement, sales and VAT summary.
--
-- Permissions (docs/remaining-build-plan-2026-12-16.md section 5, owner decision 2026-12-17):
--  * finance.documents.view: operational figures needed to do the work: counts, what is overdue,
--    aged debtors and client statements (what a client owes is not company revenue).
--  * finance.revenue.view: company revenue aggregates: invoiced sales by period, collections totals,
--    top clients by sales and the VAT summary (output VAT reveals turnover). Admins do not hold it.
-- Amounts are in each document's own currency; reports group by currency rather than converting.
--
-- NOT APPLIED YET (database paused). Apply after 0014, then regenerate types.

-- Signed amount a document contributes to sales: invoices and debit notes add, credit notes subtract.
CREATE OR REPLACE FUNCTION public.sales_sign(p_document_type text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT CASE WHEN p_document_type IN ('invoice','debit_note') THEN 1 WHEN p_document_type = 'credit_note' THEN -1 ELSE 0 END $$;

CREATE OR REPLACE FUNCTION public.get_finance_dashboard(p_organization_id uuid, p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_from date := coalesce(p_from, date_trunc('month', current_date)::date); v_to date := coalesce(p_to, current_date); v jsonb; v_rev boolean;
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.view') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 IF v_to < v_from THEN RAISE EXCEPTION 'The end date is before the start date' USING ERRCODE='22023'; END IF;
 v_rev := public.can_finance(p_organization_id,'finance.revenue.view');
 v := jsonb_build_object(
  'from', v_from, 'to', v_to, 'revenue_visible', v_rev,
  'counts', jsonb_build_object(
   'draft_documents', (SELECT count(*) FROM public.sales_documents WHERE organization_id = p_organization_id AND status = 'draft'),
   'awaiting_approval', (SELECT count(*) FROM public.sales_documents WHERE organization_id = p_organization_id AND status = 'draft' AND approval_status = 'pending'),
   'open_quotes', (SELECT count(*) FROM public.sales_documents WHERE organization_id = p_organization_id AND document_type IN ('quote','proforma') AND status = 'sent'),
   'accepted_quotes', (SELECT count(*) FROM public.sales_documents WHERE organization_id = p_organization_id AND document_type IN ('quote','proforma') AND status = 'accepted'),
   'unpaid_invoices', (SELECT count(*) FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.document_type IN ('invoice','debit_note') AND d.status = 'issued' AND public.sales_document_balance(d.id) > 0),
   'overdue_invoices', (SELECT count(*) FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.document_type IN ('invoice','debit_note') AND d.status = 'issued' AND d.due_date < current_date AND public.sales_document_balance(d.id) > 0),
   'zra_failed', (SELECT count(*) FROM public.sales_documents WHERE organization_id = p_organization_id AND zra_status = 'failed'),
   'unbilled_jobs', (SELECT count(*) FROM public.jobs j WHERE j.status IN ('completed','closed') AND j.organization_id <> p_organization_id
      AND NOT EXISTS (SELECT 1 FROM public.sales_documents d WHERE d.job_id = j.id AND d.organization_id = p_organization_id AND d.status NOT IN ('void','cancelled','declined')))),
  'outstanding', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', x.currency, 'outstanding', x.outstanding, 'overdue', x.overdue) ORDER BY x.currency) FROM (
    SELECT d.currency, sum(public.sales_document_balance(d.id)) AS outstanding,
     sum(CASE WHEN d.due_date < current_date THEN public.sales_document_balance(d.id) ELSE 0 END) AS overdue
    FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.document_type IN ('invoice','debit_note') AND d.status = 'issued'
    GROUP BY d.currency HAVING sum(public.sales_document_balance(d.id)) <> 0) x), '[]'::jsonb));
 IF v_rev THEN
  v := v || jsonb_build_object(
   'sales', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', x.currency, 'net', x.net, 'tax', x.tax, 'total', x.total) ORDER BY x.currency) FROM (
     SELECT d.currency, sum(public.sales_sign(d.document_type) * (d.total - d.tax_total)) AS net, sum(public.sales_sign(d.document_type) * d.tax_total) AS tax, sum(public.sales_sign(d.document_type) * d.total) AS total
     FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.status = 'issued' AND d.issue_date BETWEEN v_from AND v_to GROUP BY d.currency) x), '[]'::jsonb),
   'collected', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', x.currency, 'amount', x.amount) ORDER BY x.currency) FROM (
     SELECT p.currency, sum(p.amount) AS amount FROM public.payments p WHERE p.organization_id = p_organization_id AND p.status = 'recorded' AND p.payment_date BETWEEN v_from AND v_to GROUP BY p.currency) x), '[]'::jsonb),
   'monthly', coalesce((SELECT jsonb_agg(jsonb_build_object('month', x.month, 'currency', x.currency, 'total', x.total) ORDER BY x.month, x.currency) FROM (
     SELECT to_char(date_trunc('month', d.issue_date), 'YYYY-MM') AS month, d.currency, sum(public.sales_sign(d.document_type) * d.total) AS total
     FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.status = 'issued' AND d.issue_date >= (date_trunc('month', v_to) - interval '11 months')::date AND d.issue_date <= v_to
     GROUP BY 1, 2) x), '[]'::jsonb),
   'top_clients', coalesce((SELECT jsonb_agg(jsonb_build_object('client_organization_id', x.cid, 'client_name', x.name, 'currency', x.currency, 'total', x.total) ORDER BY x.total DESC) FROM (
     SELECT d.client_organization_id AS cid, max(d.client_name) AS name, d.currency, sum(public.sales_sign(d.document_type) * d.total) AS total
     FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.status = 'issued' AND d.issue_date BETWEEN v_from AND v_to
     GROUP BY d.client_organization_id, d.currency ORDER BY 4 DESC LIMIT 10) x), '[]'::jsonb));
 END IF;
 RETURN v;
END $$;

-- Aged debtors as at a date: open balances bucketed by days past due (current, 1-30, 31-60, 61-90, 90+).
CREATE OR REPLACE FUNCTION public.get_aged_debtors(p_organization_id uuid, p_as_of date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_on date := coalesce(p_as_of, current_date);
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.view') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('as_of', v_on, 'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
   'client_organization_id', x.cid, 'client_name', x.name, 'currency', x.currency,
   'current', x.b0, 'days_1_30', x.b1, 'days_31_60', x.b2, 'days_61_90', x.b3, 'days_90_plus', x.b4, 'total', x.b0+x.b1+x.b2+x.b3+x.b4,
   'oldest_due_date', x.oldest) ORDER BY x.b0+x.b1+x.b2+x.b3+x.b4 DESC) FROM (
  SELECT d.client_organization_id AS cid, max(d.client_name) AS name, d.currency,
   sum(CASE WHEN v_on - coalesce(d.due_date, d.issue_date) <= 0 THEN b.bal ELSE 0 END) AS b0,
   sum(CASE WHEN v_on - coalesce(d.due_date, d.issue_date) BETWEEN 1 AND 30 THEN b.bal ELSE 0 END) AS b1,
   sum(CASE WHEN v_on - coalesce(d.due_date, d.issue_date) BETWEEN 31 AND 60 THEN b.bal ELSE 0 END) AS b2,
   sum(CASE WHEN v_on - coalesce(d.due_date, d.issue_date) BETWEEN 61 AND 90 THEN b.bal ELSE 0 END) AS b3,
   sum(CASE WHEN v_on - coalesce(d.due_date, d.issue_date) > 90 THEN b.bal ELSE 0 END) AS b4,
   min(coalesce(d.due_date, d.issue_date)) AS oldest
  FROM public.sales_documents d CROSS JOIN LATERAL (SELECT public.sales_document_balance(d.id) AS bal) b
  WHERE d.organization_id = p_organization_id AND d.document_type IN ('invoice','debit_note') AND d.status = 'issued' AND d.issue_date <= v_on AND b.bal > 0
  GROUP BY d.client_organization_id, d.currency) x), '[]'::jsonb));
END $$;

-- Statement of account for one client and currency: opening balance, then documents and payments in
-- date order with a running balance. Used by staff, and by the client portal (client_get_statement).
CREATE OR REPLACE FUNCTION public.build_client_statement(p_organization_id uuid, p_client_organization_id uuid, p_currency text, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_from date := coalesce(p_from, (current_date - interval '90 days')::date); v_to date := coalesce(p_to, current_date); v_cur text; v_open numeric; v_rows jsonb;
BEGIN
 v_cur := upper(coalesce(nullif(p_currency,''), (SELECT base_currency FROM public.finance_settings WHERE organization_id = p_organization_id), 'ZMW'));
 WITH movements AS (
  SELECT d.issue_date AS on_date, d.created_at AS at, d.document_type AS kind, d.number AS ref, d.id AS doc_id,
   public.sales_sign(d.document_type) * d.total AS amount
  FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.client_organization_id = p_client_organization_id AND d.currency = v_cur
   AND d.status = 'issued' AND d.document_type IN ('invoice','debit_note','credit_note')
  UNION ALL
  SELECT p.payment_date, p.created_at, 'payment', p.receipt_number, p.id, -p.amount
  FROM public.payments p WHERE p.organization_id = p_organization_id AND p.client_organization_id = p_client_organization_id AND p.currency = v_cur AND p.status = 'recorded')
 SELECT coalesce(sum(amount) FILTER (WHERE on_date < v_from), 0),
  coalesce(jsonb_agg(jsonb_build_object('date', on_date, 'kind', kind, 'reference', ref, 'id', doc_id,
    'debit', CASE WHEN amount > 0 THEN amount END, 'credit', CASE WHEN amount < 0 THEN -amount END) ORDER BY on_date, at) FILTER (WHERE on_date BETWEEN v_from AND v_to), '[]'::jsonb)
 INTO v_open, v_rows FROM movements;
 -- running balance
 SELECT coalesce(jsonb_agg(w.r || jsonb_build_object('balance', v_open + w.running) ORDER BY w.i), '[]'::jsonb) INTO v_rows FROM (
  SELECT e.r, e.i, sum(coalesce((e.r->>'debit')::numeric,0) - coalesce((e.r->>'credit')::numeric,0)) OVER (ORDER BY e.i) AS running
  FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS e(r, i)) w;
 RETURN jsonb_build_object('client_organization_id', p_client_organization_id,
  'client_name', (SELECT name FROM public.organizations WHERE id = p_client_organization_id),
  'currency', v_cur, 'from', v_from, 'to', v_to, 'opening_balance', v_open, 'rows', v_rows,
  'closing_balance', v_open + coalesce((SELECT sum(coalesce((r->>'debit')::numeric,0) - coalesce((r->>'credit')::numeric,0)) FROM jsonb_array_elements(v_rows) r), 0),
  'company', (SELECT to_jsonb(b) FROM public.company_branding b WHERE b.organization_id = p_organization_id),
  'bank_accounts', coalesce((SELECT jsonb_agg(to_jsonb(a)) FROM public.bank_accounts a WHERE a.organization_id = p_organization_id AND a.status = 'active' AND a.currency = v_cur AND 'statement' = ANY(a.show_on)), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.build_client_statement(uuid,uuid,text,date,date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_client_statement(p_organization_id uuid, p_client_organization_id uuid, p_currency text DEFAULT NULL, p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.documents.view') THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 IF p_to IS NOT NULL AND p_from IS NOT NULL AND p_to < p_from THEN RAISE EXCEPTION 'The end date is before the start date' USING ERRCODE='22023'; END IF;
 RETURN public.build_client_statement(p_organization_id, p_client_organization_id, p_currency, p_from, p_to);
END $$;

-- Client portal: the client's own statement from one issuer.
CREATE OR REPLACE FUNCTION public.client_get_statement(p_client_organization_id uuid, p_issuer_organization_id uuid DEFAULT NULL, p_currency text DEFAULT NULL, p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_issuer uuid := coalesce(p_issuer_organization_id, public.stgl_organization_id());
BEGIN
 IF NOT (public.is_active_user() AND public.has_org_permission(p_client_organization_id,'finance.client.view')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN public.build_client_statement(v_issuer, p_client_organization_id, p_currency, p_from, p_to);
END $$;

-- VAT summary for a return period (finance.revenue.view: output VAT reveals turnover).
CREATE OR REPLACE FUNCTION public.get_vat_summary(p_organization_id uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.can_finance(p_organization_id,'finance.revenue.view') THEN RAISE EXCEPTION 'You do not have access to revenue reports' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE EXCEPTION 'Choose a valid period' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('from', p_from, 'to', p_to,
  'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', x.currency, 'tax_code', x.code, 'rate', x.rate, 'net', x.net, 'tax', x.tax) ORDER BY x.currency, x.rate DESC) FROM (
    SELECT d.currency, coalesce(l.tax_code, 'NONE') AS code, l.tax_rate AS rate,
     sum(public.sales_sign(d.document_type) * l.line_net) AS net, sum(public.sales_sign(d.document_type) * l.line_tax) AS tax
    FROM public.sales_documents d JOIN public.sales_document_lines l ON l.document_id = d.id
    WHERE d.organization_id = p_organization_id AND d.status = 'issued' AND d.document_type IN ('invoice','debit_note','credit_note') AND d.issue_date BETWEEN p_from AND p_to
    GROUP BY d.currency, coalesce(l.tax_code, 'NONE'), l.tax_rate) x), '[]'::jsonb),
  'documents', coalesce((SELECT jsonb_agg(jsonb_build_object('number', d.number, 'document_type', d.document_type, 'issue_date', d.issue_date, 'client_name', d.client_name, 'client_tpin', d.client_tpin,
     'currency', d.currency, 'net', public.sales_sign(d.document_type) * (d.total - d.tax_total), 'tax', public.sales_sign(d.document_type) * d.tax_total, 'zra_receipt_number', d.zra_receipt_number) ORDER BY d.issue_date, d.number)
    FROM public.sales_documents d WHERE d.organization_id = p_organization_id AND d.status = 'issued' AND d.document_type IN ('invoice','debit_note','credit_note') AND d.issue_date BETWEEN p_from AND p_to), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.get_finance_dashboard(uuid,date,date)','public.get_aged_debtors(uuid,date)','public.get_client_statement(uuid,uuid,text,date,date)',
  'public.client_get_statement(uuid,uuid,text,date,date)','public.get_vat_summary(uuid,date,date)']
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
 END LOOP;
END $$;

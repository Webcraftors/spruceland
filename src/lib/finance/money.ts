/**
 * Document totals. Mirrors `public.write_sales_document_lines` (migration 0014): each line is rounded
 * to 2 decimals (net), tax is computed per line and rounded, and the document total is the sum of
 * rounded line nets plus rounded line taxes — so printed lines always add up to the printed total.
 * When VAT registration is off every line's tax is 0 regardless of its code.
 */
export interface LineInput { quantity: number; unitPrice: number; discountPercent?: number; taxRate?: number | null }
export interface LineTotals { net: number; tax: number; gross: number }
export interface DocumentTotals { subtotal: number; discount: number; tax: number; total: number; lines: LineTotals[]; taxByRate: { rate: number; net: number; tax: number }[] }

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function lineTotals(l: LineInput, vatRegistered: boolean): LineTotals & { discount: number; gross0: number } {
  const qty = Number.isFinite(l.quantity) ? l.quantity : 0;
  const price = Number.isFinite(l.unitPrice) ? l.unitPrice : 0;
  const before = round2(qty * price);
  const disc = round2(before * Math.min(Math.max(l.discountPercent ?? 0, 0), 100) / 100);
  const net = round2(before - disc);
  const rate = vatRegistered ? Math.max(l.taxRate ?? 0, 0) : 0;
  const tax = round2(net * rate / 100);
  return { net, tax, gross: round2(net + tax), discount: disc, gross0: before };
}

export function documentTotals(lines: LineInput[], vatRegistered: boolean): DocumentTotals {
  const computed = lines.map((l) => ({ l, t: lineTotals(l, vatRegistered) }));
  const byRate = new Map<number, { rate: number; net: number; tax: number }>();
  for (const { l, t } of computed) {
    const rate = vatRegistered ? Math.max(l.taxRate ?? 0, 0) : 0;
    const e = byRate.get(rate) ?? { rate, net: 0, tax: 0 };
    e.net = round2(e.net + t.net); e.tax = round2(e.tax + t.tax); byRate.set(rate, e);
  }
  const subtotal = round2(computed.reduce((s, c) => s + c.t.gross0, 0));
  const discount = round2(computed.reduce((s, c) => s + c.t.discount, 0));
  const net = round2(computed.reduce((s, c) => s + c.t.net, 0));
  const tax = round2(computed.reduce((s, c) => s + c.t.tax, 0));
  return { subtotal, discount, tax, total: round2(net + tax), lines: computed.map((c) => ({ net: c.t.net, tax: c.t.tax, gross: c.t.gross })), taxByRate: [...byRate.values()].sort((a, b) => b.rate - a.rate) };
}

export function formatMoney(amount: number, currency = "ZMW") {
  try { return new Intl.NumberFormat("en-ZM", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount); }
  catch { return `${currency} ${amount.toFixed(2)}`; }
}

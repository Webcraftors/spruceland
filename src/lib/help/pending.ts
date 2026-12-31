/**
 * Migrations that are committed but not applied, so the screens behind them show a setup notice.
 * Guides for those screens carry a "not switched on yet" note while their migration is listed here.
 *
 * When the owner applies one, delete its line: that is the only change the guides need.
 */
export const PENDING_MIGRATIONS: readonly string[] = [
  "0010_audit_and_department_reads.sql",
  "0011_knowledge_base.sql",
  "0013_finance_foundation.sql",
  "0014_sales_documents_and_payments.sql",
  "0015_finance_reports.sql",
  "0017_integrations.sql",
  "0020_purchasing_and_expenses.sql",
  "0024_help_and_support.sql",
];

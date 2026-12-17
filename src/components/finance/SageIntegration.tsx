import { SetupNotice } from "@/components/finance/FinanceSettings";

/** Sage connection (Phase 5). Replaced by the full integration screen once migration 0017 lands. */
export function SageIntegration({ organizationId: _organizationId }: { organizationId: string }) {
  return <SetupNotice migration="0017_integrations.sql" what="Sage sync" />;
}

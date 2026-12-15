import { queryOptions } from "@tanstack/react-query";
import { listLiveBreakdowns } from "@/lib/client-breakdowns";
import type { ClientSession } from "@/domain/types";

export function clientReportsQuery(session: ClientSession) {
  return queryOptions({
    queryKey: ["client-reports", session.userId, session.clientId, session.locationId ?? "all"],
    queryFn: () => listLiveBreakdowns(session.clientId),
    staleTime: 30_000,
    retry: false,
  });
}
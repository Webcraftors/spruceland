import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { getOverview, NotSwitchedOn, type Portal } from "@/lib/support/api";

const retry = (count: number, error: Error) => !(error instanceof NotSwitchedOn) && count < 2;

/** Unread answers, the number waiting, what this person may do, and how to reach support. */
export function useSupport(portal: Portal) {
  return useQuery({
    queryKey: ["support", portal, "overview"], queryFn: () => getOverview(portal), retry, staleTime: 30_000,
    refetchInterval: (q) => (q.state.error instanceof NotSwitchedOn ? false : 60_000),
  });
}

/** Says so once when an answer arrives while the app is open. For the portal's layout only. */
export function useAnswerToast(unread: number | undefined) {
  const before = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (unread === undefined) return;
    if (before.current !== undefined && unread > before.current) toast("Your question has an answer. Open Help to read it.");
    before.current = unread;
  }, [unread]);
}

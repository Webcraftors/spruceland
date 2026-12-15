import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { ClientSession } from "@/domain/types";
vi.mock("@/lib/client-breakdowns", () => ({ listLiveBreakdowns: vi.fn() }));
import { listLiveBreakdowns } from "@/lib/client-breakdowns";
import { clientReportsQuery } from "./client-report-query";

const session: ClientSession = {
  userId: "user-a", clientId: "company-a", locationId: "site-a", clientName: "Company A",
  employeeName: "Team member", employeeRef: "123", department: "Store",
  site: { name: "Site A", city: "", province: "" }, signedInAt: "2026-12-15T00:00:00Z",
};

describe("authorized client report cache", () => {
  it("keeps identities, companies and sites in separate cache entries", () => {
    const key = clientReportsQuery(session).queryKey;
    expect(key).toEqual(["client-reports", "user-a", "company-a", "site-a"]);
    expect(clientReportsQuery({ ...session, userId: "user-b" }).queryKey).not.toEqual(key);
    expect(clientReportsQuery({ ...session, clientId: "company-b" }).queryKey).not.toEqual(key);
    expect(clientReportsQuery({ ...session, locationId: "site-b" }).queryKey).not.toEqual(key);
  });
  it("reads authorized backend reports without adding local sample tickets", async () => {
    vi.mocked(listLiveBreakdowns).mockResolvedValueOnce([]);
    const client = new QueryClient();
    expect(await client.ensureQueryData(clientReportsQuery(session))).toEqual([]);
    expect(listLiveBreakdowns).toHaveBeenLastCalledWith("company-a");
    client.clear();
  });
  it("surfaces database failures instead of returning sample or empty success", async () => {
    vi.mocked(listLiveBreakdowns).mockRejectedValueOnce(new Error("Unavailable"));
    const client = new QueryClient();
    await expect(client.ensureQueryData(clientReportsQuery(session))).rejects.toThrow("Unavailable");
    client.clear();
  });
});
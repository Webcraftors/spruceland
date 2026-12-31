import { afterEach, describe, expect, it, vi } from "vitest";
const { staff, client } = vi.hoisted(() => ({ staff: vi.fn(), client: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: staff, auth: { onAuthStateChange: () => {} } } }));
vi.mock("@/lib/client-auth", () => ({ clientAuth: { rpc: client } }));
import { notificationDestination } from "@/lib/use-real-notifications";
import { askQuestion, cleanScreen, getOverview, NotSwitchedOn } from "./api";

afterEach(() => { staff.mockReset(); client.mockReset(); });
const fail = (code: string, message: string) => staff.mockResolvedValue({ data: null, error: { code, message } });

describe("support calls", () => {
  it("use the session of the portal they come from", async () => {
    client.mockResolvedValue({ data: { id: "1" }, error: null });
    await askQuestion("client", "org", { topic: "other", subject: "Hello", body: "Text", screen: "/client/app" });
    expect(staff).not.toHaveBeenCalled();
    expect(client).toHaveBeenCalledWith("open_support_request", { p_organization_id: "org", p_topic: "other", p_subject: "Hello", p_body: "Text", p_screen: "/client/app" });
  });
  it("show the sentences written for people", async () => {
    for (const [code, message] of [["P0002", "That question was not found"], ["PT429", "You have reached the limit of 10 questions a day."]] as const) { fail(code, message); await expect(getOverview("staff")).rejects.toThrow(message); }
  });
  it("hide everything else the database says", async () => {
    fail("23514", 'new row for relation "support_requests" violates check constraint');
    await expect(getOverview("staff")).rejects.toThrow("That didn't work. Check your connection and try again.");
  });
  it("know when the migration is not applied", async () => {
    fail("PGRST202", "Could not find the function"); await expect(getOverview("staff")).rejects.toBeInstanceOf(NotSwitchedOn);
  });
});

it("sends only a plain path as the screen", () => {
  expect(cleanScreen("/jobs/3f-2a")).toBe("/jobs/3f-2a");
  for (const bad of ["https://evil.example", "//evil.example", "/a?token=1", "/a b", 5, undefined, "/" + "x".repeat(200)]) expect(cleanScreen(bad)).toBeUndefined();
});

it("opens a question from the bell on the right side", () => {
  const n = { entity_type: "support_request", entity_id: "7" };
  expect(notificationDestination({ ...n, notification_type: "support.asked" })?.to).toBe("/admin/support/$id");
  expect(notificationDestination({ ...n, notification_type: "support.answered" })?.to).toBe("/help/questions/$id");
});

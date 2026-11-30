import { describe, it, expect } from "vitest";
import { validateReportMedia, REPORT_MEDIA_LIMIT } from "./report-media";
describe("private report attachments", () => {
  it("accepts photos and videos", () => {
    expect(validateReportMedia({ type: "image/jpeg", size: 100 })).toBeNull();
    expect(validateReportMedia({ type: "video/mp4", size: 100 })).toBeNull();
  });
  it("rejects executable or unsupported content", () => {
    expect(validateReportMedia({ type: "text/html", size: 100 })).not.toBeNull();
  });
  it("enforces the configured storage size cap", () => {
    expect(validateReportMedia({ type: "video/mp4", size: REPORT_MEDIA_LIMIT })).toBeNull();
    expect(validateReportMedia({ type: "video/mp4", size: REPORT_MEDIA_LIMIT + 1 })).not.toBeNull();
    expect(validateReportMedia({ type: "image/png", size: 0 })).not.toBeNull();
  });
});
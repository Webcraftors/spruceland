import { describe, expect, it } from "vitest";
import { formatDocumentNumber, validatePattern } from "./numbering";

// Same cases as scripts/sql-test/tests/0013_finance_foundation.sql, so client preview and server agree.
describe("formatDocumentNumber", () => {
  it("pads the sequence", () => expect(formatDocumentNumber("{PREFIX}-{YYYY}-{SEQ:4}", "INV", 7, new Date(2026, 11, 17))).toBe("INV-2026-0007"));
  it("supports short year, month and unpadded sequence", () => expect(formatDocumentNumber("{PREFIX}{YY}{MM}/{SEQ}", "QT", 123, new Date(2026, 2, 1))).toBe("QT2603/123"));
  it("never truncates a long sequence", () => expect(formatDocumentNumber("{PREFIX}-{SEQ:3}", "CN", 12345, new Date(2026, 0, 1))).toBe("CN-12345"));
  it("continues an existing paper sequence", () => expect(formatDocumentNumber("{PREFIX}-{YYYY}-{SEQ:5}", "INV", 1042, new Date(2026, 11, 17))).toBe("INV-2026-01042"));
});

describe("validatePattern", () => {
  it("requires a sequence token", () => expect(validatePattern("{PREFIX}-{YYYY}")).toMatch(/SEQ/));
  it("accepts a valid pattern", () => expect(validatePattern("{PREFIX}-{SEQ:4}")).toBeNull());
});

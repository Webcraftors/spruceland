import { describe, expect, it } from "vitest";
import { csvCell, toCsv } from "./csv";

describe("csv", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell('Plot 1, "Main" Rd')).toBe('"Plot 1, ""Main"" Rd"');
    expect(csvCell("a\nb")).toBe('"a\nb"');
  });
  it("neutralises formula injection but keeps negative numbers numeric", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("-116.00")).toBe("-116.00");
    expect(csvCell(-5)).toBe("-5");
  });
  it("builds rows with CRLF and blanks for null", () => {
    expect(toCsv(["a", "b"], [[1, null]])).toBe("a,b\r\n1,\r\n");
  });
});

import { describe, expect, it } from "vitest";
import { formatTzs, parseTzsInput } from "./money";

describe("money helpers", () => {
  it("accepts positive TZS amounts with at most two decimal places", () => {
    expect(parseTzsInput("12500")).toBe("12500");
    expect(parseTzsInput("12500.50")).toBe("12500.50");
    expect(parseTzsInput("-1")).toBeNull();
    expect(parseTzsInput("1.234")).toBeNull();
  });

  it("formats finite values as Tanzanian shillings", () => {
    expect(formatTzs("12000")).toContain("12,000");
    expect(formatTzs("12000.50")).toContain("12,000.50");
    expect(formatTzs("invalid")).toBe("—");
  });
});

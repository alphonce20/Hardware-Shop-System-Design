import { describe, expect, it } from "vitest";
import { translateText } from "./translate";

describe("translateText", () => {
  it("translates known text, keeps whitespace and falls back to English", () => {
    expect(translateText("  Sign out ", "sw")).toBe("  Toka ");
    expect(translateText("Sign out", "en")).toBe("Sign out");
    expect(translateText("Juma Construction", "sw")).toBe("Juma Construction");
  });

  it("translates counted strings", () => {
    expect(translateText("12 products", "sw")).toBe("Bidhaa 12");
    expect(translateText("2 out of stock · 3 running low", "sw")).toBe("2 zimeisha · 3 zinakaribia kuisha");
  });
});

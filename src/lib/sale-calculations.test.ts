import { describe, expect, it } from "vitest";
import { calculateSaleTotal, validateSettlements } from "./sale-calculations";

describe("sale calculations", () => {
  it("rounds each fractional line before totaling", () => {
    expect(calculateSaleTotal([{ quantity: "0.5", price: "1.01" }, { quantity: "0.5", price: "1.01" }])).toBe(102n);
    expect(calculateSaleTotal([{ quantity: "2", price: 1.25 }])).toBe(250n);
    expect(calculateSaleTotal([{ quantity: "1.0001", price: "10" }])).toBeNull();
    expect(calculateSaleTotal([{ quantity: "0", price: "10" }])).toBeNull();
  });

  it("validates split external collections and leaves the remainder as credit", () => {
    const inputs = [
      { id: "1", method: "cash" as const, amount: "200000" },
      { id: "2", method: "mpesa" as const, amount: "150000" },
    ];
    const result = validateSettlements(inputs, 50000000n);
    expect(result?.collected).toBe(35000000n);
    expect(50000000n - (result?.collected ?? 0n)).toBe(15000000n);
    expect(validateSettlements(inputs, 100000n)).toBeNull();
    expect(validateSettlements([{ ...inputs[0], amount: "1.234" }], 100000n)).toBeNull();
    expect(validateSettlements([{ ...inputs[0], amount: "0" }], 100000n)).toEqual({ settlements: [], collected: 0n });
    expect(validateSettlements([inputs[0], { ...inputs[1], amount: "" }], 50000000n)).toBeNull();
  });
});

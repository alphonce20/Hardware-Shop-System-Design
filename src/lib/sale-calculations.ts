import type { SettlementMethod } from "./database.types";

export interface SettlementInput {
  id: string;
  method: SettlementMethod;
  amount: string;
}

function scaledInteger(value: string | number, wholeDigits: number, scale: number): bigint | null {
  const match = new RegExp(`^(\\d{1,${wholeDigits}})(?:\\.(\\d{1,${scale}}))?$`).exec(String(value).trim());
  if (!match) return null;
  return BigInt(match[1]) * 10n ** BigInt(scale) + BigInt((match[2] ?? "").padEnd(scale, "0"));
}

export function calculateSaleTotal(items: Array<{ quantity: string; price: string | number }>): bigint | null {
  let total = 0n;
  for (const item of items) {
    const quantity = scaledInteger(item.quantity, 11, 3);
    const price = scaledInteger(item.price, 12, 2);
    if (quantity === null || quantity <= 0n || price === null || price <= 0n) return null;
    total += (quantity * price + 500n) / 1000n;
  }
  return total <= 99999999999999n ? total : null;
}

export function validateSettlements(
  inputs: SettlementInput[],
  total: bigint,
): { settlements: Array<{ method: SettlementMethod; amount: string }>; collected: bigint } | null {
  let collected = 0n;
  const settlements: Array<{ method: SettlementMethod; amount: string }> = [];
  for (const input of inputs) {
    if (!input.amount.trim()) {
      if (inputs.length === 1) continue;
      return null;
    }
    const amount = scaledInteger(input.amount, 12, 2);
    if (amount === null) return null;
    // A zero amount means nothing was received; the whole row is skipped so the sale becomes full credit.
    if (amount === 0n) continue;
    collected += amount;
    settlements.push({ method: input.method, amount: input.amount.trim() });
  }
  return collected <= total ? { settlements, collected } : null;
}

export function centsToNumber(amount: bigint): number {
  return Number(amount) / 100;
}

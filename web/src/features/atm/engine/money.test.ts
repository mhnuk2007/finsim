import { describe, expect, it } from "vitest";
import {
  allocateNotes,
  createDefaultCassettes,
  formatCurrencyAmount,
  formatMinorUnits,
  parseMinorUnits,
  totalCassetteRemainingMinor,
  validateConservation,
} from "./money";

describe("ATM bigint monetary arithmetic", () => {
  it("parses and formats USD (scale 2) and JPY (scale 0) without floating point", () => {
    expect(parseMinorUnits("200.00", "USD")).toBe(20000n);
    expect(parseMinorUnits("80.5", "USD")).toBe(8050n);
    expect(formatMinorUnits(8000n, "USD")).toBe("80.00");
    expect(formatCurrencyAmount(-8000n, "USD")).toBe("-$80.00");

    expect(parseMinorUnits("20000", "JPY")).toBe(20000n);
    expect(formatMinorUnits(20000n, "JPY")).toBe("20000");
    expect(formatCurrencyAmount(-8000n, "JPY")).toBe("-¥8000");
  });

  it("rejects negative amounts, malformed strings, and scale overflow", () => {
    expect(() => parseMinorUnits("-10.00", "USD")).toThrow(/negative/i);
    expect(() => parseMinorUnits("10.123", "USD")).toThrow(/exceeds USD precision/);
    expect(() => parseMinorUnits("100.5", "JPY")).toThrow(/exceeds JPY precision/);
    expect(() => parseMinorUnits("abc", "USD")).toThrow(/Invalid monetary amount/);
    expect(() => parseMinorUnits("", "USD")).toThrow(/required/i);
  });

  it("validates conservation invariant Requested = Dispensed + Unfulfilled", () => {
    expect(validateConservation(20000n, 8000n, 12000n)).toEqual({ valid: true, reason: null });
    expect(validateConservation(20000n, 20001n, 0n).valid).toBe(false);
    expect(validateConservation(20000n, 8000n, 10000n).valid).toBe(false);
    expect(validateConservation(20000n, -1n, 20001n).valid).toBe(false);
  });

  it("allocates canonical four $20 notes for $80 and checks cassette stock bounds", () => {
    const cassettes = createDefaultCassettes("USD");
    expect(totalCassetteRemainingMinor(cassettes)).toBe(210000n); // $2,100.00
    expect(allocateNotes(8000n, cassettes, 2000n)).toEqual([
      { denominationMinor: 2000n, count: 4 },
    ]);
    expect(allocateNotes(999900n, cassettes)).toBeNull();
    expect(allocateNotes(0n, cassettes)).toEqual([]);
  });
});

import type { AtmCassetteSpec, AtmCurrency } from "../types";

/**
 * Pure currency-aware integer minor-unit (`bigint`) arithmetic for ATM withdrawals.
 * Never uses JS floating-point arithmetic on money and never silently rounds invalid values.
 */

export const CURRENCY_SCALE: Record<AtmCurrency, number> = {
  USD: 2,
  EUR: 2,
  GBP: 2,
  JPY: 0,
};

export const CURRENCY_SYMBOL: Record<AtmCurrency, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  JPY: "¥",
};

const DEFAULT_CASSETTE_LAYOUTS: Record<AtmCurrency, readonly { denom: bigint; count: number }[]> = {
  USD: [
    { denom: 10000n, count: 10 },
    { denom: 5000n, count: 10 },
    { denom: 2000n, count: 20 },
    { denom: 1000n, count: 20 },
  ],
  EUR: [
    { denom: 10000n, count: 10 },
    { denom: 5000n, count: 10 },
    { denom: 2000n, count: 20 },
    { denom: 1000n, count: 20 },
  ],
  GBP: [
    { denom: 5000n, count: 10 },
    { denom: 2000n, count: 20 },
    { denom: 1000n, count: 20 },
    { denom: 500n, count: 20 },
  ],
  JPY: [
    { denom: 10000n, count: 20 },
    { denom: 5000n, count: 20 },
    { denom: 1000n, count: 40 },
  ],
};

/** Returns a fresh initial cassette inventory for the given currency. */
export function createDefaultCassettes(currency: AtmCurrency): AtmCassetteSpec[] {
  return DEFAULT_CASSETTE_LAYOUTS[currency].map((slot) => ({
    denominationMinor: slot.denom,
    initialCount: slot.count,
    dispensedCount: 0,
  }));
}

function scaleFactor(currency: AtmCurrency): bigint {
  return 10n ** BigInt(CURRENCY_SCALE[currency]);
}

/**
 * Parses a decimal string into exact `bigint` minor units using the currency's scale.
 * Rejects negative values, malformed syntax, and inputs with more fractional digits than allowed.
 */
export function parseMinorUnits(raw: string, currency: AtmCurrency): bigint {
  const scale = CURRENCY_SCALE[currency];
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error("Amount is required.");
  }
  if (trimmed.startsWith("-")) {
    throw new Error("Amount cannot be negative.");
  }
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid monetary amount '${raw}'.`);
  }
  const [intPart, fracPart = ""] = trimmed.split(".");
  if (fracPart.length > scale) {
    throw new Error(
      `Amount '${raw}' exceeds ${currency} precision (maximum ${scale} decimal place${scale === 1 ? "" : "s"}).`,
    );
  }
  return BigInt(intPart) * scaleFactor(currency) + BigInt(fracPart.padEnd(scale, "0") || "0");
}

/** Formats exact `bigint` minor units as a plain decimal string (no symbol). */
export function formatMinorUnits(amountMinor: bigint, currency: AtmCurrency): string {
  const scale = CURRENCY_SCALE[currency];
  const negative = amountMinor < 0n;
  const abs = negative ? -amountMinor : amountMinor;
  if (scale === 0) {
    return `${negative ? "-" : ""}${abs.toString()}`;
  }
  const factor = scaleFactor(currency);
  const intPart = abs / factor;
  const fracPart = (abs % factor).toString().padStart(scale, "0");
  return `${negative ? "-" : ""}${intPart.toString()}.${fracPart}`;
}

/** Formats exact `bigint` minor units with currency symbol (e.g. `$80.00`, `-$80.00`, `¥10000`). */
export function formatCurrencyAmount(amountMinor: bigint, currency: AtmCurrency): string {
  const negative = amountMinor < 0n;
  const abs = negative ? -amountMinor : amountMinor;
  return `${negative ? "-" : ""}${CURRENCY_SYMBOL[currency]}${formatMinorUnits(abs, currency)}`;
}

/** Computes total remaining cash value across all cassettes in minor units. */
export function totalCassetteRemainingMinor(cassettes: readonly AtmCassetteSpec[]): bigint {
  return cassettes.reduce(
    (sum, c) => sum + c.denominationMinor * BigInt(Math.max(0, c.initialCount - c.dispensedCount)),
    0n,
  );
}

export interface ConservationCheckResult {
  valid: boolean;
  reason: string | null;
}

/** Strictly checks `Requested = Dispensed + Unfulfilled` with non-negative bounds. */
export function validateConservation(
  requestedMinor: bigint,
  dispensedMinor: bigint,
  unfulfilledMinor: bigint,
): ConservationCheckResult {
  if (requestedMinor < 0n || dispensedMinor < 0n || unfulfilledMinor < 0n) {
    return { valid: false, reason: "Monetary amounts cannot be negative." };
  }
  if (dispensedMinor > requestedMinor) {
    return { valid: false, reason: "Dispensed amount exceeds requested withdrawal amount." };
  }
  if (requestedMinor !== dispensedMinor + unfulfilledMinor) {
    return { valid: false, reason: "Conservation invariant violated: Requested != Dispensed + Unfulfilled." };
  }
  return { valid: true, reason: null };
}

export interface NoteAllocation {
  denominationMinor: bigint;
  count: number;
}

/**
 * Computes an exact banknote breakdown from remaining cassette stock.
 * Prefers `preferredDenominationMinor` when it evenly satisfies the target amount so the
 * canonical USD 80 partial-jam example dispenses as four $20 notes.
 */
export function allocateNotes(
  amountMinor: bigint,
  cassettes: readonly AtmCassetteSpec[],
  preferredDenominationMinor?: bigint,
): NoteAllocation[] | null {
  if (amountMinor < 0n) return null;
  if (amountMinor === 0n) return [];

  if (preferredDenominationMinor && amountMinor % preferredDenominationMinor === 0n) {
    const slot = cassettes.find((c) => c.denominationMinor === preferredDenominationMinor);
    if (slot) {
      const needed = Number(amountMinor / preferredDenominationMinor);
      const remaining = slot.initialCount - slot.dispensedCount;
      if (needed <= remaining) {
        return [{ denominationMinor: preferredDenominationMinor, count: needed }];
      }
    }
  }

  const ordered = [...cassettes].sort((a, b) =>
    a.denominationMinor < b.denominationMinor ? 1 : a.denominationMinor > b.denominationMinor ? -1 : 0,
  );

  let remainingTarget = amountMinor;
  const allocations: NoteAllocation[] = [];
  for (const slot of ordered) {
    if (remainingTarget === 0n) break;
    const available = slot.initialCount - slot.dispensedCount;
    if (available <= 0 || slot.denominationMinor <= 0n) continue;
    const maxNeeded = Number(remainingTarget / slot.denominationMinor);
    const take = Math.min(maxNeeded, available);
    if (take > 0) {
      allocations.push({ denominationMinor: slot.denominationMinor, count: take });
      remainingTarget -= slot.denominationMinor * BigInt(take);
    }
  }

  return remainingTarget === 0n ? allocations : null;
}

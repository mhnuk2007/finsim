import type { AtmCurrency, AtmScenarioId } from "../types";
import { CURRENCY_SCALE } from "./money";

export interface AtmScenarioDefinition {
  id: AtmScenarioId;
  number: string;
  label: string;
  shortTag: string;
  description: string;
  expectedOutcomeSummary: string;
}

/**
 * Built-in deterministic ATM scenario presets covering #179 scenarios 1–5 and 7 plus
 * ADR 0002 compensating-credit uncertainty and replaced-store continuity cases.
 */
export const ATM_SCENARIOS: readonly AtmScenarioDefinition[] = [
  {
    id: "mechanical-jam",
    number: "2",
    label: "Mechanical jam (partial dispense)",
    shortTag: "PARTIALLY_DISPENSED",
    description:
      "Issuing bank debits the full amount, then the dispenser jams after partial delivery (40%, e.g. $80 of $200). FinSim verifies physical truth before crediting $120.",
    expectedOutcomeSummary: "COMPLETED · net debit -$80.00 (on $200.00 withdrawal)",
  },
  {
    id: "clean-dispense",
    number: "1",
    label: "Clean dispense",
    shortTag: "DISPENSED",
    description: "ATM physically delivers the full requested amount with no hardware fault.",
    expectedOutcomeSummary: "COMPLETED · no compensating credit",
  },
  {
    id: "pre-dispense-failure",
    number: "3",
    label: "Pre-dispense hardware failure",
    shortTag: "NOT_DISPENSED",
    description: "ATM confirms zero cash left the dispenser before a fault stopped the job.",
    expectedOutcomeSummary: "REJECTED · full compensating credit posted",
  },
  {
    id: "unknown-timeout",
    number: "4",
    label: "Power loss / timeout (UNKNOWN gate)",
    shortTag: "DIAGNOSTICS_PENDING",
    description:
      "Physical confirmation is lost after debit. FinSim enters UNKNOWN (QUERY_DISPENSE) and blocks automatic compensation until Resolve establishes physical truth.",
    expectedOutcomeSummary: "UNKNOWN until Resolve queries ATM status",
  },
  {
    id: "duplicate-confirmation",
    number: "5",
    label: "Duplicate confirmation",
    shortTag: "IDEMPOTENT",
    description:
      "The same confirmed PARTIALLY_DISPENSED notification arrives twice. Cassette inventory decrements once and only one compensating credit is posted.",
    expectedOutcomeSummary: "COMPLETED · 1 decrement, 1 adjustment (duplicate ignored)",
  },
  {
    id: "cassette-depletion",
    number: "6",
    label: "Cassette depletion",
    shortTag: "ATM_CASSETTE_DEPLETED",
    description:
      "Cassette stock runs out mid-withdrawal (4 × $20 = $80 remaining on $200). ATM reports PARTIALLY_DISPENSED with ATM_CASSETTE_DEPLETED and FinSim credits the exact unfulfilled $120.",
    expectedOutcomeSummary: "COMPLETED · cassette depleted, credit exact unfulfilled amount",
  },
  {
    id: "conflicting-confirmation",
    number: "7",
    label: "Conflicting confirmation",
    shortTag: "MANUAL_REVIEW",
    description:
      "After PARTIALLY_DISPENSED is recorded, a contradictory DISPENSED confirmation arrives for the same withdrawal.",
    expectedOutcomeSummary: "UNKNOWN · needsManualReview (ATM_CONFLICTING_OUTCOME)",
  },
  {
    id: "compensation-timeout",
    number: "ADR-4a",
    label: "Compensating credit timeout",
    shortTag: "COMPENSATE_UNFULFILLED",
    description:
      "Physical partial dispense is confirmed, but the compensating credit times out. Resolve queries {txId}-adj?leg=CREDIT and retries with the exact same idempotency key.",
    expectedOutcomeSummary: "UNKNOWN → Resolve retries same key → COMPLETED",
  },
  {
    id: "compensation-rejected",
    number: "ADR-4b",
    label: "Compensating credit rejected (422)",
    shortTag: "MANUAL_REVIEW",
    description:
      "The issuing bank definitively rejects the compensating credit (e.g., closed account AC04). No blind retry or Resolve action is permitted.",
    expectedOutcomeSummary: "UNKNOWN · needsManualReview (no Resolve action)",
  },
  {
    id: "store-continuity-lost",
    number: "ADR-7",
    label: "ATM store continuity lost (404)",
    shortTag: "MANUAL_REVIEW",
    description:
      "The ATM's store ID changed after restart, so a 404 cannot prove zero cash was dispensed. Compensation is blocked to avoid paying out twice.",
    expectedOutcomeSummary: "UNKNOWN · needsManualReview (no compensation sent)",
  },
];

export const DEFAULT_ATM_SCENARIO_ID: AtmScenarioId = "mechanical-jam";

export function getAtmScenario(id: AtmScenarioId): AtmScenarioDefinition {
  return ATM_SCENARIOS.find((s) => s.id === id) ?? ATM_SCENARIOS[0];
}

/** Deterministic partial-dispense amount aligned with the canonical $200 → $80 USD example. */
export function computePartialDispenseMinor(
  requestedMinor: bigint,
  currency: AtmCurrency,
): { dispensedMinor: bigint; preferredDenomMinor?: bigint } {
  const scale = CURRENCY_SCALE[currency];
  if (currency === "USD" && requestedMinor === 20000n) {
    return { dispensedMinor: 8000n, preferredDenomMinor: 2000n };
  }
  if (currency === "EUR" && requestedMinor === 20000n) {
    return { dispensedMinor: 8000n, preferredDenomMinor: 2000n };
  }
  if (currency === "GBP" && requestedMinor === 20000n) {
    return { dispensedMinor: 8000n, preferredDenomMinor: 2000n };
  }
  if (currency === "JPY" && requestedMinor === 20000n) {
    return { dispensedMinor: 8000n, preferredDenomMinor: 1000n };
  }
  // Round partial jam down to a whole 10-unit bill where possible (40% of requested).
  const unit = 10n ** BigInt(scale) * 10n;
  const rawForty = (requestedMinor * 4n) / 10n;
  const snapped = (rawForty / unit) * unit;
  if (snapped > 0n && snapped < requestedMinor) {
    return { dispensedMinor: snapped };
  }
  if (rawForty > 0n && rawForty < requestedMinor) {
    return { dispensedMinor: rawForty };
  }
  return { dispensedMinor: 0n };
}

/** Deterministic transaction ID matching ADR 0002's `tx-<16 hex>` format (<= 60 chars). */
export function deriveAtmTransactionId(seed: string): string {
  // Simple deterministic 64-bit FNV-1a-style mix expanded to 16 lowercase hex chars (zero deps).
  const input = `finsim:atm:v1:${seed.trim() || "default"}`;
  let h1 = 0xcbf29ce484222325n;
  let h2 = 0x84222325cbf29ce4n;
  const prime = 0x100000001b3n;
  const mask64 = (1n << 64n) - 1n;
  for (let i = 0; i < input.length; i++) {
    const code = BigInt(input.charCodeAt(i));
    h1 = ((h1 ^ code) * prime) & mask64;
    h2 = ((h2 ^ (code + BigInt(i))) * prime) & mask64;
  }
  const combined = (h1 ^ (h2 >> 17n)) & mask64;
  return `tx-${combined.toString(16).padStart(16, "0")}`;
}

export function deriveAdjustmentId(transactionId: string): string {
  return `${transactionId}-adj`;
}

export function deriveAdjustmentIdempotencyKey(transactionId: string): string {
  return `finsim:adjustment:${transactionId}:reversal`;
}

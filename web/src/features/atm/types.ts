import type { ConnectionMode, PendingAction, TraceEventKind, TransferState } from "@/api/types";

/**
 * Isolated ATM domain types aligned 1:1 with accepted ADR 0002 and `contract/finsim-v1.openapi.yaml`.
 * Kept inside `features/atm/` during Phase 1 so Live API client wiring stays isolated to Phase 3.
 */

export type AtmCurrency = "USD" | "EUR" | "GBP" | "JPY";

export type AtmDispenseStatus =
  | "DISPENSED"
  | "PARTIALLY_DISPENSED"
  | "NOT_DISPENSED"
  | "DIAGNOSTICS_PENDING";

export type AtmReasonCode =
  | "ATM_HARDWARE_FAULT"
  | "ATM_CASSETTE_DEPLETED"
  | "ATM_CONFLICTING_OUTCOME"
  | "AC04"
  | "MS03";

export type AtmScenarioId =
  | "clean-dispense"
  | "mechanical-jam"
  | "pre-dispense-failure"
  | "unknown-timeout"
  | "duplicate-confirmation"
  | "cassette-depletion"
  | "conflicting-confirmation"
  | "compensation-timeout"
  | "compensation-rejected"
  | "store-continuity-lost";

/** Authoritative outcome returned when `/resolve` queries `GET /finsim/v1/atm/dispenses/{id}`. */
export type AtmQueryResolution =
  | "LEG_NOT_FOUND"
  | "PARTIALLY_DISPENSED"
  | "DISPENSED"
  | "NOT_DISPENSED"
  | "DIAGNOSTICS_PENDING";

/** Issuing-bank adjustment inquiry outcome (`GET /finsim/v1/payments/{txId}-adj?leg=CREDIT`) per ADR 0002 §7. */
export type AtmAdjustmentQueryOutcome =
  | "NOT_FOUND_SAME_STORE"
  | "COMPLETED"
  | "REJECTED"
  | "INCONCLUSIVE"
  | "STORE_ID_CHANGED";

export type AtmSimulationSpeed = "slow" | "normal" | "fast";

export type AtmStageId =
  | "IDLE"
  | "WITHDRAWAL_REQUESTED"
  | "DEBIT_COMMITTED"
  | "DISPENSING"
  | "DISPENSE_STATUS_CONFIRMED"
  | "DIAGNOSTICS_PENDING"
  | "COMPENSATING_CREDIT_POSTED"
  | "COMPENSATING_CREDIT_UNKNOWN"
  | "COMPENSATING_CREDIT_REJECTED"
  | "DUPLICATE_IGNORED"
  | "CONFLICTING_OUTCOME"
  | "STORE_CONTINUITY_LOST"
  | "FINALIZED";

export interface AtmDispenseResult {
  eventType: "DISPENSE_STATUS_CONFIRMED" | "DISPENSE_DIAGNOSTICS_PENDING";
  terminalId: string;
  transactionId: string;
  currency: AtmCurrency;
  requestedAmount: string;
  dispensedAmount: string;
  unfulfilledAmount: string;
  status: AtmDispenseStatus;
  reasonCode?: AtmReasonCode;
  provenance: "SYNTHETIC";
}

export interface AtmCassetteSpec {
  denominationMinor: bigint;
  initialCount: number;
  dispensedCount: number;
}

export interface AtmCassetteRow {
  denomination: string;
  denominationMinor: bigint;
  initialCount: number;
  dispensedCount: number;
  remainingCount: number;
  remainingValue: string;
}

export interface AtmDispensedNote {
  id: string;
  denomination: string;
  denominationMinor: bigint;
}

export interface AtmTimelineEvent {
  id: string;
  stage: AtmStageId;
  label: string;
  participant: string;
  status: "success" | "failure" | "warning" | "pending" | "info";
  amount: string | null;
  timestamp: string | null;
  /** True only for UI-only animation stages (such as `DISPENSING`) not persisted by the backend. */
  localOnly: boolean;
  detail: string;
}

export interface AtmSyntheticTraceEvent {
  at: string;
  virtualAt: string;
  kind: TraceEventKind;
  stage: string;
  target: string | null;
  request?: unknown;
  response?: unknown;
  faultId?: string;
  fromState?: TransferState;
  toState?: TransferState;
}

export interface AtmConfig {
  sourceInstitution: string;
  sourceAccount: string;
  terminalId: string;
  amount: string;
  currency: AtmCurrency;
  scenarioId: AtmScenarioId;
  queryResolution: AtmQueryResolution;
  seed: string;
  speed: AtmSimulationSpeed;
}

export interface AtmReconciliationView {
  requestedAmount: string;
  dispensedAmount: string | null;
  unfulfilledAmount: string | null;
  initialDebitDisplay: string;
  dispensedDisplay: string;
  unfulfilledDisplay: string;
  compensatingCreditDisplay: string;
  compensatingCreditPosted: boolean;
  compensatingCreditAmount: string | null;
  finalCustomerImpactDisplay: string;
  adjustmentTransactionId: string;
  adjustmentIdempotencyKey: string;
  reversalOf: null;
  conservationValid: boolean | null;
  conservationEquation: string;
  conservationDetail: string;
}

/** Shared UI-facing view model for both Demo Mode (Phase 1) and Live API Mode (Phase 3). */
export interface AtmViewModel {
  mode: ConnectionMode;
  transactionId: string;
  scenarioId: AtmScenarioId;
  scenarioLabel: string;
  scenarioDescription: string;
  currency: AtmCurrency;
  sourceInstitution: string;
  sourceAccount: string;
  terminalId: string;
  seed: string;
  state: TransferState;
  pendingAction: PendingAction;
  needsManualReview: boolean;
  manualReviewReason: string | null;
  hardwareState: string;
  reasonCode: AtmReasonCode | null;
  currentStage: AtmStageId;
  /** Enabled strictly when `state === "UNKNOWN" && needsManualReview === false`. */
  canResolve: boolean;
  isComplete: boolean;
  isRunning: boolean;
  authoritativeNotFoundNote: boolean;
  jammed: boolean;
  depleted: boolean;
  ignoredDuplicateCount: number;
  conflictingEventDetected: boolean;
  compensationAttemptCount: number;
  dispensedNotes: AtmDispensedNote[];
  cassettes: AtmCassetteRow[];
  totalCassetteValue: string;
  reconciliation: AtmReconciliationView;
  timeline: AtmTimelineEvent[];
  traceEvents: AtmSyntheticTraceEvent[];
  statusAnnouncement: string;
  errorMessage: string | null;
}
